"use client";

import { EcLink } from "./ec-link";
import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Layers, Loader2, MessageSquare, Moon, Package, Pencil, Plus, RotateCcw, Sun, Wrench, X } from "lucide-react";
import { ADD_ON_PUMP_FIELDS, PUMP_LIKE, READY_LOT_LIMIT, lotNotReady } from "@/lib/order-schema";
import {
  ALIGNMENT_ITEMS,
  ALIGNMENT_TAT_OTHERS,
  ALIGNMENT_TAT_REASON_FROM,
  ALIGNMENT_TAT_REASONS,
  ASSEMBLY_SHIFTS,
  EC_ASSEMBLY_STATUSES,
  PDI_CHOICES,
  SO_ASSEMBLY_STATUSES,
  alignmentItemsOf,
  alignmentLotText,
  alignmentNeeded,
  alignmentTat,
  alignmentTatMissing,
  lotToBeDispatch,
  ecAlignment,
  ecDone,
  ecReadyLots,
  ecStageStatus,
  latestPumpLot,
  LOT_PACKED,
  LOT_PACKING_PENDING,
  LOT_PACKING_STATUSES,
  lotAssembly,
  lotStagesError,
  PACKING_TAT_OTHERS,
  PACKING_TAT_REASON_FROM,
  PACKING_TAT_REASONS,
  packingTat,
  packingTatMissing,
  pendingRemarks,
  pumpLotsFromEcs,
  soStatuses,
  staleAssembly,
  type AsmEntry,
  type LotStages,
  type PumpLot,
} from "@/lib/assembly";
import { keepAssemblyAction, saveLotStagesAction, startAssemblyFreshAction } from "@/app/risansi/orders/assembly-actions";
import { PackingPlanHistoryButton } from "./packing-plan-history";
import { ReadyLotHistoryButton } from "./ready-lot-history";
import { PackingSlipsInline } from "./packing-slips-inline";
import { AlignmentLotsForm, AlignmentValue } from "./alignment-cell";
import { AlignDays } from "./pump-dept-cells";
import { dispatchRowTone } from "@/lib/dept-view";
import { AssemblyCounts, Chip, LatestLot, LotCell } from "./lot-cell";
import { HoldBadge } from "./hold-badge";
import { VersionTag } from "./version-tag";
import { DispatchStatusWithReason, NotAtDispatch } from "./dispatch-status-pill";
import { SortHeader } from "./sort-header";
import { GadCell } from "./gad-cell";
import { BoiDetailModal } from "./boi-detail-modal";
import { BoiItemsCell } from "./boi-items-cell";
import { formatDisplay } from "./editable-section";
import { EcFocus, PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";
import { PartDrawingCell, PartDrawingView } from "./part-drawing";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => Number(v ?? 0) || 0;

function shortDate(v: unknown): string {
  const s = str(v).slice(0, 10);
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** A pump EC as assembly and packing read it. */
/** model: its Internal Model. */
type Ec = { id: string; label: string; model: string; quantity: number; ready: number; link: string; linkAt: unknown; links: unknown };
const ecOf = (r: Row): Ec => ({
  id: str(r.id),
  label: str(r.ec_no) || "EC",
  link: str(r.ec_link),
  linkAt: r.ec_link_at,
  links: r.ec_links,
  model: str(((r.ec ?? {}) as Row).internal_model),
  quantity: num(((r.ec ?? {}) as Row).quantity),
  ready: num(r.ready_qty),
});

/**
 * Each lot's planned date for a stage — "L1 22 Oct 2026 · Night", a green
 * tick once that lot is done — the whole cell opening how the plan moved.
 */
function PlannedCell({
  lots,
  stage,
  orderId,
  soLabel,
}: {
  lots: PumpLot[];
  stage: "assembly" | "packing";
  orderId: string;
  soLabel: string;
}) {
  const planned = lots.filter((l) => (stage === "assembly" ? l.assembly_plan_date : l.packing_plan_date));
  if (planned.length === 0) return <span className="text-muted">—</span>;
  return (
    <PackingPlanHistoryButton
      orderId={orderId}
      soLabel={soLabel}
      stage={stage}
      label={
        <span className="flex flex-col items-start gap-0.5">
          {planned.map((l) => {
            const date = stage === "assembly" ? l.assembly_plan_date : l.packing_plan_date;
            const shift = stage === "assembly" ? l.assembly_shift : l.packing_shift;
            const done = stage === "assembly" ? l.assembled_date : l.packed_date;
            return (
              <span key={l.n} title={done ? `${stage === "assembly" ? "Assembled" : "Packed"} ${shortDate(done)}` : undefined} className="inline-flex items-center gap-1 text-xs text-foreground">
                <span className="font-semibold">L{l.n}</span> {shortDate(date)}
                {shift === "Night" ? <Moon className="h-3 w-3" /> : shift ? <Sun className="h-3 w-3" /> : null}
                {stage === "packing" && l.pdi ? <span className="text-muted">PDI {l.pdi}</span> : null}
                {done ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-label="Done" /> : null}
              </span>
            );
          })}
        </span>
      }
    />
  );
}

/** Each lot's alignment — not needed, aligned on a day, or pending with its plan — opening the lots. */
function LotAlignment({ lots, onOpen }: { lots: PumpLot[]; onOpen: () => void }) {
  const named = lots.filter((l) => l.ecs.length > 0);
  if (named.length === 0) return <span className="text-muted">—</span>;
  return (
    <button type="button" onClick={onOpen} title="Open the lots" className="flex flex-col items-start gap-0.5 text-left hover:opacity-80">
      {named.map((l) => {
        const text = alignmentLotText(l);
        const tone = l.alignment_date ? "text-emerald-700" : l.final_alignment === "Yes" ? "text-amber-700" : "text-muted";
        return (
          <span key={l.n} className="text-xs">
            <span className="font-semibold text-foreground">L{l.n}</span> <span className={tone}>{text || "—"}</span>
          </span>
        );
      })}
    </button>
  );
}

/** Why a stage is pending, lot by lot, under its Status: gone once the lot is done. */
function PendingRemarks({ lots, stage }: { lots: PumpLot[]; stage: "assembly" | "packing" }) {
  const list = pendingRemarks(lots, stage);
  if (list.length === 0) return null;
  return (
    <span className="mt-1 flex max-w-[14rem] flex-col gap-0.5">
      {list.map((r) => (
        <span key={r.n} className="whitespace-normal text-[11px] text-amber-700">
          <span className="font-semibold">L{r.n}</span> {r.text}
        </span>
      ))}
    </span>
  );
}

/**
 * Packing's 24-hour TAT, lot by lot (aligned + 1 working day, Sunday not
 * counted): an aligned lot not packed yet — due, or past it (not while the SO
 * is on hold) — and a lot packed late, with why or Reason pending.
 */
function PackingTatNote({ lots, held }: { lots: PumpLot[]; held: boolean }) {
  const today = todayIso();
  const items = lots.flatMap((l) => {
    const t = packingTat(l.alignment_date, l.packed_date, today);
    if (!t) return [];
    if (!t.packed) {
      if (held) return [];
      return [{ n: l.n, tone: t.late ? "text-rose-700 dark:text-rose-300" : "text-amber-700", text: t.late ? `Past 24h by ${t.late}d, not packed` : `Pack by ${shortDate(t.due)}` }];
    }
    if (t.late <= 0) return [{ n: l.n, tone: "text-emerald-700 dark:text-emerald-300", text: "Packed within 24h" }];
    const why = l.packing_tat_reason
      ? l.packing_tat_reason === PACKING_TAT_OTHERS && l.packing_tat_remarks ? `Others — ${l.packing_tat_remarks}` : l.packing_tat_reason
      : l.packed_date >= PACKING_TAT_REASON_FROM ? "Reason pending" : "";
    return [{ n: l.n, tone: "text-rose-700 dark:text-rose-300", text: `Packed late by ${t.late}d${why ? ` · ${why}` : ""}` }];
  });
  if (items.length === 0) return null;
  return (
    <span className="mt-1 flex max-w-[14rem] flex-col gap-0.5" title="Packing TAT: packed within 24 hours of alignment (Sunday not counted)">
      {items.map((x) => (
        <span key={x.n} className={`whitespace-normal text-[11px] ${x.tone}`}>
          <span className="font-semibold">L{x.n}</span> {x.text}
        </span>
      ))}
    </span>
  );
}

/**
 * Alignment's TAT, lot by lot (the lot's To Be Dispatch Date, else the SO's, − 1 working day,
 * Sunday not counted): a lot not aligned yet — due, or past it (not while the
 * SO is on hold) — and a lot aligned late, with why or Reason pending.
 */
function AlignmentTatNote({ lots, toBeDispatch, held }: { lots: PumpLot[]; toBeDispatch: string; held: boolean }) {
  const today = todayIso();
  const items = lots.flatMap((l) => {
    if (l.ecs.length === 0 || !alignmentNeeded(l)) return [];
    const t = alignmentTat(lotToBeDispatch(l, toBeDispatch), l.alignment_date, today);
    if (!t) return [];
    if (!t.aligned) {
      if (held) return [];
      return [{ n: l.n, tone: t.late ? "text-rose-700 dark:text-rose-300" : "text-amber-700", text: t.late ? `Alignment past due by ${t.late}d` : `Align by ${shortDate(t.due)}` }];
    }
    if (t.late <= 0) return [{ n: l.n, tone: "text-emerald-700 dark:text-emerald-300", text: "Aligned on time" }];
    const why = l.alignment_tat_reason
      ? l.alignment_tat_reason === ALIGNMENT_TAT_OTHERS && l.alignment_tat_remarks ? `Others — ${l.alignment_tat_remarks}` : l.alignment_tat_reason
      : l.alignment_date >= ALIGNMENT_TAT_REASON_FROM ? "Reason pending" : "";
    return [{ n: l.n, tone: "text-rose-700 dark:text-rose-300", text: `Aligned late by ${t.late}d${why ? ` · ${why}` : ""}` }];
  });
  if (items.length === 0) return null;
  return (
    <span className="mt-1 flex max-w-[14rem] flex-col gap-0.5" title="Alignment TAT: aligned by the To Be Dispatch Date less 1 working day (Sunday not counted)">
      {items.map((x) => (
        <span key={x.n} className={`whitespace-normal text-[11px] ${x.tone}`}>
          <span className="font-semibold">L{x.n}</span> {x.text}
        </span>
      ))}
    </span>
  );
}

/** The SO is on a hold (Central Visibility, Accounts or Dispatch): Packing's TAT does not run on it. */
const soHeld = (head: Row) => ["clearance_status", "accounts_hold_status", "status_override"].some((k) => str(head[k]) === "Hold");

/** One SO and its pump ECs, as the table and the split view's panel read them. */
type SoGroup = {
  key: string;
  head: Row;
  ecs: Row[];
  rows: EcRow[];
  soLabel: string;
  span: number;
  pumpQty: number;
  lots: PumpLot[];
  so: ReturnType<typeof soStatuses>;
};
/** One pump EC, with how much of it is assembled and packed. */
type EcRow = { r: Row; e: Ec; d: ReturnType<typeof ecDone>; g: SoGroup };
const BOI_FIELD = ADD_ON_PUMP_FIELDS.find((f) => f.column === "boi")!;
const headOf = <R,>(c: SplitCol<R>) => (c.head === undefined ? c.label : c.head);

/**
 * Assembly & Packing's Pump view: each SO once on the left — Planning's
 * status, its lots, and how far assembly and packing have got lot by lot —
 * and its pump ECs on the right with what is ready, assembled and packed.
 * In split view, the SO list on the left and the SO picked on the right, the
 * same columns upright.
 */
export function AssemblyPumpTable({
  rows,
  unreadThreads,
  canEdit,
  canEditCentral = false,
  onThread,
  split = false,
  focusOrderId,
  focusClass,
  stage,
}: {
  /** Assembly (assembly, base plate, drawings) or Packing (packing, wooden box, slips, dispatch); both when not given. */
  stage?: "assembly" | "packing";
  rows: Row[];
  unreadThreads: Record<string, number>;
  canEdit: boolean;
  canEditCentral?: boolean;
  onThread: (orderId: string, soLabel: string) => void;
  /** Split view: the SO list and the SO picked side by side. */
  split?: boolean;
  /** A reminder or notification (?focus=): its SO picked in split view… */
  focusOrderId?: string;
  /** …and flashed where it lands. */
  focusClass?: (id: string) => string;
}) {
  const pumps = rows.filter((r) => PUMP_LIKE.includes(str(r.item_type)));
  const sos: { orderId: string; ecs: Row[] }[] = [];
  for (const r of pumps) {
    const id = str(r.order_id);
    const last = sos[sos.length - 1];
    if (last && last.orderId === id) last.ecs.push(r);
    else sos.push({ orderId: id, ecs: [r] });
  }
  const [lotsFor, setLotsFor] = useState<string | null>(null);
  // The EC whose part drawings are open to read, as on Planning.
  const [partsFor, setPartsFor] = useState<string | null>(null);
  // The SO and the form open on it: base plate or wooden box, each filled by its own person.
  const [alignFor, setAlignFor] = useState<{ orderId: string; which: "base_plate" | "wooden_box" } | null>(null);
  // The SO picked in split view: the first until another is.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // A bought-out item open in full, as on Planning.
  const [boiFor, setBoiFor] = useState<{ item: Row; ecLabel: string } | null>(null);
  const alignSo = alignFor ? sos.find((x) => x.orderId === alignFor.orderId) : null;
  const groups: SoGroup[] = sos.map(({ orderId, ecs }) => {
    const head = ecs[0];
    const lots = pumpLotsFromEcs(ecs);
    const ecList = ecs.map(ecOf);
    const g: SoGroup = {
      key: orderId,
      head,
      ecs,
      rows: [],
      soLabel: str(head.so_no) || `#${str(head.sl_no)}`,
      span: ecs.length,
      pumpQty: ecList.reduce((t, e) => t + e.quantity, 0),
      lots,
      so: soStatuses(ecList, lots),
    };
    g.rows = ecs.map((r, k) => ({ r, e: ecList[k], d: ecDone(lots, ecList[k].id), g }));
    // Packing: only its ECs with something assembled (all, should none be).
    if (stage === "packing") {
      const assembled = g.rows.filter((x) => x.d.assembled > 0);
      if (assembled.length) {
        g.rows = assembled;
        g.span = assembled.length;
      }
    }
    return g;
  });
  const focusGroup = split
    ? (groups.find((g) => g.key === focusKey) ?? groups.find((g) => g.key === focusOrderId) ?? groups[0] ?? null)
    : null;
  // Lot 1 to n, each in its own column: as many as any SO here has, at least READY_LOT_LIMIT.
  const lotCols = Array.from({ length: Math.max(READY_LOT_LIMIT, ...groups.map((g) => g.lots.length)) }, (_, i) => i + 1);
  const th = "px-3 py-2 whitespace-nowrap";
  const group = "border-l border-card-border px-3 pt-2.5 pb-1 text-center";
  const slipsOf = (g: SoGroup) => (g.head.so_child_rows ?? []) as Row[];

  // The SO's columns, once down the left of all its EC rows; grouped as the table heads them.
  const soIdCols: SplitCol<SoGroup>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, tdClass: "tabular-nums", cell: (g) => str(g.head.sl_no), list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: "sticky-so",
      tdClass: "sticky-so whitespace-nowrap font-semibold",
      cell: (g) => (
        <>
          {g.soLabel}
          {/* Its ECs, and the pumps they hold (their quantities summed), as on Planning. */}
          <span className="block text-[11px] font-normal text-muted">
            {g.span} EC{g.span === 1 ? "" : "s"} · {g.pumpQty} pump{g.pumpQty === 1 ? "" : "s"}
          </span>
          <VersionTag order={g.head} />
          <HoldBadge order={g.head} />
          {/* Planning changed lots Assembly had recorded on: start afresh or keep it (the Lots dialog). */}
          {str(g.head.lots_changed_at) && (
            <button
              type="button"
              onClick={() => setLotsFor(g.key)}
              title={str(g.head.lots_changed_note)}
              className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-200"
            >
              <AlertTriangle className="h-2.5 w-2.5" /> Lots changed
            </button>
          )}
        </>
      ),
      list: true,
    },
    { key: "so_date", label: "SO Date", head: <SortHeader label="SO Date" sortKey="so_date" />, tdClass: "whitespace-nowrap text-muted", cell: (g) => shortDate(g.head.so_date) },
    {
      key: "chat",
      label: "Chat",
      cell: (g) => {
        const unread = unreadThreads[g.key] ?? 0;
        return (
          <button
            type="button"
            onClick={() => onThread(g.key, g.soLabel)}
            aria-label="Chat"
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-input-border hover:bg-background"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {unread > 0 && (
              <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                {unread}
              </span>
            )}
          </button>
        );
      },
    },
    {
      key: "ppc",
      label: "PPC Status",
      tdClass: "whitespace-nowrap",
      cell: (g) => (
        <>
          <span className={`block font-medium ${str(g.head.ppc_status) === "Fully ready" ? "text-emerald-700" : ""}`}>{str(g.head.ppc_status) || "—"}</span>
          {/* How Planning's readiness dates moved. */}
          <span className="block text-[11px] text-muted">
            <ReadyLotHistoryButton
              orderId={g.key}
              label={str(g.head.planning_readiness_date) ? shortDate(g.head.planning_readiness_date) : "History"}
              soLabel={g.soLabel}
            />
          </span>
        </>
      ),
      list: true,
    },
    // Central Visibility's To Be Dispatch Date (set on the Dispatch Plan): red once past.
    {
      key: "tbd",
      label: "To Be Dispatch Date",
      head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
      tdClass: "whitespace-nowrap",
      cell: (g) => {
        const d = str(g.head.final_dispatch_target_date).slice(0, 10);
        return <span className={d && d < todayIso() ? "font-medium text-rose-700 dark:text-rose-300" : d ? "" : "text-muted"}>{d ? shortDate(d) : "—"}</span>;
      },
      list: true,
    },
  ];
  const lotsCols: SplitCol<SoGroup>[] = [
    // Each lot's work, a column per lot.
    ...lotCols.map(
      (n, i): SplitCol<SoGroup> => ({
        key: `lot${n}`,
        label: `Lot ${n}`,
        thClass: i === 0 ? "border-l border-card-border" : "",
        tdClass: i === 0 ? "border-l border-card-border" : "",
        cell: (g) => <LotCell lot={g.lots.find((l) => l.n === n)} slips={slipsOf(g)} noRemarks />,
      })
    ),
    // However many lots there are: the latest, whichever it is.
    { key: "latest", label: "Latest Lot", cell: (g) => <LatestLot lot={latestPumpLot(g.lots)} slips={slipsOf(g)} noRemarks /> },
  ];
  // The SO's Alignment: base plate and wooden box.
  const alignCols: SplitCol<SoGroup>[] = [
    {
      key: "base_plate",
      label: "Base Plate",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border",
      cell: (g) => <AlignmentValue alignment={g.head.alignment} which="base_plate" canEdit={canEdit} onOpen={() => setAlignFor({ orderId: g.key, which: "base_plate" })} />,
    },
    {
      key: "wooden_box",
      label: "Wooden Box",
      cell: (g) => <AlignmentValue alignment={g.head.alignment} which="wooden_box" canEdit={canEdit} onOpen={() => setAlignFor({ orderId: g.key, which: "wooden_box" })} />,
    },
  ];
  const asmCols: SplitCol<SoGroup>[] = [
    {
      key: "asm_status",
      label: "Assembly Status",
      head: "Status",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border",
      cell: (g) => (
        <>
          <Chip label={g.so.assembly} />
          {g.so.assembly === SO_ASSEMBLY_STATUSES[1] && <AssemblyCounts assembled={g.so.assembled} qty={g.so.pumps} />}
          <PendingRemarks lots={g.lots} stage="assembly" />
        </>
      ),
      list: true,
    },
    {
      key: "asm_plan",
      label: "Assembly Planned Date",
      head: <SortHeader label="Planned Date" sortKey="asm_plan" />,
      tdClass: "whitespace-nowrap",
      cell: (g) => <PlannedCell lots={g.lots} stage="assembly" orderId={g.key} soLabel={g.soLabel} />,
    },
  ];
  const packCols: SplitCol<SoGroup>[] = [
    {
      key: "pack_status",
      label: "Packing Status",
      head: "Status",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border",
      cell: (g) => (
        <>
          <Chip label={g.so.packing} />
          <PendingRemarks lots={g.lots} stage="packing" />
          <PackingTatNote lots={g.lots} held={soHeld(g.head)} />
        </>
      ),
      list: true,
    },
    {
      key: "pack_plan",
      label: "Packing Planned Date",
      head: <SortHeader label="Planned Date" sortKey="packing" />,
      tdClass: "whitespace-nowrap",
      cell: (g) => <PlannedCell lots={g.lots} stage="packing" orderId={g.key} soLabel={g.soLabel} />,
    },
    {
      key: "lots",
      label: "Actions",
      head: null,
      cell: (g) => (
        <button
          type="button"
          onClick={() => setLotsFor(g.key)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
        >
          <Layers className="h-3.5 w-3.5" />
          Lots
        </button>
      ),
    },
  ];
  // The SO's packing slips, each naming the lots it carries.
  const slipCols: SplitCol<SoGroup>[] = [
    {
      key: "slips",
      label: "Packing Slips",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border",
      wide: true,
      cell: (g) => (
        <PackingSlipsInline
          orderId={g.key}
          soLabel={g.soLabel}
          slips={slipsOf(g)}
          context={{ market_type: g.head.market_type, packing_details_required: g.head.packing_details_required }}
          gateOk={str(g.head.market_type).trim() !== ""}
          canEdit={canEdit}
          canEditCentral={canEditCentral}
          lotCount={g.lots.length}
          packedLots={g.lots.filter((l) => l.packed_date).map((l) => l.n)}
          lotPacking={Object.fromEntries(g.lots.filter((l) => l.pack_status).map((l) => [String(l.n), l.pack_status]))}
        />
      ),
    },
  ];
  // Where Dispatch has got to: — until it has the SO (a numbered packing slip).
  const dispatchCols: SplitCol<SoGroup>[] = [
    {
      key: "dispatch",
      label: "Dispatch Status",
      head: "Status",
      thClass: "border-l border-card-border",
      tdClass: "whitespace-nowrap border-l border-card-border",
      cell: (g) =>
        slipsOf(g).some((sl) => str(sl.packing_slip_no).trim() !== "") ? (
          <DispatchStatusWithReason status={g.head.so_dispatch_status} override={g.head.status_override} reason={g.head.status_reason} />
        ) : (
          <NotAtDispatch />
        ),
    },
  ];
  // The Lots button (both stages' dates per lot): on Assembly, after its own columns.
  const lotsButton = packCols.filter((c) => c.key === "lots");
  const asmShown = stage === "packing" ? [] : stage === "assembly" ? [...asmCols, ...lotsButton] : asmCols;
  // After Assembly: the base plate, then each lot's alignment (Assembly's, once the lot is assembled).
  const plateShown = stage === "packing" ? [] : alignCols.filter((c) => c.key === "base_plate").map((c) => ({ ...c, head: "Status" }));
  const lotAlignShown: SplitCol<SoGroup>[] =
    stage === "packing"
      ? []
      : [
          {
            key: "alignment",
            label: "Alignment",
            head: "Lot-wise",
            thClass: "border-l border-card-border",
            tdClass: "whitespace-nowrap border-l border-card-border",
            cell: (g) => (
              <>
                <LotAlignment lots={g.lots} onOpen={() => setLotsFor(g.key)} />
                <AlignmentTatNote lots={g.lots} toBeDispatch={str(g.head.final_dispatch_target_date)} held={soHeld(g.head)} />
              </>
            ),
          },
          // Planned and actual, lot by lot (the lots needing alignment), each sortable.
          ...(["plan", "done"] as const).map(
            (which): SplitCol<SoGroup> => ({
              key: `align_${which}`,
              label: which === "plan" ? "Alignment Planned" : "Alignment Actual",
              head: <SortHeader label={which === "plan" ? "Planned" : "Actual"} sortKey={which === "plan" ? "align_plan_date" : "align_done_date"} />,
              tdClass: "whitespace-nowrap",
              cell: (g) => (
                <button type="button" onClick={() => setLotsFor(g.key)} title="Open the lots" className="text-left hover:opacity-80">
                  <AlignDays lots={g.lots.filter((l) => l.ecs.length > 0 && l.final_alignment === "Yes")} which={which} today={todayIso()} />
                </button>
              ),
            })
          ),
        ];
  // The wooden box is Packing's: beside its status and plan, before the Lots button.
  const packShown = stage === "assembly" ? [] : [...packCols.filter((c) => c.key !== "lots"), ...alignCols.filter((c) => c.key === "wooden_box"), ...packCols.filter((c) => c.key === "lots")];
  const slipShown = stage === "assembly" ? [] : slipCols;
  const dispatchShown = stage === "assembly" ? [] : dispatchCols;
  const soCols = [...soIdCols, ...lotsCols, ...asmShown, ...plateShown, ...lotAlignShown, ...packShown, ...slipShown, ...dispatchShown];

  // Each EC's columns, a row each.
  const ecMainCols: SplitCol<EcRow>[] = [
    {
      key: "ec",
      label: "EC No. / Internal Model",
      thClass: "border-l border-card-border",
      tdClass: "whitespace-nowrap border-l border-card-border font-semibold",
      cell: ({ e }) => (
        <>
          {e.label}
          <EcLink href={e.link} at={e.linkAt} links={e.links} latest />
          {e.model && <div className="text-xs font-normal text-muted">{e.model}</div>}
        </>
      ),
    },
    {
      key: "ec_date",
      label: "EC Date",
      head: <SortHeader label="EC Date" sortKey="ec_date" />,
      tdClass: "whitespace-nowrap text-muted",
      cell: ({ r }) => shortDate(((r.ec ?? {}) as Row).ec_date),
    },
    {
      // Planning's readiness for this EC, lot by lot: the lots it has a
      // share in (its own date when it has no lots).
      key: "readiness",
      label: "Assembly Readiness Date",
      head: <SortHeader label="Assembly Readiness Date" sortKey="readiness" />,
      tdClass: "whitespace-nowrap",
      cell: ({ r, e, g }) => {
        const mine = ecReadyLots(g.lots, e.id);
        if (mine.length === 0) return shortDate(r.planning_readiness_date);
        return mine.map((l) => (
          <div key={l.n} className="text-xs">
            <span className="font-semibold">L{l.n}</span> {shortDate(l.date)}
            <span className="text-muted"> ×{l.qty}</span>
          </div>
        ));
      },
    },
    { key: "qty", label: "Qty", tdClass: "tabular-nums", cell: ({ e }) => e.quantity || "—" },
    { key: "ready", label: "Ready", tdClass: "tabular-nums", cell: ({ e }) => e.ready },
    { key: "assembled", label: "Assembled", tdClass: "tabular-nums", cell: ({ d }) => d.assembled },
    {
      key: "assembly",
      label: "Assembly",
      cell: ({ e, d }) => {
        const label = ecStageStatus(d.assembled, e.quantity, "assembly");
        return (
          <>
            <Chip label={label} />
            {label === EC_ASSEMBLY_STATUSES[1] && <AssemblyCounts assembled={d.assembled} qty={e.quantity} />}
          </>
        );
      },
    },
    // Its alignment, the EC's own status from the lots it has a share in.
    {
      key: "alignment",
      label: "Alignment",
      tdClass: "whitespace-nowrap",
      cell: ({ e, g }) => {
        const a = ecAlignment(g.lots, e.id);
        if (!a) return <span className="text-muted">—</span>;
        return (
          <button type="button" onClick={() => setLotsFor(g.key)} title="Open the lots" className="flex flex-col items-start gap-0.5 text-left hover:opacity-80">
            {a.status === "Not needed" ? <span className="text-xs text-muted">Not needed</span> : <Chip label={a.status} />}
            {a.detail && <span className="text-[11px] text-muted">{a.detail}</span>}
          </button>
        );
      },
    },
    { key: "packed", label: "Packed", tdClass: "tabular-nums", cell: ({ d }) => d.packed },
    { key: "packing", label: "Packing", cell: ({ e, d }) => <Chip label={ecStageStatus(d.packed, e.quantity, "packing")} /> },
  ];
  // Drawing, as on Planning: the GAD, and the part drawings to read.
  const drawingCols: SplitCol<EcRow>[] = [
    {
      key: "gad",
      label: "GAD",
      thClass: "border-l border-card-border",
      tdClass: "whitespace-nowrap border-l border-card-border",
      cell: ({ r }) => <GadCell versions={Array.isArray(r.gad_versions) ? (r.gad_versions as Row[]) : []} gadRequired={r.gad_required} ecLink={r.ec_link} />,
    },
    {
      key: "part",
      label: "Part Drawing",
      cell: ({ r, e }) =>
        str(r.part_drawing).toLowerCase() === "yes" ? (
          <button type="button" onClick={() => setPartsFor(e.id)} title="See the parts" className="text-left">
            <PartDrawingCell required={r.part_drawing} parts={Array.isArray(r.part_drawings) ? (r.part_drawings as Row[]) : []} />
          </button>
        ) : (
          <PartDrawingCell required={r.part_drawing} parts={[]} />
        ),
    },
  ];
  // Bought-out items, as on Planning: the EC's BOI and each item Purchase has.
  const boiCols: SplitCol<EcRow>[] = [
    {
      key: "boi",
      label: "BOI",
      thClass: "border-l border-card-border",
      tdClass: "whitespace-nowrap border-l border-card-border",
      cell: ({ r }) => formatDisplay(BOI_FIELD, ((r.ec ?? {}) as Row).boi) || <span className="text-muted">—</span>,
    },
    {
      key: "boi_items",
      label: "BOI Items",
      cell: ({ r, e }) => <BoiItemsCell items={r.boi_items} onOpen={(item) => setBoiFor({ item, ecLabel: e.label })} />,
    },
  ];
  // Each EC: Assembly's counts or Packing's, and its drawings.
  const ASM_EC = ["readiness", "ready", "assembly", "alignment"];
  const PACK_EC = ["packed", "packing"];
  const ecMainShown = ecMainCols.filter((c) => (stage === "assembly" ? !PACK_EC.includes(c.key) : stage === "packing" ? !ASM_EC.includes(c.key) : true));
  // The drawings on both stages: Packing reads them too.
  const drawingShown = drawingCols;
  const ecCols = [...ecMainShown, ...boiCols, ...drawingShown];
  const emptyText = stage === "packing" ? "No pump SO to pack." : "No pump SO is ready to assemble.";
  const listCols = soCols.filter((c) => c.list);
  // The table's top heading row, a title over each run of columns.
  const heads: { title: string; span: number; className: string }[] = [
    { title: "SO", span: soIdCols.length, className: "px-3 pt-2.5 pb-1" },
    { title: "Lots", span: lotsCols.length, className: group },
    { title: "Assembly", span: asmShown.length, className: group },
    { title: "Base Plate", span: plateShown.length, className: group },
    { title: "Alignment", span: lotAlignShown.length, className: group },
    { title: "Packing", span: packShown.length, className: group },
    { title: "", span: slipShown.length, className: group },
    { title: "Dispatch", span: dispatchShown.length, className: group },
    { title: "EC", span: ecMainShown.length, className: group },
    { title: "BOI", span: boiCols.length, className: group },
    { title: "Drawing", span: drawingShown.length, className: group },
  ].filter((h) => h.span > 0);

  const table = split ? (
    // Split view: the SO's identity and state; the rest is the panel's.
    <table className="w-full text-sm">
      <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
        <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
          {listCols.map((c) => (
            // A plain heading (Status) reads as its label here, away from its group.
            <th key={c.key} className={`${th} ${c.thClass ?? ""}`}>{typeof c.head === "string" ? c.label : headOf(c)}</th>
          ))}
          <th className={th}>ECs</th>
        </tr>
      </thead>
      <tbody>
        {groups.length === 0 && (
          <tr>
            <td colSpan={listCols.length + 1} className="px-4 py-10 text-center text-sm text-muted">
              {emptyText}
            </td>
          </tr>
        )}
        {groups.map((g) => (
          <tr
            key={g.key}
            data-focus-row={g.key}
            onClick={() => setFocusKey(g.key)}
            className={`cursor-pointer text-foreground transition-colors ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${
              focusGroup?.key === g.key ? "outline-2 -outline-offset-2 outline-primary/50" : ""
            } ${focusClass?.(g.key) ?? ""}`}
          >
            {listCols.map((c) => (
              <td key={c.key} className={`border-b border-card-border px-3 py-2 align-top ${c.tdClass ?? ""}`}>
                {c.cell(g)}
              </td>
            ))}
            <td className="border-b border-card-border px-3 py-2 align-top tabular-nums">{g.span}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : (
    <table className="w-full min-w-[2000px] text-sm">
      <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
        <tr className="text-left text-xs font-semibold uppercase tracking-wide text-muted">
          {heads.map((h, i) => (
            <th key={i} colSpan={h.span} className={h.className}>
              {h.title || null}
            </th>
          ))}
        </tr>
        <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
          {soCols.map((c) => (
            <th key={c.key} className={`${th} ${c.thClass ?? ""}`}>{headOf(c)}</th>
          ))}
          {ecCols.map((c) => (
            <th key={c.key} className={`${th} ${c.thClass ?? ""}`}>{headOf(c)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.length === 0 && (
          <tr>
            <td colSpan={soCols.length + ecCols.length} className="px-4 py-10 text-center text-sm text-muted">
              {emptyText}
            </td>
          </tr>
        )}
        {groups.map((g) => {
          const soCell = "px-3 py-2 align-top border-b border-card-border";
          return (
            <Fragment key={g.key}>
              {g.rows.map((x, k) => {
                const lastRow = k === g.rows.length - 1;
                const ecCell = `px-3 py-2 ${lastRow ? "border-b border-card-border" : "border-b border-card-border/50"}`;
                return (
                  <tr key={x.e.id} className={`text-foreground transition-colors ${dispatchRowTone(g.head) ?? "hover:bg-background/40"}`}>
                    {k === 0 &&
                      soCols.map((c, i) => (
                        <td key={c.key} rowSpan={g.span} data-focus-row={i === 0 ? g.key : undefined} className={`${soCell} ${c.tdClass ?? ""} ${i === 0 ? (focusClass?.(g.key) ?? "") : ""}`}>
                          {c.cell(g)}
                        </td>
                      ))}
                    {ecCols.map((c) => (
                      <td key={c.key} className={`${ecCell} ${c.tdClass ?? ""}`}>
                        {c.cell(x)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <>
      {boiFor && <BoiDetailModal item={boiFor.item} ecLabel={boiFor.ecLabel} onClose={() => setBoiFor(null)} />}
      {alignSo && alignFor && (
        <AlignmentLotsForm
          orderId={alignSo.orderId}
          soLabel={str(alignSo.ecs[0]?.so_no) || `#${str(alignSo.ecs[0]?.sl_no)}`}
          which={alignFor.which}
          alignment={alignSo.ecs[0]?.alignment}
          onClose={() => setAlignFor(null)}
        />
      )}
      <SplitShell
        split={split}
        focusKey={focusGroup?.key ?? null}
        focusLabel={focusGroup?.soLabel ?? null}
        // Split view: the list in a card of its own (outside the workspace card), as on every page.
        list={split ? <div className="overflow-x-auto rounded-xl border border-card-border bg-surface shadow-sm" data-sticky-head>{table}</div> : table}
        panel={
          focusGroup ? (
            <>
              <PanelSection title="SO">
                <Portrait cols={soCols} row={focusGroup} />
              </PanelSection>
              {/* The ECs: all, or one picked from the chips. */}
              <EcFocus key={focusGroup.key} ecs={focusGroup.rows} keyOf={(x) => String(x.e.id)} labelOf={(x) => String(x.e.label)}>
                {(x) => (
                <PanelSection key={x.e.id} title={`EC ${x.e.label}`}>
                  <Portrait cols={ecCols} row={x} />
                </PanelSection>
                )}
              </EcFocus>
            </>
          ) : null
        }
      />
      {(() => {
        const r = partsFor ? pumps.find((x) => str(x.id) === partsFor) : null;
        if (!r) return null;
        return (
          <PartDrawingView
            key={str(r.id)}
            itemId={str(r.id)}
            label={[str(r.so_no), `EC ${str(r.ec_no) || "—"}`].filter(Boolean).join(" · ")}
            parts={Array.isArray(r.part_drawings) ? (r.part_drawings as Row[]) : []}
            onClose={() => setPartsFor(null)}
          />
        );
      })()}
      {(() => {
        const so = lotsFor ? sos.find((s) => s.orderId === lotsFor) : null;
        if (!so) return null;
        return (
          <LotStagesModal
            // Opened afresh when the SO's lots change under it (Start fresh).
            key={`${so.orderId}:${str(so.ecs[0].lots_changed_at)}:${so.ecs.flatMap((e) => (Array.isArray(e.ready_lots) ? (e.ready_lots as Row[]) : []).flatMap((r) => (Array.isArray(r.asm) ? (r.asm as Row[]) : []).map((a) => str(a.id)))).join(",")}`}
            orderId={so.orderId}
            soLabel={str(so.ecs[0].so_no) || `#${str(so.ecs[0].sl_no)}`}
            ecs={so.ecs.map(ecOf)}
            lots={pumpLotsFromEcs(so.ecs)}
            changed={
              str(so.ecs[0].lots_changed_at)
                ? { at: str(so.ecs[0].lots_changed_at), by: str(so.ecs[0].lots_changed_by), note: str(so.ecs[0].lots_changed_note) }
                : null
            }
            canEdit={canEdit}
            onClose={() => setLotsFor(null)}
            stage={stage}
            toBeDispatch={str(so.ecs[0].final_dispatch_target_date)}
          />
        );
      })()}
    </>
  );
}

const input =
  "h-9 w-full rounded-lg border border-input-border bg-surface px-2.5 text-[13px] text-foreground focus:border-primary focus:outline-none disabled:bg-background disabled:text-muted";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/**
 * One SO's lots, as Planning made them: each lot's ECs, then its assembly —
 * EC by EC, entries picking an EC of the lot and how many, on a day and
 * shift, ticked Assembled — and its packing as one (day, shift, PDI,
 * Packed — once all of the lot is assembled).
 */
type Entry = AsmEntry & { key: string };
let entryKeys = 0;
const newKey = () => `new-${++entryKeys}`;

function LotStagesModal({
  orderId,
  soLabel,
  ecs,
  lots: initialLots,
  canEdit,
  onClose,
  stage,
  changed = null,
  toBeDispatch = "",
}: {
  orderId: string;
  soLabel: string;
  ecs: Ec[];
  lots: PumpLot[];
  canEdit: boolean;
  onClose: () => void;
  /** Planning changed lots Assembly had recorded on: when, who, what. */
  changed?: { at: string; by: string; note: string } | null;
  /** Assembly's half of each lot (its ECs assembled) or Packing's (plan, PDI, status); both when not given. */
  stage?: "assembly" | "packing";
  /** The SO's To Be Dispatch Date: Alignment's TAT is the working day before it. */
  toBeDispatch?: string;
}) {
  const router = useRouter();
  const [lots, setLots] = useState<PumpLot[]>(initialLots);
  const initialEntries = initialLots.flatMap((l) => l.entries.map((e) => ({ ...e, key: e.id })));
  const [entries, setEntries] = useState<Entry[]>(initialEntries);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ro = !canEdit;
  // A packed lot's assembly is locked; Edit lot opens it again (to correct it, or unpack).
  const [editing, setEditing] = useState<number[]>([]);
  // Assembly the lots no longer hold (Planning changed them), and the choice it brings.
  const stale = staleAssembly(initialLots);
  const [freshAsk, setFreshAsk] = useState(false);
  const [resetting, setResetting] = useState(false);
  const dirty = JSON.stringify([lots, entries]) !== JSON.stringify([initialLots, initialEntries]);
  const set = (i: number, patch: Partial<PumpLot>) => setLots((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const setEntry = (key: string, patch: Partial<Entry>) => setEntries((es) => es.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  // The EC with its internal model, so the pump is plain.
  const label = (id: string) => {
    const e = ecs.find((x) => x.id === id);
    return e ? [e.label, e.model].filter(Boolean).join(" · ") : "EC";
  };
  const inLot = (l: PumpLot) => (e: Entry) => l.ecs.some((x) => x.row_id === e.lot_row_id);
  // The lots as the entries now stand: how many of each EC are assembled, and whether all of the lot is.
  const shown = lots.map((l) => {
    const asm = lotAssembly(l.ecs, entries.filter(inLot(l)));
    return { ...l, ecs: l.ecs.map((x) => ({ ...x, assembled: asm.assembled[x.id] ?? 0 })), assembled_date: asm.assembled_date };
  });
  const so = soStatuses(ecs, shown);
  // How many of an EC's share of a lot no entry has picked yet.
  const unpicked = (l: PumpLot, x: PumpLot["ecs"][number], except?: string) =>
    x.qty - entries.filter((e) => e.lot_row_id === x.row_id && e.key !== except).reduce((t, e) => t + (Number(e.qty) || 0), 0);

  function add(l: PumpLot, which: "one" | "all") {
    const open = l.ecs.filter((x) => unpicked(l, x) > 0);
    const pick = which === "one" ? open.slice(0, 1) : open;
    if (pick.length === 0) return;
    setEntries((es) => [
      ...es,
      ...pick.map((x) => ({
        key: newKey(),
        id: "",
        lot_row_id: x.row_id,
        item_id: x.id,
        qty: unpicked(l, x),
        plan_date: "",
        shift: "",
        assembled_date: "",
      })),
    ]);
  }

  async function reset(how: "fresh" | "keep") {
    setResetting(true);
    setError(null);
    const res = await (how === "fresh" ? startAssemblyFreshAction(orderId) : keepAssemblyAction(orderId));
    setResetting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setFreshAsk(false);
    // The SO's lots as they now stand: the dialog opens afresh on them (its key).
    router.refresh();
  }

  async function save() {
    if (stale.length) {
      setError("Some assembly recorded no longer fits Planning's lots: Start fresh first (above).");
      return;
    }
    const stages: LotStages[] = lots.map((l) => ({
      n: l.n,
      asm_remarks: l.asm_remarks,
      packing_plan_date: l.packing_plan_date,
      packing_shift: l.packing_shift,
      pdi: l.pdi,
      final_alignment: l.final_alignment,
      alignment_items: l.alignment_items,
      alignment_plan_date: l.alignment_plan_date,
      alignment_date: l.alignment_date,
      packed_date: l.packed_date,
      pack_status: l.pack_status,
      pack_remarks: l.pack_remarks,
      packing_tat_reason: l.packing_tat_reason,
      packing_tat_remarks: l.packing_tat_remarks,
      alignment_tat_reason: l.alignment_tat_reason,
      alignment_tat_remarks: l.alignment_tat_remarks,
      recheck_ok: l.recheck_ok,
    }));
    const sending: AsmEntry[] = entries.map((e) => ({
      id: e.id,
      lot_row_id: e.lot_row_id,
      item_id: e.item_id,
      qty: Number(e.qty),
      plan_date: e.plan_date,
      shift: e.shift,
      assembled_date: e.assembled_date,
    }));
    const problem =
      lotStagesError(initialLots, stages, sending) ??
      stages.map((s) => packingTatMissing(s, initialLots.find((x) => x.n === s.n)?.packed_date ?? "")).find(Boolean) ??
      stages
        .map((s) => {
          const was = initialLots.find((x) => x.n === s.n);
          return alignmentNeeded(s) || s.alignment_date ? alignmentTatMissing(s, was?.alignment_date ?? "", lotToBeDispatch(was, toBeDispatch)) : null;
        })
        .find(Boolean) ??
      null;
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    const res = await saveLotStagesAction(orderId, stages, sending);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={`Lots · ${soLabel}`} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {stage === "assembly" ? "Assembly" : stage === "packing" ? "Packing" : "Assembly & packing"} · {soLabel}
            </h2>
            <p className="text-xs text-muted">
              Lot by lot, as Planning readied them: pick the ECs of a lot and how many to assemble, then pack the lot once all of it is assembled.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {stage !== "packing" && (
              <span className="flex flex-col items-end">
                <Chip label={so.assembly} />
                {so.assembly === SO_ASSEMBLY_STATUSES[1] && <AssemblyCounts assembled={so.assembled} qty={so.pumps} />}
              </span>
            )}
            {stage !== "assembly" && <Chip label={so.packing} />}
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Planning changed lots Assembly had recorded on, or some assembly no longer fits them. */}
        {(changed || stale.length > 0) && stage !== "packing" && (
          <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4" />
              Planning changed the lots after assembly was recorded
              {changed?.at && (
                <span className="font-normal">
                  {" "}
                  ·{" "}
                  {new Date(changed.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })}
                  {changed.by ? ` by ${changed.by}` : ""}
                </span>
              )}
            </p>
            {changed?.note && (
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                {changed.note.split("\n").map((n, k) => (
                  <li key={k}>{n}</li>
                ))}
              </ul>
            )}
            {stale.length > 0 && (
              <>
                <p className="mt-2 text-xs font-semibold">Assembly recorded that the lots no longer hold:</p>
                <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-xs">
                  {stale.map((e) => (
                    <li key={e.id}>
                      {label(e.item_id)} ×{e.qty}
                      {e.assembled_date ? ` · assembled ${shortDate(e.assembled_date)}` : e.plan_date ? ` · planned ${shortDate(e.plan_date)}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!ro &&
              (freshAsk ? (
                <div className="mt-2 rounded-lg border border-amber-300 bg-white/70 px-3 py-2 text-xs dark:bg-transparent">
                  <p>
                    Start fresh clears all assembly recorded on this SO, and each lot&apos;s alignment done and packing. Planning&apos;s lots,
                    what each lot&apos;s alignment covers and the plans stay. Continue?
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => setFreshAsk(false)} className="h-7 rounded-md border border-amber-300 bg-white px-2.5 font-medium text-amber-950 hover:bg-amber-100">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => reset("fresh")}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-600 px-2.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-70"
                    >
                      {resetting && <Loader2 className="h-3 w-3 animate-spin" />}
                      Yes, start fresh
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setFreshAsk(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Start fresh
                  </button>
                  {/* Only when all that is recorded still fits the lots. */}
                  {changed && stale.length === 0 && (
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => reset("keep")}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-70"
                    >
                      Keep as is
                    </button>
                  )}
                </div>
              ))}
          </div>
        )}

        {lots.length === 0 ? (
          <p className="rounded-xl border border-dashed border-card-border px-4 py-8 text-center text-sm text-muted">
            Planning has no readiness lots on this SO yet.
          </p>
        ) : (
          <div className="space-y-3">
            {lots.map((l, i) => {
              // A lot only In plan is not ready: nothing to assemble or pack yet.
              const named = l.ecs.length > 0 && !lotNotReady(l.status);
              const view = shown[i];
              const assembled = !!view.assembled_date;
              const some = view.ecs.some((x) => x.assembled > 0);
              const mine = entries.filter(inLot(l));
              const unlocked = !l.packed_date || editing.includes(l.n);
              const canAdd = !ro && named && unlocked && l.ecs.some((x) => unpicked(l, x) > 0);
              return (
                <section key={l.n} className={`rounded-xl border p-4 ${l.packed_date ? "border-emerald-200 bg-emerald-50/30" : "border-card-border"}`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-foreground">
                        Lot {l.n} <span className="font-normal text-muted">· {l.status || "—"} · ready {shortDate(l.ready_date)}</span>
                      </p>
                      <p className="text-xs text-muted">
                        {l.ecs.length > 0
                          ? view.ecs.map((x) => `${label(x.id)} ${x.assembled}/${x.qty} assembled`).join(" · ")
                          : "No ECs named — Planning sets them in its lot form."}
                        {lotNotReady(l.status) ? ` · ${l.status}, not ready yet` : ""}
                      </p>
                    </div>
                    <span className="flex items-center gap-2">
                      {/* Edit lot opens a packed lot's assembly again: Assembly's. */}
                      {!ro && stage !== "packing" && l.packed_date && !editing.includes(l.n) && (
                        <button
                          type="button"
                          onClick={() => setEditing((xs) => [...xs, l.n])}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-input-border px-2 text-[11px] font-semibold text-foreground hover:bg-background"
                        >
                          <Pencil className="h-3 w-3" /> Edit lot
                        </button>
                      )}
                      <Chip label={l.packed_date ? "Packed" : l.pack_status === LOT_PACKING_PENDING ? LOT_PACKING_PENDING : assembled ? "Assembled" : some ? "Partially assembled" : "Pending"} />
                    </span>
                  </div>
                  {/* Packed though not all of it is assembled: it cannot be saved so. */}
                  {l.packed_date && !assembled && (
                    <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Packed, but not all of this lot is assembled.{" "}
                      {editing.includes(l.n) || ro ? "Mark the rest assembled, or clear the packing status." : "Edit lot to mark the rest assembled, or clear the packing status."}
                    </p>
                  )}
                  <div className={`grid gap-3 ${stage ? "" : "lg:grid-cols-[3fr_2fr]"}`}>
                    {stage !== "packing" && (
                    <div className="rounded-lg border border-card-border p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                          <Wrench className="h-3.5 w-3.5" /> Assembly
                        </p>
                        {canAdd && (
                          <span className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => add(l, "one")}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-input-border px-2 text-[11px] font-semibold text-foreground hover:bg-background"
                            >
                              <Plus className="h-3 w-3" /> Add EC
                            </button>
                            <button
                              type="button"
                              onClick={() => add(l, "all")}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 text-[11px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
                            >
                              <Plus className="h-3 w-3" /> All remaining
                            </button>
                          </span>
                        )}
                      </div>
                      {mine.length === 0 ? (
                        <p className="py-2 text-xs text-muted">
                          {named ? "No ECs picked to assemble yet." : "Nothing to assemble until the lot is ready."}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          <div className="hidden grid-cols-[minmax(0,2fr)_4.5rem_8.5rem_5.5rem_minmax(0,2fr)_1.75rem] gap-2 text-[11px] font-medium text-muted sm:grid">
                            <span>EC</span>
                            <span>Qty</span>
                            <span>Plan date</span>
                            <span>Shift</span>
                            <span>Assembled</span>
                            <span />
                          </div>
                          {mine.map((e) => {
                            const x = l.ecs.find((y) => y.row_id === e.lot_row_id);
                            const max = x ? unpicked(l, x, e.key) : 0;
                            const lock = ro || !unlocked;
                            return (
                              <div key={e.key} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[minmax(0,2fr)_4.5rem_8.5rem_5.5rem_minmax(0,2fr)_1.75rem]">
                                <select
                                  value={e.lot_row_id}
                                  disabled={lock}
                                  aria-label="EC"
                                  onChange={(ev) => {
                                    const y = l.ecs.find((z) => z.row_id === ev.target.value);
                                    if (y) setEntry(e.key, { lot_row_id: y.row_id, item_id: y.id, qty: Math.max(1, Math.min(Number(e.qty) || 1, unpicked(l, y, e.key))) });
                                  }}
                                  className={input}
                                >
                                  {l.ecs.map((y) => (
                                    <option key={y.row_id} value={y.row_id}>
                                      {label(y.id)} (of {y.qty})
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="number"
                                  min={1}
                                  max={max}
                                  value={e.qty || ""}
                                  disabled={lock}
                                  aria-label="Quantity"
                                  onChange={(ev) => setEntry(e.key, { qty: Number(ev.target.value) })}
                                  className={input}
                                />
                                <input
                                  type="date"
                                  value={e.plan_date}
                                  disabled={lock}
                                  aria-label="Plan date"
                                  onChange={(ev) => setEntry(e.key, { plan_date: ev.target.value })}
                                  className={input}
                                />
                                <select value={e.shift} disabled={lock} aria-label="Shift" onChange={(ev) => setEntry(e.key, { shift: ev.target.value })} className={input}>
                                  <option value="">—</option>
                                  {ASSEMBLY_SHIFTS.map((s) => (
                                    <option key={s}>{s}</option>
                                  ))}
                                </select>
                                <span className="flex items-center gap-2 text-sm">
                                  <input
                                    type="checkbox"
                                    checked={!!e.assembled_date}
                                    disabled={lock}
                                    aria-label="Assembled"
                                    onChange={(ev) => setEntry(e.key, { assembled_date: ev.target.checked ? e.plan_date || todayIso() : "" })}
                                    className="h-4 w-4 accent-primary"
                                  />
                                  {e.assembled_date ? (
                                    <input
                                      type="date"
                                      value={e.assembled_date}
                                      disabled={lock}
                                      aria-label="Assembled on"
                                      onChange={(ev) => setEntry(e.key, { assembled_date: ev.target.value })}
                                      className={input}
                                    />
                                  ) : (
                                    <span className="text-xs text-muted">Not yet</span>
                                  )}
                                </span>
                                {!lock && (
                                  <button
                                    type="button"
                                    onClick={() => setEntries((es) => es.filter((y) => y.key !== e.key))}
                                    aria-label="Remove"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-background hover:text-rose-600"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {/* Why it was pending: on every lot, always, whatever else is locked. */}
                      <div className="mt-3">
                        <Field label="Assembly pending remarks">
                          <input
                            type="text"
                            value={l.asm_remarks}
                            disabled={ro}
                            onChange={(e) => set(i, { asm_remarks: e.target.value })}
                            className={input}
                          />
                        </Field>
                      </div>
                    </div>
                    )}
                    {stage !== "packing" && (
                    <div className={`rounded-lg border border-card-border p-3 ${named ? "" : "opacity-60"}`}>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Alignment</p>
                      {/* Always aligned. A lot from before (No, or packed with nothing said) keeps what it had until its alignment is filled here. */}
                      {!alignmentNeeded(initialLots.find((x) => x.n === l.n) ?? l) && (
                        <p className="mb-2 text-xs text-muted">
                          {l.final_alignment === "No" ? "Marked not needed" : "Not recorded"} before alignment was always done. Fill it in to record its alignment.
                        </p>
                      )}
                      <>
                      {/* A group of checkboxes: not inside Field's <label>. */}
                      <div>
                        <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Alignment covers</span>
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {ALIGNMENT_ITEMS.map((item) => {
                            const picked = alignmentItemsOf(l.alignment_items);
                            const on = picked.includes(item);
                            return (
                              <label
                                key={item}
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${on ? "border-primary bg-primary/10 text-primary" : "border-card-border text-foreground"} ${ro || !named ? "opacity-60" : "cursor-pointer"}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={on}
                                  disabled={ro || !named}
                                  onChange={(e) =>
                                    set(i, { alignment_items: alignmentItemsOf([...picked.filter((p) => p !== item), ...(e.target.checked ? [item] : [])].join(",")).join(", ") })
                                  }
                                />
                                {item}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                            <Field label="Planned date">
                              <input type="date" value={l.alignment_plan_date} disabled={ro} onChange={(e) => set(i, { alignment_plan_date: e.target.value })} className={input} />
                            </Field>
                            <Field label="Aligned on">
                              <input
                                type="date"
                                value={l.alignment_date}
                                min={view.assembled_date || undefined}
                                // Done only once all of the lot is assembled (clearing stays open).
                                disabled={ro || (!assembled && !l.alignment_date)}
                                onChange={(e) => set(i, { alignment_date: e.target.value })}
                                className={input}
                              />
                            </Field>
                      </div>
                      {!assembled && <p className="mt-2 text-xs text-muted">Aligned on opens once all of the lot is assembled.</p>}
                      {(() => {
                        // Alignment's TAT: the working day before the lot's To Be Dispatch Date (else the SO's).
                        if (!named) return null;
                        const own = initialLots.find((x) => x.n === l.n)?.dispatch_target ?? "";
                        const tbdLot = own || toBeDispatch;
                        const t = alignmentTat(tbdLot, l.alignment_date, todayIso());
                        if (!t) return <p className="mt-2 text-xs text-muted">No To Be Dispatch Date yet: no alignment TAT.</p>;
                        const late = t.aligned && t.late > 0;
                        const owes = late && l.alignment_date !== (initialLots.find((x) => x.n === l.n)?.alignment_date ?? "");
                        return (
                          <>
                            <p className="mt-2 text-xs text-muted">
                              {own ? "Lot's" : ""} To Be Dispatch {shortDate(tbdLot)} · TAT: align by {shortDate(t.due)}
                              {t.late > 0 ? (
                                <span className="font-semibold text-rose-600"> · {t.aligned ? "aligned" : "now"} late by {t.late} working day{t.late === 1 ? "" : "s"}</span>
                              ) : t.aligned ? (
                                <span className="text-emerald-700"> · within TAT</span>
                              ) : null}
                            </p>
                            {late && (
                              <div className="mt-2 grid grid-cols-3 gap-2">
                                <div className={l.alignment_tat_reason === ALIGNMENT_TAT_OTHERS ? "col-span-1" : "col-span-3"}>
                                  <Field label={owes ? "Reason alignment TAT was missed *" : "Reason alignment TAT was missed"}>
                                    <select value={l.alignment_tat_reason} disabled={ro} onChange={(e) => set(i, { alignment_tat_reason: e.target.value })} className={input}>
                                      <option value="">—</option>
                                      {ALIGNMENT_TAT_REASONS.map((s) => (
                                        <option key={s}>{s}</option>
                                      ))}
                                    </select>
                                  </Field>
                                </div>
                                {l.alignment_tat_reason === ALIGNMENT_TAT_OTHERS && (
                                  <div className="col-span-2">
                                    <Field label="TAT remarks *">
                                      <input
                                        type="text"
                                        value={l.alignment_tat_remarks}
                                        disabled={ro}
                                        onChange={(e) => set(i, { alignment_tat_remarks: e.target.value })}
                                        className={input}
                                      />
                                    </Field>
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        );
                      })()}
                      </>
                    </div>
                    )}
                    {stage !== "assembly" && (
                    <div className={`rounded-lg border border-card-border p-3 ${assembled ? "" : "opacity-60"}`}>
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                        <Package className="h-3.5 w-3.5" /> Packing
                      </p>
                      {/* Planning changed the lot after it was packed: confirm the packing, or pack it again. */}
                      {l.recheck_note && (
                        <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                          <p className="font-semibold">Re-check: Planning changed this lot after it was packed</p>
                          <p className="text-xs">{l.recheck_note}</p>
                          {!ro && (
                            <label className="mt-1.5 flex items-center gap-2 text-xs font-medium">
                              <input type="checkbox" checked={!!l.recheck_ok} onChange={(e) => set(i, { recheck_ok: e.target.checked })} />
                              Checked: the packing still stands (or change the packed day)
                            </label>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <Field label="Plan date">
                          <input type="date" value={l.packing_plan_date} disabled={ro || !named} onChange={(e) => set(i, { packing_plan_date: e.target.value })} className={input} />
                        </Field>
                        <Field label="Shift">
                          <select value={l.packing_shift} disabled={ro || !named} onChange={(e) => set(i, { packing_shift: e.target.value })} className={input}>
                            <option value="">—</option>
                            {ASSEMBLY_SHIFTS.map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </Field>
                        <Field label="PDI">
                          <select value={l.pdi} disabled={ro || !named} onChange={(e) => set(i, { pdi: e.target.value })} className={input}>
                            <option value="">—</option>
                            {PDI_CHOICES.map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </Field>
                        <div className="col-span-3 grid grid-cols-3 gap-2">
                          <Field label="Packing status">
                            <select
                              value={l.pack_status}
                              // Clearing is always open; choosing waits for all of the lot assembled.
                              disabled={ro || (!assembled && !l.pack_status)}
                              onChange={(e) => {
                                const status = e.target.value;
                                set(i, {
                                  pack_status: status,
                                  packed_date: status === LOT_PACKED ? l.packed_date || l.packing_plan_date || todayIso() : "",
                                });
                              }}
                              className={input}
                            >
                              <option value="">—</option>
                              {LOT_PACKING_STATUSES.map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </Field>
                          {l.pack_status === LOT_PACKED && (
                            <Field label="Packed on">
                              <input
                                type="date"
                                value={l.packed_date}
                                disabled={ro}
                                onChange={(e) => set(i, { packed_date: e.target.value })}
                                className={input}
                              />
                            </Field>
                          )}
                        </div>
                        {!assembled && !l.pack_status && (
                          <p className="col-span-3 text-xs text-muted">Packing status opens once all of the lot is assembled.</p>
                        )}
                        {(() => {
                          // Packing's 24-hour TAT: from the day it was aligned.
                          const t = packingTat(l.alignment_date, l.packed_date, l.pack_status === LOT_PACKED ? "" : todayIso());
                          if (!t) return null;
                          const late = t.packed && t.late > 0;
                          const owes = late && l.packed_date !== (initialLots.find((x) => x.n === l.n)?.packed_date ?? "");
                          return (
                            <>
                              <p className="col-span-3 text-xs text-muted">
                                Aligned {shortDate(l.alignment_date)} · 24-hour TAT: pack by {shortDate(t.due)}
                                {t.late > 0 ? (
                                  <span className="font-semibold text-rose-600"> · {t.packed ? "packed" : "now"} late by {t.late} working day{t.late === 1 ? "" : "s"}</span>
                                ) : t.packed ? (
                                  <span className="text-emerald-700"> · within TAT</span>
                                ) : null}
                              </p>
                              {late && (
                                <>
                                  <div className={l.packing_tat_reason === PACKING_TAT_OTHERS ? "col-span-1" : "col-span-3"}>
                                    <Field label={owes ? "Reason TAT (24 hours) was missed *" : "Reason TAT (24 hours) was missed"}>
                                      <select
                                        value={l.packing_tat_reason}
                                        disabled={ro}
                                        onChange={(e) => set(i, { packing_tat_reason: e.target.value })}
                                        className={input}
                                      >
                                        <option value="">—</option>
                                        {PACKING_TAT_REASONS.map((s) => (
                                          <option key={s}>{s}</option>
                                        ))}
                                      </select>
                                    </Field>
                                  </div>
                                  {l.packing_tat_reason === PACKING_TAT_OTHERS && (
                                    <div className="col-span-2">
                                      <Field label="TAT remarks *">
                                        <input
                                          type="text"
                                          value={l.packing_tat_remarks}
                                          disabled={ro}
                                          onChange={(e) => set(i, { packing_tat_remarks: e.target.value })}
                                          className={input}
                                        />
                                      </Field>
                                    </div>
                                  )}
                                </>
                              )}
                            </>
                          );
                        })()}
                        <div className="col-span-3">
                          <Field label={l.pack_status === LOT_PACKING_PENDING ? "Remarks *" : "Remarks"}>
                            <input
                              type="text"
                              value={l.pack_remarks}
                              disabled={ro || !named}
                              onChange={(e) => set(i, { pack_remarks: e.target.value })}
                              className={input}
                            />
                          </Field>
                        </div>
                      </div>
                    </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {canEdit && lots.length > 0 && (
          <div className="mt-4 flex items-center justify-end gap-3">
            {error && <span className="text-sm text-rose-600">{error}</span>}
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Save
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
