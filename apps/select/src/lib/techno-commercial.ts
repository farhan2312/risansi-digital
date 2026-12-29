/**
 * The Techno-Commercial Offer: one drive group's Technical Data Sheet and
 * Commercial Offer as ONE sheet: letterhead, "<company> - Techno-Commercial
 * Offer", the client / enquiry / quotation rows (as on the Commercial Offer),
 * the technical sections, the Commercial Offer section, then the scope lines
 * once. Both sheets' own edits apply as saved; nothing is stored for this
 * sheet itself. Client-safe.
 */
import { buildOffer, offerOutOfScope, offerScope, sheetGroup, type OfferSheet } from "./commercial-offer";
import { BAND, ROW_LABEL, setHeaderRows } from "./tech-doc-excel";
import { SCOPE_CSS, buildTechDoc, cellHtml, esc, scopeRowsHtml, sheetFileStem, sheetHtml, type TechDocHeader, type TechDocSheet } from "./tech-doc";
import { downloadXlsx, type XlsxCell } from "./xlsx";
import { withoutVersionSuffix } from "./commercial";
import { excelAlign, labelSheetWidths, tagSets } from "./doc-layout";

export const TECHNO_COMMERCIAL_TITLE = "Techno-Commercial Offer";

/** Commercial Offer rows the technical part already shows (Liquid, Pump
 *  Model, Drive Motor Rating) - left out of the combined sheet. */
export const IN_TECHNICAL = new Set(["t_liquid", "t_pumpModel", "t_motorKw"]);

/** A row of the combined sheet: one value per column, or one across all. */
type Row = { label: string; values: string[]; span?: boolean };
type Section = { title: string; rows: Row[] };

export interface TechnoCommercial {
  /** Tag names, one per column: the technical sheet's tags in order, then any
   *  tag only the Commercial Offer has. */
  columns: string[];
  sections: Section[];
  scope: { scope: string; out: string };
}

export function technoCommercial(tech: TechDocSheet, offer: OfferSheet): TechnoCommercial {
  const ids = tech.tags.map((t) => t.tagId);
  const names = tech.tags.map((t) => t.tagName);
  for (const t of offer.tags)
    if (!ids.includes(t.tagId)) {
      ids.push(t.tagId);
      names.push(t.tagName);
    }
  // A row's values put into the shared columns ("" where the sheet has no such tag).
  const place = (tagIds: string[], values: string[]) => ids.map((id) => values[tagIds.indexOf(id)] ?? "");

  const techIds = tech.tags.map((t) => t.tagId);
  const sections: Section[] = buildTechDoc(tech.tags, tech.config)
    .filter((b) => b.rows.length > 0)
    .map((b) => ({ title: b.title, rows: b.rows.map((r) => ({ label: r.label, values: place(techIds, r.values) })) }));

  // The offer's tags in column order, so its rows line up with the technical ones.
  const offerTags = [...offer.tags].sort((a, b) => ids.indexOf(a.tagId) - ids.indexOf(b.tagId));
  const offerIds = offerTags.map((t) => t.tagId);
  const [block] = buildOffer(offerTags, offer.config, offer.geared, { fx: offer.fx });
  sections.push({
    title: "Commercial Offer",
    rows: block.rows.filter((r) => !IN_TECHNICAL.has(r.key)).map((r) => (r.span ? { label: r.label, values: [r.values[0] ?? ""], span: true } : { label: r.label, values: place(offerIds, r.values) })),
  });

  return {
    columns: names,
    sections,
    scope: { scope: offerScope(offer.config, sheetGroup(offer)), out: offerOutOfScope(offer.config) },
  };
}

/** The quotation line a sheet's header prints ("" when removed or blank). */
const quoteLineOf = (h: TechDocHeader): string => ((h.hidden ?? []).includes("quotation") ? "" : (h.erp || h.quotation || "").trim());

/** The combined sheet's header: the Commercial Offer's, with the Technical Data Sheet's
 *  quotation line too when it differs (user, 2026-12-17): Technical and Commercial each
 *  have their own version, so the sheet then carries two quotation lines. */
