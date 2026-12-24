// A Spare's readiness, lot by lot (order_ready_lots).
//
//   Lot 1  Partial ready  05 Oct
//   Lot 2  Fully ready    12 Oct   ← the EC is now Fully ready, and the lots freeze
//
// Planning records them in the Planning form itself. Once a lot exists, the
// EC's Actual Spare Status and its Readiness Date are no longer typed: they are
// the latest lot's. A Fully ready lot is the last one — nothing is added after
// it, and the lots are locked until Planning chooses to correct them.
//
// Plain module (no server imports): the form and the server action share the
// rules below.

import { READY_LOT_LIMIT, READY_LOT_STATUSES, lotNotReady } from "@/lib/order-schema";
import { packingTatKeep, packingTatProblem } from "@/lib/assembly";

export type ReadyLot = {
  status: string;
  ready_date: string;
  /**
   * A pump SO's lot: how many of each EC (by item id) are in it. Absent on a
   * Spare's lots and on lots from before ECs were picked.
   */
  ecs?: Record<string, number>;
};

/** A pump EC as the lots allocate it. */
/** model: the EC's Internal Model, shown beside its EC No. so Planning sees which pump goes in the lot. */
export type LotEc = { id: string; label: string; quantity: number; model?: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The lots as the form edits them, from the rows the server sent. */
export function lotsFromRows(rows: unknown): ReadyLot[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const row = (r ?? {}) as Record<string, unknown>;
    const lot: ReadyLot = {
      status: String(row.status ?? "").trim(),
      ready_date: String(row.ready_date ?? "").slice(0, 10),
    };
    // The form sends each lot's ECs; whole numbers above nought only.
    if (row.ecs && typeof row.ecs === "object") {
      lot.ecs = Object.fromEntries(
        Object.entries(row.ecs as Record<string, unknown>)
          .map(([k, v]) => [k, Math.floor(Number(v))] as const)
          .filter(([, v]) => Number.isFinite(v) && v > 0)
      );
    }
    return lot;
  });
}

/**
 * A pump SO's lots, from every EC's lot rows: the status and date are the
 * first EC's (the same on all), and each lot's ECs are those whose row for
 * it carries a quantity. Lots no EC carries a quantity on stay without ECs.
 */
export function mergeSoLots(ecRows: Record<string, unknown>[]): ReadyLot[] {
  const head = lotsFromRows(ecRows[0]?.ready_lots);
  return head.map((lot, i) => {
    const ecs: Record<string, number> = {};
    let any = false;
    for (const ec of ecRows) {
      const rows = Array.isArray(ec.ready_lots) ? (ec.ready_lots as Record<string, unknown>[]) : [];
      const q = rows[i]?.qty;
      if (q === null || q === undefined) continue;
      any = true;
      if (Number(q) > 0) ecs[String(ec.id)] = Number(q);
    }
    return any ? { ...lot, ecs } : lot;
  });
}

/** How many of an EC the lots cover, leaving out lot `skip`. */
export function allocated(lots: ReadyLot[], ecId: string, skip = -1): number {
  return lots.reduce((n, l, i) => (i === skip ? n : n + (l.ecs?.[ecId] ?? 0)), 0);
}

/**
 * The status lot `i` earns: Fully ready once it and the lots before it
 * cover every EC's quantity, Partial ready while some is still to come.
 */
export function autoLotStatus(lots: ReadyLot[], i: number, ecs: LotEc[]): string {
  // A lot on Hold before it covers nothing: what it holds is not ready.
  const upTo = lots.slice(0, i + 1).filter((l, k) => k === i || l.status !== "Hold");
  const all = ecs.length > 0 && ecs.every((e) => allocated(upTo, e.id) >= e.quantity);
  return all ? "Fully ready" : "Partial ready";
}

/** Whether the lots are closed: the last one says Fully ready. */
export function lotsFrozen(lots: ReadyLot[]): boolean {
  return lots.length > 0 && lots[lots.length - 1].status === "Fully ready";
}

/**
 * The status and readiness date the lots give the EC: the latest lot's, In
 * plan included — as the save stores them (saveReadyLots) — a lot In plan
 * carrying the date it is planned for.
 */
export function lotsSummary(lots: ReadyLot[]): { status: string; date: string } | null {
  const last = lots[lots.length - 1];
  if (!last) return null;
  return { status: last.status, date: last.ready_date };
}

