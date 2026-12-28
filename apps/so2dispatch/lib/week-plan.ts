// The Week plan: what a department has planned, day by day — Planning's
// readiness dates, Assembly's assembly and alignment days, Packing's packing
// days, the Dispatch Plan's To Be Dispatch Dates — read off the rows its page
// (and report) already loads, so it
// follows the filter bar. Plain module: the report routes build it, the
// pop-up shows it.

import { pumpLotsFromEcs } from "@/lib/assembly";

type Row = Record<string, unknown>;

export type WeekPlanKind = "readiness" | "assembly" | "alignment" | "packing" | "dispatch";

export const WEEK_PLAN_LABEL: Record<WeekPlanKind, string> = {
  readiness: "Readiness",
  assembly: "Assembly",
  alignment: "Alignment",
  packing: "Packing",
  dispatch: "Dispatch",
};

/** One thing planned on a day: an SO's lot (or EC), how much, and whether it is done. */
export type WeekPlanItem = {
  day: string;
  order_id: string;
  so: string;
  /** The SO's lot, where the plan is by lot. */
  lot: number | null;
  ecs: string[];
  qty: number;
  shift: string;
  done: boolean;
  /** The day it was done, when it was. */
  done_on: string;
  /** Planning's: the EC's status. */
  status: string;
};

export type WeekPlan = { kind: WeekPlanKind; unit: string; items: WeekPlanItem[] };

const str = (v: unknown) => (v == null ? "" : String(v).trim());
const day = (v: unknown) => str(v).slice(0, 10);
const qtyOf = (r: Row) => Number((r.ec as Row | null)?.quantity ?? r.quantity ?? 0) || 0;
const isPump = (r: Row) => /^(pump|rolb)$/i.test(str(r.item_type));

function bySo(rows: Row[]): Row[][] {
  const m = new Map<string, Row[]>();
  for (const r of rows) m.set(str(r.order_id), [...(m.get(str(r.order_id)) ?? []), r]);
  return [...m.values()];
}

/** Several entries on one SO, lot, day and shift read as one: their ECs and quantities together. */
function merge(items: WeekPlanItem[]): WeekPlanItem[] {
  const m = new Map<string, WeekPlanItem>();
  for (const it of items) {
    const key = [it.order_id, it.lot ?? "", it.day, it.shift].join("|");
    const had = m.get(key);
    if (!had) {
      m.set(key, { ...it, ecs: [...it.ecs] });
      continue;
    }
    had.qty += it.qty;
    for (const e of it.ecs) if (!had.ecs.includes(e)) had.ecs.push(e);
    had.done = had.done && it.done;
    had.done_on = had.done ? [had.done_on, it.done_on].sort().pop() ?? "" : "";
  }
  return [...m.values()];
}

/** Planning: each EC's readiness date — done once it is Partial or Fully ready (as its Overdue reads it). */
function readiness(rows: Row[]): WeekPlanItem[] {
  return rows.flatMap((r) => {
    const d = day(r.planning_readiness_date);
    if (!d) return [];
    const status = str(r.actual_spare_status) || str(r.actual_pump_status) || str(r.planning_status) || "In plan";
    const done = /^(partial ready|partially ready|fully ready|assembled|packed)$/i.test(status);
    return [{ day: d, order_id: str(r.order_id), so: str(r.so_no), lot: null, ecs: [str(r.ec_no)], qty: qtyOf(r), shift: "", done, done_on: "", status }];
  });
}

/** Assembly: each lot's assembly entries — their planned day and shift, done once assembled. */
function assembly(rows: Row[]): WeekPlanItem[] {
  return merge(
    bySo(rows.filter(isPump)).flatMap((ecs) => {
      const ecNo = new Map(ecs.map((e) => [str(e.id), str(e.ec_no)]));
      return pumpLotsFromEcs(ecs).flatMap((lot) =>
        lot.entries
          .filter((e) => e.plan_date)
          .map((e) => ({
            day: e.plan_date,
            order_id: str(ecs[0].order_id),
            so: str(ecs[0].so_no),
            lot: lot.n,
            ecs: [ecNo.get(e.item_id) ?? ""].filter(Boolean),
            qty: e.qty,
            shift: e.shift,
            done: !!e.assembled_date,
            done_on: e.assembled_date,
            status: "",
          }))
      );
    })
  );
}

