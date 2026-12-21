"use client";

import { LOT_PACKING_PENDING, type PumpLot } from "@/lib/assembly";
import { lotOnSlip } from "@/lib/ready-lots";

type Row = Record<string, unknown>;

function shortDate(v: string): string {
  const s = v.slice(0, 10);
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

const DONE = new Set(["Assembled", "Fully assembled", "Packed", "Fully packed", "Aligned"]);
const PART = new Set(["Partially assembled", "Partial assembled", "Partially packed", "Partially aligned"]);

/** An assembly or packing status: green done, blue part-way, amber otherwise. */
export function Chip({ label }: { label: string }) {
  const cls = DONE.has(label) ? "bg-emerald-50 text-emerald-700" : PART.has(label) ? "bg-sky-50 text-sky-700" : "bg-amber-50 text-amber-700";
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
}

/** How many are assembled and how many still pending, under a part-way assembly chip. */
export function AssemblyCounts({ assembled, qty }: { assembled: number; qty: number }) {
  const done = Math.min(Math.max(assembled, 0), Math.max(qty, 0));
  return (
    <span className="mt-0.5 block whitespace-nowrap text-[11px] font-semibold tabular-nums">
      <span className="text-emerald-700 dark:text-emerald-400">{done} assembled</span>
      <span className="text-muted"> · </span>
      <span className="text-amber-700 dark:text-amber-400">{Math.max(qty - done, 0)} pending</span>
    </span>
  );
}

/**
 * One lot's work, read-only: where it stands, how many of it are assembled
 * and packed, and the days — assembled (or planned) and packed (or planned).
 * Assembly & Packing's Pump view and Planning's show it alike.
 */
/** The Latest Lot column: which lot it is, then its assembly and packing as any lot's. */
export function LatestLot({ lot, slips, noRemarks = false }: { lot: PumpLot | undefined; slips: Row[]; noRemarks?: boolean }) {
  return (
    <span className="flex flex-col items-start gap-0.5">
      {lot && <span className="text-[11px] font-semibold text-muted">Lot {lot.n}</span>}
      <LotCell lot={lot} slips={slips} noRemarks={noRemarks} />
    </span>
  );
}

/** noRemarks: Assembly & Packing's own table reads them under its Status columns instead. */
export function LotCell({ lot, slips, noRemarks = false }: { lot: PumpLot | undefined; slips: Row[]; noRemarks?: boolean }) {
  if (!lot) return <span className="text-muted">—</span>;
  const qty = lot.ecs.reduce((t, e) => t + e.qty, 0);
  const assembled = lot.ecs.reduce((t, e) => t + e.assembled, 0);
  const packed = lot.packed_date ? qty : 0;
  const label = lot.packed_date
    ? "Packed"
    : lot.pack_status === LOT_PACKING_PENDING
      ? LOT_PACKING_PENDING
      : lot.assembled_date
      ? "Assembled"
      : assembled > 0
        ? "Partially assembled"
        : lot.status || "Pending";
  const day = (done: string, plan: string, word: string) =>
    done ? (
      <span className="whitespace-nowrap text-[11px] text-emerald-700">
        {word} {shortDate(done)}
      </span>
    ) : plan ? (
      <span className="whitespace-nowrap text-[11px] text-muted">
        {word} plan {shortDate(plan)}
      </span>
    ) : null;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Chip label={label} />
      {qty > 0 && (
        <span className="whitespace-nowrap text-[11px] text-muted">
          Qty {qty} · Assembled {assembled} · Packed {packed}
        </span>
      )}
      {day(lot.assembled_date, lot.assembly_plan_date, "Assembly")}
      {!noRemarks && lot.asm_remarks && (
        <span className={`max-w-[14rem] whitespace-normal text-[11px] ${lot.assembled_date ? "text-muted" : "text-amber-700"}`}>
          Assembly pending: {lot.asm_remarks}
        </span>
      )}
      {day(lot.packed_date, lot.packing_plan_date, "Packing")}
      {!noRemarks && lot.pack_remarks && <span className="max-w-[14rem] whitespace-normal text-[11px] text-muted">{lot.pack_remarks}</span>}
      {lot.recheck_note && (
        <span title={lot.recheck_note} className="rounded bg-amber-100 px-1 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          Re-check: Planning changed it
        </span>
      )}
      {/* Packed, but on no packing slip yet. */}
      {lot.packed_date && !lotOnSlip(lot.n, slips) && (
        <span className="rounded bg-rose-50 px-1 text-[10.5px] font-semibold text-rose-700">No slip</span>
      )}
    </span>
  );
}

