'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getCurrentUser, getSession, canViewClient } from '@/lib/risansi-auth';
import risansiPool from '@/lib/db-risansi';
import { recordAudit } from '@/lib/audit';
import { STAGE_RANK, stageHasQuote, type OppStage } from '@/lib/risansi-opportunity-fields';
import { readPortalQuotation, detailFrom } from '@/lib/risansi-portal-quotation-server';
import type { PortalQuoteItem } from '@/lib/risansi-portal-quotation';

// Copying an opportunity.
//
// WHY IT EXISTS
//
// People already do it by hand, and the data says so: 45 quote numbers are
// shared across more than one opportunity, one across six. The pattern is
// usually one quotation against several plants, or one package re-quoted with a
// change — real work that the portal made somebody re-key.
//
// WHAT A COPY MAY NOT INHERIT
//
// Three groups of columns, each for its own reason, listed in SKIP below. The
// copy is otherwise column-for-column, read from the row rather than from a
// hand-maintained list — a column added next year is copied by default, which
// is the right default for something called Duplicate. Forgetting to add it to
// an allow-list would silently drop it, and nobody would notice until a report
// came out short.

export type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };
const fail = (error: string): Result<never> => ({ ok: false, error });

async function requireSession() {
  const session = await getSession();
  if (!session?.user?.email) redirect('/api/auth/signin');
  return session.user;
}

/**
 * Columns a copy must not inherit.
 *
 * PROVENANCE — who made the original, when, and what it came from. A copy was
 * not raised on that visit and was not auto-created from it, and saying so
 * would make the visit's own reports count work it did not produce.
 *
 * THE QUOTATION — its number, its date, and the link back to the selection
 * portal. Two opportunities claiming one quotation is the thing this feature
 * exists to stop people doing by hand, so the copy is given its own or none.
 *
 * THE ORDER — the PO and the invoice. Order in Hand sums 1,344 Won rows; a
 * second row carrying the same PO number double-counts it in the company's
 * headline figure. A Won deal cannot be duplicated at all (see below), so these
 * only matter for a deal that was Won, reopened, and is being copied from an
 * earlier stage while still holding the old order's numbers.
 */
const SKIP = new Set([
  'id', 'created_at', 'updated_at', 'created_by',
  'visit_id', 'auto_created', 'auto_source', 'tsm_notified_at',
  'quote_ref', 'quote_date', 'portal_quotation_id', 'portal_quote_version', 'portal_pulled_at',
  'po_number', 'po_date', 'po_received_date', 'final_value_cr', 'credited_rep_id',
  'invoice_no', 'invoice_date', 'invoice_value_inr',
]);

/**
 * Duplicate an opportunity, keeping its stage.
 *
 * A quote stage needs its own quotation: the copy is refused without one,
 * because the stage requires a quote number and the original's belongs to the
 * original. With one picked, the quotation's own figures win over the copied
 * ones — date, product type, total and pump lines — since a number pointing at
 * one quotation beside another's prices is worse than either alone.
 *
 * Won, Lost and Dropped cannot be duplicated. A copy of a closed deal has no
 * PO, no loss and no history of its own, and the three stages are defined by
 * exactly those things.
 */