/** Alignment: each lot that needs it, on its planned day — done once aligned. */
function alignment(rows: Row[]): WeekPlanItem[] {
  return bySo(rows.filter(isPump)).flatMap((ecs) => {
    const ecNo = new Map(ecs.map((e) => [str(e.id), str(e.ec_no)]));
    return pumpLotsFromEcs(ecs)
      .filter((lot) => lot.final_alignment === "Yes" && lot.alignment_plan_date)
      .map((lot) => ({
        day: lot.alignment_plan_date,
        order_id: str(ecs[0].order_id),
        so: str(ecs[0].so_no),
        lot: lot.n,
        ecs: lot.ecs.map((e) => ecNo.get(e.id) ?? "").filter(Boolean),
        qty: lot.ecs.reduce((t, e) => t + e.qty, 0),
        shift: "",
        done: !!lot.alignment_date,
        done_on: lot.alignment_date,
        status: "",
      }));
  });
}

/** Packing: each lot on its packing plan day and shift — done once packed. A Pump SO's lot is one; a Spare's, each EC's. */
function packing(rows: Row[]): WeekPlanItem[] {
  return merge(
    bySo(rows).flatMap((ecs) => {
      const pumps = ecs.filter(isPump);
      const ecNo = new Map(pumps.map((e) => [str(e.id), str(e.ec_no)]));
      const pumpItems = pumpLotsFromEcs(pumps)
        .filter((lot) => lot.packing_plan_date)
        .map((lot) => ({
          day: lot.packing_plan_date,
          order_id: str(ecs[0].order_id),
          so: str(ecs[0].so_no),
          lot: lot.n,
          ecs: lot.ecs.map((e) => ecNo.get(e.id) ?? "").filter(Boolean),
          qty: lot.ecs.reduce((t, e) => t + e.qty, 0),
          shift: lot.packing_shift,
          done: !!lot.packed_date,
          done_on: lot.packed_date,
          status: "",
        }));
      const spareItems = ecs
        .filter((r) => !isPump(r))
        .flatMap((r) =>
          (Array.isArray(r.ready_lots) ? (r.ready_lots as Row[]) : []).flatMap((l, i) =>
            day(l.packing_plan_date)
              ? [{
                  day: day(l.packing_plan_date),
                  order_id: str(r.order_id),
                  so: str(r.so_no),
                  lot: i + 1,
                  ecs: [str(r.ec_no)],
                  qty: Number(l.qty ?? 0) || qtyOf(r),
                  shift: str(l.packing_shift),
                  done: !!day(l.packed_date),
                  done_on: day(l.packed_date),
                  status: "",
                }]
              : []
          )
        );
      return [...pumpItems, ...spareItems];
    })
  );
}

/**
 * Dispatch Plan: each lot on the plan on its To Be Dispatch Date (Central
 * Visibility's: the lot's own, else its SO's), with its ECs and pumps; an SO
 * without lots, as a whole — done once fully dispatched. Rows are the plan's SOs.
 */
function dispatch(rows: Row[]): WeekPlanItem[] {
  return rows.flatMap((r): WeekPlanItem[] => {
    const lots = Array.isArray(r.lots) ? (r.lots as Row[]) : [];
    if (lots.length > 0) {
      return lots.flatMap((l): WeekPlanItem[] => {
        const d = day(l.tbd) || day(r.final_dispatch_target);
        if (!d) return [];
        const ecs = (Array.isArray(l.ecs) ? (l.ecs as Row[]) : []).map((e) => str(e.ec_no)).filter(Boolean);
        return [{
          day: d,
          order_id: str(r.id),
          so: str(r.so_no),
          lot: Number(l.n) || null,
          ecs,
          qty: Number(l.qty ?? 0) || 0,
          shift: "",
          done: false,
          done_on: "",
          status: str(l.status),
        }];
      });
    }
    const d = day(r.final_dispatch_target);
    if (!d) return [];
    const ecs = (Array.isArray(r.ecs) ? (r.ecs as Row[]) : []).map((e) => str(e.ec_no)).filter(Boolean);
    const status = str(r.status);
    return [{
      day: d,
      order_id: str(r.id),
      so: str(r.so_no),
      lot: null,
      ecs,
      qty: Number(r.pumps ?? 0) || 0,
      shift: "",
      done: /^fully dispatch/i.test(status),
      done_on: "",
      status,
    }];
  });
}

/** The plan of this kind over the page's rows (ECs, with their lots; the Dispatch Plan's SOs). */
export function buildWeekPlan(kind: WeekPlanKind, rows: Row[], pump: boolean): WeekPlan {
  const items =
    kind === "readiness"
      ? readiness(rows)
      : kind === "assembly"
        ? assembly(rows)
        : kind === "alignment"
          ? alignment(rows)
          : kind === "dispatch"
            ? dispatch(rows)
            : packing(rows);
  items.sort((a, b) => a.day.localeCompare(b.day) || a.so.localeCompare(b.so) || (a.lot ?? 0) - (b.lot ?? 0));
  // A Spare EC often has no quantity: its totals count ECs.
  return { kind, unit: pump ? "pumps" : "ECs", items };
}

/** The Monday of the week a day (YYYY-MM-DD) falls in. */
export function mondayOf(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
