// The spare quotation document, in the format of the user's sample (2026-11-04):
// letterhead, client / enquiry / quotation rows (no Sub / Dear Sir lines since
// 2026-11-11; a narrower enquiry cell), then Sl. No., Description, Model,
// Reference PO, Part No., Qty/Unit, Unit Cost, Amount, then the ticked terms and
// conditions (lib/spare-terms.ts). Every row can be edited for
// the document (SpareDocEdits); the saved quote is not changed. Client-safe.
import { downloadXlsx, type XlsxCell } from "./xlsx";
import { columnPcts, headerSpanFor, type DocAlign } from "./doc-layout";
import { BAND, ROW_LABEL, sheetHeaderRows } from "./tech-doc-excel";
import { dotDate, esc, sheetFileStem, sheetHtml, type TechDocHeader } from "./tech-doc";
import { SPARE_ADDED_KEY, SPARE_PACKING_LABEL, isNaPrice, orderedSpareTerms, packingOn, spareDocLineKey, type SpareDocEdits, type SpareQuote } from "./spare-quote";
import type { QuoteFx } from "./commercial";
import { SPARE_TERM_IDS, SPARE_WARRANTY, SPARE_WARRANTY_HEADING, WARRANTY_TERM, type SpareTerm } from "./spare-terms";

export type SpareQuoteSheet = {
  /** Quoted in USD at this rate (user, 2026-11-12): Unit Cost / Amount / totals print in
   *  USD (prices are entered in INR). Absent = INR. */
  fx?: QuoteFx;
  projectCode: string;
  /** The automatic header lines; edits apply over them. */
  header: TechDocHeader;
  quote: SpareQuote;
  edits: SpareDocEdits;
};

export const SPARE_DOC_SUBJECT = "Sub:- Supply of Risansi make pump spare parts.";
export const SPARE_DOC_GREETING = "Dear Sir,";
export const SPARE_DOC_OPENING = "We thankfully acknowledge having received your above enquiry and herewith submit our lowest possible quotation as follows:";
const TITLE = "Quotation for Spares";
const PO_HEADING = "Reference PO No. / Date";
const PART_NO_HEADING = "Part No.";
const HEADINGS = ["Sl. No.", "Description", "Model", PO_HEADING, PART_NO_HEADING, "Qty/Unit", "Unit Cost (INR)", "Amount (INR)"];
/** Each column's share of the printed width (%) and its Excel width, in HEADINGS order.
 *  A column left off (no PO tick; no part with a part no.) gives its share to
 *  Description and Model, half each. */
const COLUMN_PCT = [5, 23, 20, 14, 8, 8, 11, 11];
const COLUMN_XLSX = [8, 30, 34, 22, 10, 10, 14, 14];
/** The columns' keys for the layout set by hand (lib/doc-layout), in HEADINGS order, and
 *  their automatic alignment. */
export const SPARE_COLUMNS: { key: string; label: string; align: DocAlign }[] = [
  { key: "sl", label: "Sl. No.", align: "center" },
  { key: "desc", label: "Description", align: "left" },
  { key: "model", label: "Model", align: "center" },
  { key: "po", label: "Reference PO", align: "center" },
  { key: "part", label: "Part No.", align: "center" },
  { key: "qty", label: "Qty/Unit", align: "center" },
  { key: "unit", label: "Unit Cost", align: "right" },
  { key: "amount", label: "Amount", align: "right" },
];
/** The columns a sheet prints (no PO tick: no PO; no part no.: no Part No.). */
export const spareColumnsShown = (showPo: boolean, showPartNo: boolean) =>
  SPARE_COLUMNS.filter((c) => (c.key === "po" ? showPo : c.key === "part" ? showPartNo : true));
function columnWidths(showPo: boolean, showPartNo: boolean, edits: SpareDocEdits): { pct: number[]; xlsx: number[] } {
  const keep = HEADINGS.map((h) => (h === PO_HEADING ? showPo : h === PART_NO_HEADING ? showPartNo : true));
  const fit = (all: number[]) => {
    const freed = all.reduce((s, w, i) => s + (keep[i] ? 0 : w), 0);
    return all.map((w, i) => (i === 1 || i === 2 ? w + freed / 2 : w)).filter((_, i) => keep[i]);
  };
  const auto = { pct: fit(COLUMN_PCT), xlsx: fit(COLUMN_XLSX) };
  // Widths set by hand (user, 2026-12-22): shares of the same total.
  if (!edits.layout?.cols || !Object.values(edits.layout.cols).some((c) => c.pct !== undefined)) return auto;
  const keys = spareColumnsShown(showPo, showPartNo).map((c) => c.key);
  const pct = columnPcts(keys, auto.pct, edits.layout);
  const total = auto.xlsx.reduce((s, w) => s + w, 0);
  return { pct, xlsx: pct.map((p) => Math.max(4, Math.round((p * total) / 100))) };
}
const TERMS_HEADING = "TERMS AND CONDITIONS";
/** The Enquiry No. & Date cell: Sl. No. + Description + Model with the PO column
 *  (about half), Sl. No. + Description without (about a third). */
