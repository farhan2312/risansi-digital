/**
 * The selection portal's quotations, in the sales portal's words.
 *
 * Pure — no database, no `server-only`. The picker component renders these
 * types, so this file has to be importable from the client half.
 *
 * WHAT THE SELECTION PORTAL HOLDS
 *
 * One `quotation` row per (enquiry, drive group), carrying the pieces of the
 * number and two version counters, and a `quotation_version` row per saved
 * version on one of two tracks: `internal` (the working copy) and `client`
 * (what was frozen to go to the customer). The content lives in that row's
 * `snapshot` jsonb — the pump lines with their prices and the grand total.
 *
 * THE ENQUIRY HAS VERSIONS TOO, AND THEY REUSE THE NUMBER
 *
 * An enquiry is revised by making a new `projects` row — same `root_project_id`,
 * `version_no` up by one, `is_latest` true on the newest — and its quotations
 * carry the SAME serial and ERP serial as the version they replace. So the
 * printed quote number is not unique even inside the selection portal: 59
 * (year, product, ERP serial) groups have more than one row, one serial across
 * five. Every query here filters on `projects.is_latest`, which takes the
 * ambiguity to nil (measured) and leaves 259 quotations pickable. Without it
 * the dropdown would offer the same number two or three times with no way for
 * a reader to tell which was which, and some of those are revisions the client
 * was never shown.
 */

/** A quotation offered in the picker. */
export interface PortalQuotation {
  /** The selection portal's `quotation.id`. The durable link — see below. */
  id: string;
  /** `RIL/QT/<region>/<FY>/<product>/<ERP serial>`, per portalQuoteNumber. */
  number: string;
  /** The portal's own number, with the 6000-series serial. Shown as a subtitle. */
  portalNumber: string;
  quoteDate: string | null;
  productType: string;
  driveGroup: string;
  tsmName: string | null;
  clientCode: string | null;
  clientName: string | null;
  /** The selection portal's enquiry reference, `RIL/EN/26-27/2128`. */
  enquiryNo: string | null;
  /** The version being offered: the highest on the client track. */
  version: number;
  /** That version's grand total, in rupees. */
  total: number | null;
  /**
   * The opportunities already carrying this quotation, by id. Shown as a
   * warning rather than a block: 45 quote numbers are already shared across
   * more than one opportunity (one across six), so the sales portal cannot
   * claim one-quotation-one-opportunity as an invariant.
   */
  usedBy: number[];
}

/** A quotation that exists but cannot be picked, and why. */
export interface BlockedQuotation {
  id: string;
  number: string;
  quoteDate: string | null;
  enquiryNo: string | null;
  /** In the words the form shows, naming the step that is missing. */
  reason: string;
}

/** What a pick fills in. */
export interface PortalQuotationDetail {
  id: string;
  number: string;
  quoteDate: string | null;
  productType: string;
  version: number;
  /** The snapshot's grand total, in rupees, as a plain string for the form. */
  offerValueInr: string;
  items: PortalQuoteItem[];
}

/**
 * One pump line, in the shape components/risansi/QuoteLineItems.tsx holds —
 * every field a string, because they are form inputs.
 */
export interface PortalQuoteItem {
  pump_model: string;
  pump_qty: string;
  pump_speed: string;
  geared_motor_detail: string;
  motor_price: string;
  gearbox_vbelt_price: string;
  offer_value_inr: string;
  detailed_specifications: string;
}

/**
 * The quote number as the sales portal spells it.
 *
 * `RIL/QT/<region_code>/<fin_year>/<product_type>/<erp_serial>` — the ERP
 * serial, because all 2,345 quote numbers already in `opportunities.quote_ref`
 * use it rather than the portal's own 6000-series serial.
 *
 * TWO DELIBERATE DIFFERENCES FROM THE SELECTION PORTAL
 *
 * The portal's `erpQuotationNumber` (apps/select/src/lib/commercial.ts) prints
 * the year with a dash — `26-27`. Every sales row writes `2627`, so the year is
 * left exactly as `quotation.fin_year` stores it, which is already `2627`.
 *
 * The region is taken VERBATIM from the portal, and not translated into the
 * zone code the sales portal has historically used. 383 sales rows match a
 * portal quotation on year + product + ERP serial, and in 328 of them the
 * region segment disagrees: sales writes NI / WI / VA where the portal writes
 * the TSM's initials. It is not even consistent per person — Sudhir Vichare
 * appears as SV 38 times and then as VA, NI, AS, SI, WI and NI-HK, and `VA`
 * turns up under eight different TSMs, which reads as a stuck default rather
 * than anybody's initials. There is no mapping to write that would be right;
 * the portal's region is what is printed on the customer's document and goes
 * into ERP, so that is the one to copy.
 *
 * `region_code` falls back to `tsm_initials`, which is what the portal's own
 * formatter does.
 */
