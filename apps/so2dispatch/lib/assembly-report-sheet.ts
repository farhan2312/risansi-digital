import "server-only";
import { C, assemblyReport, type Cell, type Report } from "@/lib/dept-report-pdf";
import { alignmentText, asmLotText, day, statusTone, type ReportSheet, type SheetCell, type Tone } from "@/lib/planning-report-sheet";
import { PUMP_LIKE, READY_LOT_LIMIT } from "@/lib/order-schema";
import { LOT_PACKING_PENDING, alignmentLotText, ecDone, ecReadyLots, ecStageStatus, latestPumpLot, pendingRemarks, pumpLotsFromEcs, soStatuses, type PumpLot } from "@/lib/assembly";
import { lotNosLabel, lotOnSlip } from "@/lib/ready-lots";
import type { PumpSummary } from "@/lib/pump-summary";

// Assembly & Packing's report as a sheet — what the Excel holds and what the
// pop-up's Excel view shows. Spare: the PDF's lines, one per SO. Pump: every
// column of the Pump view but Chat, one row per pump EC (its SO's columns
// repeated on each, so the sheet filters cleanly).

type Row = Record<string, unknown>;

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const num = (v: unknown) => Number(v ?? 0) || 0;

const toneOf = (c: Cell): Tone | null =>
  c.color === C.red ? "red" : c.color === C.green ? "green" : c.color === C.amber ? "amber" : c.color === C.blue ? "blue" : null;

/** Spare: the PDF's columns and lines. */
export function assemblySpareSheet(rows: Row[], filterLine: string): ReportSheet {
  const r = assemblyReport(rows, filterLine, "Spare assembly & packing report");
  const numeric = new Set(["Sl.", "ECs"]);
  return {
    title: r.title,
    filterLine,
    summary: {
      tiles: r.tiles.map((t) => ({ label: t.label, value: Number(t.value) || 0, tone: t.color ? toneOf({ text: "", color: t.color }) ?? undefined : undefined })),
      counts: r.breakdown?.line ? [{ label: r.breakdown.label, text: r.breakdown.line }] : [],
    },
    // The PDF's widths are points: about five to an Excel character.
    columns: r.columns.map((c) => ({ label: c.label, width: Math.max(7, Math.round(c.width / 5)), numeric: numeric.has(c.label) })),
    rows: r.rows.map((cells) => ({
      cells: cells.map((c, i): SheetCell => {
        const text = c.lines ? c.lines.map((l) => l.text).filter(Boolean).join("\n") : c.text;
        return numeric.has(r.columns[i].label) && /^\d+$/.test(text) ? Number(text) : text || null;
      }),
      // A stacked cell takes its first line's colour.
      tones: cells.map((c) => (c.lines?.length ? toneOf(c.lines[0]) : toneOf(c))),
      bold: cells.map((c) => !!c.bold),
    })),
  };
}

/** The SO's base plate or wooden box, as its cell reads. */
function plateOrBox(head: Record<string, unknown>, w: "base_plate" | "wooden_box"): [SheetCell, Tone | null] {
  const t = alignmentText(head.alignment as PumpSummary["alignment"] | undefined, w);
  return [t || null, t && t !== "No" ? statusTone(t.replace(/^[^:]*: /, "")) : null];
}

