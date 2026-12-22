// Client Quoted Prices > Spare > Export Excel (user, 2026-12-22): the client's spare prices
// quoted from the portal laid out like the SharePoint "Client Spare Price Ref" sheets -
// parts down the side (S.No, Spares, Part No), one column group per pump model, and per
// financial year a QUOT. and an ORDER column. QUOT. is the unit price of the latest saved
// version (Save Version, the client track) in that year; the portal has no order prices,
// so ORDER is left blank to fill in. Client-safe.
import { SPARE_GROUP, finYearOf, type QuotationSnapshot } from "./commercial";
import type { ClientQuoteHistory } from "./client-quotes";
import type { SpareQuote } from "./spare-quote";
import type { XlsxCell, XlsxSheet } from "./xlsx";

// The SharePoint sheets' colours.
const BLUE = "8EA9DB";
const PALE_GREEN = "E2EFDA";
const PALE_BLUE = "D9E1F2";
const YELLOW = "FFFF00";
const GREEN = "92D050";
const PURPLE = "7030A0";

type Price = { at: string; value: number | null; usd: boolean };

/** dd-mm-yyyy (IST) - the sheets' date. */
const dmy = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(d).replace(/\//g, "-");
/** yyyy-mm-dd (IST). */
const ymd = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
/** "2627" -> "26-27". */
const fyLabel = (fy: string) => `${fy.slice(0, 2)}-${fy.slice(2)}`;

/** The workbook's file name: the client and today's date. */
export const clientSpareRefFileName = (clientName: string, now = new Date()) =>
  `${clientName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()}_SPARE PRICE REF_${dmy(now)}.xlsx`;

/** The sheet, or null when the client has no saved spare version to show. */
export function clientSpareRefSheet(history: ClientQuoteHistory, now = new Date()): XlsxSheet | null {
  // Every part's price per model and year: the latest saved version wins.
  const models = new Map<string, string>(); // key -> model as quoted
  const parts = new Map<string, { partNo: string; name: string; at: string }>(); // key -> part
  const prices = new Map<string, Price>(); // `${model}|${part}|${fy}` -> price
  const years = new Set<string>();
  let latestDiscount: { at: string; pct: number | null } | null = null;

  for (const q of history.quotations) {
    if (q.info.driveGroup !== SPARE_GROUP) continue;
    for (const v of q.info.versions) {
      if (v.track !== "client" || !v.createdAt) continue;
      const snap = v.snapshot as QuotationSnapshot;
      const quote = snap.spare?.quote as SpareQuote | undefined;
      if (!quote?.models) continue;
      const at = v.createdAt;
      const fy = finYearOf(ymd(at));
      const usd = snap.currency === "USD";
      if (!latestDiscount || at > latestDiscount.at) latestDiscount = { at, pct: quote.discountPct ?? null };
      for (const m of quote.models) {
        const model = (m.productCode ?? "").trim();
        if (!model) continue;
        const mKey = model.toUpperCase();
        if (!models.has(mKey)) models.set(mKey, model);
        for (const l of m.lines ?? []) {
          const partNo = (l.partNo ?? "").trim();
          const name = (l.partName ?? "").trim();
          if (!partNo && !name) continue;
          const pKey = partNo ? `#${partNo.toUpperCase()}` : `@${name.toUpperCase()}`;
          const known = parts.get(pKey);
          // The name as last quoted.
          if (!known || at > known.at) parts.set(pKey, { partNo, name: name || known?.name || "", at });
          years.add(fy);
          const key = `${mKey}|${pKey}|${fy}`;
          const before = prices.get(key);
          if (!before || at > before.at) prices.set(key, { at, value: l.priceNa ? null : l.unitPrice, usd });
        }
      }
    }
  }
  if (prices.size === 0) return null;

  const fys = [...years].sort().reverse(); // newest year first, as the sheets
  const modelKeys = [...models.keys()].sort();
  // Part No. in number order, then the parts without one by name.
  const partKeys = [...parts.keys()].sort((a, b) => {
    const pa = parts.get(a)!;
    const pb = parts.get(b)!;
    if (pa.partNo && !pb.partNo) return -1;
    if (!pa.partNo && pb.partNo) return 1;
    if (pa.partNo && pb.partNo) return pa.partNo.localeCompare(pb.partNo, undefined, { numeric: true });
    return pa.name.localeCompare(pb.name);
  });

  const perModel = fys.length * 2; // QUOT. + ORDER per year
  const width = 3 + modelKeys.length * perModel;
  const blank = (fill?: string, n = 1): XlsxCell => ({ value: null, fill, colSpan: n });
  const head = (value: string, extra: Partial<XlsxCell> = {}): XlsxCell => ({ value, bold: true, align: "center", ...extra });

  const rows: XlsxCell[][] = [];
  // 1: the client and today's date.
  rows.push([head(`${history.client.name.toUpperCase()}_${dmy(now)}`, { fill: BLUE, colSpan: width, rowHeight: 24 })]);
  // 2: the discount of the latest saved quotation.
  const pct = latestDiscount?.pct;
  rows.push([
    blank(PALE_GREEN),
    { value: `DIS-${pct ?? 0}%`, bold: true, color: PURPLE, fill: PALE_GREEN },
    blank(PALE_GREEN),
    ...(modelKeys.length ? [blank(PALE_GREEN, modelKeys.length * perModel)] : []),
  ]);
  // 3: the years over each model's columns.
  rows.push([blank(PALE_GREEN), blank(PALE_GREEN), blank(PALE_GREEN), ...modelKeys.flatMap(() => fys.map((fy) => head(fyLabel(fy), { color: PURPLE, fill: PALE_GREEN, colSpan: 2 })))]);
  // 4: QUOT. / ORDER.
  rows.push([
    blank(PALE_GREEN),
    blank(PALE_GREEN),
    blank(PALE_GREEN),
    ...modelKeys.flatMap(() => fys.flatMap(() => [head("QUOT.", { fill: YELLOW }), head("ORDER", { fill: GREEN })])),
  ]);
  // 5: S.No, Spares, Part No and the models.
  rows.push([
    head("S.No", { fill: PALE_BLUE }),
    head("SPARES", { fill: PALE_BLUE }),
    head("Part No", { fill: PALE_BLUE }),
    ...modelKeys.map((k) => head(models.get(k)!, { fill: PALE_BLUE, colSpan: perModel })),
  ]);
  // The parts.
  partKeys.forEach((pKey, i) => {
    const p = parts.get(pKey)!;
    rows.push([
      { value: i + 1, align: "center" },
      { value: p.name, bold: true },
      { value: /^\d+$/.test(p.partNo) ? Number(p.partNo) : p.partNo, align: "center" },
      ...modelKeys.flatMap((mKey) =>
        fys.flatMap((fy): XlsxCell[] => {
          const price = prices.get(`${mKey}|${pKey}|${fy}`);
          const quot: XlsxCell = !price
            ? { value: null }
            : price.value === null
              ? { value: "NA", align: "center" }
              : price.usd
                ? { value: `$${price.value}`, align: "right" }
                : { value: price.value, align: "right" };
          return [quot, { value: null }];
        }),
      ),
    ]);
  });

  return {
    name: "Spare Price Ref",
    columnWidths: [6, 28, 9, ...modelKeys.flatMap(() => fys.flatMap(() => [10, 9]))],
    rows,
  };
}
