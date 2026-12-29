"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ClipboardList, History, Layers, Loader2, MessageSquare, Package, PanelRightClose, PanelRightOpen, PenTool, Receipt, Trash2, Truck } from "lucide-react";
import { setSplitPanelPrefs, useSplitPanelPrefs } from "./split-panel-prefs";
import { ColumnPicker, useApplyHiddenColumns, useHiddenColumns } from "./column-picker";
import { ClearanceBadge, OrderPopupHost, TestBadge, type PopupKind } from "./order-popups";
import { makesTestOrders } from "@/lib/test-orders-shared";
import { OmHoldChip } from "./om-hold";
import { TermPis } from "./term-pis";
import { OrderThreadModal } from "./order-thread-modal";
import { OrderDetailsModal } from "./order-details-modal";
import { SlipsPictures } from "./slip-pictures";
import { FollowupCell } from "./order-followups";
import { clearOrderPrefetch, loadOrderCore } from "./order-prefetch";
import { billModeLabel, isChallanMode, PUMP_LIKE } from "@/lib/order-schema";
import { VersionsModal } from "./versions-modal";
import { VersionTag } from "./version-tag";
import { OrderInHand, OrderValueDetails } from "./order-value-details";
import { dispatchRowTone } from "@/lib/dept-view";
import { QapTag } from "./qap-tag";
import { isQapSo } from "@/lib/qap";
import { canAddFollowup, canEditQapFiles, canMakeVersions, canManageEcs, canOpenVersions, isCentral, isReadOnlyViewer, isRep, seesOrderRefs, seesReadinessHistory as seesReadinessHistoryFor } from "@/lib/roles";
import { READY_LOT_LIMIT } from "@/lib/order-schema";
import { PACKED_FOR, PACKING_IN_PROGRESS, type SoLot } from "@/lib/ready-lots";
import { ReadyLotHistoryButton } from "./ready-lot-history";
import { PackingPlanHistoryButton } from "./packing-plan-history";
import { CLOSED, READY, assemblyView, ecQuantityOf, planningText, reachedAssembly, reachedDepts, orderStatusOf, reachedDispatch, type ReachedDept } from "@/lib/order-row-view";
import { OrderStatusPill } from "./order-status-pill";
import { ColumnFilter } from "./column-filter";
import type { DeptCell, OrderListOptions, OrderListRow, SoDeptStatus } from "@/lib/orders";
import { deleteItemAction, deleteOrderAction, getOrderEcsAction } from "@/app/risansi/orders/actions";
import { OmEcsModal } from "./om-ecs-modal";
import { UrlPagination, useUrlTable } from "./url-table";
import type { PageResult } from "@/lib/pagination";
import { AddOnForm } from "./add-on-form";
import { SortHeader } from "./sort-header";
import { OrderListFilterBar } from "./order-list-filter-bar";
import { KpiStrip } from "./kpi-strip";
import type { KpiCard } from "@/lib/kpis";
import { isOrderListFiltered, ordersKind, parseOrderListFilter } from "@/lib/order-list-filter";
import type { PumpSummary } from "@/lib/pump-summary";
import { PumpAssemblyCells, PumpLeadCells, PumpLeadGroupHeads, PumpLeadSubHeads, PumpPackingCells } from "./pump-dept-cells";
import { RetrofitLine } from "./retrofit-line";
import { SoPpcCell } from "./so-ppc-cell";
import { amendmentLabel } from "@/lib/amendments-shared";


function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function cell(value: string | null): string {
  return value && value.trim() !== "" ? value : "—";
}

/**
 * An SO's ECs in a pop-up, opened from the button at the start of its row:
 * Order Making's EC pop-up — every EC as a button, the one picked in full
 * with its BOI items — where those who manage ECs add, edit and delete them.
 */
