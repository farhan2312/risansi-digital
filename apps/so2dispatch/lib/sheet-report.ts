import "server-only";
import { C, CONTENT_WIDTH, type Cell, type Report } from "@/lib/dept-report-pdf";
import type { ReportSheet, Tone } from "@/lib/planning-report-sheet";

const TONE_RGB: Partial<Record<Tone, Cell["color"]>> = { red: C.red, green: C.green, amber: C.amber, blue: C.blue, muted: C.muted };

/**
 * A report sheet as the PDF lays it out: a line per SO (an EC's repeated SO
 * rows dropped), its SO columns (all when it has none) less those `skip`
 * names, their widths shared out over the page; a cell's lines stacked, the
 * first in its tone.
 */
export function sheetReport(sheet: ReportSheet, opts: { skip?: (label: string) => boolean; empty: string; size?: "A3" }): Report {
  const n = sheet.soColumns && sheet.soColumns > 0 ? sheet.soColumns : sheet.columns.length;
  const idx = sheet.columns.slice(0, n).flatMap((c, i) => (opts.skip?.(c.label) ? [] : [i]));
  const total = idx.reduce((t, i) => t + sheet.columns[i].width, 0) || 1;
  const width = CONTENT_WIDTH[opts.size ?? "A4"];
  return {
    title: sheet.title,
    filterLine: sheet.filterLine,
    size: opts.size,
    tiles: sheet.summary.tiles.map((t) => ({ label: t.label, value: t.value, color: t.tone ? TONE_RGB[t.tone] : undefined })),
    breakdown: sheet.summary.counts.length ? { label: "", line: sheet.summary.counts.map((c) => `${c.label} — ${c.text}`).join("   |   ") } : undefined,
    columns: idx.map((i) => ({ label: sheet.columns[i].label, width: (sheet.columns[i].width / total) * width })),
    rows: sheet.rows
      .filter((r) => !r.repeat)
      .map((r) =>
        idx.map((i): Cell => {
          const text = r.cells[i] == null ? "" : String(r.cells[i]);
          const color = r.tones[i] ? TONE_RGB[r.tones[i] as Tone] : undefined;
          const parts = text.split("\n");
          return parts.length > 1
            ? { text, lines: parts.map((t, k) => ({ text: t, color: k === 0 ? color : undefined, small: k > 0 })), bold: r.bold[i] }
            : { text, color, bold: r.bold[i] };
        })
      ),
    empty: opts.empty,
  };
}
