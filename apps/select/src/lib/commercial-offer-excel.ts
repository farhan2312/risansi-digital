/**
 * The Commercial Offer as Excel — the same layout as the printed sheet
 * (lib/commercial-offer.ts): letterhead lines, title band, client / enquiry /
 * quotation rows, the Commercial Offer band, tag row, price rows, scope lines.
 */
import { downloadXlsx, type XlsxCell } from "./xlsx";
import { excelAlign, labelSheetWidths, tagSets } from "./doc-layout";
import { sheetFileStem } from "./tech-doc";
import { BAND as OFFER_BAND, ROW_LABEL, setHeaderRows } from "./tech-doc-excel";
import { OFFER_TITLE, buildOffer, offerOutOfScope, offerScope, sheetGroup, type OfferSheet } from "./commercial-offer";

export function downloadOfferExcel(sheet: OfferSheet): string {
  const layout = sheet.config.layout;
  // Tags per set (layout): the sets one under another on the one sheet, a blank row between;
  // a row across all tags (the total) and the scope lines in the last one.
  const ranges = tagSets(sheet.tags.length, layout);
  const widths = labelSheetWidths(44, 24, Math.max(...ranges.map(([a, b]) => b - a), 1), layout);
  const value = excelAlign(layout?.valueAlign, "center");
  const [block] = buildOffer(sheet.tags, sheet.config, sheet.geared, { fx: sheet.fx });
  const scope = offerScope(sheet.config, sheetGroup(sheet));
  const out = offerOutOfScope(sheet.config);
  const rows: XlsxCell[][] = [];
  ranges.forEach(([a, b], i) => {
    const last = i === ranges.length - 1;
    const n = Math.max(b - a, 1);
    const width = n + 1;
    rows.push(...setHeaderRows(OFFER_TITLE, sheet.header, b - a, widths, layout, i, ranges.length));
    rows.push([{ value: OFFER_TITLE, colSpan: width, ...OFFER_BAND }]);
    rows.push([
      { value: "Tag No.", ...ROW_LABEL, align: layout?.labelAlign },
      ...sheet.tags.slice(a, b).map((t) => ({ value: t.tagName, bold: true, align: value }) as XlsxCell),
    ]);
    for (const r of block.rows) {
      if (r.span && !last) continue;
      rows.push(
        r.span
          ? [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign }, { value: r.values[0] || "-", bold: true, align: value, colSpan: n }]
          : [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign, wrap: true }, ...r.values.slice(a, b).map((v) => ({ value: v || "-", align: value }) as XlsxCell)],
      );
    }
    if (last && scope) rows.push([{ value: `Scope of supply :- ${scope}`, colSpan: width, color: "C00000", bold: true, align: "center", wrap: true }]);
    if (last && out) rows.push([{ value: `Out Of Scope :- ${out}`, colSpan: width, align: "center", wrap: true }]);
  });

  const filename = `${sheetFileStem("Commercial-Offer", sheet, sheet.versionLabel)}.xlsx`;
  downloadXlsx(filename, [{ name: OFFER_TITLE, columnWidths: widths, rows }]);
  return filename;
}
