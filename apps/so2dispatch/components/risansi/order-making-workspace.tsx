"use client";

import { OrderValueDetails, type OrderValueRow } from "./order-value-details";
import { KpiStrip } from "./kpi-strip";
import type { KpiCard } from "@/lib/kpis";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Ban, Check, CopyPlus, Download, Eye, FileSpreadsheet, FileText, History, Loader2, MessageSquare, Pencil, Plus, Trash2, UserRound, Users, X } from "lucide-react";
import { NewVersionDialog } from "./new-version-dialog";
import { DeleteVersionDialog } from "./delete-version-dialog";
import { VersionsModal } from "./versions-modal";
import { OrderThreadModal } from "./order-thread-modal";
import { OmHoldBadge } from "./om-hold";
import { HoldBadge } from "./hold-badge";
import { OnlyBillingBadge, StockBadge, TestBadge } from "./order-popups";
import { canMakeVersions, canManageEcs } from "@/lib/roles";
import { AddOnForm } from "./add-on-form";
import { OmEcsModal } from "./om-ecs-modal";
import { OrderOperationPopup } from "./order-operation-popup";
import { useSoNoTaken } from "./use-so-no-taken";
import { OmReportModal } from "./om-report-modal";
import { SoChecklistModal } from "./so-checklist-modal";
import { EcImportButton } from "./ec-import-modal";
import { RetrofitLine } from "./retrofit-line";
import { CHECKLIST_STATES, checklistRequired } from "@/lib/so-checklist";
import { OmReportPanel } from "./om-report-panel";
import { FilterFoldButton, useFilterFold } from "./order-list-filter-bar";
import { CLEARANCE_FILTER_OPTIONS, NOT_SET } from "@/lib/order-list-filter";
import {
  BILL_MODE_FILTER_OPTIONS,
  SO_CATEGORY_FILTER_OPTIONS,
  SPARE_TYPE_FILTER_OPTIONS,
  OM_DATE_FIELDS,
  OM_FILTER_KEYS,
  OM_TAT_FILTERS,
  isOrderMakingFiltered,
  UNASSIGNED,
  type OrderMakingFilter,
} from "@/lib/order-making-filter";
import type { SoAssignmentEvent, SoMember, SoMemberSummary } from "@/lib/so-assignment";
import { assignSoAction, soAssignmentHistoryAction } from "@/app/risansi/departments/order-making/actions";
import type { OrderListOptions } from "@/lib/orders";
import { SortHeader } from "./sort-header";
import { createOrderAction, deleteItemAction, deleteOrderAction, setOrderStatusAction, updateOrderSectionAction } from "@/app/risansi/orders/actions";
import { DeleteOrderDialog } from "./orders-table";
import type { NewOrderInput } from "@/lib/orders";
import {
  ORDER_MAKING_EDITABLE,
  ORDER_MAKING_FIELDS,
  ORDER_MAKING_SO_EDITABLE,
  firstOrderMakingMissing,
  orderMakingRequired,
  salesOrderFilled,
  omTat,
  SO_DETAIL_COLUMNS,
  dependsOnSatisfied,
  selectOptionsFor,
  withFrZeros,
  withValueRules,
  grossLabel,
  isAutoGross,
  isUsd,
  soNoPrefix,
  numberFormatNote,
  withoutBarePrefix,
  ONLY_BILLING,
  isStock,
  isChallanMode,
  isOnlyBilling,
  PUMP_LIKE,
  type OrderField,
} from "@/lib/order-schema";
import type { OrderMakingRow } from "@/lib/orders";
import type { PageResult } from "@/lib/pagination";
import type { MarketIntellClient } from "@/lib/market-intell";
import { UrlPagination, UrlSearchInput, useUrlTable } from "./url-table";
import { MultiSelectFilter, SingleSelectFilter } from "./multi-select-filter";
import { ClientLookup } from "./client-lookup";
import { formatDisplay } from "./editable-section";
import { dispatchRowTone, isClosedStatus } from "@/lib/dept-view";
import { PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";
import { amendmentLabel } from "@/lib/amendments-shared";

/** A list column; `stop`: clicks in its cell do their own job, not open the SO's ECs. */
type OmCol = SplitCol<OrderMakingRow> & { stop?: boolean };

/** All, Spare or Pump — shows the choice at once; the list follows when it loads. */
/** Worked out on save: the form holds them to show a USD order's gross, and does not send them. */
const USD_GROSS_FIELDS = ORDER_MAKING_FIELDS.filter((f) => f.column === "gross_value_usd" || f.column === "order_fx_rate");

function KindTabs({ value, onChange }: { value: "all" | "spare" | "pump"; onChange: (v: "all" | "spare" | "pump") => void }) {
  const [asked, setAsked] = useState<"all" | "spare" | "pump" | null>(null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setAsked(null);
  }
  const shown = asked ?? value;
  return (
    <div role="group" aria-label="Order type" className="inline-flex h-9 rounded-lg border border-input-border p-0.5">
      {(["all", "spare", "pump"] as const).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={shown === k}
          onClick={() => {
            if (shown === k) return;
            setAsked(k);
            onChange(k);
          }}
          className={`rounded-md px-3 text-sm font-semibold transition-colors ${shown === k ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"}`}
        >
          {k === "all" ? "All" : k === "spare" ? "Spare" : "Pump"}
        </button>
      ))}
    </div>
  );
}

/** Lot or fully dispatched, cancelled or diverted: the SO needs no assignment. */
function notAssignable(row: Record<string, unknown>): boolean {
  const d = String(row.dispatch_status ?? "").trim().toLowerCase();
  return isClosedStatus(row.status_override) || d === "fully dispatch" || d === "lot dispatch";
}