/** A lot's alignment, under its assembly: not needed, not said yet, planned (red once past) or done. */
export function AlignmentLine({ lot, today }: { lot: PumpLot; today: string }) {
  if (lot.final_alignment === "No") return <span className="whitespace-nowrap text-[11px] text-muted">Alignment not needed</span>;
  if (lot.final_alignment !== "Yes") return <span className="whitespace-nowrap text-[11px] text-muted-foreground">Alignment not set yet</span>;
  if (lot.alignment_date) return <span className="whitespace-nowrap text-[11px] text-emerald-700">Aligned {shortDate(lot.alignment_date)}</span>;
  const late = !!lot.alignment_plan_date && lot.alignment_plan_date < today;
  return (
    <span className={`whitespace-nowrap text-[11px] ${late ? "font-medium text-rose-600" : "text-muted"}`}>
      {lot.alignment_plan_date ? `Alignment plan ${shortDate(lot.alignment_plan_date)}${late ? " · overdue" : ""}` : "Alignment: date not set"}
    </span>
  );
}

/** One lot's assembly on the Orders list: how many are assembled, the day (or plan), and its alignment. */
export function AssemblyLotCell({ lot, today }: { lot: PumpLot | undefined; today: string }) {
  if (!lot) return <span className="text-muted">—</span>;
  const qty = lot.ecs.reduce((t, e) => t + e.qty, 0);
  const assembled = lot.ecs.reduce((t, e) => t + e.assembled, 0);
  const label = lot.assembled_date ? "Assembled" : assembled > 0 ? "Partially assembled" : "Assembly pending";
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Chip label={label} />
      {qty > 0 && (
        <span className="whitespace-nowrap text-[11px] text-muted">
          Qty {qty} · Assembled {assembled}
        </span>
      )}
      {lot.assembled_date ? (
        <span className="whitespace-nowrap text-[11px] text-emerald-700">Assembled {shortDate(lot.assembled_date)}</span>
      ) : lot.assembly_plan_date ? (
        <span className={`whitespace-nowrap text-[11px] ${lot.assembly_plan_date < today ? "font-medium text-rose-600" : "text-muted"}`}>
          Plan {shortDate(lot.assembly_plan_date)}
          {lot.assembly_shift ? ` · ${lot.assembly_shift}` : ""}
          {lot.assembly_plan_date < today ? " · overdue" : ""}
        </span>
      ) : null}
      {lot.asm_remarks && (
        <span className={`max-w-[14rem] whitespace-normal text-[11px] ${lot.assembled_date ? "text-muted" : "text-amber-700"}`}>
          Assembly pending: {lot.asm_remarks}
        </span>
      )}
      <AlignmentLine lot={lot} today={today} />
    </span>
  );
}

/** One lot's packing on the Orders list: packed (and on which slip) or its plan, red once past. */
export function PackingLotCellPump({ lot, slips, today }: { lot: PumpLot | undefined; slips: Row[]; today: string }) {
  if (!lot) return <span className="text-muted">—</span>;
  const qty = lot.ecs.reduce((t, e) => t + e.qty, 0);
  const label = lot.packed_date ? "Packed" : lot.pack_status || "Packing pending";
  const late = !lot.packed_date && !!lot.packing_plan_date && lot.packing_plan_date < today;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Chip label={label} />
      {qty > 0 && (
        <span className="whitespace-nowrap text-[11px] text-muted">
          Qty {qty} · Packed {lot.packed_date ? qty : 0}
        </span>
      )}
      {lot.packed_date ? (
        <span className="whitespace-nowrap text-[11px] text-emerald-700">Packed {shortDate(lot.packed_date)}</span>
      ) : lot.packing_plan_date ? (
        <span className={`whitespace-nowrap text-[11px] ${late ? "font-medium text-rose-600" : "text-muted"}`}>
          Plan {shortDate(lot.packing_plan_date)}
          {lot.packing_shift ? ` · ${lot.packing_shift}` : ""}
          {late ? " · overdue" : ""}
        </span>
      ) : null}
      {lot.pack_remarks && <span className="max-w-[14rem] whitespace-normal text-[11px] text-muted">{lot.pack_remarks}</span>}
      {lot.recheck_note && (
        <span title={lot.recheck_note} className="rounded bg-amber-100 px-1 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          Re-check: Planning changed it
        </span>
      )}
      {lot.packed_date && !lotOnSlip(lot.n, slips) && (
        <span className="rounded bg-rose-50 px-1 text-[10.5px] font-semibold text-rose-700">No slip</span>
      )}
    </span>
  );
}
