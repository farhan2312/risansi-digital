/**
 * The enquiry's Technical Data Sheet as Excel — the same layout as the printed
 * sheet (lib/tech-doc.ts): letterhead lines, title band, client / enquiry /
 * quotation rows, then the section bands and rows, one column per tag.
 */
import { downloadXlsx, type XlsxCell } from "./xlsx";
import { excelAlign, headerSpanFor, labelSheetWidths, tagSets, type DocLayout } from "./doc-layout";
import { LETTERHEAD, buildTechDoc, headerCells, techDocFileStem, type TechDocHeader, type TechDocSheet } from "./tech-doc";

/** Sheet colours (as the printed sheet): navy title bar, light-blue section
 *  bands with navy text, faint-blue row labels. */
export const TITLE_BAND: Partial<XlsxCell> = { fill: "06408C", color: "FFFFFF", bold: true, align: "center" };
export const BAND: Partial<XlsxCell> = { fill: "DCEBFB", color: "0B3D7E", bold: true, align: "center" };
export const ROW_LABEL: Partial<XlsxCell> = { fill: "F4F8FD", bold: true };

/** The letterhead, "<company> - <title>" band and client / enquiry /
 *  quotation rows shared by the Risansi sheets' Excel exports. */
/** enquirySpan: columns the Enquiry No. & Date cell spans (default: half). */
export function sheetHeaderRows(title: string, header: TechDocHeader, tagCount: number, enquirySpan?: number): XlsxCell[][] {
  const n = Math.max(tagCount, 1);
  const width = n + 1;
  const leftSpan = enquirySpan ?? 1 + Math.floor(n / 2);
  const L = LETTERHEAD;
  return [
    [{ value: `${L.company.toUpperCase()}`, bold: true, colSpan: width }],
    [{ value: `GST: ${L.gst}  |  CIN: ${L.cin}`, colSpan: width }],
    [{ value: `${L.email}  |  ${L.website}  |  ${L.phone}  |  ${L.address}`, colSpan: width }],
    [{ value: `${L.company} - ${title}`, colSpan: width, ...TITLE_BAND }],
    ...headerRows(header, width, leftSpan),
  ];
}

/** One set's header rows (tags per set, user 2026-12-29): a blank row before every set but
 *  the first, the title "(Set 2 of 3)" when there are sets, the header split for the set's
 *  own columns. `widths`: the sheet's columns (the widest set). */
export function setHeaderRows(
  title: string,
  header: TechDocHeader,
  tagCount: number,
  widths: number[],
  layout: DocLayout | undefined,
  index: number,
  total: number,
): XlsxCell[][] {
  const own = widths.slice(0, Math.max(tagCount, 1) + 1);
  const rows = sheetHeaderRows(total > 1 ? `${title} (Set ${index + 1} of ${total})` : title, header, tagCount, headerSpanFor(own, layout));
  return index > 0 ? [[{ value: "" }], ...rows] : rows;
}

/** Client row + enquiry / quotation row, minus removed lines (as the printed sheet). */
function headerRows(header: TechDocHeader, width: number, leftSpan: number): XlsxCell[][] {
  const c = headerCells(header);
  const quote = c.quote.join("\n");
  const rows: XlsxCell[][] = [];
  // The Version block above the quotation (user, 2026-12-18).
  if (c.client !== null && c.version !== null)
    rows.push([
      { value: c.client, colSpan: leftSpan, wrap: true },
      { value: c.version, colSpan: width - leftSpan, wrap: true },
    ]);
  else if (c.client !== null || c.version !== null) rows.push([{ value: c.client ?? c.version ?? "", colSpan: width, wrap: true }]);
  if (c.enquiry !== null && quote)
    rows.push([
      { value: c.enquiry, colSpan: leftSpan, wrap: true },
      { value: quote, colSpan: width - leftSpan, wrap: true },
    ]);
  else if (c.enquiry !== null || quote) rows.push([{ value: c.enquiry ?? quote, colSpan: width, wrap: true }]);
  return rows;
}

export function downloadTechDocExcel(data: TechDocSheet): string {
  const layout = data.config.layout;
  // Tags per set (layout): the sets one under another on the one sheet, a blank row between.
  const ranges = tagSets(data.tags.length, layout);
  const widths = labelSheetWidths(30, 28, Math.max(...ranges.map(([a, b]) => b - a), 1), layout);
  const value = excelAlign(layout?.valueAlign, "center");
  const blocks = buildTechDoc(data.tags, data.config);
  const rows: XlsxCell[][] = [];

  ranges.forEach(([a, b], i) => {
    const width = Math.max(b - a, 1) + 1;
    rows.push(...setHeaderRows("Technical Data Sheet", data.header, b - a, widths, layout, i, ranges.length));
    for (const block of blocks) {
      if (block.rows.length === 0) continue;
      rows.push([{ value: block.title, colSpan: width, ...BAND }]);
      for (const r of block.rows) {
        rows.push([
          { value: r.label, ...ROW_LABEL, align: layout?.labelAlign },
          ...r.values.slice(a, b).map((v) => ({ value: v || "-", align: value, wrap: true }) as XlsxCell),
        ]);
      }
    }
    if (i < ranges.length - 1) return;
    if (data.scope?.scope)
      rows.push([{ value: `Scope of supply :- ${data.scope.scope}`, colSpan: width, color: "C00000", bold: true, align: "center", wrap: true }]);
    if (data.scope?.out) rows.push([{ value: `Out Of Scope :- ${data.scope.out}`, colSpan: width, align: "center", wrap: true }]);
  });

  const filename = `${techDocFileStem(data)}.xlsx`;
  downloadXlsx(filename, [
    { name: "Technical Data Sheet", columnWidths: widths, rows },
  ]);
  return filename;
}