function EcsPopup({ order, canManage, onClose }: { order: OrderListRow; canManage: boolean; onClose: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<{ order: Record<string, unknown>; items: Record<string, unknown>[] } | null>(null);
  const [failed, setFailed] = useState(false);
  // Read again after an EC is added, edited or deleted.
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState<{ item: Record<string, unknown> | null } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getOrderEcsAction(order.id)
      .then((r) => live && (r ? setData(r) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [order.id, version]);

  async function remove(item: Record<string, unknown>) {
    const ec = String(item.ec_no ?? "") || "this EC";
    if (!confirm(`Delete ${ec}? This removes the EC and all its department data.`)) return;
    setDeletingId(String(item.id));
    const res = await deleteItemAction(String(item.id));
    setDeletingId(null);
    if (!res.ok) alert(res.error);
    else {
      setVersion((v) => v + 1);
      router.refresh();
    }
  }

  if (!data) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
        <div className="flex items-center gap-2 rounded-xl bg-surface px-5 py-4 text-sm text-muted shadow-xl">
          {failed ? "Could not load the ECs." : (<><Loader2 className="h-4 w-4 animate-spin" /> Loading ECs…</>)}
        </div>
      </div>
    );
  }
  return (
    <>
      <OmEcsModal
        order={data.order}
        items={data.items}
        canManage={canManage}
        deletingId={deletingId}
        onAdd={() => setForm({ item: null })}
        onEdit={(item) => setForm({ item })}
        onDelete={remove}
        onClose={onClose}
        onCancelled={() => {
          setVersion((v) => v + 1);
          router.refresh();
        }}
      />
      {form && (
        <AddOnForm
          orderId={order.id}
          soLabel={order.so_no ?? `#${order.sl_no}`}
          orderType={(data.order.order_type as string | null) ?? null}
          boiFlag={(data.order.boi as string | null) ?? null}
          item={form.item}
          onClose={() => {
            setForm(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

const TEXT_TONE: Record<DeptCell["state"], string> = {
  done: "text-emerald-700 dark:text-emerald-400",
  pending: "text-foreground",
  na: "text-muted-foreground",
};

/** A status as text (no pill) that opens its department, with a line under it. */
function StatusText({ text, tone = "pending", line, hold = false, onClick }: {
  text: string | null;
  tone?: DeptCell["state"];
  line?: string;
  /** Central Visibility holds the SO: it reads Hold. */
  hold?: boolean;
  onClick: () => void;
}) {
  if (hold) {
    return (
      <button type="button" onClick={onClick} title="On hold — open" className="-m-1 flex flex-col items-start rounded-md p-1 text-left transition-colors hover:bg-background">
        <span className="text-[13px] font-medium text-rose-700 dark:text-rose-400">Hold</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open"
      className="-m-1 flex flex-col items-start rounded-md p-1 text-left transition-colors hover:bg-background"
    >
      {text ? (
        <span className={`text-[13px] font-medium ${TEXT_TONE[tone]}`}>{text}</span>
      ) : (
        <span className="text-xs text-muted-foreground">—</span>
      )}
      {line && <span className="text-[11px] text-muted">{line}</span>}
    </button>
  );
}

/** Lot 1 to n: one column each under Planning and under Packing (and on a Pump, Assembly). */
const LOT_COLUMNS = Array.from({ length: READY_LOT_LIMIT }, (_, i) => i + 1);

function LotButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open"
      className="-m-1 flex flex-col items-start rounded-md p-1 text-left transition-colors hover:bg-background"
    >
      {children}
    </button>
  );
}

/** Planning's half of a lot: its readiness status and date. */
function PlanningLotCell({ lot, onClick }: { lot: SoLot | undefined; onClick: () => void }) {
  if (!lot) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <LotButton onClick={onClick}>
      <span className={`text-[13px] font-medium ${lot.status === "Fully ready" ? TEXT_TONE.done : TEXT_TONE.pending}`}>
        {lot.status || "—"}
      </span>
      {/* The lot's date (its status above says whether ready or planned). */}
      <span className="text-[11px] text-muted">{formatDate(lot.ready_date)}</span>
      {lot.differ && <span className="text-[11px] font-medium text-amber-700">ECs differ</span>}
      {/* An EC of the SO without this lot: added since, not planned yet. */}
      {lot.total_ecs != null && lot.ecs < lot.total_ecs && (
        <span className="text-[11px] font-medium text-amber-700">
          {lot.total_ecs - lot.ecs} EC{lot.total_ecs - lot.ecs === 1 ? "" : "s"} not planned
        </span>
      )}
    </LotButton>
  );
}

/**
 * Assembly & Packing's half of a lot: packed, and on which slip; or its
 * packing plan, red once that date has passed unpacked; or Pending.
 */
function PackingLotCell({ lot, today, onClick }: { lot: SoLot | undefined; today: string; onClick: () => void }) {
  if (!lot) return <span className="text-xs text-muted-foreground">—</span>;
  // Packed on some of the SO's ECs only (a new EC not packed, or not planned yet).
  const partly = !lot.packed_date && (lot.packed_ecs ?? 0) > 0 && lot.total_ecs != null && (lot.packed_ecs ?? 0) < lot.total_ecs;
  const recheck = lot.recheck && (
    <span className="mt-0.5 w-fit rounded bg-amber-100 px-1 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
      Re-check: Planning changed it
    </span>
  );
  if (partly) {
    return (
      <LotButton onClick={onClick}>
        <span className="text-[13px] font-medium text-amber-700">
          Packed {lot.packed_ecs}/{lot.total_ecs} ECs
        </span>
        <span className="text-[11px] text-muted">{formatDate(lot.last_packed_date ?? null)}</span>
        {recheck}
      </LotButton>
    );
  }
  if (lot.packed_date) {
    return (
      <LotButton onClick={onClick}>
        <span className={`text-[13px] font-medium ${TEXT_TONE.done}`}>
          {PACKED_FOR[lot.status ?? ""] ?? "Packed"} {formatDate(lot.packed_date)}
        </span>
        {recheck}
        {lot.slips.length > 0 ? (
          <span className="text-[11px] text-muted">{lot.slips.join(", ")}</span>
        ) : (
          <span className="mt-0.5 w-fit rounded bg-rose-50 px-1 text-[10.5px] font-semibold text-rose-700">No slip</span>
        )}
      </LotButton>
    );
  }
  const plan = lot.packing_plan_date;
  const late = !!plan && plan < today;
  const extras = [lot.packing_shift, lot.pdi ? `PDI ${lot.pdi}` : ""].filter(Boolean).join(" · ");
  return (
    <LotButton onClick={onClick}>
      {plan ? (
        <span className={`text-[13px] font-medium ${late ? "text-rose-600" : "text-foreground"}`}>
          Pack {formatDate(plan)}
        </span>
      ) : (
        <span className="text-[13px] font-medium text-amber-700">{PACKING_IN_PROGRESS}</span>
      )}
      {(extras || late) && (
        <span className={`text-[11px] ${late ? "font-medium text-rose-600" : "text-muted"}`}>
          {[extras, late ? "overdue" : ""].filter(Boolean).join(" · ")}
        </span>
      )}
    </LotButton>
  );
}

/** The pop-up each department tag opens. */
const DEPT_POPUP: Record<ReachedDept["key"], PopupKind> = {
  drawing: { kind: "ec", dept: "drawing" },
  purchase: { kind: "ec", dept: "purchase" },
  quality: { kind: "ec", dept: "quality" },
  planning: { kind: "ec", dept: "planning" },
  assembly: { kind: "ec", dept: "assembly" },
  billing: { kind: "so", section: "order_billing", title: "Proforma Invoice" },
  accounts: { kind: "so", section: "order_accounts", title: "Accounts" },
  dispatch: { kind: "so", section: "order_dispatch", title: "Dispatch" },
};

const HOLD_TAG = "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300";
const TAG_TONE: Record<DeptCell["state"], string> = {
  done: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",
  pending: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
  na: "border-transparent bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400",
};

/** Central Visibility's clearance: Clear (the default), or Hold with its reason. */
export function ClearanceChip({ status, reason }: { status: string | null; reason: string | null }) {
  if (status === "Hold") {
    return (
      <span title={reason ?? undefined} className="inline-flex flex-col">
        <span className="inline-flex w-fit rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">Hold</span>
        {reason && <span className="mt-0.5 text-[11px] text-muted">{reason}</span>}
      </span>
    );
  }
  return <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Clear</span>;
}

/** An SO's packing slips and dispatches (invoice, how it went, docket & LR), for the Orders list. */
export type SoDispatchDocs = { packing_slips: Record<string, unknown>[]; invoices: Record<string, unknown>[] };

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** One line of a docs cell: the main text, and a muted line under it. */
function DocLine({ main, sub, tone }: { main: string; sub?: string; tone?: "pending" | "muted" }) {
  return (
    <span className="block">
      <span className={`block whitespace-nowrap text-[13px] font-medium ${tone === "pending" ? "text-amber-700 dark:text-amber-400" : tone === "muted" ? "text-muted-foreground" : "text-foreground"}`}>{main}</span>
      {sub && <span className="block whitespace-nowrap text-[11px] text-muted">{sub}</span>}
    </span>
  );
}

/**
 * Packing Slips, Invoice, Dispatch, Docket & LR: one cell each, a line per
 * slip or per dispatch, opening the SO's Dispatch pop-up.
 */
function DispatchDocCells({ docs, onOpen }: { docs: SoDispatchDocs | undefined; onOpen: () => void }) {
  const slips = docs?.packing_slips ?? [];
  const invoices = docs?.invoices ?? [];
  const lots = (v: unknown) => (Array.isArray(v) && v.length ? (v as number[]).map((n) => `L${n}`).join("+") : "");
  const td = (first: boolean, children: React.ReactNode) => (
    <td className={`px-4 py-3 align-top ${first ? "border-l border-card-border" : ""}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={onOpen} title="Open Dispatch" className="-m-1 flex flex-col items-start gap-1.5 rounded-md p-1 text-left transition-colors hover:bg-background">
        {children}
      </button>
    </td>
  );
  const none = <span className="text-xs text-muted-foreground">—</span>;
  return (
    <>
      {td(
        true,
        slips.length
          ? slips.map((p, i) => (
              <DocLine
                key={i}
                main={s(p.packing_slip_no) || "—"}
                sub={[formatDate(s(p.packing_slip_date) || null), s(p.quantity) && `Qty ${s(p.quantity)}`, lots(p.lot_nos)].filter((x) => x && x !== "—").join(" · ")}
                tone={s(p.invoice_id) ? undefined : "pending"}
              />
            ))
          : none
      )}
      {td(
        false,
        invoices.length
          ? invoices.map((v, i) => {
              const no = s(v.invoice_no) || s(v.challan_no);
              const date = s(v.invoice_date) || s(v.challan_date);
              const value = s(v.invoice_value) || s(v.challan_value);
              return no || date ? (
                <DocLine key={i} main={no || "—"} sub={[date ? formatDate(date.slice(0, 10)) : "", value && `₹${inr.format(Number(value))}`].filter(Boolean).join(" · ")} />
              ) : (
                <DocLine key={i} main="Invoice pending" tone="pending" />
              );
            })
          : none
      )}
      {td(
        false,
        invoices.length
          ? invoices.map((v, i) =>
              s(v.delivery_mode) ? (
                <DocLine key={i} main={s(v.delivery_mode)} sub={[s(v.dispatch_date) && formatDate(s(v.dispatch_date)), s(v.transporter_name), s(v.courier_mode), s(v.vehicle_no)].filter(Boolean).join(" · ")} />
              ) : (
                <DocLine key={i} main="Dispatch pending" tone="pending" />
              )
            )
          : none
      )}
      {td(
        false,
        invoices.length
          ? invoices.map((v, i) =>
              s(v.docket_no) ? (
                <DocLine
                  key={i}
                  main={s(v.docket_no)}
                  sub={[s(v.booking_date) && `Booked ${formatDate(s(v.booking_date).slice(0, 10))}`, s(v.delivery_date) && `Delivered ${formatDate(s(v.delivery_date).slice(0, 10))}`, s(v.lr_link) ? "LR" : ""].filter(Boolean).join(" · ")}
                />
              ) : (
                <DocLine key={i} main={s(v.delivery_mode) ? "Docket pending" : "—"} tone={s(v.delivery_mode) ? "pending" : "muted"} />
              )
            )
          : none
      )}
      {/* The order's pictures, slip by slip: each link opens on its own, so not within the button above. */}
      <td className="px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
        <SlipsPictures slips={slips} />
      </td>
    </>
  );
}

/**
 * Deleting an SO cannot be undone (every EC and department record goes with
 * it), so it asks for the SO No. typed out before the Delete button works.
 */
export function DeleteOrderDialog({
  label,
  client,
  onCancel,
  onConfirm,
}: {
  label: string;
  client: string | null;
  onCancel: () => void;
  /** Resolves to an error to show, or null once deleted. */
  onConfirm: (typed: string) => Promise<string | null>;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === label.trim().toLowerCase();
  async function go() {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const err = await onConfirm(typed.trim());
    setBusy(false);
    if (err) setError(err);
  }
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Delete SO ${label}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={() => !busy && onCancel()}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl">
        <h2 className="font-display text-lg font-semibold text-rose-700 dark:text-rose-300">Delete SO {label}?</h2>
        <p className="mt-2 text-sm text-foreground">
          This permanently deletes {client ? <>the SO for <span className="font-semibold">{client}</span></> : "this SO"} with all its ECs, BOI items, PIs, payment
          terms, planning, drawing, dispatch records, checklist and chat. <span className="font-semibold">It cannot be undone.</span>
        </p>
        <label className="mt-4 block text-sm">
          <span className="mb-1 block text-muted-foreground">
            Type <span className="font-mono font-semibold text-foreground">{label}</span> to confirm
          </span>
          <input
            autoFocus
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") go();
              if (e.key === "Escape" && !busy) onCancel();
            }}
            placeholder={label}
            aria-label="SO No. to confirm"
            className="h-10 w-full rounded-lg border border-input-border bg-surface px-3 font-mono text-sm text-foreground focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
          />
        </label>
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground transition-colors hover:bg-background"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={go}
            disabled={!matches || busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Delete SO
          </button>
        </div>
      </div>
    </div>
  );
}

export function OrdersTable({
  split = false,
  result,
  canDelete = false,
  role,
  deptStatuses = {},
  pumpSummaries,
  dispatchDocs = {},
  board,
}: {
  /** The department board, between the cards and the table. */
  board?: React.ReactNode;
  /** Split view: the table up to Departments, and the SO picked upright beside it. */
  split?: boolean;
  /** Each SO's packing slips and dispatches, by SO id. */
  dispatchDocs?: Record<string, SoDispatchDocs>;
  /** The Pump view: each pump SO's standing in every department (lib/pump-summary). */
  pumpSummaries?: Record<string, PumpSummary>;
  // One server-fetched page; every filter and the paging ran in SQL.
  result: PageResult<OrderListRow> & { options: OrderListOptions; kpis?: KpiCard[]; inHand?: number };
  canDelete?: boolean;
  // The viewer's role — the department pop-ups on a row edit as it.
  role: string;
  // Where every department stands on each SO of the page, by SO id.
  deptStatuses?: Record<string, SoDeptStatus>;
}) {
  const orders = result.rows;
  // Columns the viewer has chosen not to see.
  const tableRef = useRef<HTMLTableElement>(null);
  const kindKey = ordersKind(useUrlTable().get("type"));
  const [hiddenCols, setHiddenCols] = useHiddenColumns(`risansi.orders.cols.${kindKey}.${split ? "split" : "table"}`);
  useApplyHiddenColumns(tableRef, hiddenCols);
  // The list refreshed: whatever the pop-ups read ahead may be old now.
  useEffect(() => clearOrderPrefetch(), [result]);
  // Resting on a row reads its Order details ahead of the click.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverRow = (id: string | null) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = id ? setTimeout(() => loadOrderCore(id).catch(() => {}), 250) : null;
  };
  const router = useRouter();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [ecsFor, setEcsFor] = useState<OrderListRow | null>(null);
  // The Pump SO whose versions are open in the pop-up.
  const [versionsFor, setVersionsFor] = useState<OrderListRow | null>(null);
  const [addFor, setAddFor] = useState<OrderListRow | null>(null);
  // The one department pop-up open, and the one discussion.
  const [popup, setPopup] = useState<{ order: OrderListRow; what: PopupKind } | null>(null);
  const [chatFor, setChatFor] = useState<OrderListRow | null>(null);
  const [detailsFor, setDetailsFor] = useState<OrderListRow | null>(null);
  // A Rep or Rep Manager views the list; nothing on it changes anything.
  // A Rep or CRM reads the list; they change nothing on it.
  const readOnly = isReadOnlyViewer(role);
  // 360° View on a test order of theirs (lib/test-orders): its Order details,
  // SO Sent to PPC and ECs, as Central Visibility fills them. Nothing else.
  const tester = makesTestOrders(role);
  const testerOn = (o: OrderListRow) => tester && !!o.is_test;
  // The filter lives in the URL, so it narrows the whole table rather than
  // only the page already loaded.
  const { get: getParam } = useUrlTable();
  const filtered = isOrderListFiltered(
    parseOrderListFilter((key) => getParam(key) || undefined)
  );
  const pageRows = orders;
  // The Pump view: a column group per department (Drawing, Purchase, Quality,
  // Planning, Assembly, Packing) in place of Spare's lots by department.
  const pump = ordersKind(getParam("type")) === "pump" && !!pumpSummaries;
  // Its department columns: Drawing 4, Purchase 1, Quality 1, Planning 2 and
  // its lots; Assembly its Base Plate, lots and Alignment (status, planned,
  // actual); Packing its Wooden
  // Box and lots — Planning's, Assembly's and Packing's lots each with its Latest Lot.
  const pumpDeptCols = 4 + 1 + 1 + 2 + LOT_COLUMNS.length + 1 + (1 + LOT_COLUMNS.length + 1 + 3) + (1 + LOT_COLUMNS.length + 1);
  // expand-toggle + 19 data columns (Planning and Assembly & Packing three lot
  // columns each) + open/add-on + optional delete. The Pump view has no Type,
  // Departments, Readiness or Packing Date column, and its department groups.
  // (+4: Packing Slips, Invoice, Dispatch, Docket & LR.)
  // (+1 Follow Up; the Pump view +1 Quantity.)
  // (+1 Order in Hand.)
  // (-3: SO Date, Client Code and Zone sit under SO No., Client and Rep;
  // +1 the table view gives the SO Date its own column.)
  // (+2 the table view: PO No. / Date and Complaint No. / Date; +1 Quotation No. for Admin and Reps.)
  const refs = seesOrderRefs(role);
  // The columns the Columns button offers, as this view draws them (SO No. always stays).
  const pickable: { key: string; label: string }[] = [
    { key: "sl", label: "Sl. No." },
    ...(!split ? [{ key: "so_date", label: "SO Date" }, { key: "ppc", label: "SO Sent to PPC" }, { key: "chat", label: "Chat" }] : []),
    ...(!pump && !split ? [{ key: "type", label: "Type" }] : []),
    { key: "client", label: "Client / Code" },
    ...(!split ? [{ key: "po", label: "PO No. / Date" }, { key: "complaint", label: "Complaint No. / Date" }] : []),
    ...(!split && refs ? [{ key: "quotation", label: "Quotation No." }] : []),
    { key: "rep", label: "Rep / Zone" },
    { key: "bill_mode", label: "Bill Mode" },
    { key: "order_status", label: split ? "Status / Type" : "Order Status" },
    { key: "order_value", label: "Order Value Details" },
    { key: "in_hand", label: "Order in Hand" },
    ...(pump ? [{ key: "quantity", label: "Quantity" }] : []),
    ...(!split
      ? [
          { key: "departments", label: "Departments" },
          { key: "terms", label: "Payment terms, PIs & payment" },
          // The Pump view: each department's column group.
          ...(pump
            ? [
                { key: "dept_drawing", label: "Drawing" },
                { key: "dept_purchase", label: "Purchase" },
                { key: "dept_quality", label: "Quality" },
                { key: "dept_planning", label: "Planning" },
                { key: "dept_assembly", label: "Assembly" },
                { key: "dept_packing", label: "Packing" },
              ]
            : []),
          ...(!pump
            ? [
                { key: "readiness", label: "Readiness Date" },
                { key: "packing_plan", label: "Packing Plan Date" },
                { key: "planning_lots", label: "Planning" },
                { key: "assembly_lots", label: "Packing" },
              ]
            : []),
          { key: "packing_slips", label: "Packing Slips" },
          { key: "invoice", label: "Invoice" },
          { key: "dispatch", label: "Dispatch" },
          { key: "docket", label: "Docket & LR" },
          { key: "pictures", label: "Order Pictures" },
          { key: "dispatch_status", label: "Dispatch Status" },
          { key: "ecs", label: "ECs" },
          { key: "followup", label: "Follow Up" },
        ]
      : []),
  ];
  const baseCols = (pump ? 17 + pumpDeptCols : 25) + 7 - 3 + (split ? 0 : 2) + (split ? 0 : 2 + (refs ? 1 : 0));
  // The readiness history is Planning's and Central's, as on the Planning page.
  const seesReadinessHistory = seesReadinessHistoryFor(role);
  // Today in the browser's calendar, to mark a packing plan that has passed.
  const today = new Date().toLocaleDateString("en-CA");
  const colSpan = baseCols + (canDelete || tester ? 1 : 0);


  // What a row shows, worked out once: the table and the split view's portrait read it alike.
  const rowView = (order: OrderListRow) => {
    const status = deptStatuses[order.id];
    const soLabel = order.so_no ?? `#${order.sl_no}`;
    const planning = planningText(order, status);
    const { cell: assembly, text: assemblyText, line: assemblyLine } = assemblyView(order, status, formatDate);
    const dispatch = order.dispatch_status || "Pending";
    // A cancelled or diverted SO is nobody's work: no departments, no progress.
    const closed = CLOSED.includes(dispatch);
    // Central Visibility holds it: every department reads Hold until cleared.
    // Central Visibility's hold is a badge on the SO, not a status: every department reads its own.
    const held = false;
    const lots = order.lots ?? [];
    const hasLots = lots.length > 0;
    const planDate =
      order.packing_plan?.date ??
      lots.reduce<string | null>(
        (latest, l) => (l.packing_plan_date && (!latest || l.packing_plan_date > latest) ? l.packing_plan_date : latest),
        null
      );
    return { status, soLabel, planning, assembly, assemblyText, assemblyLine, dispatch, closed, held, lots, hasLots, planDate };
  };

  // The department columns' cells, each a function of the row: the table draws
  // them across, the split view's portrait stands them upright.
  const termsTd = (order: OrderListRow, fluid = false) => {
    const { soLabel } = rowView(order);
    const body = (
                      <>
                        {/* An FR (or Stock) order is a replacement: no payment terms to show. */}
                        {isChallanMode(order.bill_mode) ? (
                          <span className="text-xs font-medium text-muted">Replacement · no payment terms</span>
                        ) : (
                          <TermPis
                            orderId={order.id}
                            soLabel={soLabel}
                            terms={order.term_lines ?? []}
                            pis={order.pi_docs ?? []}
                            canEdit={false}
                            payments={{ canEdit: false }}
                            fluid={fluid}
                          />
                        )}
                      </>
    );
    // The portrait shows it full width, no cell around it.
    if (fluid) return body;
    return (
      <td className="px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
        {body}
      </td>
    );
  };
  const readinessTd = (order: OrderListRow) => {
    const { closed, hasLots, soLabel } = rowView(order);
    return (
                          <td className="px-4 py-3 whitespace-nowrap align-top text-muted" onClick={(e) => e.stopPropagation()}>
                            {(() => {
                              const readiness =
                                !closed && order.readiness_from
                                  ? order.readiness_to && order.readiness_to !== order.readiness_from
                                    ? `${formatDate(order.readiness_from)} – ${formatDate(order.readiness_to)}`
                                    : formatDate(order.readiness_from)
                                  : "—";
                              // How the readiness dates moved (lib/roles seesReadinessHistory).
                              return seesReadinessHistory && !closed && (readiness !== "—" || hasLots) ? (
                                <ReadyLotHistoryButton
                                  orderId={order.id}
                                  label={readiness === "—" ? "History" : readiness}
                                  soLabel={soLabel}
                                />
                              ) : (
                                readiness
                              );
                            })()}
                          </td>
    );
  };
  const packingPlanTd = (order: OrderListRow) => {
    const { closed, planDate, soLabel } = rowView(order);
    return (
                          <td className="px-4 py-3 whitespace-nowrap align-top text-muted" onClick={(e) => e.stopPropagation()}>
                            {/* Assembly & Packing's next planned packing date, and how it moved. */}
                            {/* Only the planned date: the next one among unpacked lots, or once all are
                                packed the last one planned. Packed or not is the lot columns' to say. */}
                            {!closed && planDate ? (
                              <>
                                <PackingPlanHistoryButton
                                  orderId={order.id}
                                  label={formatDate(planDate)}
                                  soLabel={soLabel}
                                />
                                {order.packing_plan?.shift && (
                                  <span className="block text-[11px] text-muted">{order.packing_plan.shift} shift</span>
                                )}
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
    );
  };
  const planningLotTds = (order: OrderListRow) => {
    const { hasLots, closed, held, lots, planning } = rowView(order);
    return hasLots && !closed && !held ? (
                            LOT_COLUMNS.map((n) => (
                              <td
                                key={`p${n}`}
                                className={`px-4 py-3 align-top ${n === 1 ? "border-l border-card-border" : ""}`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <PlanningLotCell
                                  lot={lots[n - 1]}
                                  onClick={() => setPopup({ order, what: { kind: "ec", dept: "planning" } })}
                                />
                              </td>
                            ))
                          ) : (
                            <td colSpan={LOT_COLUMNS.length} className="border-l border-card-border px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                              <StatusText
                                hold={held}
                                text={closed ? null : planning}
                                tone={planning && READY.includes(planning.toLowerCase()) ? "done" : "pending"}
                                onClick={() => setPopup({ order, what: { kind: "ec", dept: "planning" } })}
                              />
                            </td>
                          );
  };
  const assemblyLotTds = (order: OrderListRow) => {
    const { hasLots, closed, held, lots, status, assembly, assemblyText, assemblyLine } = rowView(order);
    return hasLots && !closed && !held ? (
                            LOT_COLUMNS.map((n) => (
                              <td
                                key={`a${n}`}
                                className={`px-4 py-3 align-top ${n === 1 ? "border-l border-card-border" : ""}`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <PackingLotCell
                                  lot={lots[n - 1]}
                                  today={today}
                                  onClick={() => setPopup({ order, what: { kind: "ec", dept: "assembly" } })}
                                />
                              </td>
                            ))
                          ) : (
                            <td colSpan={LOT_COLUMNS.length} className="border-l border-card-border px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                              <StatusText
                                hold={held}
                                text={closed || !reachedAssembly(status) ? null : assemblyText}
                                tone={assembly?.state ?? "pending"}
                                line={closed ? undefined : assemblyLine}
                                onClick={() => setPopup({ order, what: { kind: "ec", dept: "assembly" } })}
                              />
                            </td>
                          );
  };
  const pumpPlanningLotTds = (order: OrderListRow) => {
    const { hasLots, lots } = rowView(order);
    return hasLots ? (
                              LOT_COLUMNS.map((n) => (
                                <td key={`p${n}`} className="whitespace-nowrap px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                                  <PlanningLotCell
                                    lot={lots[n - 1]}
                                    onClick={() => setPopup({ order, what: { kind: "ec", dept: "planning" } })}
                                  />
                                </td>
                              )).concat(
                                <td key="pLatest" className="whitespace-nowrap px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                                  <span className="flex flex-col items-start gap-0.5">
                                    <span className="text-[11px] font-semibold text-muted">Lot {lots[lots.length - 1].n}</span>
                                    <PlanningLotCell
                                      lot={lots[lots.length - 1]}
                                      onClick={() => setPopup({ order, what: { kind: "ec", dept: "planning" } })}
                                    />
                                  </span>
                                </td>
                              )
                            ) : (
                              <td colSpan={LOT_COLUMNS.length + 1} className="px-4 py-3 align-top text-xs text-muted-foreground">No lots yet</td>
                            );
  };
  const dispatchStatusTd = (order: OrderListRow) => {
    const { held, dispatch, closed } = rowView(order);
    return (
                      <td className="border-l border-card-border px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                        <StatusText
                          hold={held || dispatch === "Hold"}
                          text={
                            closed
                              ? dispatch
                              : order.only_billing === "Yes"
                                ? null
                                : !(pump ? pumpSummaries?.[order.id]?.sentToDispatch ?? reachedDispatch(order) : reachedDispatch(order))
                                  ? "Not at Dispatch yet"
                                  : dispatch
                          }
                          tone={
                            closed || order.only_billing === "Yes" || !(pump ? pumpSummaries?.[order.id]?.sentToDispatch ?? reachedDispatch(order) : reachedDispatch(order))
                              ? "na"
                              : dispatch.toLowerCase() === "pending"
                                ? "pending"
                                : "done"
                          }
                          onClick={() => setPopup({ order, what: { kind: "so", section: "order_dispatch", title: "Dispatch" } })}
                        />
                      </td>
    );
  };
  const followUpTd = (order: OrderListRow) => (
                      <td className="px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                        <FollowupCell
                          orderId={order.id}
                          soLabel={order.so_no ?? `#${order.sl_no}`}
                          last={order.last_followup}
                          canAdd={canAddFollowup(role)}
                        />
                      </td>
  );

  // Split view (the profile menu's): the table up to Departments on the left, and on
  // the right the SO picked, its department columns stood up as a portrait.

  // Opened from a notification or an escalation (?focus=): that SO picked out.
  const focusParam = useSearchParams().get("focus");
  const [focus, setFocus] = useState<{ id: string; dept: ReachedDept["key"] | null } | null>(focusParam ? { id: focusParam, dept: null } : null);
  // …and scrolled to, once it is on the page.
  useEffect(() => {
    if (!focusParam) return;
    document.querySelector<HTMLElement>(`[data-order-row="${CSS.escape(focusParam)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusParam]);
  const focusOrder = split ? (pageRows.find((o) => o.id === focus?.id) ?? pageRows[0] ?? null) : null;
  const focusDept = focusOrder && focus?.id === focusOrder.id ? focus.dept : null;
  const panelRef = useRef<HTMLElement | null>(null);
  // The panel stays in view as the page scrolls; it can be collapsed to a rail.
  const panel = useSplitPanelPrefs();
  // An SO or a department picked opens a collapsed panel again.
  useEffect(() => {
    if (focus && panel.collapsed) setSplitPanelPrefs({ collapsed: false });
    // Only on a pick, not when the viewer collapses it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  // A department picked: its part of the portrait scrolled to the top.
  useEffect(() => {
    const box = panelRef.current;
    if (!box || panel.collapsed) return;
    const el = focusDept ? box.querySelector<HTMLElement>(`[data-sec~="${focusDept}"]`) : null;
    box.scrollTo({ top: el ? el.offsetTop - 56 : 0, behavior: "smooth" });
  }, [focusDept, focusOrder?.id, panel.collapsed]);

  /** The portrait's sections, each in its department's colour: a tinted strip, an icon, an accent. */
const SECTION_TONE: Record<string, { strip: string; icon: string; title: string; ring: string; open: string; Icon: typeof Receipt }> = {
  billing: { strip: "from-emerald-500/[0.12] via-emerald-500/[0.04]", icon: "from-emerald-600 to-teal-500", title: "text-emerald-800 dark:text-emerald-300", ring: "ring-emerald-400/60", open: "bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30", Icon: Receipt },
  drawing: { strip: "from-indigo-500/[0.12] via-indigo-500/[0.04]", icon: "from-indigo-600 to-violet-500", title: "text-indigo-800 dark:text-indigo-300", ring: "ring-indigo-400/60", open: "bg-indigo-50 text-indigo-700 ring-indigo-200 hover:bg-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-300 dark:ring-indigo-500/30", Icon: PenTool },
  planning: { strip: "from-sky-500/[0.13] via-sky-500/[0.04]", icon: "from-sky-600 to-cyan-500", title: "text-sky-800 dark:text-sky-300", ring: "ring-sky-400/60", open: "bg-sky-50 text-sky-700 ring-sky-200 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/30", Icon: CalendarDays },
  assembly: { strip: "from-violet-500/[0.12] via-violet-500/[0.04]", icon: "from-violet-600 to-fuchsia-500", title: "text-violet-800 dark:text-violet-300", ring: "ring-violet-400/60", open: "bg-violet-50 text-violet-700 ring-violet-200 hover:bg-violet-100 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/30", Icon: Package },
  dispatch: { strip: "from-amber-500/[0.14] via-amber-500/[0.04]", icon: "from-amber-500 to-orange-500", title: "text-amber-800 dark:text-amber-300", ring: "ring-amber-400/60", open: "bg-amber-50 text-amber-800 ring-amber-200 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30", Icon: Truck },
  other: { strip: "from-slate-500/[0.10] via-slate-500/[0.03]", icon: "from-slate-600 to-slate-400", title: "text-slate-700 dark:text-slate-300", ring: "ring-slate-400/60", open: "bg-slate-50 text-slate-700 ring-slate-200 hover:bg-slate-100", Icon: ClipboardList },
};

/** The portrait: one SO, every department column of the table, section by section. */
  function portrait(order: OrderListRow) {
    const { status, soLabel, closed, held, hasLots } = rowView(order);
    const onlyBilling = order.only_billing === "Yes";
    const ps = pump ? pumpSummaries?.[order.id] : undefined;
    const open = (key: ReachedDept["key"]) => setPopup({ order, what: DEPT_POPUP[key] });
    const section = (
      title: string,
      keys: ReachedDept["key"][],
      rows: { label: string; dept?: ReachedDept["key"] }[],
      cells: React.ReactNode,
      openKey?: ReachedDept["key"],
      /** One wide thing (payment terms): full width, no label column. */
      wide = false
    ) => {
      const on = !!focusDept && keys.includes(focusDept);
      const tone = SECTION_TONE[keys[0] === "purchase" || keys[0] === "quality" ? "drawing" : keys[0] ?? "other"] ?? SECTION_TONE.other;
      const Icon = tone.Icon;
      return (
        <section
          data-sec={keys.join(" ")}
          className={`overflow-hidden rounded-xl border border-card-border bg-surface shadow-sm transition ${on ? `ring-2 ${tone.ring}` : ""}`}
        >
          <div className={`flex items-center justify-between gap-2 border-b border-card-border bg-gradient-to-r ${tone.strip} to-transparent px-3 py-2`}>
            <h3 className={`flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-[0.07em] ${tone.title}`}>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${tone.icon} text-white shadow-sm`}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              {title}
            </h3>
            {openKey && !readOnly && (
              <button type="button" onClick={() => open(openKey)} className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset transition-colors ${tone.open}`}>
                Open
              </button>
            )}
          </div>
          <div className="px-3 py-2">
          {wide ? (
            <div className="min-w-0">{cells}</div>
          ) : (
          <table className="portrait-grid text-sm" style={{ gridTemplateRows: `repeat(${rows.length}, auto)` }}>
            <tbody>
              <tr>
                {rows.map((r, i) => (
                  <th key={i} data-on={focusDept && r.dept === focusDept ? "" : undefined}>
                    {r.label}
                  </th>
                ))}
              </tr>
              <tr>{cells}</tr>
            </tbody>
          </table>
          )}
          </div>
        </section>
      );
    };
    const lotRows = (dept: ReachedDept["key"], latest: boolean, lotted: boolean) =>
      lotted
        ? [...LOT_COLUMNS.map((n) => ({ label: `Lot ${n}`, dept })), ...(latest ? [{ label: "Latest lot", dept }] : [])]
        : [{ label: latest ? "Lots" : "Status", dept }];
    const spareLotted = hasLots && !closed && !held;
    return (
      <div className="space-y-3">
        <div className="relative overflow-hidden rounded-xl border border-[#2F5496]/20 bg-gradient-to-br from-[#1F3864]/[0.08] via-[#2F5496]/[0.04] to-transparent p-3 shadow-sm dark:from-white/[0.06]">
          <div className="relative flex items-start justify-between gap-2">
            <div>
              <div className="text-lg font-bold tracking-tight text-[#1F3864] dark:text-white">{soLabel}</div>
              <div className="text-xs text-muted">
                {[order.client_name, order.order_type, formatDate(order.so_date)].filter((x) => x && x !== "—").join(" · ")}
              </div>
            </div>
            <OrderStatusPill status={orderStatusOf(order)} />
          </div>
          {(closed || onlyBilling) && (
            <span className="mt-2 inline-flex rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-white/10 dark:text-slate-300">
              {closed ? (order.dispatch_status || "Closed") : "Only billing"}
            </span>
          )}
          {/* The departments it has reached: each takes the portrait to its part. */}
          {!closed && !onlyBilling && (
            <div className="mt-2 flex flex-wrap gap-1">
              {reachedDepts(order, status).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFocus({ id: order.id, dept: t.key })}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] leading-tight ${
                    t.cell.label === "Hold" ? HOLD_TAG : TAG_TONE[t.cell.state]
                  } ${focusDept === t.key ? "ring-2 ring-primary/50" : ""}`}
                >
                  <span className="font-semibold">{t.name}</span>
                  <span className="truncate">{t.cell.label}</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEcsFor(order)}
              title={`ECs (${(order.items ?? []).length})`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-input-border px-2 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
            >
              <Layers className="h-3.5 w-3.5" />
              ECs {(order.items ?? []).length}
            </button>
            <button
              type="button"
              onClick={() => setChatFor(order)}
              aria-label={`Discussion for SO ${soLabel}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-input-border px-2 text-xs font-medium text-foreground transition-colors hover:bg-background"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Chat
            </button>
            <button
              type="button"
              onClick={() => setDetailsFor(order)}
              className="inline-flex h-7 items-center rounded-md border border-input-border px-2 text-xs font-medium text-foreground transition-colors hover:bg-background"
            >
              Order details
            </button>
          </div>
        </div>
        {section("Payment terms, PIs and payment", ["billing", "accounts"], [], termsTd(order, true), "billing", true)}
        {onlyBilling ? (
          <p className="rounded-lg border border-card-border p-3 text-xs text-muted">Only billing: no department works on this SO.</p>
        ) : pump ? (
          closed || !ps ? null : (
            <>
              {section(
                "Drawing, Purchase, Quality, Planning",
                ["drawing", "purchase", "quality", "planning"],
                [
                  { label: "Drawing · GAD", dept: "drawing" },
                  { label: "Drawing · Perf. curve", dept: "drawing" },
                  { label: "Drawing · Part drawing", dept: "drawing" },
                  { label: "Drawing · Expected DRG Readiness", dept: "drawing" },
                  { label: "Purchase · BOI", dept: "purchase" },
                  { label: "Quality · QC docs", dept: "quality" },
                  { label: "Planning · Status", dept: "planning" },
                  { label: "Planning · Assembly readiness", dept: "planning" },
                ],
                <PumpLeadCells s={ps} today={today} onOpen={(d) => open(d)} />
              )}
              {section("Planning lots", ["planning"], lotRows("planning", true, hasLots), pumpPlanningLotTds(order), "planning")}
              {section(
                "Assembly",
                ["assembly"],
                [
                  { label: "Base plate", dept: "assembly" },
                  ...lotRows("assembly", true, true),
                  { label: "Alignment", dept: "assembly" },
                  { label: "Alignment planned", dept: "assembly" },
                  { label: "Alignment actual", dept: "assembly" },
                ],
                <PumpAssemblyCells s={ps} lotCount={LOT_COLUMNS.length} today={today} onOpen={(d) => open(d)} />,
                "assembly"
              )}
              {section(
                "Packing",
                ["assembly"],
                [{ label: "Wooden box", dept: "assembly" }, ...lotRows("assembly", true, true)],
                <PumpPackingCells s={ps} lotCount={LOT_COLUMNS.length} today={today} onOpen={(d) => open(d)} />,
                "assembly"
              )}
            </>
          )
        ) : (
          <>
            {section(
              "Planning",
              ["planning"],
              [{ label: "Readiness date", dept: "planning" }, ...lotRows("planning", false, spareLotted)],
              <>
                {readinessTd(order)}
                {planningLotTds(order)}
              </>,
              "planning"
            )}
            {section(
              "Packing",
              ["assembly"],
              [{ label: "Packing plan date", dept: "assembly" }, ...lotRows("assembly", false, spareLotted)],
              <>
                {packingPlanTd(order)}
                {assemblyLotTds(order)}
              </>,
              "assembly"
            )}
          </>
        )}
        {section(
          "Dispatch",
          ["dispatch"],
          ["Packing slips", "Invoice", "Dispatch", "Docket & LR", "Order pictures", "Dispatch status"].map((label) => ({ label, dept: "dispatch" as const })),
          <>
            <DispatchDocCells
              docs={dispatchDocs[order.id]}
              onOpen={() => setPopup({ order, what: { kind: "so", section: "order_dispatch", title: "Dispatch" } })}
            />
            {dispatchStatusTd(order)}
          </>,
          "dispatch"
        )}
        {section(
          "ECs and follow up",
          [],
          [{ label: "ECs" }, { label: "Follow up" }],
          <>
            <td className="tabular-nums">{order.ec_count}</td>
            {followUpTd(order)}
          </>
        )}
      </div>
    );
  }

  // Delete asks for the SO No. typed out (DeleteOrderDialog).
  const [deleteFor, setDeleteFor] = useState<OrderListRow | null>(null);
  function handleDelete(order: OrderListRow) {
    setDeleteFor(order);
  }
  async function confirmDelete(order: OrderListRow, typed: string): Promise<string | null> {
    setDeletingId(order.id);
    const res = await deleteOrderAction(order.id, typed);
    setDeletingId(null);
    if (!res.ok) return res.error;
    setDeleteFor(null);
    router.refresh();
    return null;
  }

  // An empty table means one of two very different things — say which, so a
  // search that matched nothing isn't read as an empty tracker.
  const emptyMessage = filtered ? "No orders match these filters." : "No orders yet.";

  return (
    <div>
      {deleteFor && (
        <DeleteOrderDialog
          label={deleteFor.so_no ?? `#${deleteFor.sl_no}`}
          client={deleteFor.client_name ?? null}
          onCancel={() => setDeleteFor(null)}
          onConfirm={(typed) => confirmDelete(deleteFor, typed)}
        />
      )}
      {/* Spare or Pump, as a toggle in place of the Type filter. */}
      <OrderListFilterBar options={result.options} total={result.total} noDispatchTarget ordersPage refSearch={seesOrderRefs(role)} refSearchDefault={isRep(role)} kindToggle={ordersKind(getParam("type"))} orderInHand={result.inHand} />
      <KpiStrip cards={result.kpis ?? []} merged />
      {board}
      {/* Which columns to see, kept on this device (Spare and Pump each their own). */}
      <div className="mb-2 flex justify-end">
        <ColumnPicker columns={pickable} hidden={hiddenCols} onChange={setHiddenCols} />
      </div>

      <div
        className={
          split
            ? `grid items-start gap-4 ${panel.collapsed ? "grid-cols-[minmax(0,1fr)_2.75rem]" : "grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"}`
            : ""
        }
      >
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        {/* The header row stays under the top bar as the page scrolls (AppShell). */}
        <div className="overflow-x-auto" data-sticky-head>
          <table ref={tableRef} className={`w-full ${split ? "min-w-[950px]" : pump ? "min-w-[3600px]" : "min-w-[2050px]"} text-sm`}>
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {/* Split view: ECs, Chat and the departments are the portrait's. */}
                {!split && <th rowSpan={2} className="w-8 px-2 py-3" />}
                <th data-col="sl" rowSpan={2} className="px-4 py-3"><SortHeader label="Sl. No." sortKey="sl" /></th>
                {/* SO No. and its date, the client and its code, the rep and zone: a column each. */}
                {/* The table view: SO No. and SO Date apart; the split list keeps the date under the SO. */}
                <th rowSpan={2} className="sticky-so px-4 py-3">{split ? <SortHeader label="SO No. / Date" sortKey="so_date" /> : <SortHeader label="SO No." sortKey="so_no" />}</th>
                {!split && <th data-col="so_date" rowSpan={2} className="whitespace-nowrap px-4 py-3"><SortHeader label="SO Date" sortKey="so_date" /></th>}
                {!split && <th data-col="ppc" rowSpan={2} className="whitespace-nowrap px-4 py-3">SO Sent to PPC</th>}
                {!split && <th data-col="chat" rowSpan={2} className="px-3 py-3">Chat</th>}
                {!pump && !split && <th data-col="type" rowSpan={2} className="px-4 py-3">Type</th>}
                <th data-col="client" rowSpan={2} className="px-4 py-3">Client / Code</th>
                {!split && <th data-col="po" rowSpan={2} className="whitespace-nowrap px-4 py-3">PO No. / Date</th>}
                {!split && <th data-col="complaint" rowSpan={2} className="whitespace-nowrap px-4 py-3">Complaint No. / Date</th>}
                {!split && refs && <th data-col="quotation" rowSpan={2} className="whitespace-nowrap px-4 py-3">Quotation No.</th>}
                <th data-col="rep" rowSpan={2} className="px-4 py-3"><SortHeader label="Rep / Zone" sortKey="rep" /></th>
                {/* Headers that filter, Excel-like: the values the column holds, each with its count. */}
                <th data-col="bill_mode" rowSpan={2} className="px-4 py-3 whitespace-nowrap"><ColumnFilter column="bill_mode" label="Bill Mode" /></th>
                <th data-col="order_status" rowSpan={2} className="px-4 py-3 whitespace-nowrap"><ColumnFilter column="order_status" label={split ? "Status / Type" : "Order Status"} /></th>
                <th data-col="order_value" rowSpan={2} className="px-4 py-3 whitespace-nowrap">Order Value Details</th>
                <th data-col="in_hand" rowSpan={2} className="px-4 py-3 whitespace-nowrap text-right"><SortHeader label="Order in Hand" sortKey="in_hand" /></th>
                {pump && <th data-col="quantity" rowSpan={2} className="px-4 py-3 text-right">Quantity</th>}
                {!split && <th data-col="departments" rowSpan={2} className="px-4 py-3">Departments</th>}
                {!split && (<>
                <th data-col="terms" rowSpan={2} className="px-4 py-3">Payment terms, PIs &amp; payment</th>
                {pump ? (
                  // A pump SO: each department's own columns.
                  <PumpLeadGroupHeads
                    lotCount={LOT_COLUMNS.length}
                    head={(dept, label) => <ColumnFilter column={`dept:${dept}`} label={label} align="center" />}
                  />
                ) : (
                  <>
                    <th data-col="readiness" rowSpan={2} className="px-4 py-3 whitespace-nowrap"><SortHeader label="Readiness Date" sortKey="readiness" /></th>
                    {/* Packing's planned date: the SO's next among its unpacked lots. */}
                    <th data-col="packing_plan" rowSpan={2} className="px-4 py-3 whitespace-nowrap"><SortHeader label="Packing Plan Date" sortKey="packing" /></th>
                    {/* A Spare's readiness lots, one column each, under each department. */}
                    <th data-col="planning_lots" colSpan={LOT_COLUMNS.length} className="border-l border-card-border px-4 pt-3 pb-1 text-center">
                      <ColumnFilter column="dept:planning" label="Planning" align="center" />
                    </th>
                    <th data-col="assembly_lots" colSpan={LOT_COLUMNS.length} className="border-l border-card-border px-4 pt-3 pb-1 text-center">
                      <ColumnFilter column="dept:packing" label="Packing" align="center" />
                    </th>
                  </>
                )}
                <th data-col="packing_slips" rowSpan={2} className="border-l border-card-border px-4 py-3 whitespace-nowrap">Packing Slips</th>
                <th data-col="invoice" rowSpan={2} className="px-4 py-3">Invoice</th>
                <th data-col="dispatch" rowSpan={2} className="px-4 py-3">Dispatch</th>
                <th data-col="docket" rowSpan={2} className="px-4 py-3 whitespace-nowrap">Docket &amp; LR</th>
                <th data-col="pictures" rowSpan={2} className="px-4 py-3 whitespace-nowrap">Order Pictures</th>
                <th data-col="dispatch_status" rowSpan={2} className="border-l border-card-border px-4 py-3 whitespace-nowrap">
                  <ColumnFilter column="dept:dispatch" label="Dispatch Status" />
                </th>
                <th data-col="ecs" rowSpan={2} className="px-4 py-3 text-center normal-case"><SortHeader label="ECs" sortKey="ecs" /></th>
                <th data-col="followup" rowSpan={2} className="px-4 py-3 whitespace-nowrap">Follow Up</th>
                </>)}
                {(canDelete || tester) && <th rowSpan={2} className="px-4 py-3" />}
              </tr>
              {!split && (
              <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                {pump ? (
                  <PumpLeadSubHeads lotCount={LOT_COLUMNS.length} />
                ) : (
                  <>
                    {LOT_COLUMNS.map((n) => (
                      <th key={`p${n}`} data-col="planning_lots" className={`px-4 pb-2 whitespace-nowrap ${n === 1 ? "border-l border-card-border" : ""}`}>Lot {n}</th>
                    ))}
                    {LOT_COLUMNS.map((n) => (
                      <th key={`a${n}`} data-col="assembly_lots" className={`px-4 pb-2 whitespace-nowrap ${n === 1 ? "border-l border-card-border" : ""}`}>Lot {n}</th>
                    ))}
                  </>
                )}
              </tr>
              )}
            </thead>
            <tbody className="divide-y divide-card-border">
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={colSpan} className="px-4 py-10 text-center text-sm text-muted">
                    {emptyMessage}
                  </td>
                </tr>
              )}
              {pageRows.map((order) => {
                const { status, soLabel, dispatch, closed } = rowView(order);
                return (
                  <Fragment key={order.id}>
                    {/* A click on the row opens its Order details; the first
                        button its ECs; every other control does its own job. */}
                    <tr
                      data-order-row={order.id}
                      onClick={() => (split ? setFocus({ id: order.id, dept: focusDept }) : setDetailsFor(order))}
                      onMouseEnter={() => hoverRow(order.id)}
                      onMouseLeave={() => hoverRow(null)}
                      // Every cell starts at the top, so the row reads straight across;
                      // a cancelled or diverted SO is red end to end.
                      className={`cursor-pointer align-top text-foreground transition-colors ${split && focusOrder?.id === order.id ? "outline-2 -outline-offset-2 outline-primary/50 " : ""}${!split && focusParam === order.id ? "outline-2 -outline-offset-2 outline-amber-400 " : ""}${
                        closed
                          ? "bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/15 dark:hover:bg-rose-500/20"
                          : (dispatchRowTone({ dispatch_status: dispatch }) ?? "hover:bg-background/60")
                      }`}
                    >
                      {!split && (
                      <td className="px-2 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setEcsFor(order)}
                          aria-label="Show ECs"
                          title={`ECs (${(order.items ?? []).length})`}
                          className="inline-flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-md border border-input-border px-1 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                        >
                          <Layers className="h-3.5 w-3.5" />
                          {(order.items ?? []).length > 0 && (
                            <span className="text-[10px] font-semibold tabular-nums">{(order.items ?? []).length}</span>
                          )}
                        </button>
                      </td>
                      )}
                      <td className="px-4 py-3 font-medium tabular-nums">{order.sl_no}</td>
                      {/* The SO and its holds; Clear / Hold is changed from the badge. */}
                      <td className="sticky-so px-4 py-3 whitespace-nowrap align-top">
                        <div className="font-medium">{cell(order.so_no)}</div>
                        {order.is_test && <TestBadge />}
                        {split && <div className="text-[11px] text-muted">{formatDate(order.so_date)}</div>}
                        {/* A Pump SO's version: its versions in a pop-up, New version in it. */}
                        {PUMP_LIKE.includes(String(order.order_type ?? "")) && Number(order.version_no ?? 0) > 0 && !canOpenVersions(role) && !testerOn(order) && (
                          <VersionTag order={order as unknown as Record<string, unknown>} />
                        )}
                        {/* 360° View: a test order's amendments too (lib/test-orders). */}
                        {PUMP_LIKE.includes(String(order.order_type ?? "")) && Number(order.version_no ?? 0) > 0 && (canOpenVersions(role) || testerOn(order)) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setVersionsFor(order);
                            }}
                            title="Amendments"
                            className="mt-1 inline-flex w-fit items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/20"
                          >
                            <History className="h-3 w-3" />{amendmentLabel(Number(order.version_no ?? 0))}
                          </button>
                        )}
                        {/* A QAP SO: its QAP and technical datasheet, Central's to give as SharePoint links. */}
                        {isQapSo(order as unknown as Record<string, unknown>) && (
                          <div>
                            <QapTag orderId={order.id} soLabel={order.so_no || `#${order.sl_no}`} kinds={order.qap_files} required={order.qap_required_kinds} canEdit={canEditQapFiles(role)} />
                          </div>
                        )}
                        <span onClick={(e) => e.stopPropagation()}>
                          <ClearanceBadge order={order as unknown as Record<string, unknown>} readOnly={readOnly} />
                          {/* Held by Order Making: no department has it yet. */}
                          <OmHoldChip order={order as unknown as Record<string, unknown>} />
                        </span>
                        {order.accounts_hold_status === "Hold" && (
                          <span
                            title={[order.accounts_hold_reason, order.accounts_hold_remarks].filter(Boolean).join(" — ")}
                            className="mt-1 flex w-fit max-w-[12rem] flex-col rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] leading-tight text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                          >
                            <span className="font-semibold">Accounts hold</span>
                            {order.accounts_hold_reason && <span className="whitespace-normal">{order.accounts_hold_reason}</span>}
                          </span>
                        )}
                      </td>
                      {!split && <td className="whitespace-nowrap px-4 py-3 align-top">{formatDate(order.so_date)}</td>}
                      {!split && (
                        <td className="whitespace-nowrap px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                          <SoPpcCell
                            orderId={order.id}
                            soLabel={soLabel}
                            date={order.so_handover_date ?? null}
                            canEdit={(!readOnly && isCentral(role)) || testerOn(order)}
                            tat={{ sentOp: order.ec_sent_operation_date ?? null, reason: order.cv_tat_reason ?? null, remarks: order.cv_tat_remarks ?? null, off: !!order.cv_tat_off }}
                          />
                        </td>
                      )}
                      {!split && (
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setChatFor(order)}
                          aria-label={`Discussion for SO ${soLabel}`}
                          title="Discussion"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-input-border text-foreground transition-colors hover:bg-background"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      )}
                      {!pump && !split && (
                        <td className="px-4 py-3 whitespace-nowrap">
                          {cell(order.order_type)}
                          <RetrofitLine row={order} />
                        </td>
                      )}
                      <td className="min-w-[14rem] px-4 py-3">
                        {cell(order.client_name)}
                        {order.client_code && <div className="text-[11px] text-muted">{order.client_code}</div>}
                      </td>
                      {!split && (
                        <td className="px-4 py-3 align-top">
                          {cell(order.po_no)}
                          {order.customer_po_date && <div className="text-[11px] whitespace-nowrap text-muted">{formatDate(order.customer_po_date)}</div>}
                        </td>
                      )}
                      {!split && (
                        <td className="px-4 py-3 align-top">
                          {cell(order.complaint_no ?? null)}
                          {order.complaint_date && <div className="text-[11px] whitespace-nowrap text-muted">{formatDate(order.complaint_date)}</div>}
                        </td>
                      )}
                      {!split && refs && <td className="px-4 py-3 align-top">{cell(order.quotation_no ?? null)}</td>}
                      <td className="px-4 py-3">
                        {cell(order.reps)}
                        {order.secondary_reps && <div className="text-[11px] text-muted">+ {order.secondary_reps}</div>}
                        {order.zone && <div className="text-[11px] whitespace-nowrap text-muted">{order.zone}</div>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{billModeLabel(order.bill_mode, order.bill_type) || "—"}</td>
                      {/* Worked out, never set: Active, Active-Hold, Canceled, Diverted or Closed. */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <OrderStatusPill status={orderStatusOf(order)} />
                        {split && order.order_type && <div className="mt-0.5 text-[11px] text-muted">{order.order_type}<RetrofitLine row={order} /></div>}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <OrderValueDetails row={order} />
                      </td>
                      {/* A cancelled or diverted SO has nothing left to invoice. */}
                      <td className="px-4 py-3 align-top text-right">
                        {closed ? <span className="text-muted-foreground">—</span> : <OrderInHand row={order} />}
                      </td>
                      {/* A pump SO's quantity: all its ECs' added up. */}
                      {pump && <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{ecQuantityOf(order.items) ?? "—"}</td>}
                      {/* The departments the SO has reached, each opening its pop-up. */}
                      {!split && (
                      <td className="px-4 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                        <div className="flex min-w-[12rem] max-w-[18rem] flex-wrap gap-1">
                          {closed && (
                            <span className="inline-flex rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-white/10 dark:text-slate-300">
                              {dispatch}
                            </span>
                          )}
                          {/* Sent to Billing alone: no department works on it. */}
                          {!closed && order.only_billing === "Yes" && (
                            <span
                              title={order.only_billing_remarks ?? undefined}
                              className="inline-flex rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-500/10 dark:text-violet-300"
                            >
                              Only billing
                            </span>
                          )}
                          {!closed && order.only_billing !== "Yes" && reachedDepts(order, status).map((t) => (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() => (split ? setFocus({ id: order.id, dept: t.key }) : setPopup({ order, what: DEPT_POPUP[t.key] }))}
                              title={`${t.name}: ${t.cell.label} — open`}
                              className={`inline-flex max-w-[12rem] items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] leading-tight transition-opacity hover:opacity-80 ${
                                t.cell.label === "Hold" ? HOLD_TAG : TAG_TONE[t.cell.state]
                              }`}
                            >
                              <span className="font-semibold">{t.name}</span>
                              <span className="truncate">{t.cell.label}</span>
                            </button>
                          ))}
                        </div>
                      </td>
                      )}
                      {/* Each term with its PI and what came in — as Accounts sees it. */}
                      {!split && (<>
                      {termsTd(order)}
                      {order.only_billing === "Yes" ? (
                        // Sent to Billing alone: no department works on it, so no status across their columns.
                        <td
                          colSpan={pump ? pumpDeptCols : 2 + LOT_COLUMNS.length * 2}
                          className="border-l border-card-border px-4 py-3 align-top"
                          title={order.only_billing_remarks ?? undefined}
                        >
                          <span className="inline-flex rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-500/10 dark:text-violet-300">
                            Only billing
                          </span>
                          <span className="ml-2 text-xs text-muted">No department works on this SO</span>
                        </td>
                      ) : pump ? (
                        // A pump SO, department by department; cancelled or diverted, nobody's work.
                        closed || !pumpSummaries?.[order.id] ? (
                          <td colSpan={pumpDeptCols} className="border-l border-card-border px-4 py-3 align-top text-xs text-muted-foreground">—</td>
                        ) : (
                          <>
                            <PumpLeadCells
                              s={pumpSummaries[order.id]}
                              today={today}
                              onOpen={(d) => setPopup({ order, what: DEPT_POPUP[d] })}
                            />
                            {pumpPlanningLotTds(order)}
                            <PumpAssemblyCells
                              s={pumpSummaries[order.id]}
                              lotCount={LOT_COLUMNS.length}
                              today={today}
                              onOpen={(d) => setPopup({ order, what: DEPT_POPUP[d] })}
                            />
                            <PumpPackingCells
                              s={pumpSummaries[order.id]}
                              lotCount={LOT_COLUMNS.length}
                              today={today}
                              onOpen={(d) => setPopup({ order, what: DEPT_POPUP[d] })}
                            />
                          </>
                        )
                      ) : (
                        <>
                          {readinessTd(order)}
                          {packingPlanTd(order)}
                          {/* Planning and Packing lot by lot for a Spare; the SO's own status otherwise. */}
                          {planningLotTds(order)}
                          {assemblyLotTds(order)}
                        </>
                      )}
                      <DispatchDocCells
                        docs={dispatchDocs[order.id]}
                        onOpen={() => setPopup({ order, what: { kind: "so", section: "order_dispatch", title: "Dispatch" } })}
                      />
                      {dispatchStatusTd(order)}
                      <td className="px-4 py-3 text-center tabular-nums">{order.ec_count}</td>
                      {followUpTd(order)}
                      </>)}
                      {/* No Open or Add-On buttons: the row opens the order, Add-On is in its pop-up. */}
                      {(canDelete || tester) && (
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {/* 360° View: its test orders only. */}
                          {(canDelete || testerOn(order)) && (
                          <button
                            type="button"
                            onClick={() => handleDelete(order)}
                            disabled={deletingId === order.id}
                            aria-label="Delete order"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
                          >
                            {deletingId === order.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </button>
                          )}
                        </td>
                      )}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <UrlPagination
          page={result.page}
          totalPages={result.totalPages}
          from={result.from}
          to={result.to}
          total={result.total}
        />
      </div>
      {split &&
        (panel.collapsed ? (
          // Collapsed: a slim rail — the SO it holds, and the way back.
          <aside className={`sticky top-20 z-30 flex flex-col items-center gap-3 rounded-xl border border-card-border bg-surface py-3 shadow-sm`}>
            <button
              type="button"
              onClick={() => setSplitPanelPrefs({ collapsed: false })}
              title="Expand the SO panel"
              aria-label="Expand the SO panel"
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
            {focusOrder && (
              <span className="text-xs font-semibold text-foreground [writing-mode:vertical-rl]">
                {focusOrder.so_no ?? `#${focusOrder.sl_no}`}
              </span>
            )}
          </aside>
        ) : (
          <aside
            ref={panelRef}
            className={`rounded-xl border border-card-border bg-surface shadow-sm ${
              // A layer of its own, lifted above the table (whose SO No. column is
              // sticky too), so a pop-up opened in it covers the whole page.
              "sticky top-20 z-30 max-h-[calc(100vh-6rem)] overflow-y-auto"
            }`}
          >
            {/* The panel's own bar: pin it in view, or collapse it to give the table the room. */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-t-xl border-b border-card-border bg-surface px-4 py-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">SO details</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSplitPanelPrefs({ collapsed: true })}
                  title="Collapse the SO panel"
                  aria-label="Collapse the SO panel"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
                >
                  <PanelRightClose className="h-4 w-4" />
                </button>
              </span>
            </div>
            <div className="p-4">
              {focusOrder ? portrait(focusOrder) : <p className="text-sm text-muted">No SO on this page.</p>}
            </div>
          </aside>
        ))}
      </div>

      {ecsFor && <EcsPopup order={ecsFor} canManage={(!readOnly && canManageEcs(role)) || testerOn(ecsFor)} onClose={() => setEcsFor(null)} />}
      {versionsFor && (
        <VersionsModal
          orderId={versionsFor.id}
          soLabel={versionsFor.so_no ?? `#${versionsFor.sl_no}`}
          canMake={(!readOnly && canMakeVersions(role)) || testerOn(versionsFor)}
          onClose={() => setVersionsFor(null)}
        />
      )}
      {popup && (
        <OrderPopupHost
          orderId={popup.order.id}
          soLabel={popup.order.so_no ?? `#${popup.order.sl_no}`}
          // A test order's Order details: 360° View fills them as Central Visibility does.
          role={popup.what.kind === "so" && popup.what.section === "orders" && testerOn(popup.order) ? "central_visibility" : role}
          what={popup.what}
          version={result}
          onClose={() => setPopup(null)}
        />
      )}
      {detailsFor && (
        <OrderDetailsModal
          orderId={detailsFor.id}
          onClose={() => setDetailsFor(null)}
          canSetStatus={isCentral(role)}
          addOnLabel={canDelete || testerOn(detailsFor) ? `${detailsFor.order_type ?? "Pump"} Add-On` : undefined}
          onAddOn={() => {
            const order = detailsFor;
            setDetailsFor(null);
            setAddFor(order);
          }}
          onEdit={readOnly && !testerOn(detailsFor) ? undefined : () => {
            const order = detailsFor;
            setDetailsFor(null);
            // Edit here: only the terms, documents required and target dates.
            setPopup({ order, what: { kind: "so", section: "orders", title: "Order details", edit: true, groups: ["Terms & Conditions", "Document Required", "Target Dates"] } });
          }}
        />
      )}
      {chatFor && (
        <OrderThreadModal
          orderId={chatFor.id}
          role={role}
          soLabel={chatFor.so_no ?? String(chatFor.sl_no)}
          onClose={() => setChatFor(null)}
        />
      )}
      {addFor && (
        <AddOnForm
          orderId={addFor.id}
          soLabel={addFor.so_no ?? `#${addFor.sl_no}`}
          // Without this the modal always fell back to the Pump form, even
          // when the button said "Spare Add-On".
          orderType={addFor.order_type}
          boiFlag={addFor.boi}
          onClose={() => setAddFor(null)}
        />
      )}
    </div>
  );
}
