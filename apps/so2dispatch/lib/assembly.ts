// Assembly, then packing, of a pump SO — lot by lot, following Planning's
// readiness lots (order_ready_lots, one row per EC per lot, each EC's share
// in qty). A lot is assembled EC by EC: entries that each pick an EC of the
// lot and how many of it, on a day and shift, ticked Assembled with the day
// (order_lot_assembly; an EC's share may take several). Once all of the lot
// is assembled it is packed as one, on a day and shift with or without a PDI.
// The EC's and the SO's status follow. Shared by the browser and the
// server; SQL twins below.

import { addWorkdays, workdaysBetween } from "@/lib/workdays";

export type Stage = "assembly" | "packing";

/**
 * The Alignment on a pump SO. It needs a base plate when an EC says so (Base
 * Plate on the EC form), and a wooden box when its Packing Requirement is
 * Wooden Box; Assembly & Packing tracks each, and its own Yes or No stands
 * over either (base_plate_override, wooden_box_override).
 */
export const BASE_PLATE_STATUSES = ["Pending", "Fabrication", "Manufactured"];

/** A pump SO's base plate steps over an SO alias: each status reached with its latest day, in process order. */
export function basePlateStepsSql(o = "o"): string {
  return `(SELECT COALESCE(jsonb_agg(jsonb_build_object('status', s.status, 'date', to_char(s.stage_date, 'YYYY-MM-DD')) ORDER BY s.ord), '[]'::jsonb)
                    FROM (SELECT DISTINCT ON (h.status) h.status, h.stage_date,
                                 array_position(ARRAY['Pending','Fabrication','Marking','Drilling','Painting','Manufactured'], h.status) AS ord
                            FROM order_base_plate_history h
                           WHERE h.order_id = ${o}.id AND h.stage_date IS NOT NULL
                           ORDER BY h.status, h.changed_at DESC) s)`;
}
export const WOODEN_BOX_SOURCES = ["In house", "Bought out"];
export const WOODEN_BOX_STATUSES = ["Pending", "In plan", "Received"];

/**
 * In house, as Purchase's BOI: what stock covers needs no plan. Stock short of
 * the required quantity, the rest is planned (Pending, In plan, Received).
 * Returns how many are still to plan (0 when stock covers it all).
 */
export function inHouseToPlan(requiredQty: unknown, stockQty: unknown): number {
  const req = Number(String(requiredQty ?? "").trim()) || 0;
  const stock = Number(String(stockQty ?? "").trim()) || 0;
  return Math.max(0, req - stock);
}

/** What the ECs say: Yes when an EC of the SO (alias o) needs a base plate, else No. */
export const basePlateFromEcsSql = (o: string) =>
  `CASE WHEN EXISTS (SELECT 1 FROM order_items bpi WHERE bpi.order_id = ${o}.id AND bpi.base_plate = 'Yes') THEN 'Yes' ELSE 'No' END`;

/** Whether the SO (alias o) has a base plate: Assembly & Packing's word, else the ECs'. */
export const basePlateSql = (o: string) => `COALESCE(${o}.base_plate_override, ${basePlateFromEcsSql(o)})`;

/**
 * The SO's (alias o) wooden boxes taken together: Received once every way
 * (in house, bought out) is, Pending while every way is, else In plan; null
 * before any is entered.
 */
export const woodenBoxStatusSql = (o: string) =>
  `(SELECT CASE WHEN count(*) = 0 THEN NULL WHEN bool_and(wb.status = 'Received') THEN 'Received'
               WHEN bool_and(wb.status = 'Pending') THEN 'Pending' ELSE 'In plan' END
      FROM order_wooden_boxes wb WHERE wb.order_id = ${o}.id)`;

/** When the last of the SO's (alias o) wooden boxes came in, once all have. */
export const woodenBoxReceivedSql = (o: string) =>
  `(SELECT to_char(max(wb.received_date), 'YYYY-MM-DD') FROM order_wooden_boxes wb
     WHERE wb.order_id = ${o}.id HAVING bool_and(wb.status = 'Received'))`;

/** What the Packing Requirement says: Yes for a wooden box, No for other packing, null before it is said. */
export const woodenBoxFromPackingSql = (o: string) =>
  `CASE WHEN ${o}.packing_requirement = 'Wooden Box' THEN 'Yes' WHEN NULLIF(btrim(${o}.packing_requirement), '') IS NOT NULL THEN 'No' END`;

/** Whether the SO (alias o) has a wooden box: Assembly & Packing's word, else the Packing Requirement's. */
export const woodenBoxSql = (o: string) => `COALESCE(${o}.wooden_box_override, ${woodenBoxFromPackingSql(o)})`;

export const ASSEMBLY_SHIFTS = ["Day", "Night"];
export const PDI_CHOICES = ["Yes", "No"];

/** What a pump lot's alignment covers: Assembly picks any of these. */
export const ALIGNMENT_ITEMS = ["Base Plate", "Augur", "Bucket", "Painting", "Finishing"];

