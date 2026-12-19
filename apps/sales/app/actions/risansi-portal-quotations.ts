'use server';

import { getCurrentUser, getSession, canViewClient } from '@/lib/risansi-auth';
import risansiPool from '@/lib/db-risansi';
import { selectPool } from '@/lib/db-select';
import { AND_LIVE_CLIENT } from '@/lib/risansi-opportunity-scope';
import {
  portalQuoteNumber, itemsFromSnapshot, totalFromSnapshot, blockReason,
  type PortalQuotation, type BlockedQuotation, type PortalQuotationDetail,
  type QuotationSnapshot,
} from '@/lib/risansi-portal-quotation';
import { redirect } from 'next/navigation';

// Reading the selection portal's quotations, so a rep picks one instead of
// transcribing it.
//
// Both actions are exported server actions, which means callable endpoints, so
// both resolve the client first and ask canViewClient before touching the
// selection portal. Without that, anybody with a session could enumerate every
// quotation in the company by client code.
//
// Nothing here writes. The pool itself refuses to (lib/db-select.ts).

async function requireSession() {
  const session = await getSession();
  if (!session?.user?.email) redirect('/api/auth/signin');
  return session.user;
}

/** The client this request is about, and whether the reader may see it. */
async function resolveClient(input: { clientId?: number | null; oppId?: number | null }) {
  let clientId = input.clientId ?? null;
  if (clientId == null && input.oppId != null) {
    const { rows } = await risansiPool.query<{ client_id: number | null }>(
      'SELECT client_id FROM opportunities WHERE id = $1', [input.oppId]);
    clientId = rows[0]?.client_id ?? null;
  }
  if (clientId == null) return null;

  const user = await getCurrentUser();
  if (!(await canViewClient(user, Number(clientId)))) return null;

  const { rows } = await risansiPool.query<{ code: string | null; legal_name: string | null }>(
    'SELECT code, legal_name FROM clients WHERE id = $1 AND deleted_at IS NULL', [clientId]);
  if (!rows[0]) return null;
  return { clientId: Number(clientId), code: rows[0].code, name: rows[0].legal_name };
}

/** One row of the selection portal's quotation list. */
interface PortalRow {
  id: string;
  region_code: string | null;
  tsm_initials: string | null;
  tsm_name: string | null;
  fin_year: string;
  product_type: string;
  serial: number | null;
  erp_serial: string | null;
  drive_group: string;
  client_code: string | null;
  client_name: string | null;
  quote_date: string | null;
  released_to_operation_at: string | null;
  project_code: string | null;
  client_version: number | null;
  total: string | null;
  mixed: boolean;
}

/**
 * The quotation's number in both spellings.
 *
 * `mixed` comes from the enquiry having more than one drive group, which is
 * when the selection portal appends the group to the number — matched here so
 * the string this portal stores is the string printed on the document.
 */
function numbersOf(r: PortalRow) {
  const base = {
    regionCode: r.region_code, tsmInitials: r.tsm_initials, finYear: r.fin_year,
    productType: r.product_type, driveGroup: r.drive_group, mixed: r.mixed,
  };
  return {
    number:       portalQuoteNumber({ ...base, serial: r.erp_serial }),
    portalNumber: portalQuoteNumber({ ...base, serial: r.serial }),
  };
}

/**
 * The quotations this client has in the selection portal, split into the ones
 * that can be picked and the ones that cannot.
 *
 * READY means: a frozen client-track version exists, the enquiry has been
 * released to operation, and the quotation carries an ERP serial.
 *
 * BLOCKED is the point of this shape. A rep who cannot find their quotation
 * otherwise sees only an absence, and the next move is a phone call. Returning
 * the near-misses with the step that is missing turns that into an instruction.
 *
 * `search` widens past this client — a quotation is occasionally raised against
 * a group company's code — and is matched against the number and the client's
 * name and code.
 */
