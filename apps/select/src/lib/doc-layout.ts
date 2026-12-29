// A printed document's layout, set by hand on its Edit mode (user, 2026-12-22): column
// widths, text alignment, the header blocks' split, text size and row spacing, with
// sliders. For that one document only (like its other edits); a value left unset keeps
// the automatic layout. Saved inside the document's own edit settings (TechDocConfig,
// OfferConfig, SpareDocEdits), so a saved version prints the same. Client-safe.

export type DocAlign = "left" | "center" | "right";
export const DOC_ALIGNS: readonly DocAlign[] = ["left", "center", "right"];

export interface DocLayout {
  /** The parameter column's share of the width (%): the sheets with one column per tag. */
  labelPct?: number;
  labelAlign?: DocAlign;
  /** The tag columns' text. */
  valueAlign?: DocAlign;
  /** The Spare quotation's own columns, by key: width (%) and alignment. */
  cols?: Record<string, { pct?: number; align?: DocAlign }>;
  /** The left header block's share (Client / Enquiry No.); the right one (Version /
   *  Quotation No.) has the rest. */
  headerPct?: number;
  /** The table's text size, in points. */
  fontPt?: number;
  /** Space above and below each row's text, in pixels. */
  padPx?: number;
  /** The sheets with one column per tag: this many tags per set, each set a page of its own
   *  (user, 2026-12-29); unset = all tags in one. */
  tagsPerSet?: number;
}

/** Slider ranges and the automatic value each starts from. */
export const LAYOUT_RANGE = {
  labelPct: { min: 10, max: 50, step: 1, auto: 22 },
  headerPct: { min: 20, max: 80, step: 1, auto: 50 },
  fontPt: { min: 6.5, max: 11, step: 0.5, auto: 8.5 },
  padPx: { min: 1, max: 10, step: 1, auto: 3 },
  colPct: { min: 3, max: 60, step: 1 },
  tagsPerSet: { min: 1, max: 20 },
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, r: { min: number; max: number }): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(r.max, Math.max(r.min, Math.round(n * 2) / 2)) : undefined;
};
const align = (v: unknown): DocAlign | undefined => (DOC_ALIGNS.includes(v as DocAlign) ? (v as DocAlign) : undefined);