export function portalQuoteNumber(q: {
  regionCode: string | null;
  tsmInitials?: string | null;
  finYear: string;
  productType: string;
  serial: string | number | null;
  /** The portal appends the drive group when the enquiry spans more than one. */
  driveGroup?: string | null;
  mixed?: boolean;
}): string {
  const parts: (string | number)[] = [
    'RIL', 'QT',
    q.regionCode || q.tsmInitials || '—',
    q.finYear,
    q.productType,
    q.serial ?? '····',
  ];
  if (q.mixed && q.driveGroup) parts.push(q.driveGroup);
  return parts.join('/');
}

/** A number as a plain string for a form field; null and 0-less values give ''. */
const num = (v: unknown): string => {
  if (v == null || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : '';
};

const text = (v: unknown): string => (v == null ? '' : String(v).trim());

/**
 * One `quotation_version.snapshot` tag, as the selection portal writes it.
 *
 * Only the fields this portal reads are named. `unit` is the per-pump price and
 * `sub` the line total; both are already in rupees.
 */
interface SnapshotTag {
  model?: unknown;
  tagName?: unknown;
  quantity?: unknown;
  unit?: unknown;
  sub?: unknown;
  productCode?: unknown;
  tech?: {
    liquid?: unknown;
    pumpType?: unknown;
    pumpSpeed?: unknown;
    motorKw?: unknown;
  } | null;
  prices?: {
    motorPrice?: unknown;
    gearboxPrice?: unknown;
  } | null;
}

export interface QuotationSnapshot {
  tags?: SnapshotTag[] | null;
  grandTotal?: unknown;
}

/**
 * The snapshot's pump lines as quoted line items.
 *
 * One tag is one line. The specification column gets what the technical sheet
 * says about the duty — liquid, pump type — plus the tag's own name, because
 * that is how a reader tells two lines of the same model apart.
 */
export function itemsFromSnapshot(snapshot: QuotationSnapshot | null | undefined): PortalQuoteItem[] {
  const tags = Array.isArray(snapshot?.tags) ? snapshot!.tags! : [];
  return tags.map(t => {
    const tech = t.tech ?? {};
    const spec = [text(t.tagName), text(tech.liquid), text(tech.pumpType)].filter(Boolean);
    return {
      pump_model:              text(t.model),
      pump_qty:                num(t.quantity),
      pump_speed:              text(tech.pumpSpeed),
      geared_motor_detail:     text(tech.motorKw),
      motor_price:             num(t.prices?.motorPrice),
      gearbox_vbelt_price:     num(t.prices?.gearboxPrice),
      offer_value_inr:         num(t.sub),
      detailed_specifications: spec.join(' · '),
    };
  });
}

/** The snapshot's grand total, in rupees, as the form holds it. */
export const totalFromSnapshot = (snapshot: QuotationSnapshot | null | undefined): string =>
  num(snapshot?.grandTotal);

/**
 * Why a quotation cannot be picked, in the words the form shows.
 *
 * The gate is three steps deep in the selection portal, and a rep who cannot
 * find their quotation needs to be told WHICH step is missing — otherwise the
 * only signal is an absence, and the next move is a phone call. Ordered from
 * the furthest-back step, so the message names the first thing to do.
 */
export function blockReason(row: {
  hasClientVersion: boolean;
  releasedToOperationAt: string | null;
  erpSerial: string | null;
}): string | null {
  if (!row.hasClientVersion) {
    return 'Not saved as a client version yet — open it in the selection portal and Save Version.';
  }
  if (!row.releasedToOperationAt) {
    return 'Saved, but not released to operation yet — have it reviewed and released in the selection portal.';
  }
  if (!row.erpSerial) {
    return 'Released, but it has no ERP serial yet — add the ERP serial in the selection portal.';
  }
  return null;
}
