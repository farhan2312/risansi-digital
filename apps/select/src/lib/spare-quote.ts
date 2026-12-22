// A spare order's quotation (user, 2026-11-04). A spare has no tags or technical
// step: on the Commercial page it has pump models (code built or picked), and per
// model the parts quoted with quantity, unit price and (ticked) reference PO. Stored
// whole on projects.spare_quote, so a new version copies it. Client-safe.
import { normalizeDocLayout, type DocLayout } from "./doc-layout";
import { type CommercialPrices, type QuoteFx, type QuotationSnapshot } from "./commercial";
import type { SparePumpKind } from "./spare-parts";
import { PACKING_TERM, SPARE_TERMS, SPARE_TERM_IDS, type SpareTerm, type TermsMarket } from "./spare-terms";

export type SpareLine = {
  partNo: string;
  partName: string;
  /** The part's reference PO (with the Reference PO tick; user, 2026-11-11 - was one
   *  for the whole quote). "" when none. */
  poNo: string;
  /** YYYY-MM-DD, or "". */
  poDate: string;
  /** With the tick: the same PO No. / date as the part above it (parts in order,
   *  model by model; never the first part). poNo / poDate are copies of the part
   *  above, and the documents print the run as one merged cell (user, 2026-11-17). */
  poSame: boolean;
  qty: number | null;
  unitPrice: number | null;
  /** Unit price typed as NA (user, 2026-11-21): the amount is NA too and stays out of
   *  the totals. unitPrice is then null. */
  priceNa?: boolean;
};

/** A unit price typed as NA (NA, N/A, na...). */
export const isNaPrice = (s: string) => /^\s*n\s*\/?\s*a\s*$/i.test(s);

export type SpareModel = {
  id: string;
  /** Picked from the product code list, or typed as it is. */
  productCode: string;
  /** Which parts list this model picks from (OTHER: none, parts typed by hand). */
  pumpKind: SparePumpKind;
  lines: SpareLine[];
};

export type SpareQuote = {
  /** Ticked: each part has its reference PO No. / date, printed per row. Unticked: none. */
  hasPo: boolean;
  /** % off the total of all parts; null = none. */
  discountPct: number | null;
  /** Exportworthy Packing Charges @5% ticked (user, 2026-12-04): 5% of the total after the
   *  discount, added to the Grand Total. */
  packing?: true;
  /** Printed under the totals. */
  note: string;
  /** Which terms and conditions the document uses (lib/spare-terms.ts). */
  termsMarket: TermsMarket;
  /** The terms unticked; all the others print. */
  termsOff: string[];
  models: SpareModel[];
  /** "USD": the prices are typed in USD and quoted as they are, nothing converted (user,
   *  2026-11-25); the Quote in USD conversion doesn't apply. Absent: INR. */
  priceCurrency?: "USD";
};

/** Edits typed on the document, row by row; a value left out follows the quote.
 *  Document only: the saved quote and its prices don't change. */
export type SpareDocEdits = {
  client?: string;
  enquiry?: string;
  quotation?: string;
  subject?: string;
  greeting?: string;
  opening?: string;
  /** Before 2026-11-11: one PO text for every row (now per row, lines[key].po). Unused. */
  po?: string;
  discount?: string;
  note?: string;
  /** Model id -> the text printed for the model. */
  models?: Record<string, string>;
  /** Line key (spareDocLineKey) -> its cells. */
  lines?: Record<string, { partNo?: string; name?: string; po?: string; qty?: string; unit?: string }>;
  /** Line keys left off the document. */
  removed?: string[];
  /** Rows added on the document (user, 2026-11-20): model id -> its extra rows, printed
   *  after its parts. Document only, like every edit here. */
  added?: Record<string, SpareDocAddedRow[]>;
  /** Rows added after the Grand Total (user, 2026-11-21): a label and its value, as typed
   *  (Freight, GST...). Text only: the Grand Total doesn't change. */
  after?: SpareDocAfterRow[];
  /** Term id -> its wording on the document. */
  terms?: Record<string, string>;
  /** Terms added by hand on the Terms card (user, 2026-12-04), per market: id and wording.
   *  Always printed (no tick); deleting one takes it off. */
  termsAdded?: Partial<Record<TermsMarket, SpareTerm[]>>;
  /** The terms in the order they were dragged to, per market: standard and added ids.
   *  A term not in it (a new standard one) follows the ordered ones. */
  termsOrder?: Partial<Record<TermsMarket, string[]>>;
  /** Column widths and alignment, header split, text size (user, 2026-12-22; lib/doc-layout). */
  layout?: DocLayout;
};