export async function duplicateOpportunity(
  oppId: number,
  opts: { portalQuotationId?: string | null } = {},
): Promise<Result<{ id: number; stage: string; quoteRef: string | null }>> {
  const user = await requireSession();
  const id = Number(oppId);
  if (!Number.isInteger(id) || id <= 0) return fail('That is not an opportunity.');

  // The whole row, by id — the copy is made from it, so there is no second read
  // and no window in which the two could disagree.
  const { rows: src } = await risansiPool.query<Record<string, unknown>>(
    'SELECT * FROM opportunities WHERE id = $1', [id]);
  const row = src[0];
  if (!row) return fail('Opportunity not found.');

  const clientId = row.client_id == null ? null : Number(row.client_id);
  if (clientId == null) return fail('That opportunity has no client, so it cannot be copied.');

  const me = await getCurrentUser();
  if (!(await canViewClient(me, clientId))) {
    return fail('You do not have permission to copy this opportunity.');
  }

  const stage = String(row.stage ?? 'Prospect') as OppStage;
  const rank = STAGE_RANK[stage];
  if (rank != null && rank >= 4) {
    return fail(`A ${stage} deal cannot be copied — its ${stage === 'Won' ? 'purchase order' : 'outcome'} belongs to it alone. `
      + 'Raise a new opportunity, or copy one that is still open.');
  }

  // The client's code, so a quotation raised against another customer is
  // refused rather than attached.
  const { rows: cli } = await risansiPool.query<{ code: string | null; legal_name: string | null }>(
    'SELECT code, legal_name FROM clients WHERE id = $1 AND deleted_at IS NULL', [clientId]);
  if (!cli[0]) return fail('That opportunity\'s client is archived, so it cannot be copied.');

  // ── the quotation, where the stage demands one ──
  const wantsQuote = stageHasQuote(stage);
  const picked = (opts.portalQuotationId ?? '').trim();
  let quoteRef: string | null = null;
  let quoteDate: string | null = null;
  let productType: string | null = null;
  let offerInr: string | null = null;
  let portalVersion: number | null = null;
  let pulledItems: PortalQuoteItem[] | null = null;

  if (wantsQuote) {
    if (!picked) {
      return fail(`A copy at ${stage} needs its own quotation — the original's quote number belongs to the original. `
        + 'Pick one from the selection portal, or move the copy to Prospect instead.');
    }
    let q;
    try {
      q = await readPortalQuotation(picked);
    } catch (e) {
      console.error('duplicateOpportunity:', e instanceof Error ? e.message : e);
      return fail('The selection portal could not be reached, so the quotation could not be read. Try again.');
    }
    if (!q) return fail('That quotation is no longer in the selection portal.');
    const detail = detailFrom(q, cli[0].code);
    if (!detail.ok) return fail(detail.error);

    // The same quotation on two opportunities is what this feature exists to
    // stop, so the copy is refused rather than warned here — the picker already
    // showed the warning, and a second chance to think is cheap.
    const { rows: taken } = await risansiPool.query<{ id: number }>(
      'SELECT id FROM opportunities WHERE portal_quotation_id = $1::uuid AND id <> $2 LIMIT 1',
      [detail.data.id, id]);
    if (taken[0]) {
      return fail(`That quotation is already on opportunity #${taken[0].id}. Pick a different one.`);
    }

    quoteRef      = detail.data.number;
    quoteDate     = detail.data.quoteDate;
    productType   = detail.data.productType || null;
    offerInr      = detail.data.offerValueInr || null;
    portalVersion = detail.data.version;
    pulledItems   = detail.data.items;
  }

  // ── the copy ──
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(row)) {
    if (SKIP.has(k)) continue;
    cols.push(k);
    vals.push(v);
  }
  // The quotation's own figures outrank the copied ones. offer_value_inr and
  // value_cr are both derived from the total, and leaving one of them on the
  // original's number would put the board and the drawer at odds.
  const put = (col: string, value: unknown) => {
    const at = cols.indexOf(col);
    if (at >= 0) vals[at] = value; else { cols.push(col); vals.push(value); }
  };
  if (wantsQuote) {
    put('quote_ref', quoteRef);
    put('quote_date', quoteDate);
    put('portal_quotation_id', opts.portalQuotationId);
    put('portal_quote_version', portalVersion);
    put('portal_pulled_at', new Date());
    if (productType) put('product_type', productType);
    if (offerInr) {
      put('offer_value_inr', offerInr);
      put('value_cr', Number(offerInr) / 10_000_000);
    }
  }
  put('created_by', user.email ?? null);

  const client = await risansiPool.connect();
  let newId: number;
  try {
    await client.query('BEGIN');

    const holes = cols.map((_, i) => `$${i + 1}`);
    const { rows: made } = await client.query<{ id: number }>(
      `INSERT INTO opportunities (${cols.map(c => `"${c}"`).join(', ')})
       VALUES (${holes.join(', ')}) RETURNING id`, vals);
    newId = Number(made[0].id);

    // The lines. From the quotation when one was picked — its prices are the
    // ones the number refers to — and from the original otherwise.
    if (pulledItems?.length) {
      let n = 0;
      for (const it of pulledItems) {
        await client.query(
          `INSERT INTO opportunity_items
             (opportunity_id, sort_order, pump_model, pump_qty, pump_speed,
              geared_motor_detail, motor_price, gearbox_vbelt_price, offer_value_inr, detailed_specifications)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [newId, n++, it.pump_model || null, it.pump_qty === '' ? null : Number(it.pump_qty),
           it.pump_speed || null, it.geared_motor_detail || null,
           it.motor_price === '' ? null : it.motor_price,
           it.gearbox_vbelt_price === '' ? null : it.gearbox_vbelt_price,
           it.offer_value_inr === '' ? null : it.offer_value_inr,
           it.detailed_specifications || null]);
      }
    } else {
      await client.query(
        `INSERT INTO opportunity_items
           (opportunity_id, sort_order, pump_model, pump_qty, pump_speed,
            geared_motor_detail, motor_price, gearbox_vbelt_price, offer_value_inr, detailed_specifications)
         SELECT $1, sort_order, pump_model, pump_qty, pump_speed,
                geared_motor_detail, motor_price, gearbox_vbelt_price, offer_value_inr, detailed_specifications
           FROM opportunity_items WHERE opportunity_id = $2`, [newId, id]);
    }

    // The documents, but NOT when a different quotation was picked: the
    // original's PDF is the wrong offer, and a PDF whose number disagrees with
    // the field above it is worse than no PDF at all.
    if (!wantsQuote) {
      await client.query(
        `INSERT INTO opportunity_quotation_files
           (opportunity_id, file_name, mime, size, bytes, uploaded_by, uploaded_by_name)
         SELECT $1, file_name, mime, size, bytes, uploaded_by, uploaded_by_name
           FROM opportunity_quotation_files WHERE opportunity_id = $2`, [newId, id]);
    }

    // Born as a copy, and the log says so. from_stage NULL is how the pipeline
    // records a creation, so a reader can tell this row was never moved here.
    await client.query(
      `INSERT INTO opportunity_stage_log (opportunity_id, from_stage, to_stage, notes, changed_by)
       VALUES ($1, NULL, $2, $3, $4)`,
      [newId, stage, `Duplicated from #${id}`, user.email ?? null]);

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('duplicateOpportunity:', e instanceof Error ? e.message : e);
    return fail('The copy could not be made. Nothing was changed.');
  } finally {
    client.release();
  }

  await recordAudit({
    action: 'duplicate',
    entityType: 'opportunity',
    entityId: newId,
    entityLabel: `#${newId}`,
    summary: `Duplicated from #${id} at ${stage}`
      + (quoteRef ? ` against quotation ${quoteRef}` : '')
      + ` for ${cli[0].legal_name ?? 'the same client'}.`,
    metadata: {
      source_opportunity_id: id,
      stage,
      quote_ref: quoteRef,
      portal_quotation_id: wantsQuote ? opts.portalQuotationId : null,
      items_from: pulledItems?.length ? 'quotation' : 'source',
      documents_copied: !wantsQuote,
    },
  });

  revalidatePath('/risansi/pipeline');
  return { ok: true, data: { id: newId, stage, quoteRef } };
}