/** The alignment items in a stored or sent value (comma-separated), in ALIGNMENT_ITEMS' order. */
export function alignmentItemsOf(value: unknown): string[] {
  const picked = new Set(String(value ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  return ALIGNMENT_ITEMS.filter((i) => picked.has(i.toLowerCase()));
}

/**
 * Whether a pump lot is aligned: always, now. Only a lot from before —
 * marked No, or packed with nothing said — keeps what it had.
 */
export function alignmentNeeded(l: Pick<PumpLot, "final_alignment" | "packed_date">): boolean {
  return l.final_alignment === "Yes" || (l.final_alignment === "" && !l.packed_date);
}

export const EC_ASSEMBLY_STATUSES = ["Pending", "Partially assembled", "Assembled"];
export const SO_ASSEMBLY_STATUSES = ["Assembly pending", "Partial assembled", "Fully assembled"];
export const EC_PACKING_STATUSES = ["Pending", "Partially packed", "Packed"];
export const SO_PACKING_STATUSES = ["Packing pending", "Partially packed", "Fully packed"];

/** The URL params the SO status filters live under. */
export const ASSEMBLY_STATUS_KEY = "asm";
export const PACKING_STATUS_KEY = "pkg";

export const STAGE_WORDS: Record<Stage, { title: string; done: string; ec: string[]; so: string[] }> = {
  assembly: { title: "Assembly", done: "Assembled", ec: EC_ASSEMBLY_STATUSES, so: SO_ASSEMBLY_STATUSES },
  packing: { title: "Packing", done: "Packed", ec: EC_PACKING_STATUSES, so: SO_PACKING_STATUSES },
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const day = (v: unknown) => str(v).slice(0, 10);

/** One assembly entry of a lot: an EC of it, how many, planned when, and assembled when. */
export type AsmEntry = {
  /** Its row id once saved; blank for a new one. */
  id: string;
  /** The EC's row of the lot (order_ready_lots.id). */
  lot_row_id: string;
  item_id: string;
  qty: number;
  plan_date: string;
  shift: string;
  assembled_date: string;
};

/** One of the SO's lots, with its ECs and both stages. */
export type PumpLot = {
  n: number;
  status: string;
  ready_date: string;
  /**
   * The ECs in the lot: how many of each, the EC's row of the lot, and how
   * many of those are assembled (none named on a lot from before ECs were).
   */
  ecs: { id: string; qty: number; row_id: string; assembled: number }[];
  /** Its assembly entries, oldest first. */
  entries: AsmEntry[];
  /** Its next planned assembly day and shift (the last, once all is assembled); assembled once all of it is. */
  assembly_plan_date: string;
  assembly_shift: string;
  assembled_date: string;
  /** Why its assembly was pending: kept and shown even once it is assembled. */
  asm_remarks: string;
  packing_plan_date: string;
  packing_shift: string;
  pdi: string;
  /** Alignment needed: Yes on every pump lot now (No, or blank, only on a lot packed before). */
  final_alignment: string;
  /** What its alignment covers (ALIGNMENT_ITEMS, comma-separated). */
  alignment_items: string;
  /** When it is planned, and the day it was done — only once the lot is assembled. */
  alignment_plan_date: string;
  alignment_date: string;
  packed_date: string;
  /** What Assembly & Packing chose for it (LOT_PACKING_STATUSES); blank until then. */
  pack_status: string;
  pack_remarks: string;
  /** Why it was packed past Packing's 24-hour TAT (PACKING_TAT_REASONS), and remarks for Others. */
  packing_tat_reason: string;
  packing_tat_remarks: string;
  /** Why it was aligned past Alignment's TAT (ALIGNMENT_TAT_REASONS), and remarks for Others. */
  alignment_tat_reason: string;
  alignment_tat_remarks: string;
  /** Central Visibility's To Be Dispatch Date for the lot (Dispatch Plan), and who set it; blank: the SO's stands. */
  dispatch_target: string;
  dispatch_target_by: string;
  /** Planning changed the lot after it was packed: what changed; blank when not. */
  recheck_note: string;
  /** Assembly & Packing has checked it: the packing still stands. */
  recheck_ok?: boolean;
};

/** The SO's lots from its pump ECs' lot rows: lot n is each EC's n-th row. */
export function pumpLotsFromEcs(ecRows: Row[]): PumpLot[] {
  const per = ecRows.map((ec) => ({
    id: str(ec.id),
    rows: Array.isArray(ec.ready_lots) ? (ec.ready_lots as Row[]) : [],
  }));
  const count = Math.max(0, ...per.map((p) => p.rows.length));
  const lots: PumpLot[] = [];
  for (let i = 0; i < count; i++) {
    const rows = per.map((p) => p.rows[i]).filter(Boolean);
    // The lot's own values are the same on every EC's row; the first that has one stands.
    const pick = (k: string) => rows.map((r) => str(r[k])).find(Boolean) ?? "";
    // Its assembly entries ride on each EC's row of it (asm).
    const entries: AsmEntry[] = per.flatMap((p) => {
      const row = p.rows[i];
      const list = row && Array.isArray(row.asm) ? (row.asm as Row[]) : [];
      return list.map((e) => ({
        id: str(e.id),
        lot_row_id: str(row.id),
        item_id: p.id,
        qty: Number(e.qty ?? 0) || 0,
        plan_date: day(e.plan_date),
        shift: str(e.shift),
        assembled_date: day(e.assembled_date),
      }));
    });
    const ecs = per
      .map((p) => ({ id: p.id, qty: Number(p.rows[i]?.qty ?? 0) || 0, row_id: str(p.rows[i]?.id), assembled: 0 }))
      .filter((e) => e.qty > 0);
    const asm = lotAssembly(ecs, entries);
    lots.push({
      n: i + 1,
      status: pick("status"),
      ready_date: day(pick("ready_date")),
      ecs: ecs.map((e) => ({ ...e, assembled: asm.assembled[e.id] ?? 0 })),
      entries,
      assembly_plan_date: asm.plan_date,
      assembly_shift: asm.shift,
      assembled_date: asm.assembled_date,
      asm_remarks: pick("assembly_remarks"),
      packing_plan_date: day(pick("packing_plan_date")),
      packing_shift: pick("packing_shift"),
      pdi: pick("pdi"),
      final_alignment: pick("final_alignment"),
      alignment_items: alignmentItemsOf(pick("alignment_items")).join(", "),
      alignment_plan_date: day(pick("alignment_plan_date")),
      alignment_date: day(pick("alignment_date")),
      packed_date: day(pick("packed_date")),
      pack_status: pick("pump_packing_status") || (pick("packed_date") ? LOT_PACKED : ""),
      pack_remarks: pick("packing_remarks"),
      packing_tat_reason: pick("packing_tat_reason"),
      packing_tat_remarks: pick("packing_tat_remarks"),
      alignment_tat_reason: pick("alignment_tat_reason"),
      alignment_tat_remarks: pick("alignment_tat_remarks"),
      dispatch_target: day(pick("final_dispatch_target_date")),
      dispatch_target_by: pick("final_dispatch_target_by"),
      recheck_note: rows.some((r) => str(r.recheck_at)) ? pick("recheck_note") || "Planning changed the lot" : "",
    });
  }
  return lots;
}

/**
 * A lot's assembly from its entries: how many of each EC are assembled; the
 * lot's assembled day once every EC's share is (the last entry's), else
 * blank; and its next planned day and shift (the last, once all is done).
 */
/**
 * Assembly entries the lots no longer hold: on an EC's row of a lot that no
 * longer has a share of it (Planning took its quantity), or more of an EC
 * than its share now is.
 */
export function staleAssembly(lots: Pick<PumpLot, "ecs" | "entries">[]): AsmEntry[] {
  return lots.flatMap((l) =>
    l.entries.filter((e) => {
      const x = l.ecs.find((y) => y.row_id === e.lot_row_id);
      if (!x) return true;
      return l.entries.filter((o) => o.lot_row_id === x.row_id).reduce((t, o) => t + o.qty, 0) > x.qty;
    })
  );
}

/**
 * Planning's lots about to be saved over a pump SO's ECs (their rows with each
 * lot's assembly, asm): the lots Assembly has recorded on whose quantity of an
 * EC changes, or which go — as saveReadyLots flags them. A lot added, or only
 * its status or date changed, is no clash.
 */
export function lotAssemblyClashes(ecRows: Row[], lots: { ecs?: Record<string, number> }[]): string[] {
  return ecRows.flatMap((ec) => {
    const id = str(ec.id);
    const rows = Array.isArray(ec.ready_lots) ? (ec.ready_lots as Row[]) : [];
    const said = rows.flatMap((row, i) => {
      const asm = (Array.isArray(row.asm) ? (row.asm as Row[]) : []).reduce((t, e) => t + (Number(e.qty) || 0), 0);
      if (asm <= 0) return [];
      const lot = lots[i];
      if (!lot) return [`Lot ${i + 1} removed (${asm} assembled)`];
      const was = Number(row.qty ?? 0) || 0;
      const now = lot.ecs ? (lot.ecs[id] ?? 0) : 0;
      return now !== was ? [`Lot ${i + 1}: ${was} → ${now} (${asm} assembled)`] : [];
    });
    return said.length ? [`${str(ec.ec_no) || "EC"}: ${said.join("; ")}`] : [];
  });
}

export function lotAssembly(
  ecs: { id: string; qty: number }[],
  entries: Pick<AsmEntry, "item_id" | "qty" | "plan_date" | "shift" | "assembled_date">[]
): { assembled: Record<string, number>; assembled_date: string; plan_date: string; shift: string } {
  const assembled: Record<string, number> = {};
  for (const e of entries) if (e.assembled_date) assembled[e.item_id] = (assembled[e.item_id] ?? 0) + e.qty;
  const full = ecs.length > 0 && ecs.every((e) => (assembled[e.id] ?? 0) >= e.qty);
  const byPlan = (a: { plan_date: string }, b: { plan_date: string }) => a.plan_date.localeCompare(b.plan_date);
  const open = entries.filter((e) => !e.assembled_date && e.plan_date).sort(byPlan);
  const next = open[0] ?? entries.filter((e) => e.plan_date).sort(byPlan).pop();
  return {
    assembled,
    assembled_date: full ? (entries.map((e) => e.assembled_date).filter(Boolean).sort().pop() ?? "") : "",
    plan_date: next?.plan_date ?? "",
    shift: next?.shift ?? "",
  };
}

/**
 * How far a pump EC has got, for the eye: its readiness (Ready Qty against
 * its quantity) until Assembly & Packing has started on it, then how much is
 * assembled, then packed. Shown only — the saved Actual Pump Status, and
 * every count, stay on readiness.
 */
export function pumpEcStage(readyStatus: string, quantity: number, done: { assembled: number; packed: number }): string {
  if (done.packed > 0) return quantity > 0 && done.packed >= quantity ? "Fully packed" : "Partially packed";
  if (done.assembled > 0) return quantity > 0 && done.assembled >= quantity ? "Fully assembled" : "Partially assembled";
  return readyStatus;
}

/** How many of an EC the lots have assembled, and packed. */
export function ecDone(lots: PumpLot[], ecId: string): { assembled: number; packed: number } {
  return lots.reduce(
    (t, l) => {
      const e = l.ecs.find((x) => x.id === ecId);
      return {
        assembled: t.assembled + (e?.assembled ?? 0),
        packed: t.packed + (l.packed_date ? (e?.qty ?? 0) : 0),
      };
    },
    { assembled: 0, packed: 0 }
  );
}

/** An EC's status in a stage, from how many are done against its quantity. */
export function ecStageStatus(done: number, quantity: number, stage: Stage): string {
  const [pending, partial, full] = STAGE_WORDS[stage].ec;
  if (done <= 0) return pending;
  return quantity > 0 && done >= quantity ? full : partial;
}

/** The SO's status in a stage, from its ECs'. */
export function soStageStatus(ecStatuses: string[], stage: Stage): string {
  const [ecPending, , ecFull] = STAGE_WORDS[stage].ec;
  const [pending, partial, full] = STAGE_WORDS[stage].so;
  if (ecStatuses.length > 0 && ecStatuses.every((s) => s === ecFull)) return full;
  if (ecStatuses.some((s) => s !== ecPending)) return partial;
  return pending;
}

/** The SO's two statuses from its ECs (each with its quantity) and lots, and how many of its pumps are assembled. */
export function soStatuses(
  ecs: { id: string; quantity: number }[],
  lots: PumpLot[]
): { assembly: string; packing: string; pumps: number; assembled: number } {
  const per = ecs.map((e) => ({ e, d: ecDone(lots, e.id) }));
  return {
    assembly: soStageStatus(per.map(({ e, d }) => ecStageStatus(d.assembled, e.quantity, "assembly")), "assembly"),
    packing: soStageStatus(per.map(({ e, d }) => ecStageStatus(d.packed, e.quantity, "packing")), "packing"),
    pumps: per.reduce((t, { e }) => t + Math.max(e.quantity, 0), 0),
    // No EC counts more assembled than its quantity.
    assembled: per.reduce((t, { e, d }) => t + Math.min(d.assembled, Math.max(e.quantity, 0)), 0),
  };
}

/** The remarks of the lots still pending in a stage, for its Status column; none once the lot is done. */
export function pendingRemarks(lots: PumpLot[], stage: Stage): { n: number; text: string }[] {
  return lots.flatMap((l) => {
    const done = stage === "assembly" ? l.assembled_date : l.packed_date;
    const text = (stage === "assembly" ? l.asm_remarks : l.pack_remarks).trim();
    return !done && text ? [{ n: l.n, text }] : [];
  });
}

/** A lot's alignment as its cell reads: No; Aligned on a day; or Pending, with its plan (awaiting assembly until it is). */
export function alignmentLotText(
  l: Pick<PumpLot, "final_alignment" | "alignment_plan_date" | "alignment_date" | "assembled_date"> & { alignment_items?: string }
): string {
  if (l.final_alignment === "No") return "Not needed";
  if (l.final_alignment !== "Yes") return "";
  const items = l.alignment_items ? ` · ${l.alignment_items}` : "";
  if (l.alignment_date) return `Aligned ${shortDay(l.alignment_date)}${items}`;
  const plan = l.alignment_plan_date ? ` · plan ${shortDay(l.alignment_plan_date)}` : "";
  return `${l.assembled_date ? "Pending" : "Awaiting assembly"}${plan}${items}`;
}
/**
 * An EC's alignment, one status for the EC from the lots it has a share in:
 * Not needed; Aligned (all its pumps needing it, the last day); Partially
 * aligned (how many of how many); else Pending, or Awaiting assembly while
 * none of it is assembled — with the next plan date.
 */
export function ecAlignment(
  lots: Pick<PumpLot, "ecs" | "final_alignment" | "alignment_plan_date" | "alignment_date" | "assembled_date">[],
  ecId: string
): { status: string; detail: string } | null {
  const mine = lots.flatMap((l) => {
    const x = l.ecs.find((e) => e.id === ecId);
    return x ? [{ l, qty: x.qty }] : [];
  });
  const needed = mine.filter((m) => m.l.final_alignment === "Yes");
  if (needed.length === 0) return mine.some((m) => m.l.final_alignment === "No") ? { status: "Not needed", detail: "" } : null;
  const total = needed.reduce((t, m) => t + m.qty, 0);
  const done = needed.filter((m) => m.l.alignment_date);
  const aligned = done.reduce((t, m) => t + m.qty, 0);
  if (aligned >= total) {
    const last = done.map((m) => m.l.alignment_date).sort().pop() ?? "";
    return { status: "Aligned", detail: last ? shortDay(last) : "" };
  }
  const plan = needed
    .filter((m) => !m.l.alignment_date && m.l.alignment_plan_date)
    .map((m) => m.l.alignment_plan_date)
    .sort()[0];
  const planText = plan ? `Plan ${shortDay(plan)}` : "";
  if (aligned > 0) return { status: "Partially aligned", detail: [`${aligned}/${total}`, planText].filter(Boolean).join(" · ") };
  const anyAssembled = needed.some((m) => m.l.assembled_date);
  return { status: anyAssembled ? "Pending" : "Awaiting assembly", detail: planText };
}

const shortDay = (v: string) => {
  const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};

/** What Assembly & Packing edits on a lot as a whole: its assembly pending remarks and its packing. */
export type LotStages = Pick<PumpLot, "n" | "asm_remarks" | "packing_plan_date" | "packing_shift" | "pdi" | "final_alignment" | "alignment_items" | "alignment_plan_date" | "alignment_date" | "packed_date" | "pack_status" | "pack_remarks" | "recheck_ok"> &
  Partial<Pick<PumpLot, "packing_tat_reason" | "packing_tat_remarks" | "alignment_tat_reason" | "alignment_tat_remarks">>;

/** Packing's TAT: a pump lot is packed within 24 hours (1 working day, Sunday not counted) of its alignment. */
export const PACKING_TAT_DAYS = 1;
/** Lots packed from this day on owe a reason when late; older ones are not asked for one. */
export const PACKING_TAT_REASON_FROM = "2026-12-24";
export const PACKING_TAT_OTHERS = "Others";
/** Why a lot was packed past Packing's TAT. Others asks for remarks. */
export const PACKING_TAT_REASONS = [
  "Packing material not available",
  "Wooden box not ready",
  "Packed with other lots together",
  "Manpower not available",
  "PDI / inspection pending",
  "Client asked to hold",
  "SO on hold",
  "Due to Holiday",
  PACKING_TAT_OTHERS,
];

const tatDay = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v ?? "") ? v.slice(0, 10) : "");

/**
 * Packing's TAT on one lot: its deadline (aligned + 1 working day, Sunday not
 * counted) and working days past it — of its packed day, or of today while it
 * is not packed. Null until it is aligned.
 */
export function packingTat(alignedOn: string, packedOn: string, today: string): { due: string; late: number; packed: boolean } | null {
  const a = tatDay(alignedOn);
  const due = a ? addWorkdays(a, PACKING_TAT_DAYS) : null;
  if (!a || !due) return null;
  const p = tatDay(packedOn);
  const at = p || tatDay(today) || a;
  return { due, late: Math.max(0, (workdaysBetween(a, at) ?? 0) - PACKING_TAT_DAYS), packed: !!p };
}

/**
 * What a lot being saved still owes Packing's TAT, as an error, or null: a
 * packed day entered or changed past it needs a reason (Others, remarks too).
 */
export function packingTatMissing(lot: LotStages, savedPacked: string): string | null {
  return packingTatProblem({ ...lot, start: lot.alignment_date }, savedPacked, "aligned");
}

/**
 * The same for any lot: `start` is the day its clock starts — aligned (a
 * Pump lot) or ready (a Spare lot).
 */
export function packingTatProblem(
  lot: { n: number; start: string; packed_date: string; packing_tat_reason?: string; packing_tat_remarks?: string },
  savedPacked: string,
  from: "aligned" | "ready"
): string | null {
  const reason = (lot.packing_tat_reason ?? "").trim();
  if (reason && !PACKING_TAT_REASONS.includes(reason)) return `Lot ${lot.n}: choose why it was packed late.`;
  if (!lot.packed_date || lot.packed_date === tatDay(savedPacked)) return null;
  const t = packingTat(lot.start, lot.packed_date, "");
  if (!t || t.late <= 0) return null;
  if (!reason) return `Lot ${lot.n} packed past the 24-hour TAT (${from} + 1 working day): choose why.`;
  if (reason === PACKING_TAT_OTHERS && !(lot.packing_tat_remarks ?? "").trim()) return `Lot ${lot.n}: Others needs TAT remarks.`;
  return null;
}

/** The lot as saved: its reason kept only when it was packed late, its remarks only for Others. */
export function packingTatKept(lot: LotStages): Pick<PumpLot, "packing_tat_reason" | "packing_tat_remarks"> {
  return packingTatKeep(lot.alignment_date, lot.packed_date, lot.packing_tat_reason, lot.packing_tat_remarks);
}

/** The same for any lot, from the day its clock starts. */
export function packingTatKeep(
  start: string,
  packed: string,
  reason0?: string,
  remarks?: string
): { packing_tat_reason: string; packing_tat_remarks: string } {
  const t = packingTat(start, packed, "");
  const reason = t && t.packed && t.late > 0 ? (reason0 ?? "").trim() : "";
  return { packing_tat_reason: reason, packing_tat_remarks: reason === PACKING_TAT_OTHERS ? (remarks ?? "").trim() : "" };
}

/**
 * Alignment's TAT: a pump lot is aligned by its SO's To Be Dispatch Date less
 * 1 working day (Sunday not counted). No To Be Dispatch Date: no TAT.
 */
export const ALIGNMENT_TAT_DAYS = 1;
/** Lots aligned from this day on owe a reason when late; older ones are not asked for one. */
export const ALIGNMENT_TAT_REASON_FROM = "2026-12-25";
export const ALIGNMENT_TAT_OTHERS = "Others";
/** Why a lot was aligned past Alignment's TAT. Others asks for remarks. */
export const ALIGNMENT_TAT_REASONS = [
  "Assembly not complete",
  "Base plate not available",
  "Coupling / guard not available",
  "Motor not available",
  "Manpower not available",
  "To Be Dispatch Date brought forward",
  "Client asked to hold",
  "SO on hold",
  "Due to Holiday",
  ALIGNMENT_TAT_OTHERS,
];

/**
 * Alignment's TAT on one lot: its deadline (To Be Dispatch Date − 1 working
 * day) and working days past it — of its aligned day, or of today while it is
 * not aligned. Null with no To Be Dispatch Date.
 */
/** A lot's To Be Dispatch Date: its own (set on the Dispatch Plan), else its SO's. */
export function lotToBeDispatch(lot: Pick<PumpLot, "dispatch_target"> | undefined | null, soDate: string): string {
  return lot?.dispatch_target || soDate;
}

export function alignmentTat(toBeDispatch: string, alignedOn: string, today: string): { due: string; late: number; aligned: boolean } | null {
  const tbd = tatDay(toBeDispatch);
  const due = tbd ? addWorkdays(tbd, -ALIGNMENT_TAT_DAYS) : null;
  if (!due) return null;
  const a = tatDay(alignedOn);
  const at = a || tatDay(today);
  return { due, late: at ? Math.max(0, workdaysBetween(due, at) ?? 0) : 0, aligned: !!a };
}

/**
 * What a lot being saved still owes Alignment's TAT, as an error, or null: an
 * aligned day entered or changed past it needs a reason (Others, remarks too).
 */
export function alignmentTatMissing(lot: LotStages, savedAligned: string, toBeDispatch: string): string | null {
  const reason = (lot.alignment_tat_reason ?? "").trim();
  if (reason && !ALIGNMENT_TAT_REASONS.includes(reason)) return `Lot ${lot.n}: choose why it was aligned late.`;
  if (!lot.alignment_date || lot.alignment_date === tatDay(savedAligned)) return null;
  const t = alignmentTat(toBeDispatch, lot.alignment_date, "");
  if (!t || t.late <= 0) return null;
  if (!reason) return `Lot ${lot.n} aligned past its TAT (To Be Dispatch Date − 1 working day): choose why.`;
  if (reason === ALIGNMENT_TAT_OTHERS && !(lot.alignment_tat_remarks ?? "").trim()) return `Lot ${lot.n}: Others needs alignment TAT remarks.`;
  return null;
}

/** The lot as saved: its alignment reason kept only when it was aligned late, its remarks only for Others. */
export function alignmentTatKept(lot: LotStages, toBeDispatch: string): Pick<PumpLot, "alignment_tat_reason" | "alignment_tat_remarks"> {
  const t = alignmentTat(toBeDispatch, lot.alignment_date, "");
  const reason = t && t.aligned && t.late > 0 ? (lot.alignment_tat_reason ?? "").trim() : "";
  return { alignment_tat_reason: reason, alignment_tat_remarks: reason === ALIGNMENT_TAT_OTHERS ? (lot.alignment_tat_remarks ?? "").trim() : "" };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The first thing wrong with the lots' assembly entries and packing, or null.
 * `lots` are the SO's lots as they stand (their ECs and shares); `entries`
 * the assembly entries as they are to be saved.
 */
export function lotStagesError(
  lots: Pick<PumpLot, "n" | "status" | "ecs">[],
  stages: LotStages[],
  entries: AsmEntry[]
): string | null {
  if (entries.some((e) => !lots.some((l) => l.ecs.some((x) => x.row_id === e.lot_row_id && x.id === e.item_id)))) {
    return "An assembly entry is for an EC that is not in its lot.";
  }
  for (const l of lots) {
    const n = `Lot ${l.n}`;
    const mine = entries.filter((e) => l.ecs.some((x) => x.row_id === e.lot_row_id));
    // In plan or on Planning's Hold (LOT_NOT_READY_STATUSES): nothing to assemble yet.
    if (mine.length && ["In plan", "Hold"].includes(l.status)) return `${n} is ${l.status}, not ready: nothing to assemble yet.`;
    for (const e of mine) {
      if (!Number.isInteger(e.qty) || e.qty < 1) return `${n}: enter how many to assemble (1 or more).`;
      if (e.plan_date && !ISO.test(e.plan_date)) return `${n}: enter a valid assembly date.`;
      if (e.assembled_date && !ISO.test(e.assembled_date)) return `${n}: enter a valid assembled date.`;
      if (e.shift && !ASSEMBLY_SHIFTS.includes(e.shift)) return `${n}: choose the assembly shift.`;
    }
    for (const x of l.ecs) {
      const picked = mine.filter((e) => e.lot_row_id === x.row_id).reduce((t, e) => t + e.qty, 0);
      if (picked > x.qty) return `${n}: more than the lot's ${x.qty} of an EC picked to assemble.`;
    }
    const s = stages.find((st) => st.n === l.n);
    if (!s) continue;
    for (const [k, label] of [
      ["packing_plan_date", "packing plan date"],
      ["packed_date", "packed date"],
    ] as const) {
      if (s[k] && !ISO.test(s[k])) return `${n}: enter a valid ${label}.`;
    }
    if (s.packing_shift && !ASSEMBLY_SHIFTS.includes(s.packing_shift)) return `${n}: choose the packing shift.`;
    if (s.pdi && !PDI_CHOICES.includes(s.pdi)) return `${n}: choose PDI Yes or No.`;
    if (s.final_alignment && !PDI_CHOICES.includes(s.final_alignment)) return `${n}: alignment is not Yes or No.`;
    if (s.alignment_items && alignmentItemsOf(s.alignment_items).length !== s.alignment_items.split(",").filter((x) => x.trim()).length) {
      return `${n}: choose what the alignment covers from ${ALIGNMENT_ITEMS.join(", ")}.`;
    }
    const assembled = lotAssembly(l.ecs, mine).assembled_date;
    // Alignment: planned and done only when needed; done only once all of the lot is assembled.
    if (s.final_alignment === "Yes") {
      if (s.alignment_plan_date && !ISO.test(s.alignment_plan_date)) return `${n}: enter a valid alignment plan date.`;
      if (s.alignment_date && !ISO.test(s.alignment_date)) return `${n}: enter a valid alignment date.`;
      if (s.alignment_date && !assembled) return `${n} cannot be aligned until all of it is assembled.`;
      if (s.alignment_date && s.alignment_date < assembled) return `${n} cannot be aligned before the day it was assembled.`;
    }
    if (s.pack_status && !LOT_PACKING_STATUSES.includes(s.pack_status)) return `${n}: choose the packing status.`;
    if (s.pack_status === LOT_PACKED && !s.packed_date) return `${n}: enter the day it was packed.`;
    if (s.pack_status === LOT_PACKING_PENDING && !s.pack_remarks.trim()) return `${n}: Actual Packing Pending needs remarks.`;
    if (s.pack_status && !s.packed_date && !assembled) return `${n} needs all of it assembled before a packing status.`;
    if (s.packed_date && !assembled) return `${n} cannot be packed until all of it is assembled.`;
    if (s.packed_date && s.packed_date < assembled) return `${n} cannot be packed before the day it was assembled.`;
  }
  return null;
}

// ---- SQL: the SO's status in a stage over an SO alias, for the filters.

/** The SO's (alias o) pumps: its Pump / ROLB ECs' quantity. */
export function soPumpQtySql(o = "o"): string {
  return `(SELECT COALESCE(sum(GREATEST(COALESCE(s.quantity, 0), 0)), 0) FROM order_items s
           WHERE s.order_id = ${o}.id AND s.item_type IN ('Pump', 'ROLB'))`;
}

/** Of the SO's (alias o) pumps, how many are assembled — no EC more than its quantity. */
export function soPumpsAssembledSql(o = "o"): string {
  return `(SELECT COALESCE(sum(LEAST(GREATEST(COALESCE(s.quantity, 0), 0),
             (SELECT COALESCE(sum(la.qty), 0) FROM order_lot_assembly la
               WHERE la.item_id = s.id AND la.assembled_date IS NOT NULL))), 0)
           FROM order_items s WHERE s.order_id = ${o}.id AND s.item_type IN ('Pump', 'ROLB'))`;
}

/** Of the SO's (alias o) pumps, how many are packed: its packed lots' shares, no EC more than its quantity. */
export function soPumpsPackedSql(o = "o"): string {
  return `(SELECT COALESCE(sum(LEAST(GREATEST(COALESCE(s.quantity, 0), 0),
             (SELECT COALESCE(sum(rl.qty), 0) FROM order_ready_lots rl
               WHERE rl.item_id = s.id AND rl.packed_date IS NOT NULL))), 0)
           FROM order_items s WHERE s.order_id = ${o}.id AND s.item_type IN ('Pump', 'ROLB'))`;
}

/** Of the SO's (alias o) pumps, how many Planning has ready: each EC's Ready Qty, no more than its quantity. */
export function soPumpsReadySql(o = "o"): string {
  return `(SELECT COALESCE(sum(LEAST(GREATEST(COALESCE(s.quantity, 0), 0), GREATEST(COALESCE(pl.ready_qty, 0), 0))), 0)
           FROM order_items s LEFT JOIN order_planning pl ON pl.item_id = s.id
          WHERE s.order_id = ${o}.id AND s.item_type IN ('Pump', 'ROLB'))`;
}

/** A part-way card's pumps in two: those done (SQL over o), and the rest of its pumps. */
export type PumpSplit = { done: { label: string; measure: string }; pending: { label: string; measure: string } };
export function pumpSplit(done: string, doneLabel: string, pendingLabel = "pending", o = "o"): PumpSplit {
  return {
    done: { label: doneLabel, measure: done },
    pending: { label: pendingLabel, measure: `GREATEST(${soPumpQtySql(o)} - ${done}, 0)` },
  };
}

/** Partial assembled's split: its SOs' pumps assembled, and still to assemble. */
export function assembledSplit(o = "o"): PumpSplit {
  return pumpSplit(soPumpsAssembledSql(o), "assembled", "pending", o);
}

export function soStageStatusSql(stage: Stage, o = "o"): string {
  const [pending, partial, full] = STAGE_WORDS[stage].so;
  // Assembled: what its assembly entries say; packed: its packed lots' shares.
  const done = (it: string) =>
    stage === "assembly"
      ? `(SELECT COALESCE(sum(la.qty), 0) FROM order_lot_assembly la
           WHERE la.item_id = ${it}.id AND la.assembled_date IS NOT NULL)`
      : `(SELECT COALESCE(sum(rl.qty), 0) FROM order_ready_lots rl
           WHERE rl.item_id = ${it}.id AND rl.packed_date IS NOT NULL)`;
  const pumps = `FROM order_items s WHERE s.order_id = ${o}.id AND s.item_type IN ('Pump', 'ROLB')`;
  return `(CASE
             WHEN NOT EXISTS (SELECT 1 ${pumps} AND ${done("s")} > 0) THEN '${pending}'
             WHEN NOT EXISTS (SELECT 1 ${pumps} AND ${done("s")} < COALESCE(NULLIF(s.quantity, 0), 1)) THEN '${full}'
             ELSE '${partial}' END)`;
}

/** The Pump view's SOs: those Planning has In plan, Partial or Fully ready. */
export const PUMP_VIEW_READY_SQL = `EXISTS (SELECT 1 FROM order_items s JOIN order_planning pl ON pl.item_id = s.id
                 WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB')
                   AND (pl.actual_spare_status IN ('In plan', 'Partial ready', 'Fully ready') OR COALESCE(pl.ready_qty, 0) > 0))`;

/** The SO status filters' values under `key`, those that are statuses. */
export function pickStageStatuses(get: (key: string) => string | undefined, stage: Stage): string[] {
  const allowed = stage === "assembly" ? SO_ASSEMBLY_STATUSES : SO_PACKING_STATUSES;
  return (get(stage === "assembly" ? ASSEMBLY_STATUS_KEY : PACKING_STATUS_KEY) ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => allowed.includes(v));
}

/** A pump lot's packing status: Assembly & Packing chooses it. */
export const LOT_PACKED = "Packed";
export const LOT_PACKING_PENDING = "Actual Packing Pending";
export const LOT_PACKING_STATUSES = [LOT_PACKED, LOT_PACKING_PENDING];

/** The SO's latest lot, for the Latest Lot column: the last with an EC's share in it (else simply the last). */
export function latestPumpLot(lots: PumpLot[]): PumpLot | undefined {
  const withEcs = lots.filter((l) => l.ecs.length > 0);
  return withEcs[withEcs.length - 1] ?? lots[lots.length - 1];
}

/** The URL params the Pump view's Base plate, Wooden box and Alignment filters live under. */
export const BASE_PLATE_KEY = "bp";
export const WOODEN_BOX_KEY = "wb";
export const ALIGNMENT_KEY = "aln";

/**
 * A pump EC's alignment, from its ready lots: Not needed (none of it needs
 * aligning), Not set yet (no lot says), Pending, Partially aligned, Aligned.
 */
export const ALIGNMENT_STATUSES = ["Not needed", "Not set yet", "Pending", "Partially aligned", "Aligned"];

/** The EC's alignment from its pumps: needing it (yes), not (no), and aligned. */
export function ecAlignStatus(a: { yes: number; no: number; aligned: number }): string {
  if (a.yes === 0) return a.no > 0 ? "Not needed" : "Not set yet";
  if (a.aligned >= a.yes) return "Aligned";
  return a.aligned > 0 ? "Partially aligned" : "Pending";
}

/** …and in SQL, over an EC (alias it). */
export function ecAlignStatusSql(it: string): string {
  const yes = "COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'Yes'), 0)";
  const no = "COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'No'), 0)";
  const aligned = "COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'Yes' AND rl.alignment_date IS NOT NULL), 0)";
  return `(SELECT CASE WHEN ${yes} = 0 THEN CASE WHEN ${no} > 0 THEN 'Not needed' ELSE 'Not set yet' END
                     WHEN ${aligned} >= ${yes} THEN 'Aligned'
                     WHEN ${aligned} > 0 THEN 'Partially aligned' ELSE 'Pending' END
             FROM order_ready_lots rl WHERE rl.item_id = ${it}.id AND COALESCE(rl.qty, 0) > 0)`;
}

/**
 * The filters one page has and the other has not (Assembly: assembly status,
 * base plate, drawings; Packing: packing status, wooden box). A page drops the
 * other's from its URL, so one it does not show never narrows its list.
 * `drawingKeys`: the drawing filters' params (lib/drawing-filter), Assembly's.
 */
export function otherStageKeys(stage: "assembly" | "packing", drawingKeys: string[]): string[] {
  return stage === "assembly" ? [PACKING_STATUS_KEY, WOODEN_BOX_KEY] : [ASSEMBLY_STATUS_KEY, BASE_PLATE_KEY, ALIGNMENT_KEY, ...drawingKeys];
}
export const ALIGNMENT_NOT_REQUIRED = "Not required";
/** What each filter offers: not needed on the SO, else where it stands. */
/** Fabrication split by its days: a lot planned and not done yet, or done (still at Fabrication). */
export const FABRICATION_PLANNED = "Fabrication · planned";
export const FABRICATION_DONE = "Fabrication · done";
export const BASE_PLATE_FILTER = [ALIGNMENT_NOT_REQUIRED, "Pending", "Fabrication", FABRICATION_PLANNED, FABRICATION_DONE, "Manufactured"];
export const WOODEN_BOX_FILTER = [ALIGNMENT_NOT_REQUIRED, ...WOODEN_BOX_STATUSES];

/** The SO's (alias o) base plate as the filter reads it: Not required, else its stage (Pending when none set). */
const basePlateStageSql = (o: string) =>
  `(CASE WHEN ${basePlateSql(o)} = 'No' THEN '${ALIGNMENT_NOT_REQUIRED}' ELSE COALESCE(NULLIF(btrim(${o}.base_plate_status), ''), 'Pending') END)`;
/** …and its wooden box: Not required unless packed in one, else its status (Pending before any is entered). */
const woodenBoxStageSql = (o: string) =>
  `(CASE WHEN ${woodenBoxSql(o)} = 'Yes' THEN COALESCE(${woodenBoxStatusSql(o)}, 'Pending') ELSE '${ALIGNMENT_NOT_REQUIRED}' END)`;

/** The Base plate, Wooden box and Alignment filters as asked in the URL, keeping only what each offers. */
export function pickAlignment(get: (key: string) => string | undefined): { basePlate: string[]; woodenBox: string[]; alignment: string[] } {
  const pick = (key: string, allowed: string[]) =>
    (get(key) ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter((v) => allowed.includes(v));
  return {
    basePlate: pick(BASE_PLATE_KEY, BASE_PLATE_FILTER),
    woodenBox: pick(WOODEN_BOX_KEY, WOODEN_BOX_FILTER),
    alignment: pick(ALIGNMENT_KEY, ALIGNMENT_STATUSES),
  };
}

/** Those filters as a condition on the SO (alias o); TRUE with neither set. */
export function alignmentRestrict(f: { basePlate: string[]; woodenBox: string[]; alignment?: string[] }, o = "o"): string {
  const inList = (vals: string[]) => vals.map((s) => `'${s.replace(/'/g, "''")}'`).join(", ");
  // Fabrication's planned / done read its lots' days (at Fabrication, needing a base plate).
  const fab = (done: boolean) => `(${basePlateStageSql(o)} = 'Fabrication' AND EXISTS (SELECT 1 FROM order_alignment_lots fl
                     WHERE fl.order_id = ${o}.id AND fl.base_plate = 'Yes' AND fl.base_plate_status = 'Fabrication'
                       AND ${done ? "fl.fabrication_done_date IS NOT NULL" : "fl.fabrication_plan_date IS NOT NULL AND fl.fabrication_done_date IS NULL"}))`;
  const stages = f.basePlate.filter((s) => s !== FABRICATION_PLANNED && s !== FABRICATION_DONE);
  const plate = [
    ...(stages.length ? [`${basePlateStageSql(o)} IN (${inList(stages)})`] : []),
    ...(f.basePlate.includes(FABRICATION_PLANNED) ? [fab(false)] : []),
    ...(f.basePlate.includes(FABRICATION_DONE) ? [fab(true)] : []),
  ];
  return [
    plate.length ? `(${plate.join(" OR ")})` : "TRUE",
    f.woodenBox.length ? `${woodenBoxStageSql(o)} IN (${inList(f.woodenBox)})` : "TRUE",
    // Alignment: a pump EC of the SO at a status asked.
    f.alignment?.length
      ? `EXISTS (SELECT 1 FROM order_items ali WHERE ali.order_id = ${o}.id AND ali.item_type IN ('Pump', 'ROLB')
                  AND ${ecAlignStatusSql("ali")} IN (${inList(f.alignment)}))`
      : "TRUE",
  ].join(" AND ");
}

/** …and as the report's filter line says them. */
export function alignmentLine(f: { basePlate: string[]; woodenBox: string[]; alignment?: string[] }): string {
  return [
    f.basePlate.length && `Base plate: ${f.basePlate.join(", ")}`,
    f.woodenBox.length && `Wooden box: ${f.woodenBox.join(", ")}`,
    f.alignment?.length && `Alignment: ${f.alignment.join(", ")}`,
  ]
    .filter(Boolean)
    .join("  ·  ");
}

/** A pump SO with some of it assembled (a lot's EC, assembled date and quantity in): what Packing has to pack. */
export const PUMP_ASSEMBLED_SQL = `EXISTS (SELECT 1 FROM order_lot_assembly la JOIN order_items li ON li.id = la.item_id
                WHERE li.order_id = o.id AND li.item_type IN ('Pump', 'ROLB')
                  AND la.assembled_date IS NOT NULL AND COALESCE(la.qty, 0) > 0)`;

/**
 * The Pump view's queue: its ready SOs, at the assembly and packing statuses
 * picked. Packing's page: only those with something assembled.
 */
export function pumpViewRestrict(assembly: string[], packing: string[], stage?: "assembly" | "packing"): string {
  const inList = (vals: string[]) => vals.map((s) => `'${s}'`).join(", ");
  return [
    PUMP_VIEW_READY_SQL,
    stage === "packing" ? PUMP_ASSEMBLED_SQL : "TRUE",
    assembly.length ? `${soStageStatusSql("assembly", "o")} IN (${inList(assembly)})` : "TRUE",
    packing.length ? `${soStageStatusSql("packing", "o")} IN (${inList(packing)})` : "TRUE",
  ].join(" AND ");
}

/**
 * An EC's assembly readiness, lot by lot: each lot it has a share in, with
 * that lot's ready date and the share — not a later lot it has none of.
 */
export function ecReadyLots(lots: PumpLot[], ecId: string): { n: number; date: string; qty: number }[] {
  return lots.flatMap((l) => {
    const e = l.ecs.find((x) => x.id === ecId);
    return e && e.qty > 0 ? [{ n: l.n, date: l.ready_date, qty: e.qty }] : [];
  });
}

// ---- Alignment lots: a pump SO's base plate and wooden box, lot by lot.

/** One of a pump SO's alignment lots: its ECs and how many of each, its own base plate and wooden box. */
export type AlignmentLot = {
  id: string;
  n: number;
  ecs: { item_id: string; qty: number }[];
  base_plate: string;
  base_plate_status: string;
  base_plate_date: string;
  base_plate_remarks: string;
  /** Fabrication: the day planned, and the day it was done. */
  fabrication_plan_date: string;
  fabrication_done_date: string;
  base_plate_steps: { status: string; date: string | null }[];
  wooden_box: string;
  wooden_boxes: Row[];
};

/** The SO's (alias o) alignment lots as JSON, oldest first, each with its base plate steps. */
export const alignmentLotsSql = (o: string) =>
  `(SELECT COALESCE(jsonb_agg(jsonb_build_object(
       'id', al.id, 'ecs', al.ecs, 'base_plate', al.base_plate, 'base_plate_status', al.base_plate_status,
       'base_plate_date', to_char(al.base_plate_date, 'YYYY-MM-DD'), 'base_plate_remarks', al.base_plate_remarks,
       'fabrication_plan_date', to_char(al.fabrication_plan_date, 'YYYY-MM-DD'), 'fabrication_done_date', to_char(al.fabrication_done_date, 'YYYY-MM-DD'),
       'base_plate_steps', (SELECT COALESCE(jsonb_agg(jsonb_build_object('status', s.status, 'date', to_char(s.stage_date, 'YYYY-MM-DD')) ORDER BY s.ord), '[]'::jsonb)
                              FROM (SELECT DISTINCT ON (h.status) h.status, h.stage_date,
                                           array_position(ARRAY['Pending','Fabrication','Marking','Drilling','Painting','Manufactured'], h.status) AS ord
                                      FROM order_lot_base_plate_history h
                                     WHERE h.lot_id = al.id AND h.stage_date IS NOT NULL
                                     ORDER BY h.status, h.changed_at DESC) s),
       'wooden_box', al.wooden_box, 'wooden_boxes', al.wooden_boxes) ORDER BY al.seq), '[]'::jsonb)
     FROM order_alignment_lots al WHERE al.order_id = ${o}.id)`;

/** The alignment lots as read (alignmentLotsSql), numbered 1, 2, … */
export function alignmentLotsOf(v: unknown): AlignmentLot[] {
  const list = Array.isArray(v) ? (v as Row[]) : [];
  return list.map((l, i) => ({
    id: str(l.id),
    n: i + 1,
    ecs: (Array.isArray(l.ecs) ? (l.ecs as Row[]) : [])
      .map((e) => ({ item_id: str(e.item_id), qty: Number(e.qty ?? 0) || 0 }))
      .filter((e) => e.item_id && e.qty > 0),
    base_plate: str(l.base_plate),
    base_plate_status: str(l.base_plate_status),
    base_plate_date: day(l.base_plate_date),
    base_plate_remarks: str(l.base_plate_remarks),
    fabrication_plan_date: day(l.fabrication_plan_date),
    fabrication_done_date: day(l.fabrication_done_date),
    base_plate_steps: Array.isArray(l.base_plate_steps) ? (l.base_plate_steps as { status: string; date: string | null }[]) : [],
    wooden_box: str(l.wooden_box),
    wooden_boxes: Array.isArray(l.wooden_boxes) ? (l.wooden_boxes as Row[]) : [],
  }));
}

/** One way of the SO's wooden boxes, as order_wooden_boxes keeps it. */
export type SoWoodenBox = {
  source: string;
  required_qty: number;
  stock_qty: number | null;
  status: string;
  received_date: string | null;
  received_qty: number | null;
  remarks: string | null;
};

/**
 * The SO's base plate and wooden box from its lots. Pump quantity not yet in a
 * lot counts as Pending when the SO needs one on its own (`natural`). Base
 * plate: the furthest-behind lot's status, with the latest day of the lots at
 * it. Wooden box: each way's quantities added up, Received once every lot's
 * is (and all pumps are in lots), Pending while every lot's is, else In plan.
 */
export function soAlignmentFromLots(
  lots: AlignmentLot[],
  ecs: { id: string; quantity: number }[],
  natural: { plate: string; box: string | null }
): {
  plate: "Yes" | "No";
  status: string;
  date: string;
  remarks: string;
  box: "Yes" | "No" | null;
  boxes: SoWoodenBox[];
} {
  const inLots: Record<string, number> = {};
  for (const l of lots) for (const e of l.ecs) inLots[e.item_id] = (inLots[e.item_id] ?? 0) + e.qty;
  const covered = ecs.every((e) => e.quantity <= 0 || (inLots[e.id] ?? 0) >= e.quantity);
  const tag = (l: AlignmentLot, r: string) => (r.trim() ? (lots.length > 1 ? `Lot ${l.n}: ${r.trim()}` : r.trim()) : "");

  const plateLots = lots.filter((l) => l.base_plate === "Yes");
  const restPlate = !covered && natural.plate === "Yes";
  const statuses = [...plateLots.map((l) => l.base_plate_status || "Pending"), ...(restPlate ? ["Pending"] : [])];
  const status = statuses.length ? BASE_PLATE_STATUSES[Math.min(...statuses.map((s) => Math.max(0, BASE_PLATE_STATUSES.indexOf(s))))] : "Pending";
  const date =
    plateLots
      .filter((l) => (l.base_plate_status || "Pending") === status)
      .map((l) => l.base_plate_date)
      .filter(Boolean)
      .sort()
      .pop() ?? "";

  const boxLots = lots.filter((l) => l.wooden_box === "Yes");
  const restBox = !covered && natural.box === "Yes";
  const box: "Yes" | "No" | null =
    boxLots.length || restBox ? "Yes" : lots.some((l) => l.wooden_box === "No") || natural.box === "No" ? "No" : null;
  const boxes: SoWoodenBox[] = [];
  for (const source of WOODEN_BOX_SOURCES) {
    const ways = boxLots.flatMap((l) => l.wooden_boxes.filter((b) => str(b.source) === source).map((b) => ({ l, b })));
    if (!ways.length) continue;
    const n = (v: unknown) => (str(v).trim() === "" ? null : Number(v) || 0);
    const sum = (k: string) => ways.reduce<number | null>((t, { b }) => (n(b[k]) == null ? t : (t ?? 0) + (n(b[k]) ?? 0)), null);
    const st = ways.map(({ b }) => str(b.status) || "Pending");
    const received = st.every((s) => s === "Received") && covered;
    boxes.push({
      source,
      required_qty: sum("required_qty") ?? 0,
      stock_qty: sum("stock_qty"),
      status: received ? "Received" : st.every((s) => s === "Pending") ? "Pending" : "In plan",
      received_date: received ? (ways.map(({ b }) => day(b.received_date)).filter(Boolean).sort().pop() ?? null) : null,
      received_qty: sum("received_qty"),
      remarks: ways.map(({ l, b }) => tag(l, str(b.remarks))).filter(Boolean).join(" · ") || null,
    });
  }
  return {
    plate: plateLots.length || restPlate ? "Yes" : "No",
    status,
    date,
    remarks: plateLots.map((l) => tag(l, l.base_plate_remarks)).filter(Boolean).join(" · "),
    box,
    boxes,
  };
}