/** A member's name, marked when they are Order Making PO rather than SO. */
function memberLabel(m: { full_name: string; team?: "SO" | "PO" }): string {
  return m.team === "PO" ? `${m.full_name} (PO)` : m.full_name;
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const field = (column: string) => ORDER_MAKING_FIELDS.find((f) => f.column === column)!;

const inputClass =
  "h-10 w-full rounded-[10px] border border-input-border bg-surface px-3 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * Order Making's list: every SO newest first with its Client and Purchase
 * Order details, how many of those are still blank, and an Edit that opens
 * just those fields. Nothing else of the SO is shown.
 */
export function OrderMakingWorkspace({
  queue,
  filter,
  options,
  canEdit,
  canCreate = canEdit,
  mode = "po",
  canAssign = false,
  canImportEcs = false,
  members = [],
  summary = null,
  period = "daily",
  assignRange = null,
  viewerId,
  role,
  unreadThreads,
  kpis = [],
  heading,
  split = false,
  tester = false,
}: {
  /** 360° View: every SO to view; the test orders (lib/test-orders) to create, fill and give ECs. */
  tester?: boolean;
  /** Split view: the SO list on the left, the SO picked on the right. */
  split?: boolean;
  /** The summary cards under the filter bar. */
  kpis?: KpiCard[];
  /** The page heading, sharing its row with the report and New order buttons. */
  heading?: React.ReactNode;
  queue: PageResult<OrderMakingRow>;
  filter: OrderMakingFilter;
  /** Zones, reps and markets as the orders carry them. */
  options: OrderListOptions;
  canEdit: boolean;
  /** Who opens new SOs: Order Making PO, Central, Admin. */
  canCreate?: boolean;
  /** "so": an Order Making SO member — their own SOs, the Sales Order details only. */
  mode?: "po" | "so";
  /** Who assigns SOs to Order Making SO members. */
  canAssign?: boolean;
  /** The EC import (the ERP's EC export): Order Making PO, Central Visibility, Admin. */
  canImportEcs?: boolean;
  members?: SoMember[];
  summary?: SoMemberSummary | null;
  /** The cards' period: today's assignments (default), all time, or a range of days. */
  period?: "daily" | "all" | "range";
  /** The days picked, when the period is a range. */
  assignRange?: { from: string; to: string } | null;
  /** Who is looking: an SO assigned to them is theirs to fill in full. */
  viewerId?: string;
  /** The viewer's role, for the SO discussion. */
  role: string;
  /** Unread discussion messages per SO, for the chat badge. */
  unreadThreads: Record<string, number>;
}) {
  const router = useRouter();
  const [threadFor, setThreadFor] = useState<{ orderId: string; soLabel: string } | null>(null);
  const missingOnly = filter.missingOnly;
  const { setParams, pending, get: urlGet } = useUrlTable();
  // The filter bar's fold, shared with every page's filter bar.
  const [filtersFolded, toggleFilters] = useFilterFold();
  // The Excel report: the list as filtered and searched, every page.
  const urlParams = useSearchParams();
  const [showReport, setShowReport] = useState(false);
  const excelQuery = new URLSearchParams([...urlParams.entries()].filter(([k]) => !["page", "period", "pfrom", "pto"].includes(k))).toString();
  // The Daily / All time toggle switches the moment it is clicked; the cards
  // follow when the counts arrive (dimmed meanwhile).
  const [requestedPeriod, setShownPeriod] = useState<"daily" | "all" | "range" | null>(null);
  // The range being picked (applied once both days are in).
  const [rangeFrom, setRangeFrom] = useState(assignRange?.from ?? "");
  const [rangeTo, setRangeTo] = useState(assignRange?.to ?? "");
  const applyRange = (from: string, to: string) => {
    if (!from || !to) return;
    setShownPeriod("range");
    setParams({ period: "range", pfrom: from, pto: to });
  };
  // When the page catches up (or moves by Back), the page's period rules again.
  const [seenPeriod, setSeenPeriod] = useState(period);
  if (seenPeriod !== period) {
    setSeenPeriod(period);
    setShownPeriod(null);
  }
  const shownPeriod = requestedPeriod ?? period;
  // A row being edited, or "new" for the New order form.
  const [editing, setEditing] = useState<OrderMakingRow | "new" | null>(null);
  // The SO an EC is being added to (Pump or Spare Add-On), by Order Making PO.
  const [addFor, setAddFor] = useState<OrderMakingRow | null>(null);
  // Order Making PO, Order Making SO members (on their own SOs) and Central /
  // Admin fill the EC form, and edit or delete ECs.
  const manageEcs = canManageEcs(role);
  // An EC being edited, and the SOs whose ECs are shown.
  const [editEc, setEditEc] = useState<{ row: OrderMakingRow; item: Record<string, unknown> } | null>(null);
  // The SO whose ECs are open in the pop-up (by id, so a refresh shows the new list).
  const [ecsFor, setEcsFor] = useState<string | null>(null);
  // The SO whose Operation pop-up is open.
  const [operationFor, setOperationFor] = useState<OrderMakingRow | null>(null);
  const ecsRow = ecsFor ? queue.rows.find((r) => r.id === ecsFor) ?? null : null;
  const [deletingEc, setDeletingEc] = useState<string | null>(null);
  async function removeEc(item: Record<string, unknown>) {
    const ec = str(item.ec_no) || "this EC";
    if (!confirm(`Delete ${ec}? This removes the EC and all its department data.`)) return;
    setDeletingEc(str(item.id));
    const res = await deleteItemAction(str(item.id));
    setDeletingEc(null);
    if (!res.ok) alert(res.error);
    else router.refresh();
  }
  const [assigning, setAssigning] = useState<string | null>(null);
  // The day's Assignment PDF, open in a pop-up.
  const [showAssignPdf, setShowAssignPdf] = useState(false);
  // The SO being cancelled (its reason asked first).
  const [cancelling, setCancelling] = useState<OrderMakingRow | null>(null);
  // The Pump SO a new version is being made of (its reason asked first): Order Making PO, Central, Admin.
  const [versioning, setVersioning] = useState<OrderMakingRow | null>(null);
  // The Pump SO whose current version is being deleted (what it undoes shown first).
  const [unversioning, setUnversioning] = useState<OrderMakingRow | null>(null);
  // An SO member edits only the SOs assigned to them; the rest are view only.
  // 360° View: only test orders are theirs.
  const mine = (row: OrderMakingRow) => (tester ? !!row.is_test : mode !== "so" || (!!viewerId && row.so_assignee_id === viewerId));
  // Who makes and deletes a Pump SO's amendments — 360° View on its test orders too (lib/test-orders).
  const makesVersions = (row: OrderMakingRow) => canMakeVersions(role) || (tester && !!row.is_test);
  const [viewing, setViewing] = useState<OrderMakingRow | null>(null);
  // 360° View deletes a test order of theirs, its SO No. typed to confirm.
  const [deleting, setDeleting] = useState<OrderMakingRow | null>(null);
  // The SO whose versions are open in the pop-up.
  const [versionsFor, setVersionsFor] = useState<OrderMakingRow | null>(null);
  // The SO checklist pop-up.
  const [checklistFor, setChecklistFor] = useState<string | null>(null);
  // The assigned SO whose Reassign is open (to whom, and why).
  const [reassigning, setReassigning] = useState<OrderMakingRow | null>(null);
  // The SO whose assignment history is open.
  const [assignHistoryFor, setAssignHistoryFor] = useState<OrderMakingRow | null>(null);
  // Its history, a button beside who has it: how many steps.
  const historyButton = (row: OrderMakingRow) =>
    (row.so_assign_changes ?? 0) > 0 ? (
      <button
        type="button"
        onClick={() => setAssignHistoryFor(row)}
        title="Who assigned or reassigned it, when, and why"
        className="inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-[11px] font-semibold text-muted hover:bg-background hover:text-foreground"
      >
        <History className="h-3 w-3" />
        {row.so_assign_changes}
      </button>
    ) : null;
  async function assign(row: OrderMakingRow, assigneeId: string) {
    setAssigning(row.id);
    const res = await assignSoAction(row.id, assigneeId || null);
    setAssigning(null);
    if (!res.ok) alert(res.error);
    else router.refresh();
  }
  const pickedMember = filter.assignees.length === 1 ? filter.assignees[0] : null;
  // The Assigned to filter's choices: Unassigned, then each SO member.
  const assignOptions = [{ value: UNASSIGNED, label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: memberLabel(m) }))];
  const cols: { column: string; label: string }[] = [
    { column: "so_no", label: "SO No." },
    // Right after the SO No., pinned with it and the client.
    { column: "so_date", label: "SO Date" },
    // The Client Code sits under the name, in one column.
    { column: "client_name", label: "Client Name & Code" },
    { column: "order_type", label: "Order Type" },
    { column: "bill_mode", label: "Bill Mode" },
    // An FR (replacement) SO carries its complaint in place of a PO.
    { column: "complaint_no", label: "Complaint No." },
    { column: "po_no", label: "PO No." },
    { column: "po_received_date", label: "PO Receiving Date" },
    { column: "order_value", label: "Order Value Details" },
    { column: "ec_sent_operation_date", label: "SO Sent to Operation" },
  ];

  const headButton =
    "inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-background";

  // The list's columns, listed once: the table draws them across, the split
  // view's panel stands the same ones upright.
  const omCols: OmCol[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, tdClass: "font-medium tabular-nums", cell: (row) => row.sl_no, list: true },
    ...cols.flatMap((c): OmCol[] => {
      const col: OmCol = {
        key: c.column,
        label: c.label,
        ...(c.column === "so_no"
          ? { head: <SortHeader label={c.label} sortKey="so_no" /> }
          : ["so_date", "po_received_date", "ec_sent_operation_date"].includes(c.column)
            ? { head: <SortHeader label={c.label} sortKey={c.column} /> }
            : {}),
        thClass:
          c.column === "order_value" ? "whitespace-nowrap" : c.column === "so_no" ? "sticky-so om-so-col" : c.column === "so_date" ? "sticky-so om-date-col whitespace-nowrap" : c.column === "client_name" ? "sticky-client" : "",
        tdClass: `${c.column === "order_value" ? "align-top" : c.column === "client_name" ? "" : "whitespace-nowrap"} ${
          c.column === "so_no" ? "sticky-so om-so-col" : c.column === "so_date" ? "sticky-so om-date-col" : c.column === "client_name" ? "sticky-client" : ""
        }`,
        // The SO and its client say which SO a row is.
        list: c.column === "so_no" || c.column === "client_name",
        cell: (row) => (
          <>
            {c.column === "order_value" ? <OrderValueDetails row={row as OrderValueRow} /> : formatDisplay(field(c.column), row[c.column])}
            {c.column === "order_type" && <RetrofitLine row={row} />}
            {/* When its form was saved: the PO form (the SO made), the SO form (its details all in). Not on a migrated SO. */}
            {!row.so_migrated && c.column === "po_received_date" && row.po_saved_on && (
              <span className="block text-[11px] text-muted">PO form {formatDisplay(field("so_date"), row.po_saved_on)}</span>
            )}
            {!row.so_migrated && c.column === "so_date" && row.so_details_filled_at && (
              <span className="block text-[11px] text-muted">SO form {formatDisplay(field("so_date"), row.so_details_filled_at)}</span>
            )}
            {c.column === "client_name" && str(row.client_code) && (
              <span className="block text-[11px] text-muted">{str(row.client_code)}</span>
            )}
            {/* As in every department: Central's and Accounts' holds, and Only Billing. */}
            {c.column === "so_no" && (
              <>
                {/* A Pump SO past its first version: which it is, and its history. */}
                {Number(row.version_no ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setVersionsFor(row)}
                    title="See the SO's amendments"
                    className="mt-1 flex w-fit items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/20"
                  >
                    <History className="h-3 w-3" />{amendmentLabel(Number(row.version_no))}
                  </button>
                )}
                {row.is_test && <TestBadge />}
                <HoldBadge order={row} />
                {isOnlyBilling(row) && <OnlyBillingBadge order={row} />}
                {isStock(row) && <StockBadge />}
              </>
            )}
          </>
        ),
      };
      // Chat after the client: SO No. and the client stay at the left edge together.
      if (c.column !== "client_name") return [col];
      return [
        col,
        {
          key: "chat",
          label: "Chat",
          // The SO's discussion with Central Visibility and the departments.
          cell: (row) => (
            <button
              type="button"
              onClick={() => setThreadFor({ orderId: row.id, soLabel: str(row.so_no) || String(row.sl_no) })}
              aria-label="Chat"
              title="Chat"
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-input-border text-foreground transition-colors hover:bg-background"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {(unreadThreads[row.id] ?? 0) > 0 && (
                <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                  {unreadThreads[row.id]}
                </span>
              )}
            </button>
          ),
        },
      ];
    }),
    // Order Making's own Clear / Hold, the first step. Central's clearance
    // comes after and is not Order Making's to see.
    {
      // The 48-hour TAT from the PO Receiving Date to the SO Sent to Operation Date.
      key: "tat",
      label: "48h TAT",
      tdClass: "whitespace-nowrap",
      cell: (row) => <TatCell row={row} />,
    },
    { key: "status", label: "Status", cell: (row) => <OmHoldBadge order={row} />, list: true },
    {
      // Its handover, terms and target dates, in a pop-up. Only Billing has none of them.
      key: "operation",
      label: "Operation",
      tdClass: "whitespace-nowrap",
      stop: true,
      cell: (row) =>
        isOnlyBilling(row) ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <button
            type="button"
            onClick={() => setOperationFor(row)}
            className="inline-flex flex-col items-start rounded-lg border border-input-border px-2.5 py-1 text-left text-xs font-medium text-foreground transition-colors hover:bg-background"
          >
            Operation
            <span className="text-[11px] font-normal text-muted">
              {str(row.so_handover_date) ? `PPC ${formatDisplay(field("so_date"), row.so_handover_date)}` : "PPC not sent"}
            </span>
          </button>
        ),
    },
    {
      // The SO's ECs: the row itself opens them; the count is just the count.
      key: "ecs",
      label: "ECs",
      head: <SortHeader label="ECs" sortKey="ecs" />,
      tdClass: "whitespace-nowrap",
      list: true,
      cell: (row) => <span className={`text-sm tabular-nums ${row.ec_count > 0 ? "text-foreground" : "text-muted"}`}>{row.ec_count}</span>,
    },
    {
      // Who has it — everyone sees; only those who assign change it.
      key: "assignee",
      label: "Assigned to",
      head: <SortHeader label="Assigned to" sortKey="assignee" />,
      tdClass: "whitespace-nowrap",
      cell: (row) =>
        /* Carried in by the migration: its SO details came with it. */
        row.so_migrated && !row.so_assignee_id ? (
          <span
            title="Migrated from Excel — no assignment needed"
            className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-white/10 dark:text-slate-300"
          >
            Migrated
          </span>
        ) : /* Dispatched, cancelled or diverted: no one to assign now. */ notAssignable(row) && !row.so_assignee_id ? (
          <span className="text-xs text-muted">Not needed</span>
        ) : canAssign && !notAssignable(row) && row.so_assignee_id ? (
          // Assigned: who has it, and Reassign to change or take it off them.
          <span className="inline-flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                <UserRound className="h-3.5 w-3.5 text-primary" />
                {(() => {
                  const m = members.find((x) => x.id === row.so_assignee_id);
                  return m ? memberLabel(m) : (row.so_assignee_name ?? "Former member");
                })()}
              </span>
              <button
                type="button"
                onClick={() => setReassigning(row)}
                className="rounded-md border border-input-border px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
              >
                Reassign
              </button>
              {historyButton(row)}
            </span>
            {row.so_assigned_at && <span className="text-[11px] text-muted">since {formatDisplay(field("so_date"), row.so_assigned_at)}</span>}
          </span>
        ) : canAssign && !notAssignable(row) ? (
          <span className="inline-flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5">
              <select
                value={row.so_assignee_id ?? ""}
                disabled={assigning === row.id}
                onChange={(e) => assign(row, e.target.value)}
                aria-label={`Assign SO details of ${str(row.so_no) || row.sl_no}`}
                className={`h-8 max-w-[11rem] cursor-pointer rounded-lg border px-2 text-xs ${
                  row.so_assignee_id
                    ? "border-input-border bg-surface text-foreground"
                    : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
                }`}
              >
                <option value="">{row.so_assignee_id ? "Unassign" : "Unassigned"}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {memberLabel(m)}
                  </option>
                ))}
                {/* Someone no longer active stays shown. */}
                {row.so_assignee_id && !members.some((m) => m.id === row.so_assignee_id) && (
                  <option value={row.so_assignee_id}>{row.so_assignee_name ?? "Former member"}</option>
                )}
              </select>
              {assigning === row.id && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />}
              {historyButton(row)}
            </span>
            {row.so_assigned_at && <span className="text-[11px] text-muted">since {formatDisplay(field("so_date"), row.so_assigned_at)}</span>}
          </span>
        ) : (
          // Read-only (an SO member, or a closed SO): who has it, and since when.
          <span className="inline-flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1">
              <span className="text-xs text-foreground">{row.so_assignee_name ?? "—"}</span>
              {historyButton(row)}
            </span>
            {row.so_assignee_id && row.so_assigned_at && (
              <span className="text-[11px] text-muted">since {formatDisplay(field("so_date"), row.so_assigned_at)}</span>
            )}
          </span>
        ),
    },
    {
      // The SO checklist: the SO team's (green) and the PO team's points answered, and those verified.
      key: "checklist",
      label: "Checklist",
      tdClass: "whitespace-nowrap",
      // An FR or Only Billing SO needs none.
      cell: (row) => !checklistRequired(row) ? (
        <span className="text-xs text-muted" title="FR and Only Billing SOs need no checklist">Not required</span>
      ) : (
        <button
          type="button"
          onClick={() => setChecklistFor(row.id)}
          title="Open the SO checklist"
          className="inline-flex flex-col items-start rounded-lg border border-input-border px-2.5 py-1 text-left text-[11px] font-medium transition-colors hover:bg-background"
        >
          {(["so", "po", "ver"] as const).map((t) => {
            const done = Number(row[`ckl_${t}`] ?? 0);
            const total = Number(row[`ckl_${t}_total`] ?? 0);
            return (
              <span
                key={t}
                className={`tabular-nums ${
                  done >= total ? "text-emerald-700 dark:text-emerald-300" : done > 0 ? "text-amber-700 dark:text-amber-300" : "text-muted"
                }`}
              >
                {t === "ver" ? "Verified" : t.toUpperCase()} {done}/{total}
              </span>
            );
          })}
        </button>
      ),
    },
    ...(canEdit
      ? [
          {
            key: "actions",
            label: "Actions",
            head: null,
            tdClass: "text-right",
            cell: (row: OrderMakingRow) => (
              <>
                {/* An SO not assigned to an SO member: View, not edit. */}
                {!mine(row) ? (
                  <button
                    type="button"
                    onClick={() => setViewing(row)}
                    className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditing(row)}
                    className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                      mode === "so" && row.so_missing.length > 0
                        ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground"
                        : "border-input-border text-foreground hover:bg-background"
                    }`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {mode === "so" ? "SO details" : "Edit"}
                  </button>
                )}
                {/* A new version of a Pump SO, the current one kept read-only. */}
                {mode === "po" && makesVersions(row) && PUMP_LIKE.includes(str(row.order_type)) && !isClosedStatus(row.status_override) && (
                  <button
                    type="button"
                    onClick={() => setVersioning(row)}
                    title="Keep the SO as it is read-only, and go on editing its next amendment"
                    className="ml-1.5 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background"
                  >
                    <CopyPlus className="h-3.5 w-3.5" />
                    New amendment
                  </button>
                )}
                {/* Delete the current version: the SO goes back to the one before, after a warning of what is undone. */}
                {mode === "po" &&
                  makesVersions(row) &&
                  PUMP_LIKE.includes(str(row.order_type)) &&
                  !isClosedStatus(row.status_override) &&
                  Number(row.version_no ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setUnversioning(row)}
                      title={`Delete ${amendmentLabel(Number(row.version_no))}: the SO goes back to ${amendmentLabel(Number(row.version_no) - 1)} as it was saved`}
                      className="ml-1.5 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete {amendmentLabel(Number(row.version_no))}
                    </button>
                  )}
                {/* 360° View: a test order goes for good (lib/test-orders). */}
                {tester && row.is_test && (
                  <button
                    type="button"
                    onClick={() => setDeleting(row)}
                    aria-label={`Delete ${str(row.so_no) || `#${row.sl_no}`}`}
                    className="ml-1.5 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {/* Order Making PO cancels an SO; it stays on the list, red. */}
                {mode === "po" &&
                  canCreate &&
                  !tester &&
                  (isClosedStatus(row.status_override) ? (
                    <span className="ml-1.5 inline-flex h-8 items-center rounded-lg bg-rose-100 px-2.5 text-xs font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                      {String(row.status_override)}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCancelling(row)}
                      className="ml-1.5 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  ))}
              </>
            ),
          },
        ]
      : []),
  ];
  const headOf = (c: OmCol) => ("head" in c ? c.head : c.label);
  const listCols = omCols.filter((c) => c.list);
  // Split view: the SO picked, the first until another is.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const focusRow = split ? (queue.rows.find((r) => r.id === focusKey) ?? queue.rows[0] ?? null) : null;
  // As on the Orders list: red when cancelled or diverted, green fully
  // dispatched, blue lot dispatched.
  const rowTone = (row: OrderMakingRow) =>
    isClosedStatus(row.status_override)
      ? "bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/15 dark:hover:bg-rose-500/20"
      : (dispatchRowTone(row) ?? "hover:bg-background/60");
  // A click on a control (or inside one of its pop-ups) does its own job.
  const onControl = (e: React.MouseEvent) => !!(e.target as HTMLElement).closest("button, a, select, input, textarea, label, [role=dialog]");
  const emptyMessage =
    mode === "so" ? "No SOs assigned to you match." : missingOnly ? "Every SO has its client, PO and SO details filled." : "No SOs match.";

  return (
    <div>
      {/* The heading, with the report (a pop-up, downloaded from there) and New order. */}
      {showReport && <OmReportModal query={excelQuery} onClose={() => setShowReport(false)} />}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {heading}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowReport(true)} className={headButton}>
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Report Excel
          </button>
          {canImportEcs && <EcImportButton className={headButton} />}
          {canCreate && (
            <button
              type="button"
              onClick={() => setEditing("new")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" />
              New order
            </button>
          )}
        </div>
      </div>
      {/* Today's assignments or all time, and the same as a PDF grid. */}
      {summary && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Period" className="inline-flex rounded-lg border border-input-border p-0.5">
            {(["daily", "all", "range"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  if (p === shownPeriod) return;
                  setShownPeriod(p);
                  // A range waits for its days; the others switch at once.
                  if (p === "range") applyRange(rangeFrom, rangeTo);
                  else setParams({ period: p === "daily" ? null : p, pfrom: null, pto: null });
                }}
                aria-pressed={shownPeriod === p}
                className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors ${
                  shownPeriod === p ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"
                }`}
              >
                {p === "daily" ? "Daily" : p === "all" ? "All time" : "Pick range"}
              </button>
            ))}
          </div>
          {/* The range's days: from and to, applied once both are in. */}
          {shownPeriod === "range" && (
            <div className="inline-flex items-center gap-1.5 text-xs text-muted">
              <span>From</span>
              <input
                type="date"
                value={rangeFrom}
                max={rangeTo || undefined}
                onChange={(e) => {
                  setRangeFrom(e.target.value);
                  applyRange(e.target.value, rangeTo);
                }}
                className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              />
              <span>To</span>
              <input
                type="date"
                value={rangeTo}
                min={rangeFrom || undefined}
                onChange={(e) => {
                  setRangeTo(e.target.value);
                  applyRange(rangeFrom, e.target.value);
                }}
                className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          )}
          {/* The PDF: the day's assignments, or the range's once its days are in. */}
          {(shownPeriod === "daily" || (shownPeriod === "range" && period === "range" && !!assignRange)) && (
          <button
            type="button"
            onClick={() => setShowAssignPdf(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border px-3 text-xs font-semibold text-foreground hover:bg-background"
          >
            <FileText className="h-3.5 w-3.5" />
            Assignment PDF
          </button>
          )}
        </div>
      )}
      {/* Per Order Making SO member: what is assigned, still pending, filled. */}
      {summary && (
        <div
          aria-busy={shownPeriod !== period}
          className={`mb-4 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 transition-opacity ${
            shownPeriod !== period && pending ? "pointer-events-none opacity-50" : ""
          }`}
        >
          {summary.members.map((m) => {
            const on = pickedMember === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setParams({ asg: on ? null : m.id, page: null })}
                aria-pressed={on}
                className={`rounded-lg border px-2.5 py-2 text-left shadow-sm transition-colors ${
                  on ? "border-primary bg-primary/[0.06]" : "border-card-border bg-surface hover:bg-background"
                }`}
              >
                <span className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-foreground">
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="truncate">{memberLabel(m)}</span>
                </span>
                <span className="mt-0.5 flex items-baseline gap-3 text-[11px] text-muted">
                  <span>
                    <span className="text-base font-bold tabular-nums text-foreground">{m.assigned}</span> assigned
                  </span>
                </span>
                <span className="flex gap-2.5 text-[10.5px]">
                  <span className="font-semibold text-amber-700">{m.pending} pending</span>
                  <span className="font-semibold text-emerald-700">{m.filled} filled</span>
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setParams({ asg: pickedMember === UNASSIGNED ? null : UNASSIGNED, page: null })}
            aria-pressed={pickedMember === UNASSIGNED}
            className={`rounded-lg border border-dashed px-2.5 py-2 text-left transition-colors ${
              pickedMember === UNASSIGNED ? "border-primary bg-primary/[0.06]" : "border-input-border bg-surface hover:bg-background"
            }`}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <Users className="h-3.5 w-3.5 text-muted" />
              Unassigned
            </span>
            <span className="mt-0.5 block text-[11px] text-muted">
              <span className="text-base font-bold tabular-nums text-foreground">{summary.unassigned.total}</span> SOs
            </span>
            <span className="block text-[10.5px] font-semibold text-amber-700">
              {summary.unassigned.pending} SO details pending
            </span>
          </button>
          {summary.members.length === 0 && (
            <p className="col-span-full text-xs text-muted">
              No Order Making SO members yet — Admin adds them in Users &amp; Access.
            </p>
          )}
        </div>
      )}
      {/* The report on the page, as filtered: opens and closes, to screenshot. */}
      <OmReportPanel query={excelQuery} />
      <div className="mb-4 space-y-2 rounded-xl border border-card-border bg-surface p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        {/* The filters fold away to the type and the search (folded unless opened on this device). */}
        <FilterFoldButton folded={filtersFolded} onToggle={toggleFilters} onCount={OM_FILTER_KEYS.filter((k) => k !== "type" && !!urlGet(k)).length} />
        {/* All, Spare or Pump: the SO's type (its own, or any of its ECs'). */}
        <KindTabs value={/pump/i.test(filter.types.join(",")) ? "pump" : filter.types.includes("Spare") ? "spare" : "all"} onChange={(k) => setParams({ type: k === "pump" ? "Pump,ROLB" : k === "spare" ? "Spare" : null })} />
        <UrlSearchInput placeholder="Search SO, client, client code, PO…" />
        {!filtersFolded && (
        <>
        <MultiSelectFilter label="Zone" options={options.zones} selected={filter.zones} onChange={(next) => setParams({ zone: next })} />
        <MultiSelectFilter label="Rep" options={options.reps} selected={filter.reps} onChange={(next) => setParams({ rep: next })} />
        <MultiSelectFilter label="Market" options={options.markets} selected={filter.markets} onChange={(next) => setParams({ market: next })} />
        <MultiSelectFilter
          label="Bill mode"
          allLabel="Any mode"
          options={BILL_MODE_FILTER_OPTIONS}
          selected={filter.billModes}
          onChange={(next) => setParams({ bmode: next })}
        />
        <MultiSelectFilter
          label="SO category"
          allLabel="Any category"
          options={SO_CATEGORY_FILTER_OPTIONS}
          selected={filter.categories}
          onChange={(next) => setParams({ socat: next })}
        />
        {/* Spare type: not on the Pump tab, where no SO has one. */}
        {!/pump/i.test(filter.types.join(",")) && (
          <MultiSelectFilter
            label="Spare type"
            allLabel="Any spare type"
            options={SPARE_TYPE_FILTER_OPTIONS}
            selected={filter.spareTypes}
            onChange={(next) => setParams({ sptype: next, page: null })}
          />
        )}
        {(canAssign || mode === "so") && (
          // Any of several members (and/or Unassigned): the filter lists names, the URL their ids.
          <MultiSelectFilter
            label="Assigned to"
            allLabel="Anyone"
            options={assignOptions.map((o) => o.label)}
            selected={filter.assignees.map((id) => assignOptions.find((o) => o.value === id)?.label).filter((l): l is string => !!l)}
            onChange={(next) =>
              setParams({
                asg: next.map((l) => assignOptions.find((o) => o.label === l)?.value).filter((v): v is string => !!v),
                page: null,
              })
            }
          />
        )}
        <SingleSelectFilter
          label="SO details"
          allLabel="Any"
          options={[
            { value: "pending", label: "Pending" },
            { value: "filled", label: "Filled" },
          ]}
          selected={filter.soState}
          onChange={(next) => setParams({ sos: next, page: null })}
        />
        {/* SO Sent to Operation: its date entered, or not — on Order Making PO and SO alike. */}
        <SingleSelectFilter
          label="Sent to Operation"
          allLabel="Any"
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
          selected={filter.sentOps}
          onChange={(next) => setParams({ sops: next, page: null })}
        />
        {/* SO Sent to PPC: its date entered, or blank (No). */}
        <SingleSelectFilter
          label="Sent to PPC"
          allLabel="Any"
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
          selected={filter.sentPpc}
          onChange={(next) => setParams({ ppc: next, page: null })}
        />
        {/* A new version made of the SO (v1 on), or still on v0. */}
        <SingleSelectFilter
          label="Amended"
          allLabel="Any"
          options={[
            { value: "yes", label: "Amended" },
            { value: "no", label: "Not amended" },
          ]}
          selected={filter.versioned ?? null}
          onChange={(next) => setParams({ ver: next, page: null })}
        />
        {/* Central Visibility's Clear / Hold, and Accounts' Hold / Clear. */}
        <MultiSelectFilter
          label="CV clearance"
          allLabel="Clear or hold"
          options={CLEARANCE_FILTER_OPTIONS}
          selected={filter.clearance}
          onChange={(next) => setParams({ clear: next, page: null })}
        />
        <MultiSelectFilter
          label="Accounts hold"
          allLabel="Hold or clear"
          options={["Hold", "Clear", NOT_SET]}
          selected={filter.accountsHold}
          onChange={(next) => setParams({ ahold: next, page: null })}
        />
        {/* The 48-hour TAT from the PO Receiving Date to the SO Sent to Operation Date. */}
        <SingleSelectFilter
          label="48h TAT"
          allLabel="Any"
          options={OM_TAT_FILTERS.map((t) => ({ value: t.value, label: t.label }))}
          selected={filter.tat}
          onChange={(next) => setParams({ omtat: next, page: null })}
        />
        {/* The SO checklist: either team's part still to fill, or all done. */}
        <SingleSelectFilter
          label="Checklist"
          allLabel="Any"
          options={CHECKLIST_STATES.map((s) => ({ value: s.value, label: s.label }))}
          selected={filter.checklist}
          onChange={(next) => setParams({ ckl: next, page: null })}
        />
        <button
          type="button"
          onClick={() => setParams({ missing: missingOnly ? null : "1" })}
          aria-pressed={missingOnly}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ${
            missingOnly
              ? "border-amber-500/40 bg-amber-500/10 text-amber-700"
              : "border-input-border text-foreground hover:bg-background"
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          Details missing only
        </button>
        </>
        )}
      </div>

      {/* When: by PO receiving date (the default), SO date or the date the SO went to Operation. */}
      <div className="flex flex-wrap items-center gap-2">
        {!filtersFolded && (
        <>
        <SingleSelectFilter
          label="Date"
          showDefault
          allLabel="PO receiving date"
          options={OM_DATE_FIELDS.filter((d) => d.value !== "po_date").map((d) => ({ value: d.value, label: d.label }))}
          selected={filter.dateField === "po_date" ? null : filter.dateField}
          onChange={(next) => setParams({ datefield: next })}
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          From
          <input
            type="date"
            value={filter.from ?? ""}
            max={filter.to ?? undefined}
            onChange={(e) => setParams({ from: e.target.value || null })}
            className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          To
          <input
            type="date"
            value={filter.to ?? ""}
            min={filter.from ?? undefined}
            onChange={(e) => setParams({ to: e.target.value || null })}
            className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
        </label>
        </>
        )}
        {isOrderMakingFiltered(filter) && (
          <button
            type="button"
            onClick={() => setParams(Object.fromEntries(OM_FILTER_KEYS.map((k) => [k, null])))}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-input-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
          >
            <X className="h-3.5 w-3.5" />
            Clear all
          </button>
        )}
        <span className="ml-auto text-xs text-muted">
          <span className="font-semibold text-foreground">{queue.total}</span> SO{queue.total === 1 ? "" : "s"}
        </span>
      </div>
      </div>

      {/* A card leaves "Assigned to" as the bar set it. */}
      <KpiStrip cards={kpis} keep={["asg"]} />

      <SplitShell
        split={split}
        focusKey={focusRow?.id ?? null}
        focusLabel={focusRow ? str(focusRow.so_no) || `#${focusRow.sl_no}` : null}
        list={
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        {/* The header row stays under the top bar as the page scrolls (AppShell). */}
        <div className="overflow-x-auto" data-sticky-head>
          {split ? (
            // Split view: the SO's identity and state; the rest is the panel's.
            <table className="om-split w-full text-sm">
              <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
                <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
                  {listCols.map((c) => (
                    <th key={c.key} className={`px-4 py-3 ${c.thClass ?? ""}`}>{headOf(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {queue.rows.length === 0 && (
                  <tr>
                    <td colSpan={listCols.length} className="px-4 py-10 text-center text-sm text-muted">
                      {emptyMessage}
                    </td>
                  </tr>
                )}
                {queue.rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={(e) => {
                      if (onControl(e)) return;
                      setFocusKey(row.id);
                    }}
                    className={`cursor-pointer text-foreground transition-colors ${rowTone(row)} ${
                      focusRow?.id === row.id ? "outline-2 -outline-offset-2 outline-primary/50" : ""
                    }`}
                  >
                    {listCols.map((c) => (
                      <td key={c.key} className={`px-4 py-3 ${c.tdClass ?? ""}`}>
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[960px] text-sm">
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {omCols.map((c) => (
                  <th key={c.key} className={`px-4 py-3 ${c.thClass ?? ""}`}>{headOf(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {queue.rows.length === 0 && (
                <tr>
                  <td colSpan={omCols.length} className="px-4 py-10 text-center text-sm text-muted">
                    {emptyMessage}
                  </td>
                </tr>
              )}
              {queue.rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={(e) => {
                    if (onControl(e)) return;
                    setEcsFor(row.id);
                  }}
                  title="Open the SO's ECs"
                  className={`cursor-pointer text-foreground transition-colors ${rowTone(row)}`}
                >
                  {omCols.map((c) => (
                    <td key={c.key} className={`px-4 py-3 ${c.tdClass ?? ""}`} onClick={c.stop ? (e) => e.stopPropagation() : undefined}>
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>
        {cancelling && <CancelSoDialog row={cancelling} onClose={() => setCancelling(null)} />}
        {reassigning && <ReassignDialog row={reassigning} members={members} onClose={() => setReassigning(null)} />}
        {assignHistoryFor && <AssignHistoryDialog row={assignHistoryFor} onClose={() => setAssignHistoryFor(null)} />}
        {checklistFor && <SoChecklistModal orderId={checklistFor} onClose={() => setChecklistFor(null)} />}
        {versionsFor && (
          <VersionsModal
            orderId={versionsFor.id}
            soLabel={str(versionsFor.so_no) || `#${versionsFor.sl_no}`}
            canMake={makesVersions(versionsFor)}
            onClose={() => setVersionsFor(null)}
          />
        )}
        {versioning && (
          <NewVersionDialog
            orderId={versioning.id}
            soLabel={str(versioning.so_no) || `#${versioning.sl_no}`}
            versionNo={Number(versioning.version_no ?? 0) || 0}
            onClose={() => setVersioning(null)}
          />
        )}
        {unversioning && (
          <DeleteVersionDialog
            orderId={unversioning.id}
            soLabel={str(unversioning.so_no) || `#${unversioning.sl_no}`}
            onClose={() => setUnversioning(null)}
          />
        )}
        {showAssignPdf && (
          <AssignmentPdfDialog range={period === "range" ? assignRange : null} onClose={() => setShowAssignPdf(false)} />
        )}
        {operationFor && (
          <OrderOperationPopup
            orderId={operationFor.id}
            soLabel={str(operationFor.so_no) || `#${operationFor.sl_no}`}
            role={role}
            version={queue}
            onClose={() => setOperationFor(null)}
          />
        )}
        {ecsRow && (
          <OmEcsModal
            order={ecsRow}
            items={ecsRow.items}
            canManage={(manageEcs || tester) && mine(ecsRow)}
            deletingId={deletingEc}
            onAdd={() => setAddFor(ecsRow)}
            onEdit={(item) => setEditEc({ row: ecsRow, item })}
            onDelete={removeEc}
            onClose={() => setEcsFor(null)}
          />
        )}
        {editEc && (
          <AddOnForm
            orderId={editEc.row.id}
            soLabel={str(editEc.row.so_no) || `#${editEc.row.sl_no}`}
            orderType={str(editEc.row.order_type) || null}
            item={editEc.item}
            onClose={() => setEditEc(null)}
          />
        )}
        {addFor && (
          <AddOnForm
            orderId={addFor.id}
            soLabel={str(addFor.so_no) || `#${addFor.sl_no}`}
            orderType={str(addFor.order_type) || null}
            boiFlag={addFor.boi}
            onClose={() => setAddFor(null)}
          />
        )}
        <div className="border-t border-card-border px-4 py-3">
          <UrlPagination
            page={queue.page}
            totalPages={queue.totalPages}
            from={queue.from}
            to={queue.to}
            total={queue.total}
          />
        </div>
      </div>
        }
        panel={
          focusRow ? (
            <PanelSection
              title="SO"
              aside={
                // The row opens the ECs in table view; here the row picks the SO.
                <button
                  type="button"
                  onClick={() => setEcsFor(focusRow.id)}
                  className="inline-flex h-7 items-center rounded-lg border border-input-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
                >
                  Open ECs ({focusRow.ec_count})
                </button>
              }
            >
              <Portrait cols={omCols} row={focusRow} />
            </PanelSection>
          ) : null
        }
      />

      {threadFor && (
        <OrderThreadModal
          orderId={threadFor.orderId}
          role={role}
          soLabel={threadFor.soLabel}
          onClose={() => {
            setThreadFor(null);
            router.refresh();
          }}
        />
      )}
      {editing && (
        <OrderMakingEdit
          row={editing === "new" ? null : editing}
          mode={mode}
          members={canAssign ? members : null}
          viewerId={viewerId}
          tester={tester}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteOrderDialog
          label={str(deleting.so_no) || `#${deleting.sl_no}`}
          client={str(deleting.client_name) || null}
          onCancel={() => setDeleting(null)}
          onConfirm={async (typed) => {
            const res = await deleteOrderAction(deleting.id, typed);
            if (!res.ok) return res.error;
            setDeleting(null);
            router.refresh();
            return null;
          }}
        />
      )}
      {viewing && <OrderMakingEdit row={viewing} mode={mode} members={null} viewerId={viewerId} viewOnly onClose={() => setViewing(null)} />}
    </div>
  );
}

/**
 * Order Making's form: a new SO (row null) or an existing one's Client and
 * Purchase Order details — the only ones Order Making owns. The client
 * directory fills the Client fields.
 */
/** The form's parts: the Client, the PO's own details, the Sales Order details, and the Handover. */
const FORM_SECTIONS: { title: string; fields: (f: OrderField) => boolean }[] = [
  { title: "Client", fields: (f) => f.group === "Client" },
  { title: "Purchase Order", fields: (f) => f.group === "Purchase Order" && !SO_DETAIL_COLUMNS.includes(f.column) && f.column !== "order_fx_rate" },
  // A USD SO's rate sits with its currency and value.
  { title: "Sales Order", fields: (f) => SO_DETAIL_COLUMNS.includes(f.column) || f.column === "order_fx_rate" },
  { title: "Handover", fields: (f) => f.group === "Handover" },
];

/**
 * Order Making's form, in three steps, each saved on its own:
 *
 * 1. Client & PO — Order Making PO fills them and assigns the SO member.
 *    Saving a new one creates the order.
 * 2. Sales Order — the SO member it is assigned to (or Order Making PO) fills
 *    the SO details; this is where the SO gets its number.
 * 3. Handover — Order Making PO's SO Sent to Operation Date, once the SO
 *    details are in.
 *
 * A save sends only its own step's fields, so each one is a single, clear
 * change to the order. An Order Making SO member sees step 1 read only and
 * fills step 2; an SO not assigned to them opens view only.
 */
const FORM_STEPS: { n: 1 | 2 | 3; title: string; sections: string[] }[] = [
  { n: 1, title: "Client & PO", sections: ["Client", "Purchase Order"] },
  { n: 2, title: "Sales Order", sections: ["Sales Order"] },
  { n: 3, title: "Handover", sections: ["Handover"] },
];

/** The columns a step saves: its sections' fields. */
function stepColumns(n: 1 | 2 | 3): Set<string> {
  const sections = FORM_SECTIONS.filter((s) => FORM_STEPS[n - 1].sections.includes(s.title));
  return new Set(ORDER_MAKING_EDITABLE.filter((f) => sections.some((s) => s.fields(f))).map((f) => f.column));
}
const STEP_COLUMNS = { 1: stepColumns(1), 2: stepColumns(2), 3: stepColumns(3) } as const;
const stepOf = (column: string): 1 | 2 | 3 | null =>
  STEP_COLUMNS[1].has(column) ? 1 : STEP_COLUMNS[2].has(column) ? 2 : STEP_COLUMNS[3].has(column) ? 3 : null;

function OrderMakingEdit({
  row,
  mode,
  members,
  viewOnly = false,
  tester = false,
  onClose,
}: {
  /** 360° View on a test order: its SO No. carries /TEST (lib/test-orders). */
  tester?: boolean;
  viewerId?: string;
  /** An SO not assigned to the SO member looking: every part read only, nothing to save. */
  viewOnly?: boolean;
  row: OrderMakingRow | null;
  /** "so": an Order Making SO member fills the Sales Order details only. */
  mode: "po" | "so";
  /** Order Making SO members to assign to, for those who assign. */
  members: SoMember[] | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const editable = mode === "so" ? ORDER_MAKING_SO_EDITABLE : ORDER_MAKING_EDITABLE;
  // Who the SO is assigned to, as saved — a new order's once step 1 is.
  const [savedAssignee, setSavedAssignee] = useState<string>(row?.so_assignee_id ?? "");
  const [assignee, setAssignee] = useState<string>(row?.so_assignee_id ?? "");
  // Taken off whoever had it: why.
  const [assignReason, setAssignReason] = useState("");
  const reassigned = !!savedAssignee && assignee !== savedAssignee;
  // An FR SO opens with its discount, packing, GST and gross value at 0; an
  // SO with no SO No. yet, with all but its number ("SO26/1/").
  const [values, setValues] = useState<Record<string, string>>(() => {
    const start = withFrZeros(
      Object.fromEntries(
        [...ORDER_MAKING_EDITABLE, ...USD_GROSS_FIELDS].map((f) => [f.column, str(row?.[f.column]).slice(0, f.type === "date" ? 10 : undefined)])
      )
    );
    // A test order's SO No. carries /TEST: started for them (SO26/1/TEST).
    if (!str(start.so_no).trim()) start.so_no = soNoPrefix(start.so_date) + (tester ? "TEST" : "");
    if (start.bill_mode === ONLY_BILLING && !str(start.so_reference).trim()) start.so_reference = soNoPrefix(start.so_date);
    return start;
  });
  // The order as last saved: from the row, then each step's save on top. A
  // new order has none until step 1 creates it.
  const [orderId, setOrderId] = useState<string | null>(row?.id ?? null);
  const [savedValues, setSavedValues] = useState<Record<string, string> | null>(() =>
    row
      ? Object.fromEntries(
          [...ORDER_MAKING_FIELDS.map((f) => f.column), "status_override", "om_status"].map((c) => [
            c,
            str(row[c as keyof OrderMakingRow]).slice(0, ORDER_MAKING_FIELDS.find((f) => f.column === c)?.type === "date" ? 10 : undefined),
          ])
        )
      : null
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const read = (c: string) => values[c] ?? "";
  const saved = savedValues ? (c: string) => savedValues[c] ?? "" : undefined;
  const set = (c: string, v: string) => {
    setNotice(null);
    setValues((prev) => withValueRules(prev, c, v));
  };

  // Which steps there are: an SO member never sees the Handover, and a step
  // with no field that applies (Only Billing's handover) is left out.
  const stepFields = (n: 1 | 2 | 3) =>
    ORDER_MAKING_EDITABLE.filter((f) => STEP_COLUMNS[n].has(f.column) && dependsOnSatisfied(f, read));
  const steps = FORM_STEPS.filter((s) => stepFields(s.n).length > 0);
  // Step 2 opens once the order exists; step 3 once its SO details are saved in full.
  const soSaved = !!saved && salesOrderFilled(saved);
  const unlocked = (n: 1 | 2 | 3) => viewOnly || n === 1 || (n === 2 ? !!orderId : soSaved);
  const [step, setStep] = useState<1 | 2 | 3>(() => {
    if (!row) return 1;
    const snap = (c: string) => str(row[c as keyof OrderMakingRow]);
    // An SO member: its SO details, then the Handover once they are in.
    if (mode === "so") return salesOrderFilled(snap) && !snap("ec_sent_operation_date").trim() && !viewOnly ? 3 : 2;
    if (!salesOrderFilled(snap)) return firstOrderMakingMissing("po", snap) && !viewOnly ? 1 : 2;
    return !snap("ec_sent_operation_date").trim() && !viewOnly ? 3 : 1;
  });
  const current = steps.some((s) => s.n === step) ? step : (steps[0]?.n ?? 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  /** What this step will not save without (marked *): its own share of Order Making's required fields. */
  const requiredFor = (n: 1 | 2 | 3): OrderField[] =>
    n === 2
      ? orderMakingRequired("so", read)
      : orderMakingRequired("po", read, saved).filter((f) => STEP_COLUMNS[n].has(f.column));
  const requiredHere = new Set(requiredFor(current).map((f) => f.column));
  const blank = (f: OrderField) => dependsOnSatisfied(f, read) && withoutBarePrefix(f.column, read(f.column)).trim() === "";

  // Unsaved changes on a step, so its tab can say so.
  const norm = (c: string, v: string) => withoutBarePrefix(c, v).trim();
  const dirty = (n: 1 | 2 | 3) =>
    !viewOnly && stepFields(n).some((f) => norm(f.column, read(f.column)) !== norm(f.column, saved?.(f.column) ?? ""));

  // Picking a client from the directory fills the Client group.
  function applyClient(client: MarketIntellClient) {
    setNotice(null);
    setValues((prev) => ({
      ...prev,
      client_code: client.code,
      client_name: client.legal_name ?? "",
      market_type: client.market_type ?? "",
      client_type: client.client_type ?? "",
      industry_type: client.industry ?? "",
      zone: client.zone ?? "",
      reps: client.rep_name ?? "",
      secondary_reps: client.secondary_rep_names ?? "",
    }));
  }

  function fail(message: string, column?: string, goTo?: 1 | 2 | 3) {
    setError(message);
    if (goTo) setStep(goTo);
    if (column) setTimeout(() => document.getElementById(column)?.focus(), 0);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (viewOnly) return;
    const n = current;
    setNotice(null);
    if (n === 1 && mode === "po" && !values.client_code?.trim()) return fail("Client Code is required.", "client_code");
    if (n === 1 && members && reassigned && !assignReason.trim()) {
      return fail(assignee ? "Say why the SO is reassigned." : "Say why the SO is unassigned.", "assign_reason");
    }
    const missing = requiredFor(n).find(blank);
    if (missing) return fail(`${missing.label} is required.`, missing.column);
    // Order Making (PO or the SO member) owes the Handover once the SO details are in
    // (lib/order-schema): a save on another step that the server would refuse for it says so, on that step.
    if (n !== 3) {
      const owed = orderMakingRequired("po", read, saved).find((f) => STEP_COLUMNS[3].has(f.column) && blank(f));
      if (owed && soSaved) return fail(`${owed.label} is required first — fill the Handover.`, owed.column, 3);
    }
    setSaving(true);
    setError(null);
    // Only this step's fields that apply go: a PO typed before switching to FR is not saved.
    const applies = (k: string) => {
      const f = editable.find((x) => x.column === k);
      return !!f && STEP_COLUMNS[n].has(k) && dependsOnSatisfied(f, read);
    };
    const sending = Object.fromEntries(Object.entries(values).filter(([k]) => applies(k)));
    // A new order is created by step 1; blank fields are left out rather than sent as "".
    const res = orderId
      ? await updateOrderSectionAction(orderId, "orders", sending)
      : await createOrderAction(
          Object.fromEntries(Object.entries(sending).filter(([, v]) => v.trim() !== "")) as NewOrderInput,
          { orderMakingForm: true }
        );
    if (!res.ok) {
      setSaving(false);
      // A field another step owns (the Handover, say): open that step.
      const field = ORDER_MAKING_EDITABLE.find((f) => res.error.startsWith(`${f.label} is required`));
      const owner = field ? stepOf(field.column) : null;
      return fail(res.error, field?.column, owner && owner !== n && steps.some((s) => s.n === owner) ? owner : undefined);
    }
    const id = orderId ?? ("id" in res ? (res as { id: string }).id : null);
    setOrderId(id);
    setSavedValues((prev) => ({
      ...(prev ?? {}),
      ...Object.fromEntries(Object.entries(sending).map(([k, v]) => [k, withoutBarePrefix(k, v).trim() === "" ? "" : v])),
    }));
    // Step 1 assigns who fills the SO details, when that is new or has changed.
    let assignedNote = "";
    if (n === 1 && members && id && assignee !== savedAssignee) {
      const a = await assignSoAction(id, assignee || null, reassigned ? assignReason : null);
      if (!a.ok) {
        setSaving(false);
        setError(`Saved, but not assigned: ${a.error}`);
        router.refresh();
        return;
      }
      setSavedAssignee(assignee);
      setAssignReason("");
      const m = members.find((x) => x.id === assignee);
      assignedNote = assignee ? ` and assigned to ${m ? memberLabel(m) : "the SO member"}` : " and unassigned";
    }
    setSaving(false);
    router.refresh();
    // On to the next step while it is still to do; done otherwise.
    if (n === 1 && !soSaved) {
      setNotice(`${orderId ? "Saved" : "Order created"}${assignedNote}. The SO details are next — or close, for the SO member to fill them.`);
      setStep(2);
    } else if (n === 2 && steps.some((s) => s.n === 3) && !saved?.("ec_sent_operation_date").trim()) {
      setNotice("SO details saved. The Handover is next, once the SO goes to Operation.");
      setStep(3);
    } else {
      onClose();
    }
  }

  // A Challan order is worth 0 INR: its value and currency are set, not typed.
  const challanLocked = (f: OrderField) =>
    isChallanMode(read("bill_mode")) && (f.column === "order_value" || f.column === "order_currency");
  const input = (f: OrderField) => {
    const on = !challanLocked(f) && !isAutoGross(f.column, read("order_currency"));
    return f.type === "select" ? (
      <select
        id={f.column}
        value={read(f.column)}
        disabled={!on}
        onChange={(e) => set(f.column, e.target.value)}
        className={`${inputClass} cursor-pointer`}
      >
        <option value="">—</option>
        {selectOptionsFor(f, read(f.column))
          .map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    ) : (
      <input
        id={f.column}
        type={f.type === "date" ? "date" : f.type === "text" ? "text" : "number"}
        step={f.type === "number" ? "any" : undefined}
        min={f.min}
        value={read(f.column)}
        disabled={!on}
        onChange={(e) => set(f.column, e.target.value)}
        className={inputClass}
      />
    );
  };
  // Under the SO No.: a note when it strays from SO<yy>/1/<no.>, or when another SO has it.
  const soNoNote = numberFormatNote("so_no", read("so_no"));
  const soNoTaken = useSoNoTaken(read("so_no"), orderId);

  // The steps on screen: all of them stacked when only viewing, else the current one.
  const shownSections = FORM_SECTIONS.filter((s) =>
    viewOnly ? steps.some((st) => st.sections.includes(s.title)) : FORM_STEPS[current - 1].sections.includes(s.title)
  );

  const section = (sec: (typeof FORM_SECTIONS)[number]) => {
    // Only what applies, as the Order details form: FR takes a complaint
    // instead of a quotation and PO, a Spare has no total quantity.
    const usd = isUsd(read("order_currency"));
    const fields = ORDER_MAKING_EDITABLE.filter((f) => sec.fields(f) && dependsOnSatisfied(f, read))
      // A USD order's gross in USD, just before its Gross Order Value in INR.
      .flatMap((f) => (usd && f.column === "taxable_value" ? [...USD_GROSS_FIELDS.filter((g) => g.column === "gross_value_usd"), f] : [f]));
    if (fields.length === 0) return null;
    const isSo = sec.title === "Sales Order";
    // An SO member sees the client and PO as they stand, to fill against.
    const readOnly = viewOnly || (mode === "so" && !isSo && sec.title !== "Handover");
    return (
      <section
        key={sec.title}
        className={`mb-4 rounded-xl border p-4 ${readOnly ? "border-card-border bg-background/60" : "border-card-border"}`}
      >
        <h3 className="mb-3 text-sm font-semibold text-foreground">
          {sec.title}
          {readOnly && <span className="ml-2 text-[11px] font-normal text-muted">view only</span>}
        </h3>
        {readOnly ? (
          <dl className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map((f) => (
              <div key={f.column} className="text-sm">
                <dt className="text-[12px] text-muted">{grossLabel(f.column, f.label, read("order_currency"))}</dt>
                <dd className="font-medium text-foreground">
                  {formatDisplay(f, f.column === "so_no" ? withoutBarePrefix("so_no", read(f.column)) : read(f.column)) || "—"}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map((f) => (
              <label key={f.column} htmlFor={f.column} className="block text-sm">
                <span className="mb-1 block text-[13px] font-medium text-brand-label">
                  {grossLabel(f.column, f.label, read("order_currency"))}
                  {(f.column === "client_code" || requiredHere.has(f.column)) && <span className="text-danger"> *</span>}
                </span>
                {input(f)}
                {usd && f.column === "taxable_value" && (
                  <span className="mt-1 block text-[11px] text-muted">
                    {read("order_fx_rate") ? `Auto, at USD → INR ${read("order_fx_rate")}` : "Auto, once the USD → INR rate is entered"}
                  </span>
                )}
                {challanLocked(f) && <span className="mt-1 block text-[11px] text-muted">0 INR on a Challan order</span>}
                {f.column === "so_no" && tester && !viewOnly && (
                  <span className="mt-1 block text-[11px] font-medium text-rose-700 dark:text-rose-300">Test order: keep /TEST in the SO No., e.g. SO26/1/TEST001.</span>
                )}
                {f.column === "so_no" && (soNoNote || soNoTaken) && (
                  <span className="mt-1 block text-[11px] text-amber-700 dark:text-amber-400">
                    {soNoTaken ? `Already on ${soNoTaken}.` : soNoNote}
                  </span>
                )}
              </label>
            ))}
          </div>
        )}
      </section>
    );
  };

  const soLabel = withoutBarePrefix("so_no", saved?.("so_no") ?? "") || (row ? `#${row.sl_no}` : "");
  const submitLabel = current === 1 ? (members && assignee !== savedAssignee ? "Assign & save" : orderId ? "Save" : "Save & create") : current === 2 ? "Save SO details" : "Save handover";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === "so" ? "Fill SO details" : orderId ? "Edit order" : "New order"}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {mode === "so" ? "SO details" : orderId ? "Order details" : "New order"}
            </h2>
            <p className="text-xs text-muted">
              {soLabel ? `SO ${soLabel} · ` : ""}
              {mode === "so"
                ? viewOnly
                  ? `view only — assigned to ${row?.so_assignee_name ?? "no one yet"}`
                  : "fill the Sales Order details; the client and PO are Order Making PO's"
                : read("bill_mode") === ONLY_BILLING
                  ? "Only Billing: no ECs, terms, target dates or clearance — it goes to no department"
                  : "Central Visibility is told once the SO details are in, and fills the terms, target dates and ECs"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* The steps: each saved on its own, opened in turn. */}
        {!viewOnly && (
          <ol className="mb-4 grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
            {steps.map((s, i) => {
              const open = unlocked(s.n);
              const active = s.n === current;
              const done =
                s.n === 1 ? !!orderId : s.n === 2 ? soSaved : !!saved?.("ec_sent_operation_date").trim();
              return (
                <li key={s.n}>
                  <button
                    type="button"
                    disabled={!open || saving}
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setStep(s.n);
                    }}
                    title={
                      open
                        ? undefined
                        : s.n === 2
                          ? "Save the client and PO first"
                          : "Opens once the SO details are saved"
                    }
                    className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-primary bg-primary/[0.06]"
                        : open
                          ? "border-card-border hover:bg-background"
                          : "cursor-not-allowed border-card-border opacity-50"
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                        done ? "bg-emerald-500 text-white" : active ? "bg-primary text-primary-foreground" : "bg-background text-muted"
                      }`}
                    >
                      {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className={`block truncate text-sm font-medium ${active ? "text-primary" : "text-foreground"}`}>
                        {s.title}
                        {dirty(s.n) && !active && <span className="ml-1 text-amber-600" title="Unsaved changes">•</span>}
                      </span>
                      <span className="block truncate text-[11px] text-muted">
                        {s.n === 1 ? "Order Making PO · assign" : s.n === 2 ? "SO member · SO No." : "Sent to Operation"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {mode === "po" && current === 1 && !viewOnly && <ClientLookup onSelect={applyClient} label="Fill client details from directory" />}

        {error && (
          <div role="alert" className="mb-3 rounded-[10px] border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
        {notice && !error && (
          <div role="status" className="mb-3 rounded-[10px] border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {shownSections.map(section)}

        {/* Step 1: who fills the SO details. Order Making PO, Central and Admin assign. */}
        {current === 1 && members && !viewOnly && (
          <section className="mb-4 rounded-xl border border-card-border p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
                Assign SO details to
                <select
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  className="h-9 cursor-pointer rounded-lg border border-input-border bg-surface px-2 text-sm text-foreground"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {memberLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
              {reassigned && (
                <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted">
                  Why {assignee ? "reassigned" : "unassigned"} <span className="text-danger">*</span>
                  <input
                    id="assign_reason"
                    value={assignReason}
                    onChange={(e) => setAssignReason(e.target.value)}
                    placeholder={`From ${row?.so_assignee_name ?? "the earlier member"}`}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground"
                  />
                </label>
              )}
            </div>
            <p className="mt-2 text-[11px] text-muted">The member fills step 2, the Sales Order details, on the SOs assigned to them.</p>
          </section>
        )}

        <div className="flex items-center justify-between gap-2">
          <div>
            {!viewOnly && current > 1 && steps.some((s) => s.n < current) && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setStep(steps.filter((s) => s.n < current).at(-1)!.n);
                }}
                disabled={saving}
                className="inline-flex h-9 items-center rounded-lg border border-input-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-background"
              >
                Back
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="inline-flex h-9 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground transition-colors hover:bg-background"
            >
              {viewOnly ? "Close" : orderId && !row ? "Close" : "Cancel"}
            </button>
            {!viewOnly && !(mode === "so" && current === 1) && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {submitLabel}
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}

/**
 * Cancel an SO from Order Making: cancelled by the client, with why. It stays
 * on the list (red) and goes to no department.
 */
function CancelSoDialog({ row, onClose }: { row: OrderMakingRow; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) {
      setError("Say why the SO is cancelled.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await setOrderStatusAction(row.id, "Cancelled by client", reason, "");
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  const so = str(row.so_no) || `#${row.sl_no}`;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Cancel ${so}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Cancel {so}</h2>
            <p className="text-xs text-muted">
              Cancelled by the client: it stays on this list (red) and goes to no department. Central Visibility can reopen it.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-[13px] font-medium text-brand-label">
            Reason <span className="text-danger">*</span>
          </span>
          <textarea
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
          />
        </label>
        {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-10 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground hover:bg-background"
          >
            Keep SO
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Cancel SO
          </button>
        </div>
      </form>
    </div>
  );
}

/** Reassign an SO's Sales Order details (or take them off whoever has them): to whom, and why. */
function ReassignDialog({ row, members, onClose }: { row: OrderMakingRow; members: SoMember[]; onClose: () => void }) {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) {
      setError(to ? "Say why it is reassigned." : "Say why it is unassigned.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await assignSoAction(row.id, to || null, reason);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  const so = str(row.so_no) || `#${row.sl_no}`;
  const field = "w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Reassign ${so}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Reassign {so}</h2>
            <p className="text-xs text-muted">Now with {row.so_assignee_name ?? "a former member"}. Kept in its assignment history, with the reason.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-[13px] font-medium text-brand-label">Assign to</span>
          <select value={to} onChange={(e) => setTo(e.target.value)} className={`${field} h-10 cursor-pointer`}>
            <option value="">Unassign (no one)</option>
            {members
              .filter((m) => m.id !== row.so_assignee_id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {memberLabel(m)}
                </option>
              ))}
          </select>
        </label>
        <label className="mt-3 block text-sm">
          <span className="mb-1 block text-[13px] font-medium text-brand-label">
            Reason <span className="text-danger">*</span>
          </span>
          <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. On leave this week" className={field} />
        </label>
        {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="inline-flex h-10 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground hover:bg-background">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {to ? "Reassign" : "Unassign"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** An SO's assignment history: each assignment, reassignment or unassignment, newest first. */
function AssignHistoryDialog({ row, onClose }: { row: OrderMakingRow; onClose: () => void }) {
  const [rows, setRows] = useState<SoAssignmentEvent[] | null>(null);
  useEffect(() => {
    let live = true;
    soAssignmentHistoryAction(row.id)
      .then((r) => live && setRows(r))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [row.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const so = str(row.so_no) || `#${row.sl_no}`;
  const at = (v: string) =>
    new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Assignment history of ${so}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Assignment history · {so}</h2>
            <p className="text-xs text-muted">Who assigned or reassigned its SO details, when, and why. Newest first.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        {!rows ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted">Nothing recorded yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-card-border">
            <table className="w-full text-xs">
              <thead className="bg-background/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-2.5 py-1.5">When</th>
                  <th className="px-2.5 py-1.5">Change</th>
                  <th className="px-2.5 py-1.5">By</th>
                  <th className="px-2.5 py-1.5">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {rows.map((h, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-2.5 py-1.5 text-muted">{at(h.changed_at)}</td>
                    <td className="px-2.5 py-1.5 text-foreground">
                      {h.prev_assignee_name ? (
                        <>
                          <span className="text-muted">{h.prev_assignee_name}</span> → <span className="font-semibold">{h.new_assignee_name ?? "Unassigned"}</span>
                        </>
                      ) : (
                        <>
                          Assigned to <span className="font-semibold">{h.new_assignee_name ?? "—"}</span>
                        </>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 text-foreground">{h.changed_by_name ?? "—"}</td>
                    <td className="px-2.5 py-1.5 text-foreground">{h.reason ?? <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/** The Assignment PDF in a pop-up — the day's, or a range's — to read here and download. */
function AssignmentPdfDialog({ range, onClose }: { range: { from: string; to: string } | null; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const qs = range ? `period=range&pfrom=${range.from}&pto=${range.to}` : "";
  const src = `/risansi/departments/order-making/assignments-pdf${qs ? `?${qs}` : ""}`;
  const day = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Assignment PDF"
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-card-border px-5 py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-foreground">Assignment PDF</h2>
              <p className="text-xs text-muted">
                {range ? `SO assignments ${range.from === range.to ? `on ${day(range.from)}` : `from ${day(range.from)} to ${day(range.to)}`}, by member` : "Today\u2019s SO assignments, by member"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`${src}${qs ? "&" : "?"}download=1`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <Download className="h-4 w-4" />
              Download
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        {/* Fitted to the pop-up's width: the landscape page is wider than it. */}
        <iframe src={`${src}#view=FitH`} title="Assignment PDF" className="min-h-0 w-full flex-1 bg-white" />
      </div>
    </div>
  );
}

/** The SO's 48-hour TAT: met, missed (and why), or still running — due when, or how far past. */
function TatCell({ row }: { row: Record<string, unknown> }) {
  if (isOnlyBilling(row)) return <span className="text-xs text-muted">—</span>;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const t = omTat(str(row.po_received_date), str(row.ec_sent_operation_date), today);
  if (!t) return <span className="text-xs text-muted">No PO date</span>;
  const due = new Date(`${t.due}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
  const chip = (cls: string, text: string) => <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${cls}`}>{text}</span>;
  const red = "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-300";
  if (t.sent) {
    if (!t.late) return chip("bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300", "Within TAT");
    return (
      <span className="flex flex-col items-start gap-0.5">
        {chip(red, `Late by ${t.late}d`)}
        <span className={`max-w-[12rem] truncate text-[11px] ${str(row.om_tat_reason) ? "text-muted" : "font-semibold text-amber-700"}`} title={str(row.om_tat_reason)}>
          {str(row.om_tat_reason) || "Reason pending"}
        </span>
      </span>
    );
  }
  return t.late ? (
    <span className="flex flex-col items-start gap-0.5">
      {chip(red, `Past by ${t.late}d`)}
      <span className="text-[11px] text-muted">was due {due}</span>
    </span>
  ) : (
    <span className="flex flex-col items-start gap-0.5">
      {chip("bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300", `Due ${due}`)}
    </span>
  );
}