/** A market's terms in their order on the document: the standard ones and those added
 *  by hand, as dragged. With the packing charges ticked (quote.packing), the Exportworthy
 *  Packing Charges term too, unless a ticked term says so already. */
export function orderedSpareTerms(
  market: TermsMarket,
  edits: SpareDocEdits,
  quote?: { packing?: boolean; termsOff: string[] },
): (SpareTerm & { added?: true })[] {
  const all: (SpareTerm & { added?: true })[] = [...SPARE_TERMS[market], ...(edits.termsAdded?.[market] ?? []).map((t) => ({ ...t, added: true as const }))];
  // Where the packing term goes unless dragged: after the market's Packing Charges term.
  const packingAt = all.findIndex((t) => /packing charges/i.test(t.text));
  if (quote?.packing) {
    const off = new Set(quote.termsOff);
    const said = all.some((t) => !off.has(t.id) && /exportworthy\s*packing/i.test(edits.terms?.[t.id] ?? t.text));
    if (!said) all.splice(packingAt < 0 ? all.length : packingAt + 1, 0, PACKING_TERM);
  }
  const order = edits.termsOrder?.[market];
  if (!order?.length) return all;
  const at = new Map(order.map((id, i) => [id, i]));
  const rank = (t: SpareTerm, i: number): number => {
    const r = at.get(t.id);
    if (r !== undefined) return r;
    // Not dragged: the packing term follows the Packing Charges term; anything else goes last.
    if (t.id === PACKING_TERM.id && packingAt >= 0) return (at.get(all[packingAt].id) ?? order.length + packingAt) + 0.5;
    return order.length + i;
  };
  return all.map((t, i) => ({ t, r: rank(t, i) })).sort((a, b) => a.r - b.r).map((x) => x.t);
}

export const spareDocLineKey = (modelId: string, l: { partNo: string; partName: string }) => `${modelId}|${l.partNo}|${l.partName}`;

/** A row added on the document: its cells as typed. */
export type SpareDocAddedRow = { id: string; partNo: string; name: string; po: string; qty: string; unit: string };
/** An added row's line key: this prefix and its id. */
export const SPARE_ADDED_KEY = "added:";
/** A row after the Grand Total: its label and value, as typed. */
export type SpareDocAfterRow = { id: string; label: string; value: string };