const enquirySpan = (showPo: boolean) => (showPo ? 3 : 2);

const money = (n: number | null) => (n === null ? "-" : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const toNumber = (s: string): number | null => {
  const n = Number(s.trim());
  return s.trim() !== "" && Number.isFinite(n) ? n : null;
};

/** "10" or "" as the document's discount box shows it. */
export const spareDiscountAuto = (q: SpareQuote) => (q.discountPct === null ? "" : String(q.discountPct));

/** A part's reference PO as printed: "2025-26/106, Date 04.11.2026". */
export const sparePoAuto = (l: { poNo: string; poDate: string }) => [l.poNo, l.poDate ? `Date ${dotDate(l.poDate)}` : ""].filter(Boolean).join(", ");

/** poSame: the part shares the PO of the part above it (SpareLine.poSame). added: a row
 *  added on the document (SpareDocEdits.added), not a part of the quote. na: the unit
 *  cost is NA - Unit Cost and Amount print NA, and it stays out of the totals. */
export type SpareDocLine = { key: string; partNo: string; name: string; po: string; poSame: boolean; qty: string; unit: string; amount: number | null; removed: boolean; added?: boolean; na?: boolean };
export type SpareDocModel = { id: string; auto: string; model: string; lines: SpareDocLine[] };

/** The document's rows with the edits applied; removed lines are kept, flagged. */
export function spareDocModels(quote: SpareQuote, edits: SpareDocEdits): SpareDocModel[] {
  const removed = new Set(edits.removed ?? []);
  return quote.models.map((m) => ({
    id: m.id,
    auto: m.productCode,
    model: edits.models?.[m.id] ?? m.productCode,
    lines: m.lines.map((l): SpareDocLine => {
      const key = spareDocLineKey(m.id, l);
      const e = edits.lines?.[key] ?? {};
      const qty = e.qty ?? (l.qty === null ? "" : String(l.qty));
      const unit = e.unit ?? (l.priceNa ? "NA" : l.unitPrice === null ? "" : String(l.unitPrice));
      const q = toNumber(qty);
      const u = toNumber(unit);
      const na = isNaPrice(unit);
      return { key, partNo: e.partNo ?? l.partNo, name: e.name ?? l.partName, po: e.po ?? sparePoAuto(l), poSame: quote.hasPo && l.poSame, qty, unit, amount: na || q === null || u === null ? null : q * u, removed: removed.has(key), ...(na ? { na } : {}) };
    }).concat(
      // Rows added on the document, after the model's parts.
      (edits.added?.[m.id] ?? []).map((r): SpareDocLine => {
        const q = toNumber(r.qty);
        const u = toNumber(r.unit);
        const na = isNaPrice(r.unit);
        return { key: `${SPARE_ADDED_KEY}${r.id}`, partNo: r.partNo, name: r.name, po: r.po, poSame: false, qty: r.qty, unit: r.unit, amount: na || q === null || u === null ? null : q * u, removed: false, added: true, ...(na ? { na } : {}) };
      }),
    ),
  }));
}

/** The keys of the rows whose PO cell merges into the row above: a "same as
 *  above" part with a printed part above it (removed rows left out, across
 *  models in order). The merged cell prints the first row's PO. */
export function spareMergedPoKeys(models: SpareDocModel[]): Set<string> {
  const merged = new Set<string>();
  let above = false;
  for (const m of models)
    for (const l of m.lines) {
      if (l.removed) continue;
      if (l.poSame && above) merged.add(l.key);
      above = true;
    }
  return merged;
}

/** Per printed row in order: how many rows its PO cell spans (0 = merged into
 *  the row above). */
function poSpans(models: { lines: SpareDocLine[] }[], merged: Set<string>): number[] {
  const keys = models.flatMap((m) => m.lines.map((l) => l.key));
  const spans = keys.map(() => 1);
  let lead = 0;
  keys.forEach((k, i) => {
    if (i > 0 && merged.has(k)) {
      spans[i] = 0;
      spans[lead] += 1;
    } else lead = i;
  });
  return spans;
}

export type SpareDocTerm = { id: string; auto: string; text: string };

/** The ticked terms with the edits applied. */
export function spareDocTerms(quote: SpareQuote, edits: SpareDocEdits): { terms: SpareDocTerm[]; warranty: SpareDocTerm[] } {
  const off = new Set(quote.termsOff);
  const ticked = (list: SpareTerm[]) => list.filter((t) => !off.has(t.id)).map((t) => ({ id: t.id, auto: t.text, text: edits.terms?.[t.id] ?? t.text }));
  return {
    // In their dragged order, with the terms added by hand (an added one left empty is left off).
    terms: ticked(orderedSpareTerms(quote.termsMarket, edits, quote)).filter((t) => SPARE_TERM_IDS.has(t.id) || t.text.trim() !== ""),
    warranty: off.has(WARRANTY_TERM[quote.termsMarket]) ? [] : ticked(SPARE_WARRANTY),
  };
}

/** What gets printed: removed lines and empty models left off. */
function printed(sheet: SpareQuoteSheet) {
  // Quoted in USD: every amount divided by the rate, two decimals. Priced in USD
  // (quote.priceCurrency): the amounts are USD as typed, not converted.
  const usdTyped = sheet.quote.priceCurrency === "USD";
  const fx = usdTyped ? undefined : sheet.fx;
  const usd = usdTyped || Boolean(fx);
  const conv = (n: number | null) => (n === null ? null : fx ? n / fx.rate : n);
  const usdFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (n: number | null) => (n === null ? "-" : usd ? usdFmt.format(n) : money(n));
  const all = spareDocModels(sheet.quote, sheet.edits);
  const models = all
    .map((m) => ({
      ...m,
      lines: m.lines.filter((l) => !l.removed).map((l) => ({ ...l, unitNum: conv(toNumber(l.unit)), amount: conv(l.amount) })),
    }))
    .filter((m) => m.lines.length > 0);
  // Parts with the same PO as the part above share one PO cell.
  const poSpan = poSpans(models, spareMergedPoKeys(all));
  const { header, edits } = sheet;
  const subtotal = models.reduce((s, m) => s + m.lines.reduce((x, l) => x + (l.amount ?? 0), 0), 0);
  const discountPct = toNumber(edits.discount ?? spareDiscountAuto(sheet.quote)) ?? 0;
  const discount = (subtotal * discountPct) / 100;
  // Exportworthy Packing Charges @5%, when ticked: on the total after the discount.
  const packing = packingOn(subtotal - discount, sheet.quote.packing);
  // No PO tick: no column for it. Each row prints its own part's PO, or shares the row above's.
  const showPo = sheet.quote.hasPo;
  // No part with a part no. (as printed, edits applied): no Part No. column (user, 2026-11-13).
  const showPartNo = models.some((m) => m.lines.some((l) => l.partNo.trim() !== ""));
  // A term whose wording was cleared on the document doesn't print.
  const { terms, warranty } = spareDocTerms(sheet.quote, edits);
  const printable = (list: SpareDocTerm[]) => list.map((t) => t.text.trim()).filter(Boolean);
  return {
    models,
    poSpan,
    subtotal,
    discountPct,
    discount,
    packing,
    total: subtotal - discount + packing,
    // Rows after the Grand Total; one left empty doesn't print.
    after: (edits.after ?? []).map((r) => ({ label: r.label.trim(), value: r.value.trim() })).filter((r) => r.label || r.value),
    note: (edits.note ?? sheet.quote.note).trim(),
    terms: printable(terms),
    warranty: printable(warranty),
    showPo,
    showPartNo,
    widths: columnWidths(showPo, showPartNo, edits),
    columns: spareColumnsShown(showPo, showPartNo),
    headings: HEADINGS.filter((h) => (h === PO_HEADING ? showPo : h === PART_NO_HEADING ? showPartNo : true)).map((h) => (usd ? h.replace("(INR)", "(USD)") : h)),
    fmt,
    count: models.reduce((s, m) => s + m.lines.length, 0),
    subject: edits.subject ?? SPARE_DOC_SUBJECT,
    greeting: edits.greeting ?? SPARE_DOC_GREETING,
    opening: edits.opening ?? SPARE_DOC_OPENING,
    header: {
      ...header,
      clientName: edits.client ?? header.clientName,
      enquiry: edits.enquiry ?? header.enquiry,
      // Not editable (user, 2026-12-31): a typed one is ignored.
      quotation: header.quotation,
    },
  };
}

/** The columns this sheet prints, with their automatic width (%), for the Layout card. */
export function spareLayoutColumns(sheet: SpareQuoteSheet): { key: string; label: string; align: DocAlign; pct: number }[] {
  const d = printed(sheet);
  const auto = columnWidths(d.showPo, d.showPartNo, {}).pct;
  return d.columns.map((c, i) => ({ ...c, pct: auto[i] ?? 10 }));
}

export function buildSpareQuoteHtml(sheet: SpareQuoteSheet, logoUrl = "/logo.png"): string {
  const d = printed(sheet);
  const cols = d.headings.length;
  let sl = 0;
  const rows = d.models.flatMap((m) =>
    m.lines.map((l, i) => {
      sl += 1;
      const span = d.poSpan[sl - 1];
      // c-<key>: the column's alignment set by hand (lib/doc-layout).
      return `<tr><td class="c-sl">${sl}</td><td class="l c-desc">${esc(l.name)}</td>${i === 0 ? `<td rowspan="${m.lines.length}" class="m c-model">${esc(m.model)}</td>` : ""}${
        d.showPo && span > 0 ? `<td class="c-po"${span > 1 ? ` rowspan="${span}"` : ""}>${esc(l.po || "-")}</td>` : ""
      }${d.showPartNo ? `<td class="c-part">${esc(l.partNo)}</td>` : ""}<td class="c-qty">${esc(l.qty || "-")}</td><td class="r c-unit">${l.na ? "NA" : d.fmt(l.unitNum)}</td><td class="r c-amount">${l.na ? "NA" : d.fmt(l.amount)}</td></tr>`;
    }),
  );
  const termRows = (heading: string, list: string[]) =>
    list.length === 0
      ? []
      : [
          `<tr class="band"><td colspan="${cols}">${esc(heading)}</td></tr>`,
          ...list.map((t, i) => `<tr class="term"><td>${i + 1}</td><td colspan="${cols - 1}">${esc(t)}</td></tr>`),
        ];
  const body = [
    `<tr class="band">${d.headings.map((h) => `<td>${esc(h)}</td>`).join("")}</tr>`,
    ...rows,
    ...(d.discountPct > 0 || d.packing > 0 ? [`<tr class="total"><td colspan="${cols - 1}" class="r">Total</td><td class="r">${d.fmt(d.subtotal)}</td></tr>`] : []),
    ...(d.discountPct > 0 ? [`<tr class="total"><td colspan="${cols - 1}" class="r">Discount (${d.discountPct}%)</td><td class="r">-${d.fmt(d.discount)}</td></tr>`] : []),
    ...(d.packing > 0 ? [`<tr class="total"><td colspan="${cols - 1}" class="r">${esc(SPARE_PACKING_LABEL)}</td><td class="r">${d.fmt(d.packing)}</td></tr>`] : []),
    // With the Exportworthy packing charges, no Grand Total row (user, 2026-12-29).
    ...(d.packing > 0 ? [] : [`<tr class="total"><td colspan="${cols - 1}" class="r">Grand Total</td><td class="r">${d.fmt(d.total)}</td></tr>`]),
    ...d.after.map((r) => `<tr class="after"><td colspan="${cols - 1}" class="r">${esc(r.label)}</td><td class="r">${esc(r.value)}</td></tr>`),
    ...(d.note ? [`<tr class="meta"><td colspan="${cols}" style="white-space:pre-line"><b>Note:</b> ${esc(d.note)}</td></tr>`] : []),
    ...termRows(TERMS_HEADING, d.terms),
    ...termRows(SPARE_WARRANTY_HEADING, d.warranty),
  ].join("\n");
  return sheetHtml({
    projectCode: sheet.projectCode,
    title: TITLE,
    header: d.header,
    tagCount: cols - 1,
    enquirySpan: enquirySpan(d.showPo),
    body,
    logoUrl,
    layout: sheet.edits.layout,
    css: `
      col.lbl { width: ${d.widths.pct[0]}%; }
      ${d.widths.pct.map((w, i) => `col:nth-child(${i + 1}) { width: ${w}%; }`).join("\n      ")}
      td.l { text-align: left; }
      td.r { text-align: right; }
      td.m { font-weight: bold; }
      tr.total td { font-weight: bold; background: #f4f8fd; }
      tr.after td { white-space: pre-line; }
      tr.term td { vertical-align: top; }
      tr.term td:last-child { text-align: left; white-space: pre-line; }
    `,
  });
}

export function downloadSpareQuoteExcel(sheet: SpareQuoteSheet): string {
  const d = printed(sheet);
  const cols = d.headings.length;
  const widths = d.widths.xlsx;
  // Roughly one character per width unit; 409 is as tall as Excel allows.
  const heightOf = (text: string, chars: number) => Math.min(409, 14 * text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / chars)), 0));
  const allWidth = widths.reduce((s, w) => s + w, 0);
  const termRows = (heading: string, list: string[]): XlsxCell[][] =>
    list.length === 0
      ? []
      : [
          [{ value: heading, colSpan: cols, ...BAND }],
          ...list.map((t, i): XlsxCell[] => [
            { value: String(i + 1), align: "center", wrap: true },
            { value: t, colSpan: cols - 1, wrap: true, rowHeight: heightOf(t, allWidth - widths[0]) },
          ]),
        ];
  let sl = 0;
  // A column's alignment set by hand (lib/doc-layout); unset, as before.
  const al = (key: string): Partial<XlsxCell> => ((a) => (a ? { align: a } : {}))(sheet.edits.layout?.cols?.[key]?.align);
  const rows: XlsxCell[][] = [
    ...sheetHeaderRows(TITLE, d.header, cols - 1, headerSpanFor(widths, sheet.edits.layout) ?? enquirySpan(d.showPo)),
    d.headings.map((h) => ({ value: h, ...BAND })),
    ...d.models.flatMap((m) =>
      m.lines.map((l, i): XlsxCell[] => {
        sl += 1;
        return [
          { value: String(sl), ...al("sl") },
          { value: l.name, ...al("desc") },
          { value: i === 0 ? m.model : "", bold: true, ...al("model") },
          // A merged PO: the first row holds it, merged down; the rows below keep an empty cell.
          ...(d.showPo ? [d.poSpan[sl - 1] > 1 ? { value: l.po || "-", rowSpan: d.poSpan[sl - 1], wrap: true, ...al("po") } : { value: d.poSpan[sl - 1] === 0 ? "" : l.po || "-", ...al("po") }] : []),
          ...(d.showPartNo ? [{ value: l.partNo, ...al("part") }] : []),
          { value: l.qty, ...al("qty") },
          { value: l.na ? "NA" : d.fmt(l.unitNum), ...al("unit") },
          { value: l.na ? "NA" : d.fmt(l.amount), ...al("amount") },
        ];
      }),
    ),
    ...(d.discountPct > 0 || d.packing > 0 ? [[{ value: "Total", colSpan: cols - 1, ...ROW_LABEL }, { value: d.fmt(d.subtotal), ...ROW_LABEL }]] : []),
    ...(d.discountPct > 0 ? [[{ value: `Discount (${d.discountPct}%)`, colSpan: cols - 1, ...ROW_LABEL }, { value: `-${d.fmt(d.discount)}`, ...ROW_LABEL }]] : []),
    ...(d.packing > 0 ? [[{ value: SPARE_PACKING_LABEL, colSpan: cols - 1, ...ROW_LABEL }, { value: d.fmt(d.packing), ...ROW_LABEL }]] : []),
    // With the Exportworthy packing charges, no Grand Total row (user, 2026-12-29).
    ...(d.packing > 0 ? [] : [[{ value: "Grand Total", colSpan: cols - 1, ...ROW_LABEL }, { value: d.fmt(d.total), ...ROW_LABEL }]]),
    ...d.after.map((r): XlsxCell[] => [{ value: r.label, colSpan: cols - 1, wrap: true }, { value: r.value, wrap: true }]),
    ...(d.note ? [[{ value: `Note: ${d.note}`, colSpan: cols, wrap: true, rowHeight: heightOf(`Note: ${d.note}`, allWidth) }]] : []),
    ...termRows(TERMS_HEADING, d.terms),
    ...termRows(SPARE_WARRANTY_HEADING, d.warranty),
  ];
  const filename = `${sheetFileStem("Spare-Quotation", { projectCode: sheet.projectCode, header: d.header })}.xlsx`;
  downloadXlsx(filename, [{ name: TITLE, columnWidths: widths, rows }]);
  return filename;
}