/** The first thing wrong with a set of lots, or null when they can be saved. */
export function lotsError(lots: ReadyLot[]): string | null {
  // A pump's lots name their ECs, and it takes as many as it needs.
  if (lots.length > READY_LOT_LIMIT && !lots.some((l) => l.ecs)) return `A Spare takes at most ${READY_LOT_LIMIT} lots.`;
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    const n = i + 1;
    if (!READY_LOT_STATUSES.includes(lot.status)) return `Lot ${n}: choose In plan, Hold, Partial ready or Fully ready.`;
    // Hold: no date and no ECs to give.
    if (lot.status !== "Hold" && !ISO.test(lot.ready_date)) return `Lot ${n}: enter its date.`;
    if (lot.status !== "Hold" && lot.ecs && Object.keys(lot.ecs).length === 0) return `Lot ${n}: tick the ECs in it.`;
    if (lot.status === "Fully ready" && i < lots.length - 1) {
      return `Lot ${n} is Fully ready, so no lot can come after it.`;
    }
    if (lot.status === "Fully ready") {
      const held = lots.findIndex((l) => l.status === "Hold");
      if (held >= 0 && held < i) return `Lot ${held + 1} is on Hold: release it before a lot is Fully ready.`;
    }
    // Dates in order, a Hold lot without one aside.
    const p = lots.slice(0, i).map((l) => l.ready_date).findLastIndex(Boolean);
    if (lot.ready_date && p >= 0 && lot.ready_date < lots[p].ready_date) {
      return `Lot ${n}'s date cannot be before Lot ${p + 1}'s.`;
    }
  }
  return null;
}

/** The form field that carries the lots to the server, as JSON. */
export const READY_LOTS_FIELD = "__ready_lots";

// ---------------------------------------------------------------------------
// Packing, lot by lot: Assembly & Packing records when each readiness lot was
// packed. The packing status follows the lot — a Partial ready lot is
// Partially packed, a Fully ready one Fully packed — so they only give a date.
// ---------------------------------------------------------------------------

export const PACKED_FOR: Record<string, string> = {
  "Partial ready": "Partially packed",
  "Fully ready": "Fully packed",
};

/** Assembly & Packing's shifts, and whether a lot needs a PDI. */
export const PACKING_SHIFTS = ["Day", "Night"];
export const PDI_OPTIONS = ["Yes", "No"];
/**
 * A Spare lot ready but not packed yet, as Assembly & Packing reads it: Pending.
 * (SQL works it out as 'In Progress', apart from an EC with no lot at all.)
 */
export const PACKING_IN_PROGRESS = "Pending";

/** A lot as Assembly & Packing sees it: Planning's half read-only, theirs to fill. */
export type PackingLot = {
  id: string;
  status: string;
  ready_date: string;
  /** Assembly & Packing's own plan: when it will pack the lot, the shift, PDI. */
  packing_plan_date: string;
  packing_shift: string;
  pdi: string;
  packed_date: string;
  /** How many times the packing date has moved (read-only). */
  plan_moves?: number;
  /** Planning changed the lot after it was packed: what changed (read-only). */
  recheck_note?: string;
  /** Assembly & Packing has checked it: the packing still stands. */
  recheck_ok?: boolean;
  /** Why it was packed past Packing's 24-hour TAT (ready + 1 working day), and remarks for Others. */
  packing_tat_reason?: string;
  packing_tat_remarks?: string;
};

export function packingLotsFromRows(rows: unknown): PackingLot[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const row = (r ?? {}) as Record<string, unknown>;
    return {
      id: String(row.id ?? ""),
      status: String(row.status ?? "").trim(),
      ready_date: String(row.ready_date ?? "").slice(0, 10),
      packing_plan_date: String(row.packing_plan_date ?? "").slice(0, 10),
      packing_shift: String(row.packing_shift ?? "").trim(),
      pdi: String(row.pdi ?? "").trim(),
      packed_date: String(row.packed_date ?? "").slice(0, 10),
      plan_moves: Number(row.plan_moves ?? 0) || 0,
      recheck_note: row.recheck_at ? String(row.recheck_note ?? "").trim() || "Planning changed the lot" : "",
      // Assembly & Packing's tick, as the form sends it.
      recheck_ok: row.recheck_ok === true,
      packing_tat_reason: String(row.packing_tat_reason ?? "").trim(),
      packing_tat_remarks: String(row.packing_tat_remarks ?? "").trim(),
    };
  });
}