export async function listPortalQuotations(input: {
  clientId?: number | null;
  oppId?: number | null;
  search?: string;
}): Promise<{ ready: PortalQuotation[]; blocked: BlockedQuotation[]; error: string | null }> {
  await requireSession();
  const empty = { ready: [], blocked: [], error: null };

  const search = (input.search ?? '').trim();
  const client = await resolveClient(input);
  // No client and no search is not a question that can be answered: the whole
  // list is 505 quotations across every customer in the company.
  if (!client && !search) return empty;

  let rows: PortalRow[];
  try {
    const params: unknown[] = [];
    const where: string[] = [];
    if (client?.code) { params.push(client.code); where.push(`upper(q.client_code) = upper($${params.length})`); }
    if (search) {
      params.push(`%${search.replace(/[%_]/g, m => '\\' + m)}%`);
      const i = params.length;
      where.push(`(q.client_name ILIKE $${i} OR q.client_code ILIKE $${i} OR q.erp_serial ILIKE $${i} OR q.serial::text ILIKE $${i})`);
    }
    const res = await selectPool().query<PortalRow>(`
      SELECT q.id::text                                AS id,
             q.region_code, q.tsm_initials, q.tsm_name,
             q.fin_year, q.product_type, q.serial, q.erp_serial, q.drive_group,
             q.client_code, q.client_name,
             q.quote_date::text                        AS quote_date,
             p.released_to_operation_at::text          AS released_to_operation_at,
             p.project_code,
             cv.version                                AS client_version,
             cv.snapshot->>'grandTotal'                AS total,
             (count(*) OVER (PARTITION BY q.project_id) > 1) AS mixed
        FROM quotation q
        JOIN projects  p ON p.id = q.project_id
        LEFT JOIN LATERAL (
               SELECT v.version, v.snapshot
                 FROM quotation_version v
                WHERE v.quotation_id = q.id AND v.track = 'client'
                ORDER BY v.version DESC, v.created_at DESC
                LIMIT 1
             ) cv ON TRUE
       WHERE p.is_latest AND (${where.join(' OR ')})
       ORDER BY q.quote_date DESC NULLS LAST, q.serial DESC NULLS LAST
       LIMIT 200`, params);
    rows = res.rows;
  } catch (e) {
    // A missing SELECT_DB_NAME, a revoked grant, a server that is down. The
    // picker says so rather than showing an empty list, which would read as
    // "this client has no quotations" and send somebody to raise a second one.
    console.error('listPortalQuotations:', e instanceof Error ? e.message : e);
    return { ready: [], blocked: [], error: 'The selection portal could not be reached. Try again, or tell IT if it persists.' };
  }

  const ready: PortalQuotation[] = [];
  const blocked: BlockedQuotation[] = [];
  for (const r of rows) {
    const { number, portalNumber } = numbersOf(r);
    const why = blockReason({
      hasClientVersion:      r.client_version != null,
      releasedToOperationAt: r.released_to_operation_at,
      erpSerial:             r.erp_serial,
    });
    if (why) { blocked.push({ id: r.id, number: portalNumber, quoteDate: r.quote_date, enquiryNo: r.project_code, reason: why }); continue; }
    ready.push({
      id: r.id, number, portalNumber,
      quoteDate: r.quote_date, productType: r.product_type, driveGroup: r.drive_group,
      tsmName: r.tsm_name, clientCode: r.client_code, clientName: r.client_name,
      enquiryNo: r.project_code,
      version: Number(r.client_version ?? 0),
      total: r.total == null ? null : Number(r.total),
      usedBy: [],
    });
  }

  // Which of these is already on an opportunity. Matched on the portal id for
  // anything picked since this feature shipped, and on the number for the rows
  // that were typed before it — 2,345 of those exist. A warning, not a block:
  // 45 quote numbers are already shared across more than one opportunity.
  if (ready.length) {
    const ids = ready.map(q => q.id);
    const numbers = ready.map(q => q.number.toUpperCase());
    const { rows: used } = await risansiPool.query<{ id: number; portal_quotation_id: string | null; quote_ref: string | null }>(
      `SELECT o.id, o.portal_quotation_id::text AS portal_quotation_id, o.quote_ref
         FROM opportunities o
        WHERE (o.portal_quotation_id = ANY($1::uuid[])
               OR upper(replace(coalesce(o.quote_ref, ''), ' ', '')) = ANY($2::text[]))
          ${AND_LIVE_CLIENT('o')}`,
      [ids, numbers],
    );
    const byId = new Map(ready.map(q => [q.id, q]));
    const byNumber = new Map(ready.map(q => [q.number.toUpperCase(), q]));
    for (const u of used) {
      const q = (u.portal_quotation_id && byId.get(u.portal_quotation_id))
        || byNumber.get(String(u.quote_ref ?? '').toUpperCase().replace(/ /g, ''));
      if (q && !q.usedBy.includes(u.id)) q.usedBy.push(u.id);
    }
  }

  return { ready, blocked, error: null };
}

