import 'server-only';
import { selectPool } from '@/lib/db-select';
import {
  portalQuoteNumber, itemsFromSnapshot, totalFromSnapshot, blockReason,
  type PortalQuotationDetail, type QuotationSnapshot,
} from '@/lib/risansi-portal-quotation';

/**
 * Reading one quotation out of the selection portal.
 *
 * Split out of the action so the move form and the duplicate share ONE gate.
 * Two copies of "is this quotation pickable" would drift, and the half that
 * drifted would be the one that writes — a duplicate attaching a quotation the
 * picker would have refused.
 *
 * No session check here: the callers each do their own, against the client the
 * quotation has to belong to. This function only answers what the portal says.
 */

/** The columns both callers read. */
export interface PortalQuotationRow {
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
  is_latest: boolean;
  client_version: number | null;
  total: string | null;
  mixed: boolean;
  snapshot: QuotationSnapshot | null;
}

/**
 * The quotation's number in both spellings.
 *
 * `mixed` comes from the enquiry having more than one drive group, which is
 * when the selection portal appends the group to the number — matched here so
 * the string this portal stores is the string printed on the document.
 */
export function numbersOf(r: Pick<PortalQuotationRow,
  'region_code' | 'tsm_initials' | 'fin_year' | 'product_type' | 'serial' | 'erp_serial' | 'drive_group' | 'mixed'>) {
  const base = {
    regionCode: r.region_code, tsmInitials: r.tsm_initials, finYear: r.fin_year,
    productType: r.product_type, driveGroup: r.drive_group, mixed: r.mixed,
  };
  return {
    number:       portalQuoteNumber({ ...base, serial: r.erp_serial }),
    portalNumber: portalQuoteNumber({ ...base, serial: r.serial }),
  };
}

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * One quotation, with the latest version on its client track.
 *
 * The portal overwrites rather than appends when a version is saved again, so
 * the highest version number is always the live one; `created_at` only breaks a
 * tie that should not exist.
 */
export async function readPortalQuotation(quotationId: string): Promise<PortalQuotationRow | null> {
  if (!UUID.test(quotationId)) return null;
  const { rows } = await selectPool().query<PortalQuotationRow>(`
    SELECT q.id::text                                AS id,
           q.region_code, q.tsm_initials, q.tsm_name,
           q.fin_year, q.product_type, q.serial, q.erp_serial, q.drive_group,
           q.client_code, q.client_name,
           q.quote_date::text                        AS quote_date,
           p.released_to_operation_at::text          AS released_to_operation_at,
           p.project_code,
           p.is_latest                               AS is_latest,
           cv.version                                AS client_version,
           cv.snapshot->>'grandTotal'                AS total,
           cv.snapshot                               AS snapshot,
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
     WHERE q.id = $1::uuid`, [quotationId]);
  return rows[0] ?? null;
}

/**
 * The quotation as the form's fields, or the reason it cannot be used.
 *
 * Checked on the write path even though the list already filtered: a quotation
 * loses its release the moment a new version is saved, so the two can disagree
 * across the seconds a rep spends choosing. `expectClientCode` refuses one
 * raised against a different customer, which the reader may well be able to see.
 */
export function detailFrom(
  row: PortalQuotationRow,
  expectClientCode?: string | null,
): { ok: true; data: PortalQuotationDetail } | { ok: false; error: string } {
  if (!row.is_latest) {
    return { ok: false, error: 'That is an older version of the enquiry. Pick the current one — it carries the same quotation number.' };
  }
  const why = blockReason({
    hasClientVersion:      row.client_version != null,
    releasedToOperationAt: row.released_to_operation_at,
    erpSerial:             row.erp_serial,
  });
  if (why) return { ok: false, error: why };

  if (expectClientCode && String(row.client_code ?? '').toUpperCase() !== String(expectClientCode).toUpperCase()) {
    return { ok: false, error: `That quotation belongs to ${row.client_name ?? row.client_code ?? 'another client'}.` };
  }

  return {
    ok: true,
    data: {
      id:            row.id,
      number:        numbersOf(row).number,
      quoteDate:     row.quote_date,
      productType:   row.product_type,
      version:       Number(row.client_version ?? 0),
      offerValueInr: totalFromSnapshot(row.snapshot),
      items:         itemsFromSnapshot(row.snapshot),
    },
  };
}