/** Whatever was stored or sent, as a valid layout; undefined when nothing is set. */
export function normalizeDocLayout(raw: unknown): DocLayout | undefined {
  if (!isObj(raw)) return undefined;
  const out: DocLayout = {};
  const set = <K extends keyof DocLayout>(k: K, v: DocLayout[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set("labelPct", num(raw.labelPct, LAYOUT_RANGE.labelPct));
  set("labelAlign", align(raw.labelAlign));
  set("valueAlign", align(raw.valueAlign));
  set("headerPct", num(raw.headerPct, LAYOUT_RANGE.headerPct));
  set("fontPt", num(raw.fontPt, LAYOUT_RANGE.fontPt));
  set("padPx", num(raw.padPx, LAYOUT_RANGE.padPx));
  const per = num(raw.tagsPerSet, LAYOUT_RANGE.tagsPerSet);
  set("tagsPerSet", per === undefined ? undefined : Math.round(per));
  if (isObj(raw.cols)) {
    const cols: NonNullable<DocLayout["cols"]> = {};
    for (const [k, v] of Object.entries(raw.cols).slice(0, 20)) {
      if (!isObj(v) || !/^[a-z]{1,20}$/i.test(k)) continue;
      const c = { pct: num(v.pct, LAYOUT_RANGE.colPct), align: align(v.align) };
      if (c.pct !== undefined || c.align !== undefined)
        cols[k] = { ...(c.pct !== undefined ? { pct: c.pct } : {}), ...(c.align ? { align: c.align } : {}) };
    }
    if (Object.keys(cols).length) out.cols = cols;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The tag columns in sets of `layout.tagsPerSet` (user, 2026-12-29): [first, end) of each,
 *  in order. Unset, or no more tags than that: one set of all. */
export function tagSets(count: number, layout: DocLayout | undefined): [number, number][] {
  const per = layout?.tagsPerSet;
  if (!per || count <= per) return [[0, count]];
  const out: [number, number][] = [];
  for (let i = 0; i < count; i += per) out.push([i, Math.min(count, i + per)]);
  return out;
}

/** Anything set by hand. */
export const hasDocLayout = (l: DocLayout | undefined): boolean => !!l && Object.keys(l).length > 0;

/** Column widths that add up to 100: each column's own (by key) or its automatic one,
 *  scaled together. */
export function columnPcts(keys: string[], auto: number[], layout: DocLayout | undefined): number[] {
  const raw = keys.map((k, i) => layout?.cols?.[k]?.pct ?? auto[i] ?? 0);
  const sum = raw.reduce((s, w) => s + w, 0) || 1;
  return raw.map((w) => (w * 100) / sum);
}

/** The label + tag sheets' Excel widths with the parameter column's share applied,
 *  keeping the sheet's total width. */
export function labelSheetWidths(label: number, tag: number, tags: number, layout: DocLayout | undefined): number[] {
  const n = Math.max(tags, 1);
  if (layout?.labelPct === undefined) return [label, ...Array.from({ length: n }, () => tag)];
  const total = label + tag * n;
  const first = Math.max(6, Math.round((total * layout.labelPct) / 100));
  const each = Math.max(6, Math.round((total - first) / n));
  return [first, ...Array.from({ length: n }, () => each)];
}

/** The Excel header blocks' split: how many columns the left block spans, the one
 *  closest to the share set (at least one column on each side). */
export function headerSpanFor(widths: number[], layout: DocLayout | undefined): number | undefined {
  if (layout?.headerPct === undefined || widths.length < 2) return undefined;
  const total = widths.reduce((s, w) => s + w, 0);
  let best = 1;
  let bestGap = Infinity;
  let run = 0;
  for (let i = 0; i < widths.length - 1; i++) {
    run += widths[i];
    const gap = Math.abs((run * 100) / total - layout.headerPct);
    if (gap < bestGap) [best, bestGap] = [i + 1, gap];
  }
  return best;
}

/** Excel has left / center / right like the sheets. */
export const excelAlign = (a: DocAlign | undefined, fallback: DocAlign): DocAlign => a ?? fallback;

/** The CSS a layout adds to a printed sheet (lib/tech-doc sheetHtml), after its own. */
export function docLayoutCss(l: DocLayout | undefined): string {
  if (!l) return "";
  const css: string[] = [];
  if (l.labelPct !== undefined) css.push(`col.lbl { width: ${l.labelPct}%; }`);
  if (l.labelAlign) css.push(`th[scope="row"] { text-align: ${l.labelAlign}; }`);
  if (l.valueAlign) css.push(`tbody tr:not(.title):not(.meta):not(.band):not(.offer-band):not(.scope):not(.oos) > td { text-align: ${l.valueAlign}; }`);
  for (const [k, c] of Object.entries(l.cols ?? {})) if (c.align) css.push(`td.c-${k} { text-align: ${c.align}; }`);
  if (l.fontPt !== undefined)
    css.push(
      `table { font-size: ${l.fontPt}pt; }`,
      `tr.meta td { font-size: ${l.fontPt + 0.5}pt; }`,
      `tr.title td, tr.scope td { font-size: ${l.fontPt + 1}pt; }`,
      `tr.oos td { font-size: ${l.fontPt + 0.5}pt; }`,
      `tr.offer-band td { font-size: ${l.fontPt + 2}pt; }`,
    );
  if (l.padPx !== undefined) css.push(`th, td { padding-top: ${l.padPx}px; padding-bottom: ${l.padPx}px; }`);
  if (l.headerPct !== undefined)
    css.push(
      `tr.meta td.split { padding: 0; }`,
      `.hs { display: flex; align-items: stretch; }`,
      `.hs > div { padding: 5px 6px; }`,
      `.hs > div + div { flex: 1; border-left: 1px solid #9fb3c8; }`,
    );
  return css.join("\n  ");
}