/** Each lot's planned date for a stage, as the Planned Date cell reads. */
function plannedText(lots: PumpLot[], stage: "assembly" | "packing"): string {
  return lots
    .map((l) => {
      const date = stage === "assembly" ? l.assembly_plan_date : l.packing_plan_date;
      if (!date) return "";
      const shift = stage === "assembly" ? l.assembly_shift : l.packing_shift;
      const done = stage === "assembly" ? l.assembled_date : l.packed_date;
      return [
        `L${l.n} ${day(date)}`,
        shift,
        stage === "packing" && l.pdi ? `PDI ${l.pdi}` : "",
        done ? `${stage === "assembly" ? "Assembled" : "Packed"} ${day(done)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    })
    .filter(Boolean)
    .join("\n");
}

/** A stage's status, then why it is pending, lot by lot. */
const withPending = (status: string, lots: PumpLot[], stage: "assembly" | "packing") =>
  [status, ...pendingRemarks(lots, stage).map((r) => `L${r.n} ${r.text}`)].join("\n");

const stageTone = (s: string): Tone | null =>
  /^hold/i.test(s) ? "red" : /^(fully|assembled|packed)/i.test(s) ? "green" : /^partial/i.test(s) ? "blue" : s ? "amber" : null;

/** A lot's assembly, as the Assembly page's lot reads: how many assembled, the day (or plan), its alignment. */
function asmOnlyText(lot: PumpLot | undefined): string {
  if (!lot) return "";
  const qty = lot.ecs.reduce((t, e) => t + e.qty, 0);
  const assembled = lot.ecs.reduce((t, e) => t + e.assembled, 0);
  const align = alignmentLotText(lot);
  return [
    lot.assembled_date ? "Assembled" : assembled > 0 ? "Partially assembled" : "Assembly pending",
    qty > 0 ? `Qty ${qty} · Assembled ${assembled}` : "",
    lot.assembled_date ? `Assembled ${day(lot.assembled_date)}` : lot.assembly_plan_date ? `Plan ${day(lot.assembly_plan_date)}` : "",
    align ? `Alignment: ${align}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** …and its packing, as the Packing page's: packed (and on a slip) or its plan. */
function packOnlyText(lot: PumpLot | undefined, slips: Row[]): string {
  if (!lot) return "";
  const qty = lot.ecs.reduce((t, e) => t + e.qty, 0);
  return [
    lot.packed_date ? "Packed" : lot.pack_status === LOT_PACKING_PENDING ? LOT_PACKING_PENDING : lot.pack_status || "Packing pending",
    qty > 0 ? `Qty ${qty} · Packed ${lot.packed_date ? qty : 0}` : "",
    lot.packed_date ? `Packed ${day(lot.packed_date)}` : lot.packing_plan_date ? `Plan ${day(lot.packing_plan_date)}` : "",
    lot.pdi ? `PDI ${lot.pdi}` : "",
    lot.packed_date && !lotOnSlip(lot.n, slips) ? "No slip" : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Each lot needing alignment, its planned or actual day, a line each. */
function alignDaysText(lots: PumpLot[], which: "plan" | "done"): string {
  const yes = lots.filter((l) => l.ecs.length > 0 && l.final_alignment === "Yes");
  return yes
    .map((l) => {
      const d = which === "plan" ? l.alignment_plan_date : l.alignment_date;
      return `${yes.length > 1 ? `L${l.n} ` : ""}${d ? day(d) : "—"}`;
    })
    .join("\n");
}

/**
 * Pump: the page's columns but Chat, one row per pump EC — Assembly's report
 * its assembly, base plate and alignment; Packing's its packing, wooden box,
 * slips and dispatch (stage); both without one.
 */
export function assemblyPumpSheet(rows: Row[], filterLine: string, stage?: "assembly" | "packing"): ReportSheet {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (!PUMP_LIKE.includes(str(r.item_type))) continue;
    const k = str(r.order_id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  // Lot 1 to n, as many as any SO here has, at least READY_LOT_LIMIT — as the view.
  const lotNs = Array.from(
    { length: Math.max(READY_LOT_LIMIT, ...[...groups.values()].map((ecs) => pumpLotsFromEcs(ecs).length)) },
    (_, i) => i + 1
  );

  // A column's stage: Assembly's or Packing's alone; both when not given.
  const Col = (label: string, width: number, group: string, numeric = false, only?: "assembly" | "packing") => ({ label, width, group, numeric, only });
  const A = "assembly" as const;
  const P = "packing" as const;
  const columns = [
    Col("Sl.", 7, "SO", true),
    Col("SO No.", 18, "SO"),
    Col("SO Date", 12, "SO"),
    Col("PPC Status", 16, "SO"),
    Col("Readiness Date", 13, "SO"),
    ...lotNs.map((n) => Col(`Lot ${n}`, 30, "Lots")),
    Col("Latest Lot", 30, "Lots"),
    Col("Assembly Status", 18, "Assembly", false, A),
    Col("Assembly Planned Date", 30, "Assembly", false, A),
    Col("Base Plate", 16, "Base Plate", false, A),
    Col("Alignment", 26, "Alignment", false, A),
    Col("Alignment Planned", 14, "Alignment", false, A),
    Col("Alignment Actual", 14, "Alignment", false, A),
    Col("Packing Status", 18, "Packing", false, P),
    Col("Packing Planned Date", 30, "Packing", false, P),
    Col("Wooden Box", 34, "Packing", false, P),
    Col("Packing Slips", 30, "Packing", false, P),
    Col("Dispatch Status", 18, "Dispatch", false, P),
    Col("EC No.", 20, "EC"),
    Col("Internal Model", 24, "EC"),
    Col("EC Date", 12, "EC"),
    Col("Assembly Readiness Date", 14, "EC", false, A),
    Col("Qty", 8, "EC", true),
    Col("Ready", 8, "EC", true, A),
    Col("Assembled", 10, "EC", true),
    Col("Assembly", 18, "EC", false, A),
    Col("Packed", 8, "EC", true, P),
    Col("Packing", 18, "EC", false, P),
  ];

  const out: ReportSheet["rows"] = [];
  const bySoAssembly = new Map<string, number>();
  const bySoPacking = new Map<string, number>();
  let ecCount = 0;
  let pumps = 0;
  let held = 0;
  let noSlip = 0;
  for (const ecs of groups.values()) {
    const head = ecs[0];
    const hold = str(head.clearance_status) === "Hold";
    const lots = pumpLotsFromEcs(ecs);
    const ecList = ecs.map((r) => ({ id: str(r.id), quantity: num(((r.ec ?? {}) as Row).quantity) }));
    const so = soStatuses(ecList, lots);
    const slips = (Array.isArray(head.so_child_rows) ? head.so_child_rows : []) as Row[];
    const numbered = slips.filter((s) => str(s.packing_slip_no));
    if (hold) held++;
    bySoAssembly.set(hold ? "Hold" : so.assembly, (bySoAssembly.get(hold ? "Hold" : so.assembly) ?? 0) + 1);
    bySoPacking.set(hold ? "Hold" : so.packing, (bySoPacking.get(hold ? "Hold" : so.packing) ?? 0) + 1);
    noSlip += lots.filter((l) => l.packed_date && asmLotText(l, slips).endsWith("No slip")).length;

    const asm = hold ? "HOLD" : so.assembly;
    const pack = hold ? "HOLD" : so.packing;
    const dispatch = hold ? "HOLD" : numbered.length ? str(head.so_dispatch_status) || "Pending" : "Not at Dispatch yet";
    const ppc = str(head.ppc_status);
    // A lot as the stage's page reads it; both stages' on the joint report.
    const lotText = (l: PumpLot | undefined) =>
      stage === "assembly" ? asmOnlyText(l) : stage === "packing" ? packOnlyText(l, slips) : asmLotText(l, slips, true);
    const soCells: [SheetCell, Tone | null][] = [
      [Number(head.sl_no) || str(head.sl_no) || null, null],
      [str(head.so_no) || `#${str(head.sl_no)}`, null],
      [day(head.so_date) || null, null],
      [ppc || null, ppc ? statusTone(ppc) : null],
      [day(head.planning_readiness_date) || null, null],
      ...lotNs.map((n): [SheetCell, Tone | null] => {
        const t = lotText(lots.find((l) => l.n === n));
        return [t || null, t ? (t.endsWith("No slip") ? "red" : statusTone(t)) : null];
      }),
      ((): [SheetCell, Tone | null] => {
        const last = latestPumpLot(lots);
        const t = lotText(last);
        return [t && last ? `Lot ${last.n}\n${t}` : null, t ? (t.endsWith("No slip") ? "red" : statusTone(t)) : null];
      })(),
      [withPending(asm, lots, "assembly"), stageTone(asm)],
      [plannedText(lots, "assembly") || null, null],
      plateOrBox(head, "base_plate"),
      // Each lot's alignment, a line each.
      [
        lots
          .filter((l) => l.ecs.length > 0 && alignmentLotText(l))
          .map((l) => `L${l.n} ${alignmentLotText(l)}`)
          .join("\n") || null,
        null,
      ],
      [alignDaysText(lots, "plan") || null, null],
      [alignDaysText(lots, "done") || null, /\d/.test(alignDaysText(lots, "done")) ? "green" : null],
      [withPending(pack, lots, "packing"), stageTone(pack)],
      [plannedText(lots, "packing") || null, null],
      plateOrBox(head, "wooden_box"),
      [
        numbered.length
          ? numbered
              .map((s) => [str(s.packing_slip_no), day(s.packing_slip_date), lotNosLabel(s.lot_nos)].filter(Boolean).join(" · "))
              .join("\n")
          : null,
        null,
      ],
      [dispatch, dispatch === "HOLD" ? "red" : /^fully/i.test(dispatch) ? "green" : /lot/i.test(dispatch) ? "blue" : "amber"],
    ];
    ecs.forEach((r, k) => {
      const ec = (r.ec ?? {}) as Row;
      const quantity = num(ec.quantity);
      const d = ecDone(lots, str(r.id));
      const ecAsm = hold ? "HOLD" : ecStageStatus(d.assembled, quantity, "assembly");
      const ecPack = hold ? "HOLD" : ecStageStatus(d.packed, quantity, "packing");
      ecCount++;
      pumps += quantity;
      const ecCells: [SheetCell, Tone | null][] = [
        [str(r.ec_no) || str(ec.ec_no) || null, null],
        [str(ec.internal_model) || null, null],
        [day(ec.ec_date) || null, null],
        // Lot by lot: the lots this EC has a share in (its own date when it has no lots).
        [
          (() => {
            const mine = ecReadyLots(lots, str(r.id));
            return mine.length ? mine.map((l) => `L${l.n} ${day(l.date)} ×${l.qty}`).join("\n") : day(r.planning_readiness_date);
          })() || null,
          null,
        ],
        [quantity || null, null],
        [num(r.ready_qty), null],
        [d.assembled, null],
        [ecAsm, stageTone(ecAsm)],
        [d.packed, null],
        [ecPack, stageTone(ecPack)],
      ];
      const cells = [...soCells, ...ecCells];
      out.push({
        cells: cells.map((c) => c[0]),
        tones: cells.map((c) => c[1]),
        bold: columns.map((c, i) => c.label === "SO No." || c.label === "EC No." || cells[i][1] === "red"),
        repeat: k > 0,
      });
    });
  }
  const line = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}: ${n}`).join("   ·   ");
  // The stage's columns alone, its rows cut to them.
  const keep = columns.map((c) => !stage || !c.only || c.only === stage);
  const pick = <T,>(list: T[]) => list.filter((_, i) => keep[i]);
  const shown = pick(columns).map((c) => ({ label: c.label, width: c.width, group: c.group, numeric: c.numeric }));
  const tiles: ReportSheet["summary"]["tiles"] = [
    { label: "SOs", value: groups.size },
    { label: "Pump ECs", value: ecCount },
    { label: "Pumps", value: pumps },
    ...(stage !== "packing"
      ? [
          { label: "Partial assembled", value: bySoAssembly.get("Partial assembled") ?? 0, tone: "blue" as const },
          { label: "Fully assembled", value: bySoAssembly.get("Fully assembled") ?? 0, tone: "green" as const },
        ]
      : []),
    ...(stage !== "assembly"
      ? [
          { label: "Fully packed", value: bySoPacking.get("Fully packed") ?? 0, tone: "green" as const },
          { label: "Packed, no slip", value: noSlip, tone: "red" as const },
        ]
      : []),
    { label: "Hold", value: held, tone: "red" },
  ];
  return {
    title: stage === "assembly" ? "Pump assembly report" : stage === "packing" ? "Pump packing report" : "Pump assembly & packing report",
    filterLine,
    summary: {
      tiles,
      counts: [
        ...(stage !== "packing" ? [{ label: "SOs by assembly", text: line(bySoAssembly) }] : []),
        ...(stage !== "assembly" ? [{ label: "SOs by packing", text: line(bySoPacking) }] : []),
      ],
    },
    columns: shown,
    rows: out.map((r) => ({ ...r, cells: pick(r.cells), tones: pick(r.tones), bold: pick(r.bold) })),
    soColumns: shown.findIndex((c) => c.label === "EC No."),
  };
}

const TONE_RGB: Record<Tone, Cell["color"]> = { red: C.red, green: C.green, amber: C.amber, blue: C.blue } as Record<Tone, Cell["color"]>;

/**
 * The Pump report's PDF, from its sheet: one line per SO, its SO columns (the
 * numbered lots left to the Excel — Latest Lot stands for them), widths
 * shared out over the A4 landscape page.
 */
export function pumpSheetReport(sheet: ReportSheet): Report {
  const n = sheet.soColumns ?? sheet.columns.length;
  const idx = sheet.columns.slice(0, n).flatMap((c, i) => (/^Lot \d+$/.test(c.label) ? [] : [i]));
  const total = idx.reduce((t, i) => t + sheet.columns[i].width, 0) || 1;
  return {
    title: sheet.title,
    filterLine: sheet.filterLine,
    tiles: sheet.summary.tiles.map((t) => ({ label: t.label, value: t.value, color: t.tone ? TONE_RGB[t.tone] : undefined })),
    breakdown: sheet.summary.counts.length ? { label: "", line: sheet.summary.counts.map((c) => `${c.label} — ${c.text}`).join("   |   ") } : undefined,
    columns: idx.map((i) => ({ label: sheet.columns[i].label, width: (sheet.columns[i].width / total) * 770 })),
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
    empty: "No pump SO here.",
  };
}