export function technoHeader(tech: TechDocSheet, offer: OfferSheet): TechDocHeader {
  const t = quoteLineOf(tech.header);
  const c = quoteLineOf(offer.header);
  // One version for both sides (user, 2026-12-18): a "_V1" an older sheet carries is no difference.
  return t && c && withoutVersionSuffix(t) !== withoutVersionSuffix(c) ? { ...offer.header, technical: t } : offer.header;
}

export function buildTechnoCommercialHtml(tech: TechDocSheet, offer: OfferSheet, logoUrl = "/logo.png"): string {
  const tc = technoCommercial(tech, offer);
  // Tags per set (layout): each set its own table; a row across all tags and the scope
  // lines in the last one.
  const ranges = tagSets(tc.columns.length, offer.config.technoLayout);
  const sets = ranges.map(([a, b], i) => {
    const last = i === ranges.length - 1;
    const n = Math.max(b - a, 1);
    const cols = n + 1;
    const body =
      tc.sections
        .map(
          (s) =>
            `<tr class="band"><td colspan="${cols}">${esc(s.title)}</td></tr>` +
            s.rows
              .filter((r) => !r.span || last)
              .map((r) =>
                r.span
                  ? `<tr><th scope="row">${esc(r.label)}</th><td colspan="${n}"><b>${esc(r.values[0] || "-")}</b></td></tr>`
                  : `<tr><th scope="row">${esc(r.label)}</th>${r.values.slice(a, b).map((v) => `<td>${cellHtml(v)}</td>`).join("")}</tr>`,
              )
              .join(""),
        )
        .join("") + (last ? scopeRowsHtml(tc.scope, cols) : "");
    return { tagCount: b - a, body };
  });
  return sheetHtml({
    projectCode: offer.projectCode,
    title: TECHNO_COMMERCIAL_TITLE,
    header: technoHeader(tech, offer),
    tagCount: tc.columns.length,
    body: sets[0]?.body ?? "",
    sets,
    logoUrl,
    css: SCOPE_CSS,
    layout: offer.config.technoLayout,
  });
}

export function downloadTechnoCommercialExcel(tech: TechDocSheet, offer: OfferSheet): string {
  const tc = technoCommercial(tech, offer);
  const layout = offer.config.technoLayout;
  // Tags per set (layout): the sets one under another on the one sheet, a blank row between.
  const ranges = tagSets(tc.columns.length, layout);
  const widths = labelSheetWidths(40, 26, Math.max(...ranges.map(([a, b]) => b - a), 1), layout);
  const value = excelAlign(layout?.valueAlign, "center");
  const rows: XlsxCell[][] = [];
  ranges.forEach(([a, b], i) => {
    const last = i === ranges.length - 1;
    const n = Math.max(b - a, 1);
    const width = n + 1;
    rows.push(...setHeaderRows(TECHNO_COMMERCIAL_TITLE, technoHeader(tech, offer), b - a, widths, layout, i, ranges.length));
    for (const s of tc.sections) {
      rows.push([{ value: s.title, colSpan: width, ...BAND }]);
      for (const r of s.rows) {
        if (r.span && !last) continue;
        rows.push(
          r.span
            ? [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign }, { value: r.values[0] || "-", bold: true, align: value, colSpan: n }]
            : [{ value: r.label, ...ROW_LABEL, align: layout?.labelAlign, wrap: true }, ...r.values.slice(a, b).map((v) => ({ value: v || "-", align: value, wrap: true }) as XlsxCell)],
        );
      }
    }
    if (last && tc.scope.scope)
      rows.push([{ value: `Scope of supply :- ${tc.scope.scope}`, colSpan: width, color: "C00000", bold: true, align: "center", wrap: true }]);
    if (last && tc.scope.out) rows.push([{ value: `Out Of Scope :- ${tc.scope.out}`, colSpan: width, align: "center", wrap: true }]);
  });

  const filename = `${sheetFileStem("Techno-Commercial-Offer", offer)}.xlsx`;
  downloadXlsx(filename, [{ name: TECHNO_COMMERCIAL_TITLE, columnWidths: widths, rows }]);
  return filename;
}