export function normalizeSpareDocEdits(raw: unknown): SpareDocEdits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const out: SpareDocEdits = {};
  for (const k of ["client", "enquiry", "quotation", "po", "discount"] as const) {
    const v = str(r[k], 300);
    if (v !== undefined) out[k] = v;
  }
  for (const k of ["subject", "greeting", "opening", "note"] as const) {
    const v = str(r[k], 2000);
    if (v !== undefined) out[k] = v;
  }
  if (r.models && typeof r.models === "object") {
    const models: Record<string, string> = {};
    for (const [id, v] of Object.entries(r.models as Record<string, unknown>).slice(0, 100)) {
      const s = str(v, 200);
      if (s !== undefined) models[id.slice(0, 60)] = s;
    }
    if (Object.keys(models).length) out.models = models;
  }
  if (r.lines && typeof r.lines === "object") {
    const lines: NonNullable<SpareDocEdits["lines"]> = {};
    for (const [key, v] of Object.entries(r.lines as Record<string, unknown>).slice(0, 2000)) {
      const c = (v ?? {}) as Record<string, unknown>;
      const cell: { partNo?: string; name?: string; po?: string; qty?: string; unit?: string } = {};
      for (const f of ["partNo", "name", "po", "qty", "unit"] as const) {
        const s = str(c[f], 200);
        if (s !== undefined) cell[f] = s;
      }
      if (Object.keys(cell).length) lines[key.slice(0, 320)] = cell;
    }
    if (Object.keys(lines).length) out.lines = lines;
  }
  if (r.added && typeof r.added === "object") {
    const added: Record<string, SpareDocAddedRow[]> = {};
    for (const [modelId, rows] of Object.entries(r.added as Record<string, unknown>).slice(0, 100)) {
      if (!Array.isArray(rows)) continue;
      const kept = rows.slice(0, 200).flatMap((row): SpareDocAddedRow[] => {
        const c = (row ?? {}) as Record<string, unknown>;
        const id = str(c.id, 60);
        if (!id) return [];
        return [{ id, partNo: str(c.partNo, 200) ?? "", name: str(c.name, 200) ?? "", po: str(c.po, 200) ?? "", qty: str(c.qty, 200) ?? "", unit: str(c.unit, 200) ?? "" }];
      });
      if (kept.length) added[modelId.slice(0, 60)] = kept;
    }
    if (Object.keys(added).length) out.added = added;
  }
  if (Array.isArray(r.after)) {
    const after = r.after.slice(0, 50).flatMap((row): SpareDocAfterRow[] => {
      const c = (row ?? {}) as Record<string, unknown>;
      const id = str(c.id, 60);
      return id ? [{ id, label: str(c.label, 300) ?? "", value: str(c.value, 300) ?? "" }] : [];
    });
    if (after.length) out.after = after;
  }
  if (Array.isArray(r.removed)) {
    const removed = r.removed.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 320)).slice(0, 2000);
    if (removed.length) out.removed = removed;
  }
  const addedIds = new Set<string>();
  if (r.termsAdded && typeof r.termsAdded === "object") {
    const termsAdded: NonNullable<SpareDocEdits["termsAdded"]> = {};
    for (const market of ["domestic", "export"] as const) {
      const rows = (r.termsAdded as Record<string, unknown>)[market];
      if (!Array.isArray(rows)) continue;
      const kept = rows.slice(0, 50).flatMap((row): SpareTerm[] => {
        const c = (row ?? {}) as Record<string, unknown>;
        const id = str(c.id, 60);
        if (!id || SPARE_TERM_IDS.has(id) || addedIds.has(id)) return [];
        addedIds.add(id);
        return [{ id, text: str(c.text, 6000) ?? "" }];
      });
      if (kept.length) termsAdded[market] = kept;
    }
    if (Object.keys(termsAdded).length) out.termsAdded = termsAdded;
  }
  if (r.termsOrder && typeof r.termsOrder === "object") {
    const termsOrder: NonNullable<SpareDocEdits["termsOrder"]> = {};
    for (const market of ["domestic", "export"] as const) {
      const ids = (r.termsOrder as Record<string, unknown>)[market];
      if (!Array.isArray(ids)) continue;
      const kept = [...new Set(ids.filter((x): x is string => typeof x === "string" && (SPARE_TERM_IDS.has(x) || addedIds.has(x))))].slice(0, 100);
      if (kept.length) termsOrder[market] = kept;
    }
    if (Object.keys(termsOrder).length) out.termsOrder = termsOrder;
  }
  if (r.terms && typeof r.terms === "object") {
    const terms: Record<string, string> = {};
    for (const [id, v] of Object.entries(r.terms as Record<string, unknown>)) {
      const s = str(v, 6000);
      if (s !== undefined && (SPARE_TERM_IDS.has(id) || addedIds.has(id))) terms[id] = s;
    }
    if (Object.keys(terms).length) out.terms = terms;
  }
  const layout = normalizeDocLayout(r.layout);
  if (layout) out.layout = layout;
  return out;
}

export const EMPTY_SPARE_QUOTE: SpareQuote = { hasPo: false, discountPct: null, note: "", termsMarket: "domestic", termsOff: [], models: [] };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const amountOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Always read and save through this: keeps only what the quote should hold.
 *  defaultMarket: for a quote that hasn't chosen its terms yet. */
