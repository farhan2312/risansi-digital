"use client";

import { KpiStrip } from "./kpi-strip";
import { MultiSelectField } from "./multi-select-field";
import type { KpiCard } from "@/lib/kpis";
import { Fragment, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { PlanningPumpTable } from "./planning-pump-table";
import { EcLink } from "./ec-link";
import type { PumpSummary } from "@/lib/pump-summary";
import { AssemblyPumpTable } from "./assembly-pump-table";
import { MultiSelectFilter } from "./multi-select-filter";
import {
  ASSEMBLY_STATUS_KEY,
  BASE_PLATE_FILTER,
  ALIGNMENT_KEY,
  ALIGNMENT_STATUSES,
  BASE_PLATE_KEY,
  PACKING_STATUS_KEY,
  SO_ASSEMBLY_STATUSES,
  SO_PACKING_STATUSES,
  WOODEN_BOX_FILTER,
  WOODEN_BOX_KEY,
  lotAssemblyClashes,
  PACKING_TAT_OTHERS,
  PACKING_TAT_REASON_FROM,
  packingTat,
} from "@/lib/assembly";
import { LD_DATE_FIELD, PUMP_SO_PLANNING_FIELDS, SORTABLE_DATE_COLUMNS, isChallanMode, lotNotReady, withLdCombined } from "@/lib/order-schema";
import { BOI_ITEMS, BOI_STATUSES, PURCHASE_FILTER_KEYS } from "@/lib/purchase-filter";
import { DRAWING_FILTER_KEYS, GAD_STATUSES, PART_STATUSES, STD_CHOICES } from "@/lib/drawing-filter";
import { seesReadinessHistory } from "@/lib/roles";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ClipboardList,
  Loader2,
  MessageSquare,
  Paperclip,
  PackageX,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { PartPickerModal, ShortageCell } from "./part-drawing";
import { updateOrderSectionAction, updateSectionForSoAction } from "@/app/risansi/orders/actions";
import {
  CHILD_FIELDS,
  readyLotsOpen,
  SECTION_BY_TABLE,
  canonicalSelectValue,
  dependsOnSatisfied,
  selectOptionsFor,
  type OrderField,
  type OrderTable,
  READY_LOT_LIMIT,
} from "@/lib/order-schema";
import { OrderChildList } from "./order-children";
import { SortHeader } from "./sort-header";
import { LotTbdCell } from "./lot-tbd-cell";
import { HoldBadge } from "./hold-badge";
import { VersionTag } from "./version-tag";
import { OrderStatusPill } from "./order-status-pill";
import { orderStatusOf } from "@/lib/order-row-view";
import { AccountsClearBadge, AccountsHoldButton } from "./accounts-hold";
import { TermPis } from "./term-pis";
import { DispatchInline } from "./dispatch-inline";
import { OrderValueDetails } from "./order-value-details";
import { PackingSlipsInline } from "./packing-slips-inline";
import { ReadyLotHistoryButton } from "./ready-lot-history";
import { PackingPlanHistoryButton } from "./packing-plan-history";
import { ReadyLotsEditor } from "./ready-lots-editor";
import {
  PACKING_LOTS_FIELD,
  READY_LOTS_FIELD,
  lotsError,
  lotsFromRows,
  lotsSummary,
  mergeSoLots,
  packingError,
  type LotEc,
  packingLotsFromRows,
  type PackingLot,
  type ReadyLot,
} from "@/lib/ready-lots";
import { PackingLotsEditor } from "./packing-lots-editor";
import { PACKED_FOR, lotNosLabel, lotOnSlip, PACKING_IN_PROGRESS } from "@/lib/ready-lots";
import { UrlPagination, UrlSearchInput, useUrlTable } from "./url-table";
import { OrderListFilterBar } from "./order-list-filter-bar";
import type { OrderListOptions } from "@/lib/orders";
import { DEPT_VIEWS, dispatchRowTone } from "@/lib/dept-view";
import { DispatchStatusWithReason, NotAtDispatch, atDispatch } from "./dispatch-status-pill";
import { useConsumeFocusParam, useFocusRow } from "./use-focus-row";
import { lockReason } from "@/lib/order-lock";
import type { PageResult } from "@/lib/pagination";
import { QcDocumentsModal } from "./qc-documents-modal";
import { OrderDetailsModal } from "./order-details-modal";
import { EcDrawingDocsButton, RevisionDocsButton } from "./drawing-docs";
import { OrderThreadModal } from "./order-thread-modal";
import {
  TargetHistoryCell,
  targetForColumn,
} from "./target-history-cell";
import { completionFor, DeptCompleteCheck } from "./dept-complete-check";
import { SIGN_OFF_ENABLED } from "@/lib/dept-completion";
import {
  deptForTable,
  isPerEcDept,
  type DeptCompletion,
} from "@/lib/dept-completion";
import type { QcDocTable } from "@/lib/orders";
import { RetrofitLine } from "./retrofit-line";
import { PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";
import { ReadinessReasonPicker } from "./readiness-reason-picker";
/** A Spare SO still Date awaited past 24 hours of its SO date: the row in rose (and its fixed SO No. cell). */
const DATE_AWAITED_LATE_ROW =
  "bg-rose-50 hover:bg-rose-100/70 dark:bg-rose-500/10 dark:hover:bg-rose-500/15 [--row-tint:var(--color-rose-50)] dark:[--row-tint:color-mix(in_oklab,var(--color-rose-500)_10%,transparent)]";
import {
  SPARE_READINESS_DAYS,
  dateAwaitedDaysLate,
  readinessDaysOver,
  readinessDelayLabel,
  readinessRuleApplies,
} from "@/lib/spare-planning-rules";

// Only the QC workspace passes this today; kept generic (a list, so more than
// one document set can be attached) in case another department needs file
// attachments later.
type DocumentsConfig = {
  table: QcDocTable;
  label: string;
  canEdit: boolean;
  counts: Record<string, number>;
};

type Row = Record<string, unknown>;
/** Accounts: the SO No. column's set width, and so where the fixed client column starts. */
const ACCT_SO_W = "w-44 min-w-44 max-w-44";
const ACCT_SO_LEFT = "11rem";
/** Accounts: the SO Date pinned after the SO No., the client after it. */
const ACCT_DATE_W = "w-[8.5rem] min-w-[8.5rem] max-w-[8.5rem]";
const ACCT_CLIENT_LEFT = "19.5rem";

/** Planning's Lot columns: one per readiness lot a Spare can have. */
const LOT_COLUMNS = Array.from({ length: READY_LOT_LIMIT }, (_, i) => i + 1);

/** A column's heading: a date sorts the queue by it (an EC's, by the SO's earliest). */
function fieldHead(f: OrderField) {
  return f.type === "date" && SORTABLE_DATE_COLUMNS.has(f.column) ? <SortHeader label={f.label} sortKey={f.column} /> : f.label;
}

function toInput(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function formatValue(field: OrderField, value: unknown): string {
  const s = toInput(value);
  if (s === "") return "—";
  if (field.type === "date") {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
  }
  if (field.type === "select") {
    const v = canonicalSelectValue(field, s);
    return field.options?.find((o) => o.value === v)?.label ?? v;
  }
  return s;
}

const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Amounts shown with their currency: the order value in its own, the rest (with GST) in INR. */
const MONEY_COLUMNS = ["order_value", "order_value_gst", "amount_received", "balance_of_payment"];

/**
 * A context value as shown: the order value with its currency (INR / USD),
 * the value with GST, what came in and the balance — always in INR — likewise;
 * anything else as it is.
 */
function contextValue(field: OrderField, row: Row, value: unknown = row[field.column]): string {
  if (!MONEY_COLUMNS.includes(field.column)) return formatValue(field, value);
  const n = Number(toInput(value));
  if (toInput(value) === "" || !Number.isFinite(n)) return "—";
  const currency = field.column === "order_value" ? toInput(row.order_currency) || "INR" : "INR";
  return `${money.format(n)} ${currency}`;
}

// Build the search matcher + placeholder from what each department actually
// shows: Billing/Accounts (SO-scope) search by SO + Client Name; the per-EC
// departments search by SO + EC + item type (Client Name is hidden for them).
function searchConfigFor(table: OrderTable): {
  match: (o: Row) => string;
  placeholder: string;
} {
  const scope = SECTION_BY_TABLE.get(table)?.scope;
  const showEcNo = scope !== "so";
  const showParty = table === "order_billing" || table === "order_accounts";

  const cols: string[] = ["sl_no", "so_no"];
  const words: string[] = ["SO"];
  if (showEcNo) {
    cols.push("ec_no", "item_type");
    words.push("EC", "item");
  }
  if (showParty) {
    cols.push("client_name");
    words.push("client");
  }
  return {
    match: (o) => cols.map((k) => (o[k] == null ? "" : String(o[k]))).join(" "),
    placeholder: `Search ${words.join(", ")}…`,
  };
}

/** "SO26/1/1455 · EC-1 · Rev. 2" — the heading of a revision's documents. */
function revisionDocsLabel(ec: Row, rev: Row): string {
  const no = toInput(rev.revision_no).trim();
  return [toInput(ec.so_no), toInput(ec.ec_no), no ? `Rev. ${no}` : "First issue"]
    .filter(Boolean)
    .join(" · ");
}

// A dependsOn'd field (e.g. a billing document field gated on the order's
// bill_type) only applies to a row whose data satisfies the condition.
/**
 * Where an EC's attachment clip sits beside its EC No. (the latest link):
 * the departments that work from it, as on the Pump tables.
 */
const EC_CLIP_TABLES = new Set<OrderTable>(["order_planning", "order_assembly_dispatch", "order_purchase", "order_qc", "order_drawing"]);

function fieldApplies(field: OrderField, row: Row): boolean {
  return dependsOnSatisfied(field, (col) => toInput(row[col]));
}

export function DepartmentWorkspace({
  table,
  fields,
  queue,
  readonlyFields = [],
  canEdit = true,
  canEditCentral = true,
  documents = [],
  openOrderId,
  openThreadId,
  focusOrderId,
  role,
  unreadThreads = {},
  completions = [],
  drawingDocCounts,
  filterOptions,
  ecKind,
  stage,
  kpis = [],
  embedded = false,
  pumpSummaries,
  split: splitView = false,
}: {
  /** Split view (the profile menu's): the SO list on the left, the SO picked upright on the right. */
  split?: boolean;
  /** Planning's Pump view: each SO's Assembly & Packing, packing slips and dispatch. */
  pumpSummaries?: Record<string, PumpSummary>;
  /** The summary cards under the filter bar. */
  kpis?: KpiCard[];
  table: OrderTable;
  fields: OrderField[];
  // One server-fetched page of the queue: search and paging ran in SQL, and
  // paging is on SOs so an SO's ECs never straddle two pages.
  queue: PageResult<Row>;
  readonlyFields?: OrderField[];
  canEdit?: boolean;
  // Whether the current user may edit `centralOnly` fields (Central Visibility).
  canEditCentral?: boolean;
  // QC document attachments — omitted everywhere except the QC workspace.
  documents?: DocumentsConfig[];
  // Deep-link from a notification: open this order's edit modal on load.
  openOrderId?: string;
  // Deep-link from the discussion icon: open this SO's thread on load.
  openThreadId?: string;
  // The SO that `openOrderId` / `openThreadId` belongs to. The server already
  // paged onto it; this is what we scroll to and highlight.
  focusOrderId?: string;
  // The viewer's role — decides which discussion lane they get.
  role: string;
  // Unread discussion messages keyed by order id, for the row badge.
  unreadThreads?: Record<string, number>;
  // This department's sign-offs across the SOs on this page.
  completions?: DeptCompletion[];
  // Drawing documents shared with this department, per EC id. Set only for
  // the departments documents can be assigned to (Planning).
  drawingDocCounts?: Record<string, number>;
  // Facet values for the filter bar. Omitted, the queue keeps its plain
  // search box.
  filterOptions?: OrderListOptions;
  /** Planning: Spare (the SO view) or Pump (one row per pump EC). */
  ecKind?: "spare" | "pump";
  /** Assembly or Packing (once one page, Assembly & Packing): which half of the pump table, filters and cards. */
  stage?: "assembly" | "packing";
  /** Inside a pop-up (the Orders list's): one SO's rows — no filter bar, cards or paging. */
  embedded?: boolean;
}) {
  const [editRow, setEditRow] = useState<Row | null>(null);
  // Planning, Spare: the EC whose shortage is open to mark.
  const [shortRow, setShortRow] = useState<Row | null>(null);
  const spareShortage = table === "order_planning" && ecKind !== "pump";
  // Planning / Assembly & Packing edit a whole SO at once: one form for all
  // its ECs.
  const [editSo, setEditSo] = useState<{ orderId: string; head: Row; count: number; fields?: OrderField[]; spareLike?: boolean; ecs?: Row[] } | null>(null);
  // Planning's Pump view: an EC's own fields only (Ready Qty, status).
  const [editEcFields, setEditEcFields] = useState<OrderField[] | null>(null);
  // Accounts: a click on an SO's row opens its Order details.
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const [docsPanel, setDocsPanel] = useState<{ row: Row; config: DocumentsConfig } | null>(
    null
  );
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const orders = queue.rows;
  const { get: getParam, getList, setParams } = useUrlTable();
  // Assembly & Packing's Pump view: its own SO assembly status filter.
  const assemblyPump = ecKind === "pump" && table === "order_assembly_dispatch";
  // Planning's and Assembly & Packing's Pump views filter by base plate and wooden box.
  const alignmentFilters = ecKind === "pump" && (table === "order_assembly_dispatch" || table === "order_planning");
  const planningPump = ecKind === "pump" && table === "order_planning";
  const [threadFor, setThreadFor] = useState<{
    orderId: string;
    soLabel: string;
  } | null>(null);

  // Deep link from the discussion icon: open that SO's thread on arrival.
  useEffect(() => {
    if (!openThreadId) return;
    const row = orders.find((r) => String(r.order_id ?? r.id) === openThreadId);
    if (!row) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, on arriving from a deep link
    setThreadFor({
      orderId: openThreadId,
      soLabel: String(row.so_no ?? row.sl_no ?? ""),
    });
  }, [openThreadId, orders]);


  const { placeholder: searchPlaceholder } = searchConfigFor(table);

  // A section that is only a child list (Drawing → revisions) has nothing for
  // the edit modal to show, so a notification lands on the EC itself — its SO
  // expanded, the EC scrolled to and ringed — where the revisions are.
  const hasEditForm = fields.length > 0 || documents.length > 0;

  useEffect(() => {
    if (!openOrderId) return;
    const row = orders.find((o) => String(o.id) === openOrderId);
    if (!row) return;
    // Expand that row's SO so the queue reveals it (and, with an edit form,
    // shows it once the modal is closed).
    const soKey = String(row.so_no ?? row.sl_no ?? "");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, on arriving from a deep link
    if (soKey) setExpanded((prev) => new Set(prev).add(soKey));
    if (canEdit && hasEditForm) setEditRow(row);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOrderId]);

  // Reveal the deep-linked SO's ECs, then scroll to the exact row.
  useEffect(() => {
    if (!focusOrderId) return;
    const row = orders.find((o) => String(o.order_id ?? o.id) === focusOrderId);
    const soKey = row ? String(row.so_no ?? row.sl_no ?? "") : "";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, on arriving from a deep link
    if (soKey) setExpanded((prev) => new Set(prev).add(soKey));
  }, [focusOrderId, orders]);

  const focusClass = useFocusRow([openOrderId, focusOrderId], orders.length > 0);
  useConsumeFocusParam(queue.page, ecKind ? { type: ecKind } : undefined);

  function toggleSo(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }


  // Read-only context splits by scope: SO-level values (from `orders`)
  // belong on the SO header row, while anything read from an item-keyed
  // table — Planning's Assembly Date, say — differs per EC and has to sit
  // in the EC subtable, or the SO row would show the first EC's value as
  // if it applied to all of them.
  // Which department this workspace signs off, and at which level — derived
  // from the section rather than passed in, since the workspace already knows.
  const dept = deptForTable(table);
  const completePerEc = dept ? isPerEcDept(dept) : false;
  function completeCell(scopeId: string, label: string) {
    if (!dept) return null;
    return (
      <DeptCompleteCheck
        scopeId={scopeId}
        dept={dept}
        label={label}
        completion={completionFor(completions, dept, scopeId, completePerEc)}
        canEdit={canEdit}
      />
    );
  }

  // LD and LD Date in one column.
  const soContext = withLdCombined(readonlyFields.filter((f) => !f.from || f.from === "orders"));

  // A department works to its target dates but cannot set them, so the value
  // carries the history behind it — a date that has moved twice reads very
  // differently from one that never has.
  function contextCell(f: OrderField, row: Row) {
    // The To Be Dispatch Date, lot by lot (Central Visibility's, on the Dispatch Plan).
    if (f.column === "final_dispatch_target_date") return <LotTbdCell lots={row.lot_tbd} />;
    // LD with its date under it.
    if (f.column === "ld") {
      const date = toInput(row.ld_date) ? contextValue(LD_DATE_FIELD, row) : null;
      return (
        <>
          {contextValue(f, row)}
          {date && <span className="block text-[11px]">{date}</span>}
        </>
      );
    }
    // A Retrofit Spare says so under its Order Type.
    if (f.column === "order_type") {
      return (
        <>
          {contextValue(f, row)}
          <RetrofitLine row={row} />
        </>
      );
    }
    const value = contextValue(f, row);
    const target = targetForColumn(f.column);
    const orderId = toInput(row.order_id ?? row.id);
    if (!target || !orderId) return value;
    return (
      <TargetHistoryCell orderId={orderId} target={target} value={value} />
    );
  }
  const ecContext = readonlyFields.filter((f) => f.from && f.from !== "orders");

  // Party is customer-identifying info; only Billing & Operations and
  // Accounts need it for their day-to-day work.
  const showParty = table === "order_billing" || table === "order_accounts";
  // Accounts: the client sits beside the SO No., the two fixed together while
  // the table scrolls sideways (the SO No. a set width, the client after it).
  const acctPinned = table === "order_accounts";
  // Accounts: Sales Order Date under SO No. (no column of its own), and an Order Status column.
  // The SO Date is its own column, right after the SO No. (taken out of the
  // context columns to sit there); Accounts' Client Code sits under the name.
  const soDateField = soContext.find((f) => f.column === "so_date");
  const soCols = soContext.filter((f) => f.column !== "so_date" && !(acctPinned && f.column === "client_code"));
  // Planning and Assembly have the To Be Dispatch Date among their fields (shown lot by lot); the rest get the column.
  const tbdInContext = soContext.some((f) => f.column === "final_dispatch_target_date");

  // SO-scope sections (Billing/Accounts) have no per-EC breakdown, so EC No.
  // would always be blank — hide the column entirely.
  const scope = SECTION_BY_TABLE.get(table)?.scope;
  const showEcNo = scope !== "so";
  // The EC's latest attachment, beside its EC No. (Pump or Spare).
  const ecClip = (ec: Row) => (EC_CLIP_TABLES.has(table) ? <EcLink href={ec.ec_link} at={ec.ec_link_at} links={ec.ec_links} latest /> : null);
  // Item-scope departments (Drawing/Purchase/QC/Planning/Dispatch) group by SO
  // with a chevron toggle to reveal each SO's ECs. SO-scope pages stay flat.
  const groupBySo = scope === "item";

  // Cascade: only show a conditional field's column when at least one order in
  // the queue actually matches its condition (e.g. Tax columns appear only if
  // some SO's bill_type is Tax).
  const visibleFields = fields.filter(
    (f) => !f.listHidden && (!f.dependsOn || orders.some((o) => fieldApplies(f, o)))
  );
  // A section can be purely a child list (Drawing → revisions). Then the flat
  // per-EC table and its Edit button carry nothing, so we skip them entirely.
  const hasFlatColumns = visibleFields.length > 0 || documents.length > 0;
  // Inside one SO, only the columns that apply to its own ECs — a Spare SO
  // shows no pump-only or pump-and-planning columns.
  // SO-level editing and summary: Planning and Assembly & Packing.
  const soEdit = groupBySo && (table === "order_planning" || table === "order_assembly_dispatch");
  const isSpareRow = (ec: Row) => toInput(ec.item_type).trim().toLowerCase() === "spare";
  const shortDate = (v: unknown) => {
    const s = toInput(v).slice(0, 10);
    if (!s) return "";
    const d = new Date(s);
    return Number.isNaN(d.getTime())
      ? s
      : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  };
  /** One EC's status and date as its department reads it. */
  const ecStatusDate = (ec: Row, dept: string = table): { status: string; date: string } => {
    if (dept === "order_planning") {
      return {
        status:
          toInput(ec.actual_spare_status) ||
          toInput(ec.actual_pump_status) ||
          toInput(ec.planning_status) ||
          (isSpareRow(ec) ? "Date awaited" : "Pending"),
        date:
          shortDate(ec.planning_readiness_date) +
          (toInput(ec.readiness_date_status) && toInput(ec.planning_readiness_date)
            ? ` (${toInput(ec.readiness_date_status)})`
            : ""),
      };
    }
    const lots = packingLotsFromRows(ec.ready_lots);
    const last = lots[lots.length - 1];
    if (last) {
      return last.packed_date
        ? { status: PACKED_FOR[last.status] ?? "Packed", date: `Packed ${shortDate(last.packed_date)}` }
        : {
            // Ready, not packed yet: Pending, and when Assembly & Packing plans to pack it
            // (else the day it was made ready).
            status: PACKING_IN_PROGRESS,
            date: last.packing_plan_date
              ? [`Packing ${shortDate(last.packing_plan_date)}`, last.packing_shift].filter(Boolean).join(" · ")
              : last.ready_date
                ? `Ready ${shortDate(last.ready_date)}`
                : "",
          };
    }
    return toInput(ec.actual_packing_date)
      ? { status: "Fully packed", date: `Packed ${shortDate(ec.actual_packing_date)}` }
      : { status: isSpareRow(ec) ? "—" : "Pending", date: "" };
  };
  /** Planning has sent the SO on to Assembly & Packing: an EC ready (a lot past In plan) or packed. */
  const sentToAssembly = (ecs: Row[]) =>
    ecs.some(
      (ec) =>
        packingLotsFromRows(ec.ready_lots).some((l) => !lotNotReady(l.status)) ||
        /^(Partial ready|Fully ready)$/.test(toInput(ec.actual_spare_status) || toInput(ec.actual_pump_status)) ||
        !!toInput(ec.actual_packing_date)
    );
  /** The SO has reached Dispatch: a numbered packing slip filed (what puts it on Dispatch's queue). */
  const sentToDispatch = (head: Row) => Array.isArray(head.so_slips) && head.so_slips.length > 0;
  // Planning and Assembly & Packing edit the SO as one; an EC has its own Edit
  // only where that can't be done — an SO mixing Pump and Spare ECs.
  const ecEditFor = (ecs: Row[]) => !soEdit || new Set(ecs.map(isSpareRow)).size > 1;
  /** The date column's name: what the date is. */
  const soDateLabel = table === "order_planning" ? "Readiness Date" : "Ready / Packed On";
  /**
   * How many days an SO is late against Planning's readiness date: from the
   * earliest one among its ECs not done yet — for Planning, not ready (a Spare
   * Fully ready, a Pump Assembled or Packed); for Assembly & Packing, not
   * packed. The rule each Overdue filter uses. 0 when on time.
   */
  const readinessOverdueDays = (ecs: Row[]) => {
    const ready = (ec: Row) =>
      ["fully ready", "assembled", "packed"].includes(
        (toInput(ec.actual_spare_status) || toInput(ec.actual_pump_status)).trim().toLowerCase()
      );
    // What Assembly & Packing owes on an EC (lib/dept-view assemblyDueSql): its
    // unpacked lots' ready dates, or the readiness date until it is packed.
    const owed = (ec: Row): string[] => {
      const lots = Array.isArray(ec.ready_lots) ? (ec.ready_lots as Row[]) : [];
      if (lots.length) {
        // Assembly & Packing's own packing date — overdue only against it.
        return lots
          .filter((l) => !toInput(l.packed_date))
          .map((l) => toInput(l.packing_plan_date).slice(0, 10));
      }
      return toInput(ec.actual_packing_date) ? [] : [toInput(ec.planning_readiness_date).slice(0, 10)];
    };
    // Planning: owed while the latest lot is In plan — a Partial ready lot meets its own date; on Hold none is owed.
    const met = (ec: Row) =>
      ready(ec) || ["partial ready", "hold"].includes((toInput(ec.actual_spare_status) || toInput(ec.actual_pump_status)).trim().toLowerCase());
    const dates = (
      table === "order_assembly_dispatch"
        ? ecs.flatMap(owed)
        : ecs.filter((ec) => !met(ec)).map((ec) => toInput(ec.planning_readiness_date).slice(0, 10))
    )
      .filter(Boolean)
      .sort();
    if (dates.length === 0) return 0;
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const days = Math.round(
      (new Date(`${today}T00:00:00Z`).getTime() - new Date(`${dates[0]}T00:00:00Z`).getTime()) / 86_400_000
    );
    return days > 0 ? days : 0;
  };
  /** The SO's: its ECs' status and date when they agree, "Mixed" when not. */
  const soSummary = (ecs: Row[], dept: string = table) => {
    const each = ecs.map((ec) => ecStatusDate(ec, dept));
    const one = (k: "status" | "date") => {
      const set = new Set(each.map((e) => e[k]));
      return set.size === 1 ? [...set][0] || "—" : "Mixed";
    };
    return { status: one("status"), date: one("date") };
  };
  /** A Spare SO still Date awaited past the 24 hours after its SO date: how many days late (0: not). */
  const spareDateAwaitedLate = (g: { head: Row; ecs: Row[] }) =>
    table !== "order_planning"
      ? 0
      : Math.max(0, ...g.ecs.filter(isSpareRow).map((ec) => dateAwaitedDaysLate(g.head.so_handover_date, ecStatusDate(ec).status)));
  /** A Spare SO's readiness date past 5 days of its SO date: how far past, and the reason given. */
  const spareOverFive = (g: { head: Row; ecs: Row[] }) => {
    if (table !== "order_planning") return null;
    // Still to be made ready, or Fully ready with a reason given.
    const over = g.ecs
      .filter(isSpareRow)
      .map((ec) => ({ ec, days: readinessDaysOver(g.head.so_handover_date, ec.planning_readiness_date), open: readinessRuleApplies(ecStatusDate(ec).status) }))
      .filter((x) => x.days > 0 && (x.open || toInput(x.ec.readiness_delay_reason).trim()));
    if (over.length === 0) return null;
    const reasons = [...new Set(over.map((x) => readinessDelayLabel(x.ec.readiness_delay_reason, x.ec.readiness_delay_other)).filter(Boolean))];
    const given = over.find((x) => toInput(x.ec.readiness_delay_reason).trim())?.ec;
    return {
      days: Math.max(...over.map((x) => x.days)),
      reason: reasons.join(", "),
      missing: over.some((x) => x.open && !toInput(x.ec.readiness_delay_reason).trim()),
      // Planning can still give or change it while an EC is to be made ready.
      editable: over.some((x) => x.open),
      raw: toInput(given?.readiness_delay_reason),
      other: toInput(given?.readiness_delay_other),
    };
  };
  /** Planning's row colour: a Spare SO still waiting on its date past 24 hours. */
  const planningRowTone = (g: { head: Row; ecs: Row[] }) => (spareDateAwaitedLate(g) > 0 ? DATE_AWAITED_LATE_ROW : null);
  /** The SO's readiness (Planning) or ready / packed date (Assembly), with how late it is. */
  const readinessCell = (g: { head: Row; ecs: Row[] }) => {
    const sum = soSummary(g.ecs);
    const five = spareOverFive(g);
    const awaitedLate = spareDateAwaitedLate(g);
    return (
      <>
        {/* How the lots moved, on Planning's page and Assembly's (lib/roles seesReadinessHistory). */}
        {/* A Fully ready SO has no date left to show, but its
            history still says when it moved. */}
        {(table === "order_planning" || table === "order_assembly_dispatch") &&
        seesReadinessHistory(role) &&
        (sum.date !== "—" || sum.status === "Fully ready") ? (
          <ReadyLotHistoryButton
            orderId={String(g.head.order_id)}
            label={sum.date === "—" ? "History" : sum.date}
            soLabel={toInput(g.head.so_no) || String(g.head.sl_no ?? "")}
          />
        ) : (
          sum.date
        )}
        {(table === "order_planning" || table === "order_assembly_dispatch") && (() => {
          const late = readinessOverdueDays(g.ecs);
          return late > 0 ? (
            <div className="mt-0.5 text-[11px] font-medium text-rose-600">
              Overdue by {late} day{late === 1 ? "" : "s"}
            </div>
          ) : null;
        })()}
        {/* No readiness date within 24 hours of the SO Sent to PPC Date. */}
        {awaitedLate > 0 && (
          <div className="mt-0.5 text-[11px] font-semibold text-rose-700">
            No date in 24h · {awaitedLate} day{awaitedLate === 1 ? "" : "s"} late
          </div>
        )}
        {/* A Spare's date past 5 days of the SO Sent to PPC Date: flagged, with Planning's reason. */}
        {five && (
          <div className="mt-1 flex max-w-[16rem] flex-col items-start gap-0.5 whitespace-normal">
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 ring-1 ring-inset ring-amber-300">
              Over {SPARE_READINESS_DAYS} days · +{five.days}
            </span>
            {/* Picked right here: no need to open the SO's edit form. */}
            <ReadinessReasonPicker
              orderId={String(g.head.order_id)}
              soLabel={toInput(g.head.so_no) || `#${String(g.head.sl_no ?? "")}`}
              label={five.reason}
              reason={five.raw}
              other={five.other}
              missing={five.missing}
              canEdit={canEdit && five.editable}
            />
          </div>
        )}
      </>
    );
  };
  /**
   * The SO's packing plan for its Spare lots: the earliest packing date among
   * lots not packed yet (with that lot's shift and PDI); once everything is
   * packed, the last lot's. How often any lot's packing date moved, summed.
   */
  const packingPlanOf = (ecs: Row[]) => {
    const lots = ecs.flatMap((ec) => packingLotsFromRows(ec.ready_lots));
    const moves = lots.reduce((n, l) => n + (l.plan_moves ?? 0), 0);
    const open = lots.filter((l) => !l.packed_date && l.packing_plan_date).sort((a, b) => a.packing_plan_date.localeCompare(b.packing_plan_date));
    const pick = open[0] ?? [...lots].reverse().find((l) => l.packing_plan_date) ?? null;
    return {
      spare: lots.length > 0,
      date: pick?.packing_plan_date ?? "",
      shift: pick?.packing_shift ?? "",
      pdi: pick?.pdi ?? "",
      moves,
    };
  };
  const ecContextFor = (ecs: Row[]) =>
    ecContext.filter((f) => !f.dependsOn || ecs.some((ec) => fieldApplies(f, ec)));
  // Assembly & Packing: a Spare's readiness lots, and how far packing has got.
  const showLots = (ecs: Row[]) =>
    table === "order_assembly_dispatch" &&
    ecs.some((ec) => Array.isArray(ec.ready_lots) && (ec.ready_lots as unknown[]).length > 0);
  /**
   * Lot n across the SO's ECs, for Planning's Lot columns: its status and
   * ready date, and whether it is packed. ECs that differ say so.
   */
  const lotCell = (ecs: Row[], n: number, slips?: Row[]) => {
    const lots = ecs.map((ec) => packingLotsFromRows(ec.ready_lots)[n - 1]).filter(Boolean);
    if (lots.length === 0) return <span className="text-muted">—</span>;
    const key = (l: (typeof lots)[number]) => `${l.status}|${l.ready_date}|${l.packed_date}`;
    if (new Set(lots.map(key)).size > 1) {
      const packed = lots.filter((l) => l.packed_date).length;
      return (
        <span className="text-foreground" title={lots.map((l) => `${l.status} ${shortDate(l.ready_date)}`).join(", ")}>
          {lots.length} ECs differ
          <span className="block text-[11px] text-muted">
            {packed}/{lots.length} packed
          </span>
        </span>
      );
    }
    const l = lots[0];
    // Assembly & Packing (given the slips) also sees its plan, and a packed lot no slip carries.
    const plan = slips && !l.packed_date
      ? [l.packing_plan_date ? `Pack ${shortDate(l.packing_plan_date)}` : "", l.packing_shift, l.pdi ? `PDI ${l.pdi}` : ""].filter(Boolean).join(" · ")
      : "";
    const noSlip = !!slips && !!l.packed_date && !lotOnSlip(n, slips);
    // Assembly & Packing: Packing's 24-hour TAT, ready + 1 working day to packed.
    const tat = (() => {
      if (!slips || lotNotReady(l.status)) return null;
      const t = packingTat(l.ready_date, l.packed_date, new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
      if (!t) return null;
      if (!t.packed) {
        // An SO on a hold: its clock is not chased.
        const held = ["clearance_status", "accounts_hold_status", "status_override"].some((k) => String(ecs[0]?.[k] ?? "") === "Hold");
        if (held) return null;
        return t.late
          ? { tone: "text-rose-700", text: `Past 24h by ${t.late}d, not packed` }
          : { tone: "text-amber-700", text: `Pack by ${shortDate(t.due)}` };
      }
      if (t.late <= 0) return { tone: "text-emerald-700", text: "Packed within 24h" };
      const why = l.packing_tat_reason
        ? l.packing_tat_reason === PACKING_TAT_OTHERS && l.packing_tat_remarks ? `Others — ${l.packing_tat_remarks}` : l.packing_tat_reason
        : l.packed_date >= PACKING_TAT_REASON_FROM ? "Reason pending" : "";
      return { tone: "text-rose-700", text: `Packed late by ${t.late}d${why ? ` · ${why}` : ""}` };
    })();
    return (
      <span>
        <span className={`font-medium ${l.status === "Fully ready" ? "text-emerald-700" : "text-foreground"}`}>{l.status || "—"}</span>
        {/* The lot's date (its status above says whether ready or planned). */}
        <span className="block text-[11px] text-muted">{shortDate(l.ready_date) || "—"}</span>
        {plan && <span className="block text-[11px] text-foreground">{plan}</span>}
        {/* Packing only once there is something ready to pack. */}
        {(l.packed_date || !lotNotReady(l.status)) && (
          <span className={`block text-[11px] font-medium ${l.packed_date ? "text-emerald-700" : "text-amber-700"}`}>
            {l.packed_date ? `Packed ${shortDate(l.packed_date)}` : PACKING_IN_PROGRESS}
          </span>
        )}
        {tat && <span className={`block max-w-[12rem] whitespace-normal text-[11px] ${tat.tone}`} title="Packing TAT: packed within 24 hours of ready (Sunday not counted)">{tat.text}</span>}
        {noSlip && <span className="mt-0.5 block w-fit rounded bg-rose-50 px-1 text-[10.5px] font-semibold text-rose-700">No slip</span>}
        {lots.some((x) => x.recheck_note) && (
          <span className="mt-0.5 block w-fit rounded bg-amber-100 px-1 text-[10.5px] font-semibold text-amber-800" title={lots.map((x) => x.recheck_note).filter(Boolean).join("; ")}>
            Re-check: Planning changed it
          </span>
        )}
      </span>
    );
  };
  /** The SO's lot numbers for its packing slips: how many lots at most, and which have something packed. */
  const slipLotsOf = (ecs: Row[]) => {
    const per = ecs.map((ec) => packingLotsFromRows(ec.ready_lots));
    const lotCount = Math.max(0, ...per.map((l) => l.length));
    const packedLots = [...new Set(per.flatMap((l) => l.flatMap((x, i) => (x.packed_date ? [i + 1] : []))))].sort((a, b) => a - b);
    return { lotCount, packedLots };
  };
  const lotsCell = (ec: Row, slips: Row[] = []) => {
    const lots = packingLotsFromRows(ec.ready_lots);
    if (lots.length === 0) return "—";
    const d = (v: string) =>
      v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "";
    return (
      <div className="space-y-0.5">
        {lots.map((l, i) => (
          <div key={l.id || i} className="whitespace-nowrap text-xs">
            <span className="font-semibold text-muted-foreground">Lot {i + 1}</span> · {l.status}{" "}
            {d(l.ready_date)} →{" "}
            {l.packed_date ? (
              <span className="font-medium text-foreground">
                {PACKED_FOR[l.status] ?? "Packed"} {d(l.packed_date)}
                {/* Packed but on no packing slip yet: Dispatch has nothing to send. */}
                {!lotOnSlip(i + 1, slips) && (
                  <span className="ml-1 rounded bg-rose-50 px-1 font-semibold text-rose-700">· no slip</span>
                )}
              </span>
            ) : (
              <span className="text-amber-700">
                {PACKING_IN_PROGRESS}
                {l.packing_plan_date && (
                  <>
                    {" "}· packing {d(l.packing_plan_date)}
                    {l.packing_shift ? ` ${l.packing_shift}` : ""}
                    {l.pdi ? ` · PDI ${l.pdi}` : ""}
                    {(l.plan_moves ?? 0) > 0 ? ` · moved ${l.plan_moves}×` : ""}
                  </>
                )}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  };
  const fieldsFor = (ecs: Row[]) =>
    visibleFields.filter((f) => !f.dependsOn || ecs.some((ec) => fieldApplies(f, ec)));

  // Item-scope layout: one row per SO (with the SO's readonly context) + a
  // nested EC subtable for that SO's department fields.
  //
  // The server pages on SOs, so every EC of every SO on this page is
  // already here — grouping is just a reshape, never a re-paginate.
  type SoGroup = { key: string; head: Row; ecs: Row[] };
  const soGroups: SoGroup[] = groupBySo
    ? Array.from(
        orders.reduce((map, r) => {
          const key = String(r.so_no ?? r.sl_no ?? "");
          const g = map.get(key);
          if (g) g.ecs.push(r);
          else map.set(key, { key, head: r, ecs: [r] });
          return map;
        }, new Map<string, SoGroup>())
      ).map(([, g]) => g)
    : [];
  // SO-scope path maps these directly; item-scope iterates soGroups.
  const pageRows = orders;

  // Per-EC child list carried by this section (packing slips), plus its gate
  // against the SO and the label/kind it files rows under.
  const section = SECTION_BY_TABLE.get(table);
  const childTable = section?.childTable;
  const childKind = section?.childKind;
  const childTitle =
    childTable === "order_drawing_revisions"
      ? "Drawing Revisions"
      : childTable === "order_boi_items"
        ? "Bought-out items"
        : childKind === "tentative"
          ? "Tentative packing Details"
          : "Actual packing Details";
  // The gate is a property of each SO (e.g. its Market Type), so it's
  // evaluated against that SO's own row, not the queue as a whole.
  function childGateOkFor(head: Row): boolean {
    const gate = section?.childGate;
    if (!gate) return true;
    return "present" in gate
      ? toInput(head[gate.column]).trim() !== ""
      : toInput(head[gate.column]) === gate.value;
  }
  // The queue query ships each EC's slips inline as `child_rows`.
  function childRowsFor(ec: Row): Row[] {
    return (ec.child_rows ?? []) as Row[];
  }

  // Opens this SO's discussion. Department users see only their own lane;
  // Central sees every department's.
  function ChatButton({ orderId, soLabel }: { orderId: string; soLabel: string }) {
    const unread = unreadThreads[orderId] ?? 0;
    return (
      <button
        type="button"
        onClick={() => setThreadFor({ orderId, soLabel })}
        aria-label={`Discussion for SO ${soLabel}`}
        title="Chat"
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-input-border text-foreground transition-colors hover:bg-background"
      >
        <MessageSquare className="h-3.5 w-3.5" />
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
            {unread}
          </span>
        )}
      </button>
    );
  }

  // An empty table means one of two very different things — say which, so a
  // search that matched nothing isn't read as an empty queue.
  const emptyMessage = getParam("q")
    ? "No orders match your search."
    : "No orders yet.";

  // The columns, listed once: the table draws them across, the split view's
  // panel stands the same ones upright. Each carries its cells' classes in full.
  type Col<R> = SplitCol<R> & { thStyle?: CSSProperties; tdStyle?: CSSProperties };
  const headOf = <R,>(c: Col<R>) => ("head" in c ? c.head : c.label);
  const soLabelOf = (r: Row) => toInput(r.so_no) || String(r.sl_no ?? "");
  const chatOf = (order: Row) => <ChatButton orderId={String(order.order_id ?? order.id)} soLabel={soLabelOf(order)} />;
  const docButton = (row: Row, doc: DocumentsConfig, size: string) => (
    <button
      type="button"
      onClick={() => setDocsPanel({ row, config: doc })}
      className={`inline-flex ${size} items-center gap-1.5 rounded-lg border border-input-border text-xs font-medium text-foreground transition-colors hover:bg-background`}
    >
      <Paperclip className="h-3.5 w-3.5" />
      {doc.counts[String(row.id)] ?? 0} file
      {(doc.counts[String(row.id)] ?? 0) === 1 ? "" : "s"}
    </button>
  );

  // SO-scope (Accounts): one row per SO.
  const flatChat: Col<Row> = { key: "chat", label: "Chat", thClass: "px-4 py-3", tdClass: "px-4 py-3", cell: chatOf };
  const flatCols: Col<Row>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, thClass: "px-4 py-3", tdClass: "px-4 py-3 font-medium tabular-nums", cell: (order) => String(order.sl_no ?? "—"), list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: `sticky-so px-4 py-3 ${acctPinned ? ACCT_SO_W : ""}`,
      thStyle: acctPinned ? { boxShadow: "none" } : undefined,
      tdClass: `sticky-so px-4 py-3 ${acctPinned ? ACCT_SO_W : "whitespace-nowrap"}`,
      tdStyle: acctPinned ? { boxShadow: "none" } : undefined,
      cell: (order) => (
        <>
          {toInput(order.so_no) || "—"}
          <VersionTag order={order} />
          <HoldBadge order={order} />
          {/* Accounts can hold the SO for a payment reason. */}
          {/* Accounts: an SO it has cleared says so, here only. */}
          {table === "order_accounts" && <AccountsClearBadge order={order} />}
          {table === "order_accounts" && canEdit && <AccountsHoldButton order={order} />}
        </>
      ),
      list: true,
    },
    // Right after the SO No. (Accounts: pinned with it and the client).
    ...(soDateField
      ? [
          {
            key: "so:so_date",
            label: "SO Date",
            head: <SortHeader label="SO Date" sortKey="so_date" />,
            thClass: `px-3 py-3 whitespace-nowrap text-muted-foreground ${acctPinned ? `sticky-so ${ACCT_DATE_W}` : ""}`,
            thStyle: acctPinned ? { left: ACCT_SO_LEFT, boxShadow: "none" } : undefined,
            tdClass: `px-3 py-3 whitespace-nowrap text-muted ${acctPinned ? `sticky-so ${ACCT_DATE_W}` : ""}`,
            tdStyle: acctPinned ? { left: ACCT_SO_LEFT, boxShadow: "none" } : undefined,
            cell: (order: Row) => contextValue(soDateField, order),
          },
        ]
      : []),
    ...(!acctPinned ? [flatChat] : []),
    // Central Visibility's date for it to go out (Dispatch Plan), lot by lot — where the page's own fields do not have it already.
    ...(tbdInContext
      ? []
      : [
          {
            key: "tbd",
            label: "To Be Dispatch Date",
            head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
            thClass: "px-3 py-3 whitespace-nowrap",
            tdClass: "px-3 py-3 whitespace-nowrap",
            cell: (order: Row) => <LotTbdCell lots={order.lot_tbd} />,
          },
        ]),
    ...(showEcNo
      ? [{ key: "ec", label: "EC No.", thClass: "px-4 py-3", tdClass: "px-4 py-3 whitespace-nowrap", cell: (order: Row) => <>{toInput(order.ec_no) || "—"}{ecClip(order)}</> }]
      : []),
    ...(showParty
      ? [
          {
            key: "party",
            label: acctPinned ? "Client Name & Code" : "Client Name",
            thClass: acctPinned ? "sticky-so px-4 py-3" : "px-4 py-3",
            thStyle: acctPinned ? { left: soDateField && !splitView ? ACCT_CLIENT_LEFT : ACCT_SO_LEFT } : undefined,
            tdClass: acctPinned ? "sticky-so min-w-[12rem] max-w-[16rem] px-4 py-3" : "px-4 py-3",
            tdStyle: acctPinned ? { left: soDateField && !splitView ? ACCT_CLIENT_LEFT : ACCT_SO_LEFT } : undefined,
            // Accounts: the Client Code under the name, in one column.
            cell: (order: Row) => (
              <>
                {toInput(order.client_name) || "—"}
                {acctPinned && toInput(order.client_code) && (
                  <span className="block text-[11px] text-muted">{toInput(order.client_code)}</span>
                )}
              </>
            ),
            list: true,
          },
        ]
      : []),
    ...(acctPinned
      ? [
          flatChat,
          {
            // Worked out, never set: Active, Active-Hold, Canceled, Diverted or Closed.
            key: "order_status",
            label: "Order Status",
            thClass: "px-4 py-3 whitespace-nowrap",
            tdClass: "px-4 py-3 whitespace-nowrap",
            cell: (order: Row) => (
              <OrderStatusPill
                status={orderStatusOf({
                  dispatch_status: toInput(order.so_dispatch_status),
                  clearance_status: toInput(order.clearance_status),
                  om_status: toInput(order.om_status),
                  accounts_hold_status: toInput(order.accounts_hold_status),
                })}
              />
            ),
            list: true,
          },
          {
            // Where Dispatch has got to on the SO (Hold included).
            key: "dispatch_status",
            label: "Dispatch Status",
            thClass: "px-4 py-3 whitespace-nowrap",
            tdClass: "px-4 py-3 whitespace-nowrap",
            // Held, or Final lot pending, by Dispatch: why, under it.
            cell: (order: Row) => (
              <DispatchStatusWithReason
                status={order.so_dispatch_status}
                override={order.status_override}
                reason={order.status_reason}
                reached={order.in_dispatch}
              />
            ),
          },
        ]
      : []),
    ...soCols.map((f): Col<Row> => {
      const payTerms = table === "order_accounts" && f.column === "payment_terms";
      return {
        key: `so:${f.column}`,
        label: payTerms ? "Payment terms & PIs" : f.label,
        head: f.column === "so_date" ? <SortHeader label={f.label} sortKey="so_date" /> : payTerms ? "Payment terms & PIs" : fieldHead(f),
        thClass: "px-3 py-3 whitespace-nowrap text-muted-foreground",
        tdClass: f.column === "order_value_details" || payTerms ? "px-3 py-3 align-top" : "px-3 py-3 whitespace-nowrap text-muted",
        // Each payment term with its PIs is a list: the panel gives it the width.
        wide: payTerms,
        cell: (order) =>
          // The order value to its gross, as Dispatch shows it.
          f.column === "order_value_details" ? (
            <OrderValueDetails row={order} />
          ) : // An FR / Stock SO is a replacement: no payment terms, no PI (as Proforma Invoice says).
          payTerms && isChallanMode(order.bill_mode) && !((order.term_lines ?? []) as Row[]).length ? (
            <span className="whitespace-nowrap text-xs text-muted">REPLACEMENT</span>
          ) : // Accounts: each payment term with the PI raised against it.
          payTerms ? (
            <TermPis
              orderId={String(order.id)}
              soLabel={soLabelOf(order)}
              terms={(order.term_lines ?? []) as Row[]}
              pis={(order.pi_docs ?? []) as Row[]}
              canEdit={false}
              payments={{ canEdit: canEdit && !lockReason(table, order) }}
            />
          ) : (
            contextCell(f, order)
          ),
      };
    }),
    // Accounts sees Dispatch's dispatches as Dispatch has them, read-only.
    ...(acctPinned
      ? [
          {
            key: "dispatches",
            label: "Packing slips & dispatches",
            thClass: "px-3 py-3 whitespace-nowrap text-muted-foreground",
            tdClass: "px-3 py-3 align-top",
            wide: true,
            cell: (order: Row) => (
              <DispatchInline
                orderId={String(order.id)}
                slips={(order.packing_slips ?? []) as Row[]}
                invoices={(order.invoices ?? []) as Row[]}
                billType={order.dispatch_bill_type}
                canEdit={false}
              />
            ),
          } as Col<Row>,
        ]
      : []),
    ...visibleFields.map(
      (f): Col<Row> => ({
        key: `f:${f.column}`,
        label: f.label,
        head: fieldHead(f),
        thClass: "px-3 py-3 whitespace-nowrap",
        tdClass: "px-3 py-3 whitespace-nowrap",
        cell: (order) =>
          !fieldApplies(f, order) ? "—" : table === "order_accounts" ? contextValue(f, order) : formatValue(f, order[f.column]),
      })
    ),
    ...documents.map(
      (doc): Col<Row> => ({
        key: `doc:${doc.table}`,
        label: doc.label,
        thClass: "px-3 py-3 whitespace-nowrap",
        tdClass: "px-3 py-3 whitespace-nowrap",
        cell: (order) => docButton(order, doc, "h-8 px-3"),
      })
    ),
    ...(SIGN_OFF_ENABLED && dept && !completePerEc
      ? [{ key: "complete", label: "Complete", thClass: "px-3 py-3", tdClass: "px-3 py-3", cell: (order: Row) => completeCell(String(order.id), soLabelOf(order)) }]
      : []),
    // Accounts records payments in the Payment terms & PIs column: no Edit.
    ...(canEdit && !acctPinned
      ? [
          {
            key: "edit",
            label: "Edit",
            thClass: "px-4 py-3 text-right",
            tdClass: "px-4 py-3 text-right",
            cell: (order: Row) =>
              lockReason(table, order) ? (
                // Accounts on an order paid after receipt: nothing
                // to record, so no form to open.
                <span className="text-xs text-muted-foreground">—</span>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditRow(order)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </button>
              ),
          },
        ]
      : []),
  ];

  // Item-scope (Planning / Assembly & Packing Spare): one row per SO, its ECs under it.
  const readinessCol: Col<SoGroup> = {
    key: "readiness",
    label: soDateLabel,
    head: table === "order_planning" || table === "order_assembly_dispatch" ? <SortHeader label={soDateLabel} sortKey="readiness" /> : soDateLabel,
    thClass: "px-4 py-3 whitespace-nowrap",
    tdClass: "px-4 py-3 whitespace-nowrap text-muted",
    cell: readinessCell,
    list: true,
  };
  const lotCols = (slipsOf?: (g: SoGroup) => Row[]): Col<SoGroup>[] =>
    LOT_COLUMNS.map((n) => ({
      key: `lot:${n}`,
      label: `Lot ${n}`,
      thClass: "px-4 py-3 whitespace-nowrap",
      tdClass: "px-4 py-3 whitespace-nowrap text-xs",
      cell: (g: SoGroup) => lotCell(g.ecs, n, slipsOf?.(g)),
    }));
  const groupCols: Col<SoGroup>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, thClass: "px-4 py-3", tdClass: "px-4 py-3 font-medium tabular-nums", cell: (g) => String(g.head.sl_no ?? "—"), list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: "sticky-so px-4 py-3",
      tdClass: "sticky-so px-4 py-3 whitespace-nowrap",
      cell: (g) => (
        <>
          {toInput(g.head.so_no) || "—"}
          <VersionTag order={g.head} />
          <HoldBadge order={g.head} />
        </>
      ),
      list: true,
    },
    // Right after the SO No.; Planning's readiness date after it.
    ...(soDateField
      ? [
          {
            key: "so:so_date",
            label: "SO Date",
            head: <SortHeader label="SO Date" sortKey="so_date" />,
            thClass: "px-3 py-3 whitespace-nowrap text-muted-foreground",
            tdClass: "px-3 py-3 whitespace-nowrap text-muted",
            cell: (g: SoGroup) => contextCell(soDateField, g.head),
          },
          ...(table === "order_planning" && soEdit ? [readinessCol] : []),
        ]
      : []),
    // Central Visibility's date for it to go out (Dispatch Plan), lot by lot — where the page's own fields do not have it already.
    ...(tbdInContext
      ? []
      : [
          {
            key: "tbd",
            label: "To Be Dispatch Date",
            head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
            thClass: "px-3 py-3 whitespace-nowrap",
            tdClass: "px-3 py-3 whitespace-nowrap",
            cell: (g: SoGroup) => <LotTbdCell lots={g.head.lot_tbd} />,
          },
        ]),
    { key: "chat", label: "Chat", thClass: "px-4 py-3", tdClass: "px-4 py-3", cell: (g) => chatOf(g.head) },
    ...(showParty
      ? [{ key: "party", label: "Client Name", thClass: "px-4 py-3", tdClass: "px-4 py-3", cell: (g: SoGroup) => toInput(g.head.client_name) || "—" }]
      : []),
    ...soContext
      .filter((f) => f.column !== "so_date")
      .map((f): Col<SoGroup> => ({
        key: `so:${f.column}`,
        label: f.label,
        head: fieldHead(f),
        thClass: "px-3 py-3 whitespace-nowrap text-muted-foreground",
        tdClass: "px-3 py-3 whitespace-nowrap text-muted",
        cell: (g) => contextCell(f, g.head),
      })),
    // No SO Date column: Planning's readiness date still shows.
    ...(!soDateField && table === "order_planning" && soEdit ? [readinessCol] : []),
    { key: "ecs", label: "ECs", thClass: "px-4 py-3 text-center normal-case", tdClass: "px-4 py-3 text-center tabular-nums", cell: (g) => g.ecs.length, list: true },
    ...(soEdit
      ? [
          {
            key: "status",
            label: "Status",
            thClass: "px-4 py-3",
            tdClass: "px-4 py-3 whitespace-nowrap",
            cell: (g: SoGroup) => soSummary(g.ecs).status,
            list: true,
          },
          // Planning has it after SO Date.
          ...(table !== "order_planning" ? [readinessCol] : []),
          // Planning sees how far Assembly & Packing and Dispatch have got.
          ...(table === "order_planning"
            ? [
                // A Spare's readiness lots, one column each.
                ...lotCols(),
                {
                  key: "assembly",
                  // A Spare is only packed, never assembled.
                  label: ecKind === "pump" ? "Assembly & Packing" : "Packing",
                  thClass: "px-4 py-3 whitespace-nowrap",
                  tdClass: "px-4 py-3 whitespace-nowrap",
                  cell: (g: SoGroup) => {
                    const asm = soSummary(g.ecs, "order_assembly_dispatch");
                    return (
                      <>
                        {/* Not sent on to Assembly & Packing yet: "—". */}
                        {sentToAssembly(g.ecs) ? asm.status : <span className="text-muted">—</span>}
                        {asm.date !== "—" && asm.date !== "Mixed" && <div className="text-[11px] text-muted">{asm.date}</div>}
                      </>
                    );
                  },
                },
                {
                  // The SO's packing slips, read-only: number, date, lots.
                  key: "slips",
                  label: "Packing slips",
                  thClass: "px-4 py-3 whitespace-nowrap",
                  tdClass: "px-4 py-3 whitespace-nowrap text-xs",
                  cell: (g: SoGroup) =>
                    Array.isArray(g.head.so_slips) && (g.head.so_slips as Row[]).length ? (
                      <div className="space-y-0.5">
                        {(g.head.so_slips as Row[]).map((s, i) => (
                          <div key={i}>
                            <span className="font-medium text-foreground">{toInput(s.packing_slip_no)}</span>
                            <span className="text-muted">
                              {[shortDate(s.packing_slip_date), lotNosLabel(s.lot_nos)].filter(Boolean).map((x) => ` · ${x}`).join("")}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted">—</span>
                    ),
                },
                {
                  key: "dispatch",
                  label: "Dispatch",
                  thClass: "px-4 py-3",
                  tdClass: "px-4 py-3 whitespace-nowrap",
                  cell: (g: SoGroup) =>
                    sentToDispatch(g.head) ? (
                      <DispatchStatusWithReason
                        status={g.head.so_dispatch_status}
                        override={g.head.status_override}
                        reason={g.head.status_reason}
                      />
                    ) : (
                      <NotAtDispatch />
                    ),
                },
              ]
            : []),
          // Assembly & Packing's own plan for a Spare: packing date, shift, PDI.
          ...(table === "order_assembly_dispatch"
            ? [
                ...lotCols((g) => (g.head.so_child_rows ?? []) as Row[]),
                {
                  key: "plan",
                  label: "Packing Plan Date",
                  head: <SortHeader label="Packing Plan Date" sortKey="packing" />,
                  thClass: "px-4 py-3 whitespace-nowrap",
                  tdClass: "px-4 py-3 whitespace-nowrap",
                  cell: (g: SoGroup) => {
                    const plan = packingPlanOf(g.ecs);
                    return (
                      <>
                        {plan.date || plan.moves > 0 ? (
                          <PackingPlanHistoryButton
                            orderId={String(g.head.order_id)}
                            label={plan.date ? shortDate(plan.date) : "History"}
                            soLabel={soLabelOf(g.head)}
                          />
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                        {plan.moves > 0 && <div className="text-[11px] font-medium text-amber-700">moved {plan.moves}×</div>}
                      </>
                    );
                  },
                },
                { key: "shift", label: "Shift", thClass: "px-4 py-3", tdClass: "px-4 py-3 whitespace-nowrap", cell: (g: SoGroup) => packingPlanOf(g.ecs).shift || "—" },
                { key: "pdi", label: "PDI", thClass: "px-4 py-3", tdClass: "px-4 py-3 whitespace-nowrap", cell: (g: SoGroup) => packingPlanOf(g.ecs).pdi || "—" },
                {
                  // Assembly & Packing sees where Dispatch has got to.
                  key: "dispatch",
                  label: "Dispatch",
                  thClass: "px-4 py-3",
                  tdClass: "px-4 py-3 whitespace-nowrap",
                  cell: (g: SoGroup) =>
                    atDispatch(g.head, g.ecs) ? (
                      <DispatchStatusWithReason
                        status={g.head.so_dispatch_status}
                        override={g.head.status_override}
                        reason={g.head.status_reason}
                      />
                    ) : (
                      <NotAtDispatch />
                    ),
                },
              ]
            : []),
          ...(canEdit
            ? [
                {
                  key: "edit",
                  label: "Edit",
                  thClass: "px-4 py-3 text-right",
                  tdClass: "px-4 py-3 text-right",
                  cell: (g: SoGroup) => {
                    const mixed = new Set(g.ecs.map(isSpareRow)).size > 1;
                    return mixed || lockReason(table, g.head) ? (
                      <span className="text-xs text-muted-foreground" title={mixed ? "Pump and Spare ECs — edit each EC" : undefined}>
                        —
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setEditSo({
                            orderId: String(g.head.order_id),
                            head: g.ecs[0],
                            count: g.ecs.length,
                          })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit SO
                      </button>
                    );
                  },
                },
              ]
            : []),
        ]
      : []),
    // Assembly & Packing: the SO's packing slips, on the row.
    ...(section?.soChild
      ? [
          {
            key: "so_child",
            label: section.soChild.title,
            thClass: "px-4 py-3",
            tdClass: "px-4 py-3 align-top",
            wide: true,
            cell: (g: SoGroup) => (
              <PackingSlipsInline
                orderId={String(g.head.order_id)}
                soLabel={soLabelOf(g.head)}
                slips={(g.head.so_child_rows ?? []) as Row[]}
                context={{
                  market_type: g.head.market_type,
                  packing_details_required: g.head.packing_details_required,
                }}
                gateOk={!section.soChild!.gate || toInput(g.head[section.soChild!.gate.column]).trim() !== ""}
                canEdit={canEdit}
                canEditCentral={canEditCentral}
                {...slipLotsOf(g.ecs)}
              />
            ),
          },
        ]
      : []),
  ];
  // An SO's ECs, the columns its own ECs need (a Spare SO no pump-only ones).
  const ecColsFor = (g: SoGroup): Col<Row>[] => [
    { key: "ec", label: "EC No.", thClass: "px-3 py-2", tdClass: "px-3 py-2 whitespace-nowrap font-medium", cell: (ec) => <>{toInput(ec.ec_no) || "—"}{ecClip(ec)}</> },
    ...(showLots(g.ecs)
      ? [
          {
            key: "lots",
            label: "Readiness lots",
            thClass: "px-3 py-2 whitespace-nowrap",
            tdClass: "px-3 py-2",
            cell: (ec: Row) => lotsCell(ec, (g.head.so_child_rows ?? []) as Row[]),
          },
        ]
      : []),
    ...ecContextFor(g.ecs).map(
      (f): Col<Row> => ({
        key: `x:${f.column}`,
        label: f.label,
        head: fieldHead(f),
        thClass: "px-3 py-2 whitespace-nowrap",
        tdClass: "px-3 py-2 whitespace-nowrap text-muted",
        cell: (ec) => (fieldApplies(f, ec) ? formatValue(f, ec[f.column]) : "—"),
      })
    ),
    ...fieldsFor(g.ecs).map(
      (f): Col<Row> => ({
        key: `f:${f.column}`,
        label: f.label,
        head: fieldHead(f),
        thClass: "px-3 py-2 whitespace-nowrap",
        tdClass: "px-3 py-2 whitespace-nowrap",
        cell: (ec) => (fieldApplies(f, ec) ? formatValue(f, ec[f.column]) : "—"),
      })
    ),
    ...documents.map(
      (doc): Col<Row> => ({
        key: `doc:${doc.table}`,
        label: doc.label,
        thClass: "px-3 py-2 whitespace-nowrap",
        tdClass: "px-3 py-2 whitespace-nowrap",
        cell: (ec) => docButton(ec, doc, "h-7 px-2.5"),
      })
    ),
    // Planning, Spare: the parts each EC is short of.
    ...(spareShortage
      ? [
          {
            key: "shortage",
            label: "Shortage",
            thClass: "px-3 py-2",
            tdClass: "px-3 py-2",
            cell: (ec: Row) => (
              <div className="flex items-start gap-2">
                <ShortageCell parts={Array.isArray(ec.part_shortages) ? (ec.part_shortages as Row[]) : []} />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShortRow(ec);
                  }}
                  title={canEdit ? "Mark the parts short" : "Parts short"}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-input-border px-2 text-xs font-medium hover:bg-background"
                >
                  <PackageX className="h-3.5 w-3.5" />
                  Parts
                </button>
              </div>
            ),
          },
        ]
      : []),
    ...(SIGN_OFF_ENABLED && dept && completePerEc
      ? [{ key: "complete", label: "Complete", thClass: "px-3 py-2", tdClass: "px-3 py-2", cell: (ec: Row) => completeCell(String(ec.id), toInput(ec.ec_no) || String(ec.id)) }]
      : []),
    ...(canEdit && ecEditFor(g.ecs)
      ? [
          {
            key: "edit",
            label: "Edit",
            thClass: "px-3 py-2 text-right",
            tdClass: "px-3 py-2 text-right",
            cell: (ec: Row) => (
              <button
                type="button"
                onClick={() => setEditRow(ec)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-input-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];
  // An EC's child list (Drawing → revisions); the table and the panel alike.
  const childListFor = (ec: Row) =>
    childTable ? (
      <OrderChildList
        orderId={String(ec.id)}
        table={childTable}
        title={childTitle}
        fields={CHILD_FIELDS[childTable]}
        rows={childRowsFor(ec)}
        canEdit={canEdit}
        canEditCentral={canEditCentral}
        kind={childKind}
        context={{
          market_type: ec.market_type,
          packing_details_required: ec.packing_details_required,
        }}
        rowAction={
          childTable === "order_drawing_revisions"
            ? (rev) => <RevisionDocsButton revisionId={String(rev.id)} label={revisionDocsLabel(ec, rev)} count={Number(rev.doc_count ?? 0)} />
            : undefined
        }
      />
    ) : null;
  // The chevron is the table's own; the rest are the SO's columns.
  const colCount = groupBySo ? 1 + groupCols.length : flatCols.length;

  // Split view (not inside a pop-up). The Pump views draw their own; here,
  // the Spare SOs and Accounts' SOs. The SO picked: the deep-linked one, else the first.
  const split = splitView && !embedded;
  const ownSplit = split && ecKind !== "pump";
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const focusGroup =
    ownSplit && groupBySo
      ? (soGroups.find((g) => g.key === focusKey) ??
        soGroups.find((g) => String(g.head.order_id ?? g.head.id) === focusOrderId) ??
        soGroups[0] ??
        null)
      : null;
  const focusRow =
    ownSplit && !groupBySo
      ? (pageRows.find((o) => String(o.id) === focusKey) ?? pageRows.find((o) => String(o.id) === focusOrderId) ?? pageRows[0] ?? null)
      : null;
  const focusHead = focusGroup?.head ?? focusRow;
  const pickedRow = "outline-2 -outline-offset-2 outline-primary/50";
  // The Pump views (one table per SO with its pump ECs) draw their own split.
  const pumpTable = assemblyPump ? (
    <AssemblyPumpTable
      rows={orders}
      unreadThreads={unreadThreads}
      canEdit={canEdit}
      canEditCentral={canEditCentral}
      onThread={(orderId, soLabel) => setThreadFor({ orderId, soLabel })}
      split={split}
      focusOrderId={focusOrderId}
      focusClass={focusClass}
      stage={stage}
    />
  ) : ecKind === "pump" ? (
    <PlanningPumpTable
      rows={orders}
      planningFields={fields}
      soColumns={soContext.filter((f) => !["so_date", "order_type"].includes(f.column))}
      unreadThreads={unreadThreads}
      canEdit={canEdit}
      fieldApplies={fieldApplies}
      formatPlanning={formatValue}
      seesReadinessHistory={seesReadinessHistory(role)}
      summaries={pumpSummaries}
      onEditSo={(orderId, ecs) =>
        setEditSo({
          orderId,
          head: ecs[0],
          count: ecs.length,
          // The Spare SO form: status, readiness date, remarks; lots once ready.
          fields: PUMP_SO_PLANNING_FIELDS,
          spareLike: true,
          // Its pump ECs, for each lot to name.
          ecs,
        })
      }
      onEditEc={(row) => {
        setEditEcFields(fields.filter((f) => f.column === "ready_qty"));
        setEditRow(row);
      }}
      onThread={(orderId, soLabel) => setThreadFor({ orderId, soLabel })}
      split={split}
      focusOrderId={focusOrderId}
      focusClass={focusClass}
    />
  ) : null;
  const title = SECTION_BY_TABLE.get(table)?.title ?? "Details";

  return (
    <div>
      <div className={embedded ? "hidden" : "mb-3"}>
        {/* The same filter bar the orders list carries, with this
            department pinned: its own statuses, its own target. */}
        {filterOptions && dept ? (
          <OrderListFilterBar
            options={filterOptions}
            total={queue.total}
            dept={dept}
            hasTarget={DEPT_VIEWS[dept].hasTarget}
            searchPlaceholder={searchPlaceholder}
            kindToggle={ecKind}
            // Assembly is Pump only: no Spare / Pump switch there.
            noKindSwitch={stage === "assembly"}
            stage={stage}
            noStatusFilter={assemblyPump}
            extraKeys={[
              ...(assemblyPump && stage !== "packing" ? [ASSEMBLY_STATUS_KEY] : []),
              ...(assemblyPump && stage !== "assembly" ? [PACKING_STATUS_KEY] : []),
              ...(alignmentFilters && stage !== "packing" ? [BASE_PLATE_KEY] : []),
              ...(assemblyPump && stage !== "packing" ? [ALIGNMENT_KEY] : []),
              ...(alignmentFilters && stage !== "assembly" ? [WOODEN_BOX_KEY] : []),
              ...(planningPump ? [PURCHASE_FILTER_KEYS.item, PURCHASE_FILTER_KEYS.boi] : []),
              ...(planningPump || (assemblyPump && stage !== "packing") ? [DRAWING_FILTER_KEYS.gad, DRAWING_FILTER_KEYS.part] : []),
              ...(planningPump ? [DRAWING_FILTER_KEYS.std] : []),
            ]}
            extraFilters={
              alignmentFilters ? (
                <>
                  {assemblyPump && (
                    <>
                  {stage !== "packing" && (
                  <MultiSelectFilter
                    label="Assembly"
                    allLabel="Any assembly status"
                    options={SO_ASSEMBLY_STATUSES}
                    selected={getList(ASSEMBLY_STATUS_KEY)}
                    onChange={(next) => setParams({ [ASSEMBLY_STATUS_KEY]: next })}
                  />
                  )}
                  {stage !== "assembly" && (
                  <MultiSelectFilter
                    label="Packing"
                    allLabel="Any packing status"
                    options={SO_PACKING_STATUSES}
                    selected={getList(PACKING_STATUS_KEY)}
                    onChange={(next) => setParams({ [PACKING_STATUS_KEY]: next })}
                  />
                  )}
                    </>
                  )}
                  {/* A pump SO's base plate and wooden box, Planning's and Assembly & Packing's alike. */}
                  {!(assemblyPump && stage === "packing") && (
                  <MultiSelectFilter
                    label="Base plate"
                    allLabel="Any base plate"
                    options={BASE_PLATE_FILTER}
                    selected={getList(BASE_PLATE_KEY)}
                    onChange={(next) => setParams({ [BASE_PLATE_KEY]: next })}
                  />
                  )}
                  {/* Assembly: its pump ECs' alignment (Not needed … Aligned). */}
                  {assemblyPump && stage !== "packing" && (
                  <MultiSelectFilter
                    label="Alignment"
                    allLabel="Any alignment"
                    options={ALIGNMENT_STATUSES}
                    selected={getList(ALIGNMENT_KEY)}
                    onChange={(next) => setParams({ [ALIGNMENT_KEY]: next })}
                  />
                  )}
                  {!(assemblyPump && stage === "assembly") && (
                  <MultiSelectFilter
                    label="Wooden box"
                    allLabel="Any wooden box"
                    options={WOODEN_BOX_FILTER}
                    selected={getList(WOODEN_BOX_KEY)}
                    onChange={(next) => setParams({ [WOODEN_BOX_KEY]: next })}
                  />
                  )}
                  {/* Planning's Pump view: the bought-out items, one item both (Gear Box, Pending). */}
                  {planningPump && (
                    <>
                      <MultiSelectFilter
                        label="BOI item"
                        allLabel="Any BOI item"
                        options={BOI_ITEMS}
                        selected={getList(PURCHASE_FILTER_KEYS.item)}
                        onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.item]: next })}
                      />
                      <MultiSelectFilter
                        label="BOI status"
                        allLabel="Any BOI status"
                        options={BOI_STATUSES}
                        selected={getList(PURCHASE_FILTER_KEYS.boi)}
                        onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.boi]: next })}
                      />
                    </>
                  )}
                  {/* The drawings, Planning's and Assembly & Packing's Pump views: one EC both. */}
                  {(planningPump || (assemblyPump && stage !== "packing")) && (
                    <>
                      <MultiSelectFilter
                        label="GAD"
                        allLabel="Any GAD"
                        options={GAD_STATUSES}
                        selected={getList(DRAWING_FILTER_KEYS.gad)}
                        onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.gad]: next })}
                      />
                      <MultiSelectFilter
                        label="Part drawing"
                        allLabel="Any part drawing"
                        options={PART_STATUSES}
                        selected={getList(DRAWING_FILTER_KEYS.part)}
                        onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.part]: next })}
                      />
                      {/* Planning: Drawing's STD / Non STD call on the EC's GAD. */}
                      {planningPump && (
                        <MultiSelectFilter
                          label="STD / Non STD"
                          allLabel="Any STD / Non STD"
                          options={STD_CHOICES}
                          selected={getList(DRAWING_FILTER_KEYS.std)}
                          onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.std]: next })}
                        />
                      )}
                    </>
                  )}
                </>
              ) : undefined
            }
          />
        ) : (
          <UrlSearchInput placeholder={searchPlaceholder} />
        )}
      </div>

      {!embedded && <KpiStrip cards={kpis} />}

      {split && pumpTable ? (
        // Outside the card: the Pump view's own list and panel, the panel free to stick.
        <>
          {pumpTable}
          <div className="mt-3 rounded-xl border border-card-border bg-surface shadow-sm">
            <UrlPagination page={queue.page} totalPages={queue.totalPages} from={queue.from} to={queue.to} total={queue.total} />
          </div>
        </>
      ) : (
      <SplitShell
        split={ownSplit}
        focusKey={focusGroup?.key ?? (focusRow ? String(focusRow.id) : null)}
        focusLabel={focusHead ? toInput(focusHead.so_no) || `#${String(focusHead.sl_no ?? "")}` : null}
        list={
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        {/* The header row stays under the top bar as the page scrolls (AppShell). */}
        <div className="overflow-x-auto" data-sticky-head={embedded ? undefined : ""}>
          {pumpTable ? (
            pumpTable
          ) : ownSplit ? (
            // Split view: the SO's identity and state; the rest is the panel's.
            <table className="w-full text-sm">
              <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
                <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
                  {(groupBySo ? groupCols : flatCols)
                    .filter((c) => c.list)
                    .map((c) => (
                      <th key={c.key} className={c.thClass} style={c.thStyle}>
                        {headOf(c as Col<unknown>)}
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {(groupBySo ? soGroups.length === 0 : pageRows.length === 0) && (
                  <tr>
                    <td
                      colSpan={(groupBySo ? groupCols : flatCols).filter((c) => c.list).length}
                      className="px-4 py-10 text-center text-sm text-muted"
                    >
                      {emptyMessage}
                    </td>
                  </tr>
                )}
                {groupBySo
                  ? soGroups.map((g) => (
                      <tr
                        key={g.key}
                        data-focus-row={String(g.head.order_id ?? g.head.id)}
                        onClick={() => setFocusKey(g.key)}
                        className={`cursor-pointer text-foreground transition-colors ${dispatchRowTone(g.head) ?? planningRowTone(g) ?? "hover:bg-background/60"} ${
                          focusGroup?.key === g.key ? pickedRow : ""
                        } ${focusClass(String(g.head.order_id ?? g.head.id))}`}
                      >
                        {groupCols
                          .filter((c) => c.list)
                          .map((c) => (
                            <td key={c.key} className={c.tdClass} style={c.tdStyle}>
                              {c.cell(g)}
                            </td>
                          ))}
                      </tr>
                    ))
                  : pageRows.map((order) => (
                      <tr
                        key={String(order.id)}
                        data-focus-row={String(order.id)}
                        onClick={() => setFocusKey(String(order.id))}
                        className={`cursor-pointer text-foreground ${dispatchRowTone(order) ?? "hover:bg-background/60"} ${
                          focusRow && String(focusRow.id) === String(order.id) ? pickedRow : ""
                        } ${focusClass(String(order.id))}`}
                      >
                        {flatCols
                          .filter((c) => c.list)
                          .map((c) => (
                            <td key={c.key} className={c.tdClass} style={c.tdStyle}>
                              {c.cell(order)}
                            </td>
                          ))}
                      </tr>
                    ))}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[900px] text-sm">
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {groupBySo && <th className="w-8 px-2 py-3" />}
                {(groupBySo ? (groupCols as Col<unknown>[]) : (flatCols as Col<unknown>[])).map((c) => (
                  <th key={c.key} className={c.thClass} style={c.thStyle}>
                    {headOf(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {(groupBySo ? soGroups.length === 0 : pageRows.length === 0) && (
                <tr>
                  <td
                    colSpan={colCount}
                    className="px-4 py-10 text-center text-sm text-muted"
                  >
                    {emptyMessage}
                  </td>
                </tr>
              )}
              {!groupBySo &&
                pageRows.map((order) => (
                  <tr
                    key={String(order.id)}
                    data-focus-row={String(order.id)}
                    // Accounts: the row opens its Order details — not a click on
                    // the row's own buttons and fields.
                    onClick={
                      table === "order_accounts"
                        ? (e) => {
                            if ((e.target as HTMLElement).closest("button, a, input, select, textarea, label, [role=dialog]")) return;
                            setDetailsFor(String(order.id));
                          }
                        : undefined
                    }
                    title={table === "order_accounts" ? "Click for order details" : undefined}
                    className={`text-foreground ${
                      dispatchRowTone(order) ?? (table === "order_accounts" ? "hover:bg-background/60" : "")
                    } ${table === "order_accounts" ? "cursor-pointer" : ""} ${focusClass(String(order.id))}`}
                  >
                    {flatCols.map((c) => (
                      <td key={c.key} className={c.tdClass} style={c.tdStyle}>
                        {c.cell(order)}
                      </td>
                    ))}
                  </tr>
                ))}

              {groupBySo &&
                soGroups.map((g) => {
                  const isOpen = expanded.has(g.key);
                  const ecCols = ecColsFor(g);
                  return (
                    <Fragment key={g.key}>
                      <tr
                        data-focus-row={String(g.head.order_id ?? g.head.id)}
                        className={`text-foreground transition-colors ${
                          dispatchRowTone(g.head) ?? planningRowTone(g) ?? "hover:bg-background/60"
                        } ${focusClass(String(g.head.order_id ?? g.head.id))}`}
                      >
                        <td className="px-2 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => toggleSo(g.key)}
                            aria-label={isOpen ? "Collapse" : "Expand"}
                            aria-expanded={isOpen}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-input-border text-muted-foreground transition-colors hover:bg-background"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                        {groupCols.map((c) => (
                          <td key={c.key} className={c.tdClass} style={c.tdStyle}>
                            {c.cell(g)}
                          </td>
                        ))}
                      </tr>
                      {isOpen && (
                        <tr className="bg-background/40">
                          <td colSpan={colCount} className="p-0">
                            {hasFlatColumns && (
                            <div className="overflow-x-auto px-4 py-3">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    {ecCols.map((c) => (
                                      <th key={c.key} className={c.thClass} style={c.thStyle}>
                                        {headOf(c)}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {g.ecs.map((ec) => (
                                    <tr
                                      key={String(ec.id)}
                                      data-focus-row={String(ec.id)}
                                      className={`text-foreground ${focusClass(String(ec.id))}`}
                                    >
                                      {ecCols.map((c) => (
                                        <td key={c.key} className={c.tdClass} style={c.tdStyle}>
                                          {c.cell(ec)}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            )}

                            <div className="px-4 py-3">
                              {/* Sections with a per-EC child list render it per EC. */}
                              {childTable && (
                                <div className="mt-4 space-y-4">
                                  {!childGateOkFor(g.head) ? (
                                    <p className="text-xs text-muted">
                                      Packing Details Required is not set to Yes
                                      on this order.
                                    </p>
                                  ) : (
                                    g.ecs.map((ec) => (
                                      <div
                                        key={`slips-${String(ec.id)}`}
                                        // Without the flat EC table this card is
                                        // the EC's only row — the deep-link target.
                                        data-focus-row={hasFlatColumns ? undefined : String(ec.id)}
                                        className={`rounded-lg border border-card-border bg-surface p-3 shadow-sm transition-colors ${
                                          hasFlatColumns ? "" : focusClass(String(ec.id))
                                        }`}
                                      >
                                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                            EC · {toInput(ec.ec_no) || "—"}
                                          </span>
                                          {ecClip(ec)}
                                          {/* Sections with flat fields already
                                              carry the sign-off in their EC
                                              table; this is for the ones whose
                                              ECs only appear here (Drawing). */}
                                          {!hasFlatColumns &&
                                            completeCell(
                                              String(ec.id),
                                              toInput(ec.ec_no) || String(ec.id)
                                            )}
                                        </div>
                                        {/* A Spare's readiness first: it is what
                                            the packing that follows depends on. */}
                                        {childListFor(ec)}
                                      </div>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
            </tbody>
          </table>
          )}
        </div>
        {!embedded && (
          <UrlPagination
            page={queue.page}
            totalPages={queue.totalPages}
            from={queue.from}
            to={queue.to}
            total={queue.total}
          />
        )}
      </div>
        }
        panel={
          focusGroup ? (
            <>
              <PanelSection title="SO">
                <Portrait cols={groupCols} row={focusGroup} />
              </PanelSection>
              {/* What the SO's expanded row shows: each EC, and its child list. */}
              {focusGroup.ecs.map((ec) => (
                <PanelSection
                  key={String(ec.id)}
                  title={`EC ${toInput(ec.ec_no) || "—"}`}
                  aside={hasFlatColumns ? undefined : completeCell(String(ec.id), toInput(ec.ec_no) || String(ec.id))}
                >
                  <div className="space-y-3">
                    {hasFlatColumns && <Portrait cols={ecColsFor(focusGroup)} row={ec} />}
                    {childTable &&
                      (childGateOkFor(focusGroup.head) ? (
                        childListFor(ec)
                      ) : (
                        <p className="text-xs text-muted">Packing Details Required is not set to Yes on this order.</p>
                      ))}
                  </div>
                </PanelSection>
              ))}
            </>
          ) : focusRow ? (
            <PanelSection
              title="SO"
              aside={
                // The table's row click opens these; in the split view a click picks the SO.
                table === "order_accounts" ? (
                  <button
                    type="button"
                    onClick={() => setDetailsFor(String(focusRow.id))}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-input-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    Order details
                  </button>
                ) : undefined
              }
            >
              <Portrait cols={flatCols} row={focusRow} />
            </PanelSection>
          ) : null
        }
      />
      )}

      {editSo && canEdit && (
        <EditSectionModal
          orderId={String(editSo.head.id)}
          soTarget={{ orderId: editSo.orderId, count: editSo.count }}
          table={table}
          title={title}
          fields={editSo.fields ?? fields}
          spareLike={editSo.spareLike}
          soEcs={editSo.ecs}
          readonlyFields={readonlyFields}
          canEditCentral={canEditCentral}
          data={editSo.head}
          onClose={() => setEditSo(null)}
        />
      )}

      {shortRow && (
        <PartPickerModal
          key={`short:${String(shortRow.id)}`}
          mode="shortage"
          itemId={String(shortRow.id)}
          label={[toInput(shortRow.so_no), `EC ${toInput(shortRow.ec_no) || "—"}`].filter(Boolean).join(" · ")}
          pumpType={null}
          parts={Array.isArray(shortRow.part_shortages) ? (shortRow.part_shortages as Row[]) : []}
          remarks={shortRow.shortage_remarks}
          canEdit={canEdit}
          onClose={() => setShortRow(null)}
        />
      )}

      {editRow && canEdit && (
        <EditSectionModal
          orderId={String(editRow.id)}
          table={table}
          title={title}
          fields={editEcFields ?? fields}
          readonlyFields={readonlyFields}
          canEditCentral={canEditCentral}
          data={editRow}
          drawingDocCount={
            drawingDocCounts ? (drawingDocCounts[String(editRow.id)] ?? 0) : undefined
          }
          onClose={() => {
            setEditRow(null);
            setEditEcFields(null);
          }}
        />
      )}

      {detailsFor && <OrderDetailsModal orderId={detailsFor} onClose={() => setDetailsFor(null)} />}
      {docsPanel && (
        <QcDocumentsModal
          table={docsPanel.config.table}
          title={docsPanel.config.label}
          orderId={String(docsPanel.row.id)}
          label={[
            docsPanel.row.so_no,
            docsPanel.row.ec_no,
            showParty ? docsPanel.row.client_name : null,
          ]
            .filter(Boolean)
            .map(String)
            .join(" · ")}
          canEdit={docsPanel.config.canEdit}
          onClose={() => setDocsPanel(null)}
        />
      )}

      {threadFor && (
        <OrderThreadModal
          orderId={threadFor.orderId}
          role={role}
          soLabel={threadFor.soLabel}
          onClose={() => setThreadFor(null)}
        />
      )}
    </div>
  );
}

function EditSectionModal({
  orderId,
  table,
  title,
  fields,
  readonlyFields,
  canEditCentral,
  data,
  drawingDocCount,
  onClose,
  soTarget,
  spareLike = false,
  soEcs,
}: {
  /** A pump SO's ECs: its lots name which of them, and how many, are in each. */
  soEcs?: Row[];
  orderId: string;
  /** Set for an SO-level edit: the form's values go to every EC of this SO. */
  soTarget?: { orderId: string; count: number };
  /** Planning's pump SO form: planned as a Spare is — status, date, remarks and lots. */
  spareLike?: boolean;
  table: OrderTable;
  title: string;
  fields: OrderField[];
  readonlyFields: OrderField[];
  canEditCentral: boolean;
  data: Row;
  // Set when this department can be sent drawing documents; the button shows
  // whenever it is, so a department can check even when the count is zero.
  drawingDocCount?: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [f.column, canonicalSelectValue(f, toInput(data[f.column]) || f.defaultValue || "")])
    )
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showOrder, setShowOrder] = useState(false);
  // A Spare's readiness lots live in Planning's form; once there is one, the
  // status and readiness date are the latest lot's.
  const spareLots =
    table === "order_planning" && (spareLike || toInput(data.item_type).trim().toLowerCase() === "spare");
  const [lots, setLots] = useState<ReadyLot[]>(() =>
    soEcs && soEcs.length > 0 ? mergeSoLots(soEcs) : lotsFromRows(data.ready_lots)
  );
  const lotEcs: LotEc[] | undefined = soEcs?.map((r) => ({
    id: String(r.id),
    label: String(r.ec_no ?? "EC"),
    quantity: Number(((r.ec ?? {}) as Row).quantity ?? r.quantity ?? 0) || 0,
    model: String(((r.ec ?? {}) as Row).internal_model ?? r.internal_model ?? "").trim(),
  }));
  const lotsLead = spareLots ? lotsSummary(lots) : null;
  // …and Assembly & Packing records when each lot was packed.
  const spareAssembly =
    table === "order_assembly_dispatch" && toInput(data.item_type).trim().toLowerCase() === "spare";
  const [packLots, setPackLots] = useState<PackingLot[]>(() => packingLotsFromRows(data.ready_lots));
  // A pump SO's lots changed where Assembly has already recorded: said first,
  // and saved only once Planning says so (Assembly then starts it afresh).
  const [asmClash, setAsmClash] = useState<string[] | null>(null);

  async function save(e: FormEvent, confirmed = false) {
    e.preventDefault();
    const lotProblem = spareLots ? lotsError(lots) : spareAssembly ? packingError(packLots, packingLotsFromRows(data.ready_lots)) : null;
    if (lotProblem) {
      setError(lotProblem);
      return;
    }
    if (spareLots && soEcs?.length && !confirmed) {
      const clash = lotAssemblyClashes(soEcs, lots);
      if (clash.length) {
        setAsmClash(clash);
        return;
      }
    }
    setAsmClash(null);
    const vals = values;
    setSaving(true);
    setError(null);
    const res = await (soTarget
      ? (t: string, v: Record<string, string>) => updateSectionForSoAction(soTarget.orderId, t, v)
      : (t: string, v: Record<string, string>) => updateOrderSectionAction(orderId, t, v))(
      table,
      spareLots
        ? {
            ...vals,
            ...(lotsLead
              ? { actual_spare_status: lotsLead.status, planning_readiness_date: lotsLead.date }
              : {}),
            [READY_LOTS_FIELD]: JSON.stringify(lots),
          }
        : spareAssembly
          ? { ...vals, [PACKING_LOTS_FIELD]: JSON.stringify(packLots) }
          : vals
    );
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  const showParty = table === "order_billing" || table === "order_accounts";
  const PI_ROLLED_UP = ["payment_status", "payment_confirmed_date", "amount_received", "hold_reason"];
  const identity = [data.so_no, data.ec_no].filter(Boolean).join(" · ");
  const inputClass =
    "h-10 w-full rounded-[10px] border border-input-border bg-surface px-3 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

  // Accounts: the balance follows the amount received being typed, against
  // the order's gross value (order_value_gst, in INR).
  const liveBalance = (): unknown => {
    const total = Number(data.order_value_gst);
    if (!Number.isFinite(total) || toInput(data.order_value_gst) === "") return data.balance_of_payment;
    const received = Number(toInput(values.amount_received) || "0");
    if (!Number.isFinite(received)) return data.balance_of_payment;
    return (Math.round((total - received) * 100) / 100).toFixed(2);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      {/* Wider with a pump SO's lots, so each EC's Internal Model reads in full. */}
      <div className={`relative max-h-[92vh] w-full ${lotEcs?.length ? "max-w-4xl" : "max-w-2xl"} overflow-y-auto rounded-t-2xl border border-card-border bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:p-6 sm:pb-6`}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 text-muted-foreground hover:text-foreground"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center justify-between gap-3 pr-8">
          <h2 className="font-display text-lg font-semibold text-foreground">
            {title}
            {soTarget && !spareLike && (
              <span className="ml-2 align-middle rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                All {soTarget.count} EC{soTarget.count === 1 ? "" : "s"}
              </span>
            )}
          </h2>
          {/* A Spare has no drawing, so no drawing documents to read. */}
          {drawingDocCount !== undefined && table !== "order_planning" && toInput(data.item_type).trim().toLowerCase() !== "spare" && (
            <EcDrawingDocsButton
              itemId={orderId}
              label={identity || "This EC"}
              count={drawingDocCount}
            />
          )}
          {/* orderId is the SO's order_id only for SO-scope sections — the rest
              are keyed by item_id. Accounts sees PIs and order details on its
              list row, so its form carries neither button. */}
          {table === "order_billing" && (
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setShowOrder(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-input-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                View order details
              </button>
            </div>
          )}
        </div>
        <p className="mb-5 text-sm text-muted">
          {/* A pump SO is planned as one: no per-EC wording. */}
          {spareLike ? `SO ${toInput(data.so_no) || `#${String(data.sl_no ?? "—")}`}` : `Order #${String(data.sl_no ?? "—")}`}
          {soTarget && !spareLike
            ? ` · ${toInput(data.so_no)} · saved to every EC of this SO (shown from ${toInput(data.ec_no) || "the first EC"})`
            : identity
              ? ` · ${identity}`
              : ""}
          {showParty && data.client_name ? ` · ${String(data.client_name)}` : ""}
        </p>

        {/* The modal shows one EC, so its row carries both the SO-level and
            the per-EC context — no need to split them here. */}
        {readonlyFields.length > 0 && (
          <div className="mb-5 grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl bg-background/60 p-4 sm:grid-cols-2">
            {readonlyFields
              // Saved to every EC of the SO: an EC's own fields (its model) would be one EC's only.
              .filter((f) => !(soTarget && !spareLike && f.from === "order_items"))
              .filter((f) => dependsOnSatisfied(f, (col) => toInput(data[col])))
              .map((f) => (
              <div key={f.column}>
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {f.label}
                </div>
                <div className="text-sm text-muted">
                  {f.column === "order_value_details" ? (
                    <OrderValueDetails row={data} />
                  ) : f.column === "final_dispatch_target_date" ? (
                    <LotTbdCell lots={data.lot_tbd} />
                  ) : (
                    contextValue(f, data, data[f.column])
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={save}>
          {error && (
            <div className="mb-4 rounded-[10px] border border-danger-border bg-danger-bg px-4 py-2.5 text-sm text-danger">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {spareAssembly && (
              <PackingLotsEditor lots={packLots} onChange={setPackLots} editing />
            )}
            {fields.map((field) => {
              // Cascade: a dependsOn'd field (e.g. billing docs gated on the
              // order's bill_type) is hidden entirely when its condition, read
              // from the edit values then the row data, isn't met.
              if (
                !dependsOnSatisfied(
                  field,
                  (col) => values[col] ?? toInput(data[col])
                )
              ) {
                return null;
              }
              // A Spare with lots: its status and readiness date follow the
              // latest lot, and the lots sit right under the status.
              if (
                lotsLead &&
                (field.column === "actual_spare_status" || field.column === "planning_readiness_date")
              ) {
                return (
                  <Fragment key={field.column}>
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-brand-label">
                        {field.label}
                        <span className="rounded bg-slate-100 px-1 text-[9px] font-semibold text-slate-500">
                          from lots
                        </span>
                      </label>
                      <div className="flex h-10 items-center px-1 text-[14px] text-foreground">
                        {field.column === "actual_spare_status"
                          ? lotsLead.status || "—"
                          : formatValue(field, lotsLead.date)}
                      </div>
                    </div>
                    {field.column === "actual_spare_status" && (
                      <ReadyLotsEditor lots={lots} onChange={setLots} editing ecs={lotEcs} />
                    )}
                  </Fragment>
                );
              }
              // Computed and (for non-central users) centralOnly fields are
              // shown read-only rather than as inputs. So is an SO's payment
              // once it has a PI: Accounts records it against each PI.
              const fromPis = table === "order_accounts" && PI_ROLLED_UP.includes(field.column) &&
                Array.isArray(data.pi_docs) && data.pi_docs.length > 0;
              if (field.computed || fromPis || (field.centralOnly && !canEditCentral)) {
                return (
                  <div key={field.column}>
                    <label className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-brand-label">
                      {field.label}
                      <span className="rounded bg-slate-100 px-1 text-[9px] font-semibold text-slate-500">
                        {field.computed ? "auto" : fromPis ? "from PIs" : "read-only"}
                      </span>
                    </label>
                    <div className="flex h-10 items-center px-1 text-[14px] text-muted">
                      {formatValue(
                        field,
                        field.column === "balance_of_payment" ? liveBalance() : data[field.column]
                      )}
                    </div>
                  </div>
                );
              }
              return (
                <Fragment key={field.column}>
                <div className={field.multiline ? "sm:col-span-2" : undefined}>
                  <label className="mb-1.5 block text-[13px] font-medium text-brand-label">
                    {field.label}
                  </label>
                  {field.type === "multiselect" ? (
                    <MultiSelectField
                      value={values[field.column] ?? ""}
                      options={field.options ?? []}
                      onChange={(next) => setValues((v) => ({ ...v, [field.column]: next }))}
                    />
                  ) : field.type === "select" ? (
                    <select
                      value={values[field.column] ?? ""}
                      onChange={(e) => {
                        const next = e.target.value;
                        setValues((v) => ({ ...v, [field.column]: next }));
                        // Partial / Fully ready opens Lot 1 with that status.
                        if (
                          spareLots &&
                          field.column === "actual_spare_status" &&
                          lots.length === 0 &&
                          (next === "Partial ready" || next === "Fully ready")
                        ) {
                          setLots([{ status: next, ready_date: "" }]);
                        }
                      }}
                      className={`${inputClass} cursor-pointer`}
                    >
                      <option value="">—</option>
                      {selectOptionsFor(field, values[field.column] ?? "").map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : field.multiline ? (
                    <textarea
                      rows={4}
                      value={values[field.column] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [field.column]: e.target.value }))}
                      className={`${inputClass.replace("h-10 ", "")} min-h-[6rem] resize-y py-2 leading-relaxed`}
                    />
                  ) : (
                    <input
                      type={
                        field.type === "date"
                          ? "date"
                          : field.type === "text"
                            ? "text"
                            : "number"
                      }
                      step={field.type === "number" ? "any" : undefined}
                      min={field.min}
                      value={values[field.column] ?? ""}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, [field.column]: e.target.value }))
                      }
                      className={inputClass}
                    />
                  )}
                </div>
                {/* Partial / Fully ready with no lot yet: the lots open here. */}
                {spareLots &&
                  field.column === "actual_spare_status" &&
                  readyLotsOpen(values.actual_spare_status) && (
                    <ReadyLotsEditor lots={lots} onChange={setLots} editing ecs={lotEcs} />
                  )}
                </Fragment>
              );
            })}
          </div>

          {asmClash && (
            <div role="alert" className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
              <p className="font-semibold">Assembly has already recorded work on lots this changes:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                {asmClash.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs">Saving tells Assembly the lots changed: they will start this SO&apos;s assembly afresh (or keep it).</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setAsmClash(null)}
                  className="h-8 rounded-lg border border-amber-300 bg-white px-3 text-xs font-medium text-amber-950 hover:bg-amber-100"
                >
                  Go back
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={(ev) => save(ev as unknown as FormEvent, true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-70"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save anyway
                </button>
              </div>
            </div>
          )}

          <div className="mt-6 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-[10px] border border-input-border bg-surface text-sm font-medium text-foreground transition-colors hover:bg-background"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[10px] bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-70"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </div>

      {showOrder && (
        <OrderDetailsModal orderId={orderId} onClose={() => setShowOrder(false)} />
      )}
    </div>
  );
}
