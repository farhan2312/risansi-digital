/**
 * The Commercial Offer as Excel — the same layout as the printed sheet
 * (lib/commercial-offer.ts): letterhead lines, title band, client / enquiry /
 * quotation rows, the Commercial Offer band, tag row, price rows, scope lines.
 */
import { downloadXlsx, type XlsxCell } from "./xlsx";
import { excelAlign, headerSpanFor, labelSheetWidths } from "./doc-layout";
import { sheetFileStem } from "./tech-doc";
import { BAND as OFFER_BAND, ROW_LABEL, sheetHeaderRows } from "./tech-doc-excel";
import { OFFER_TITLE, buildOffer, offerOutOfScope, offerScope, sheetGroup, type OfferSheet } from "./commercial-offer";

export function downloadOfferExcel(sheet: OfferSheet): string {
  const n = Math.max(sheet.tags.length, 1);
  const width = n + 1;
  const layout = sheet.config.layout;
  const widths = labelSheetWidths(44, 24, n, layout);
  const value = excelAlign(layout?.valueAlign, "center");
  const rows: XlsxCell[][] = sheetHeaderRows(OFFER_TITLE, sheet.header, sheet.tags.length, headerSpanFor(widths, layout));
  rows.push([{ value: OFFER_TITLE, colSpan: width, ...OFFER_BAND }]);
  rows.push([
    { value: "Tag No.", ...ROW_LABEL, align: layout?.labelAlign },
    ...sheet.tags.map((t) => ({ value: t.tagName, bold: true, align: value }) as XlsxCell),
  ]);
  const [block] = buildOffer(sheet.tags, sheet.config, sheet.geared, { fx: sheet.fx });
  for (const r of block.rows) {
    rows.push(
      r.span
        ? [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign }, { value: r.values[0] || "-", bold: true, align: value, colSpan: n }]
        : [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign, wrap: true }, ...r.values.map((v) => ({ value: v || "-", align: value }) as XlsxCell)],
    );
  }
  const scope = offerScope(sheet.config, sheetGroup(sheet));
  const out = offerOutOfScope(sheet.config);
  if (scope) rows.push([{ value: `Scope of supply :- ${scope}`, colSpan: width, color: "C00000", bold: true, align: "center", wrap: true }]);
  if (out) rows.push([{ value: `Out Of Scope :- ${out}`, colSpan: width, align: "center", wrap: true }]);

  const filename = `${sheetFileStem("Commercial-Offer", sheet, sheet.versionLabel)}.xlsx`;
  downloadXlsx(filename, [{ name: OFFER_TITLE, columnWidths: widths, rows }]);
  return filename;
}
