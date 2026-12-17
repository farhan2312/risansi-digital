import "server-only";
// Planning's Shortage report, Pump or Spare: the parts each EC is short of, as
// the "Parts outlook for assembly plan" sheet reads — the SO and EC, pump
// model, quantity, suction and delivery once per EC, then a row per part with
// its MOC, quantity short and Planning's remarks. ECs short of nothing are
// left out. The Excel (and the pop-up's view) and the PDF read the same lines.

import { C, type Cell, type Report } from "@/lib/dept-report-pdf";
import type { ReportSheet, SheetCell, Tone } from "@/lib/planning-report-sheet";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const day = (v: unknown): string => {
  const s = str(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
    ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" })
    : "";
};

/** One pump EC short of parts: who it is, and its short parts. */
export type ShortageEc = {
  so: string;
  soDate: string;
  ec: string;
  ecDate: string;
  model: string;
  qty: number | null;
  suction: string;
  delivery: string;
  /** Planning's remarks on the EC's shortage: one for the EC. */
  remarks: string;
  parts: { name: string; moc: string; qty: number | null }[];
};

/** The planning queue's pump EC rows as the report's ECs, in the queue's order. */
export function shortageEcs(rows: Row[]): ShortageEc[] {
  return rows.flatMap((r) => {
    const parts = (Array.isArray(r.part_shortages) ? (r.part_shortages as Row[]) : []).map((p) => ({
      name: str(p.part_name),
      moc: str(p.moc),
      qty: str(p.qty) ? Number(p.qty) : null,
    }));
    if (parts.length === 0) return [];
    const ec = (r.ec ?? {}) as Row;
    return [
      {
        so: str(r.so_no) || `#${str(r.sl_no)}`,
        soDate: day(r.so_date),
        ec: str(r.ec_no) || str(ec.ec_no),
        ecDate: day(ec.ec_date),
        // The pump as the shop knows it: its Internal Model.
        model: str(ec.internal_model),
        qty: str(ec.quantity) ? Number(ec.quantity) : null,
        // The pump's ends, from the EC form.
        suction: str(ec.suction),
        delivery: str(ec.delivery),
        remarks: str(r.shortage_remarks),
        parts,
      },
    ];
  });
}

function tiles(ecs: ShortageEc[]) {
  return [
    { label: "SOs", value: new Set(ecs.map((e) => e.so)).size },
    { label: "ECs short", value: ecs.length },
    { label: "Qty", value: ecs.reduce((a, e) => a + (e.qty ?? 0), 0) },
    { label: "Parts short", value: ecs.reduce((a, e) => a + e.parts.length, 0) },
  ];
}

type Kind = "pump" | "spare";
const TITLE = (kind: Kind) => (kind === "pump" ? "Pump shortage report" : "Spare shortage report");

/** The Excel: the EC's cells on its first part's row, blank on the rest (as the sheet they keep). */
export function shortageSheet(ecs: ShortageEc[], filterLine: string, kind: Kind = "pump"): ReportSheet {
  // A Spare has no suction or delivery.
  const pump = kind === "pump";
  // No band of groups over the header, and no summary cards: the sheet as they keep it.
  const Col = (label: string, width: number, _group: string, numeric = false) => ({ label, width, numeric });
  const columns = [
    Col("SO No. / Date", 18, "SO / EC"),
    Col("EC No. / Date", 22, "SO / EC"),
    Col("Internal Model", 26, "Pump"),
    Col(pump ? "Pump Qty" : "Qty", 9, "Pump", true),
    ...(pump ? [Col("Suction", 12, "Pump"), Col("Delivery", 12, "Pump")] : []),
    Col("Part Name", 24, "Shortage"),
    Col("MOC", 12, "Shortage"),
    Col("Shortage Qty", 10, "Shortage", true),
    Col("Remarks", 34, "Shortage"),
  ];
  const rows: ReportSheet["rows"] = ecs.flatMap((e) =>
    e.parts.map((p, i) => {
      const first = i === 0;
      const cells: [SheetCell, Tone | null, boolean?][] = [
        [first ? [e.so, e.soDate].filter(Boolean).join("\n") : null, null, true],
        [first ? [e.ec, e.ecDate].filter(Boolean).join("\n") || null : null, null, true],
        [first ? e.model || null : null, null],
        [first ? e.qty : null, null],
        ...(pump
          ? ([
              [first ? e.suction || null : null, null],
              [first ? e.delivery || null : null, null],
            ] as [SheetCell, Tone | null][])
          : []),
        [p.name || null, null, true],
        [p.moc || null, null],
        [p.qty, "red", true],
        [first ? e.remarks || null : null, null],
      ];
      return { cells: cells.map((c) => c[0]), tones: cells.map((c) => c[1]), bold: cells.map((c) => !!c[2]), repeat: !first };
    })
  );
  return { title: TITLE(kind), filterLine, summary: { tiles: [], counts: [] }, columns, soColumns: pump ? 6 : 4, rows };
}

/** The PDF: the same lines on A4. */
export function shortageReport(ecs: ShortageEc[], filterLine: string, kind: Kind = "pump"): Report {
  const pump = kind === "pump";
  const two = (a: string, b: string): Cell => (a || b ? { text: a, lines: [{ text: a || "—" }, ...(b ? [{ text: b, small: true }] : [])] } : { text: "" });
  // Sums to the page's 770 points.
  const W = pump ? [74, 92, 100, 40, 54, 54, 100, 56, 46, 154] : [80, 100, 130, 40, 120, 70, 50, 180];
  const labels = pump
    ? ["SO No. / Date", "EC No. / Date", "Internal Model", "Pump Qty", "Suction", "Delivery", "Part Name", "MOC", "Short Qty", "Remarks"]
    : ["SO No. / Date", "EC No. / Date", "Internal Model", "Qty", "Part Name", "MOC", "Short Qty", "Remarks"];
  return {
    title: TITLE(kind),
    filterLine,
    tiles: tiles(ecs),
    columns: labels.map((label, i) => ({ label, width: W[i] })),
    empty: pump ? "No pump EC is short of parts." : "No Spare EC is short of parts.",
    rows: ecs.flatMap((e) =>
      e.parts.map((p, i): Cell[] => {
        const first = i === 0;
        return [
          first ? { ...two(e.so, e.soDate), bold: true } : { text: "" },
          first ? { ...two(e.ec, e.ecDate), bold: true } : { text: "" },
          { text: first ? e.model : "" },
          { text: first && e.qty != null ? String(e.qty) : "" },
          ...(pump ? [{ text: first ? e.suction : "" }, { text: first ? e.delivery : "" }] : []),
          { text: p.name, bold: true },
          { text: p.moc },
          { text: p.qty != null ? String(p.qty) : "", color: C.red, bold: true },
          { text: first ? e.remarks : "" },
        ];
      })
    ),
  };
}