/**
 * One quotation's latest client version, as the move form's fields.
 *
 * The highest version number on the client track, ties broken by when it was
 * frozen. The portal overwrites rather than appends when a version is saved
 * again, so the highest number is always the live one.
 */
export async function portalQuotationDetail(input: {
  quotationId: string;
  clientId?: number | null;
  oppId?: number | null;
}): Promise<{ ok: true; data: PortalQuotationDetail } | { ok: false; error: string }> {
  await requireSession();
  if (!/^[0-9a-f-]{36}$/i.test(input.quotationId)) return { ok: false, error: 'That is not a quotation.' };

  const client = await resolveClient(input);
  if (!client) return { ok: false, error: 'You do not have access to this client.' };

  let row: (PortalRow & { snapshot: QuotationSnapshot | null; is_latest: boolean }) | undefined;
  try {
    const { rows } = await selectPool().query<PortalRow & { snapshot: QuotationSnapshot | null; is_latest: boolean }>(`
      SELECT q.id::text                                AS id,
             q.region_code, q.tsm_initials, q.tsm_name,
             q.fin_year, q.product_type, q.serial, q.erp_serial, q.drive_group,
             q.client_code, q.client_name,
             q.quote_date::text                        AS quote_date,
             p.released_to_operation_at::text          AS released_to_operation_at,
             p.project_code,
             cv.version                                AS client_version,
             cv.snapshot->>'grandTotal'                AS total,
             cv.snapshot                               AS snapshot,
             p.is_latest                               AS is_latest,
             (SELECT count(*) > 1 FROM quotation q2 WHERE q2.project_id = q.project_id) AS mixed
        FROM quotation q
        JOIN projects  p ON p.id = q.project_id
        LEFT JOIN LATERAL (
               SELECT v.version, v.snapshot
                 FROM quotation_version v
                WHERE v.quotation_id = q.id AND v.track = 'client'
                ORDER BY v.version DESC, v.created_at DESC
                LIMIT 1
             ) cv ON TRUE
       WHERE q.id = $1::uuid`, [input.quotationId]);
    row = rows[0];
  } catch (e) {
    console.error('portalQuotationDetail:', e instanceof Error ? e.message : e);
    return { ok: false, error: 'The selection portal could not be reached. Try again, or tell IT if it persists.' };
  }
  if (!row) return { ok: false, error: 'That quotation is no longer in the selection portal.' };

  // A superseded version of the enquiry. The list never offers one (WHERE
  // p.is_latest), but a stale picker in an open tab could still send its id,
  // and its prices are the ones the revision replaced.
  if (!row.is_latest) {
    return { ok: false, error: 'That is an older version of the enquiry. Pick the current one — it carries the same quotation number.' };
  }

  // The gate is checked again here, not only in the list. The list is a
  // suggestion; this is the write path, and a quotation can lose its release
  // between the two (saving a new version clears it).
  const why = blockReason({
    hasClientVersion:      row.client_version != null,
    releasedToOperationAt: row.released_to_operation_at,
    erpSerial:             row.erp_serial,
  });
  if (why) return { ok: false, error: why };

  // A quotation raised against a different client's code is not this client's
  // to attach, even when the reader can see both.
  if (client.code && String(row.client_code ?? '').toUpperCase() !== String(client.code).toUpperCase()) {
    return { ok: false, error: `That quotation belongs to ${row.client_name ?? row.client_code ?? 'another client'}.` };
  }

  const { number } = numbersOf(row);
  return {
    ok: true,
    data: {
      id: row.id,
      number,
      quoteDate: row.quote_date,
      productType: row.product_type,
      version: Number(row.client_version ?? 0),
      offerValueInr: totalFromSnapshot(row.snapshot),
      items: itemsFromSnapshot(row.snapshot),
    },
  };
}