export function normalizeSpareQuote(raw: unknown, defaultMarket: TermsMarket = "domestic"): SpareQuote {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const models = Array.isArray(r.models) ? r.models : [];
  const ymd = (v: unknown) => {
    const s = text(v, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
  };
  // Quotes from before the tick: ticked when they have a PO. Quotes from before the
  // PO went per part: the quote's one PO goes on every part.
  const hasPo = r.hasPo === undefined ? Boolean(text(r.poNo, 120)) : r.hasPo === true;
  const oldPoNo = text(r.poNo, 120);
  const oldPoDate = ymd(r.poDate);
  const discountPct = amountOrNull(r.discountPct);
  const termsOff = Array.isArray(r.termsOff) ? r.termsOff.filter((x): x is string => typeof x === "string" && SPARE_TERM_IDS.has(x)) : [];
  return {
    hasPo,
    discountPct: discountPct !== null && discountPct <= 100 ? discountPct : null,
    ...(r.packing === true ? { packing: true as const } : {}),
    note: text(r.note, 2000),
    termsMarket: r.termsMarket === "domestic" || r.termsMarket === "export" ? r.termsMarket : defaultMarket,
    termsOff: [...new Set(termsOff)].sort(),
    ...(r.priceCurrency === "USD" ? { priceCurrency: "USD" as const } : {}),
    models: shareSamePo(models.slice(0, 100).map((m, i) => {
      const x = (m ?? {}) as Record<string, unknown>;
      const lines = Array.isArray(x.lines) ? x.lines : [];
      return {
        id: text(x.id, 60) || `model-${i}`,
        productCode: text(x.productCode, 100),
        pumpKind: x.pumpKind === "MMP" || x.pumpKind === "OTHER" ? x.pumpKind : ("PCP" as const),
        lines: lines.slice(0, 200).map((l) => {
          const y = (l ?? {}) as Record<string, unknown>;
          return {
            partNo: text(y.partNo, 40),
            partName: text(y.partName, 200),
            poNo: !hasPo ? "" : y.poNo === undefined ? oldPoNo : text(y.poNo, 120),
            poDate: !hasPo ? "" : y.poDate === undefined ? oldPoDate : ymd(y.poDate),
            poSame: hasPo && y.poSame === true,
            qty: amountOrNull(y.qty),
            unitPrice: y.priceNa === true ? null : amountOrNull(y.unitPrice),
            ...(y.priceNa === true ? { priceNa: true } : {}),
          };
        }),
      };
    })),
  };
}

/** A "same as above" part takes the PO of the part above it, across models in
 *  order (the parts keep their order). The very first part can't be one. */
export function shareSamePo<M extends { lines: SpareLine[] }>(models: M[]): M[] {
  let above: SpareLine | null = null;
  return models.map((m) => ({
    ...m,
    lines: m.lines.map((l) => {
      const prev: SpareLine | null = above;
      const out: SpareLine = l.poSame && prev ? { ...l, poNo: prev.poNo, poDate: prev.poDate } : l.poSame ? { ...l, poSame: false } : l;
      above = out;
      return out;
    }),
  }));
}

export const lineAmount = (l: Pick<SpareLine, "qty" | "unitPrice">): number => (l.qty ?? 0) * (l.unitPrice ?? 0);
export const modelTotal = (m: SpareModel): number => m.lines.reduce((s, l) => s + lineAmount(l), 0);
/** The parts added up, before the discount. */
export const quoteSubtotal = (q: SpareQuote): number => q.models.reduce((s, m) => s + modelTotal(m), 0);
export const quoteDiscount = (q: SpareQuote): number => (quoteSubtotal(q) * (q.discountPct ?? 0)) / 100;
/** Exportworthy Packing Charges, when ticked: this % of the total after the discount. */
export const SPARE_PACKING_PCT = 5;
export const SPARE_PACKING_LABEL = `Exportworthy Packing Charges @${SPARE_PACKING_PCT}%`;
export const packingOn = (afterDiscount: number, ticked: boolean | undefined): number => (ticked ? (afterDiscount * SPARE_PACKING_PCT) / 100 : 0);
export const quotePacking = (q: SpareQuote): number => packingOn(quoteSubtotal(q) - quoteDiscount(q), q.packing);
/** The grand total: after the discount, with the packing charges when ticked. */
export const quoteTotal = (q: SpareQuote): number => quoteSubtotal(q) - quoteDiscount(q) + quotePacking(q);

/** What stops the quote going to the client, or null. */
export function spareQuoteProblem(q: SpareQuote): string | null {
  const parts = q.models.flatMap((m) => m.lines);
  if (q.hasPo && parts.some((l) => Boolean(l.poNo) !== Boolean(l.poDate))) return "Enter both the reference PO No. and date of a part, or neither.";
  if (parts.length === 0) return "Add a model and its parts first.";
  if (q.models.some((m) => m.lines.length === 0)) return "Every model needs at least one part.";
  if (parts.some((l) => !l.qty || (l.unitPrice === null && !l.priceNa))) return "Enter the quantity and unit price (or NA) of every part.";
  return null;
}

const NO_PRICES: CommercialPrices = {
  paPrice: null,
  motorPrice: null,
  gearboxPrice: null,
  vfdPrice: null,
  mechSealPrice: null,
  strainerPrice: null,
  prvPrice: null,
  drpPrice: null,
  vfdModel: null,
  drpModel: null,
  others: [],
  remarks: "",
};

/** The quote as a quotation version's frozen copy: one row per part, so version
 *  lists and Client Quoted Prices read it like any other quotation. */
export function spareSnapshot(q: SpareQuote, edits?: SpareDocEdits, fx?: QuoteFx): QuotationSnapshot {
  const tags = q.models.flatMap((m) =>
    m.lines.map((l) => ({
      tagName: [l.partNo, l.partName].filter(Boolean).join(" · "),
      productCode: m.productCode || null,
      model: m.productCode || null,
      quantity: l.qty,
      prices: { ...NO_PRICES, paPrice: l.unitPrice },
      unit: l.unitPrice ?? 0,
      sub: lineAmount(l),
    })),
  );
  // Priced in USD: the amounts are USD already, so no conversion rate goes with them.
  const money = q.priceCurrency === "USD" ? { currency: "USD" as const } : fx ? { fx } : {};
  return { tags, grandTotal: quoteTotal(q), spare: { quote: q, edits: edits ?? {} }, ...money };
}