/**
 * Lot n of an SO, for the Orders list: Lot 1 is Lot 1 of every EC, which
 * carry the same status, so one line stands for all of them. `differ` says
 * when they do not. `slips` are the numbered packing slips carrying the lot.
 */
export type SoLot = {
  n: number;
  status: string | null;
  ready_date: string | null;
  packing_plan_date: string | null;
  packing_shift: string | null;
  pdi: string | null;
  packed_date: string | null;
  ecs: number;
  differ: boolean;
  slips: string[];
  /** ECs with lot n packed, of all the SO's ECs. */
  packed_ecs?: number;
  total_ecs?: number;
  /** The latest packing date among its ECs (packed_date is set only once all are). */
  last_packed_date?: string | null;
  /** Planning changed it after it was packed: Assembly & Packing to re-check. */
  recheck?: boolean;
};

/** The first thing wrong with the packing dates, or null. */
export function packingError(lots: PackingLot[], saved?: PackingLot[]): string | null {
  for (let i = 0; i < lots.length; i++) {
    const l = lots[i];
    if (l.packing_plan_date && !ISO.test(l.packing_plan_date)) return `Lot ${i + 1}: enter a valid packing plan date.`;
    if (l.packing_shift && !PACKING_SHIFTS.includes(l.packing_shift)) return `Lot ${i + 1}: choose Day or Night shift.`;
    if (l.pdi && !PDI_OPTIONS.includes(l.pdi)) return `Lot ${i + 1}: choose PDI Yes or No.`;
    if (!l.packed_date) continue;
    if (lotNotReady(l.status)) return `Lot ${i + 1} is only ${l.status}: it cannot be packed yet.`;
    if (!ISO.test(l.packed_date)) return `Lot ${i + 1}: enter a valid packing date.`;
    if (l.ready_date && l.packed_date < l.ready_date) {
      return `Lot ${i + 1} cannot be packed before it was ready (${l.ready_date.split("-").reverse().join("-")}).`;
    }
    // Packing's 24-hour TAT (ready + 1 working day): a packed day entered or changed past it needs a reason.
    if (saved) {
      const was = (l.id && saved.find((s) => s.id === l.id)) || saved[i];
      const problem = packingTatProblem({ ...l, n: i + 1, start: l.ready_date }, was?.packed_date ?? "", "ready");
      if (problem) return problem;
    }
  }
  return null;
}

/** A Spare lot as saved: its TAT reason kept only when packed late, its remarks only for Others. */
export function packingLotTatKept(l: PackingLot): { packing_tat_reason: string; packing_tat_remarks: string } {
  return packingTatKeep(l.ready_date, l.packed_date, l.packing_tat_reason, l.packing_tat_remarks);
}

/** The form field that carries the packing dates to the server, as JSON. */
export const PACKING_LOTS_FIELD = "__packing_lots";

/** The form field that carries a packing slip's lot numbers ("1,2"). */
export const LOT_NOS_FIELD = "__lot_nos";

/** "1, 3" / [1,3] / "Lot 1,Lot 3" → [1, 3]: whole numbers ≥ 1, sorted, once each. */
export function parseLotNos(v: unknown): number[] {
  const parts = Array.isArray(v) ? v : String(v ?? "").split(/[,\s]+/);
  const nums = parts
    .map((p) => Number(String(p).replace(/[^0-9]/g, "")))
    .filter((n) => Number.isInteger(n) && n >= 1);
  return [...new Set(nums)].sort((a, b) => a - b);
}

/** [1, 2] → "Lot 1, Lot 2"; nothing → "". */
export function lotNosLabel(v: unknown): string {
  return parseLotNos(v).map((n) => `Lot ${n}`).join(", ");
}

/** Whether a packed lot is on a packing slip: a numbered slip that names its lot number. */
export function lotOnSlip(lotNo: number, slips: Record<string, unknown>[]): boolean {
  return slips.some(
    (s) => String(s.packing_slip_no ?? "").trim() !== "" && parseLotNos(s.lot_nos).includes(lotNo)
  );
}
