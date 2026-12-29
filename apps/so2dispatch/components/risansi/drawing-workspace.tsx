"use client";

import { EcLink } from "./ec-link";
import { KpiStrip } from "./kpi-strip";
import type { KpiCard } from "@/lib/kpis";
import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, CheckCircle2, FileText, Loader2, MessageSquare, PenTool, Plus, Send, Trash2, X } from "lucide-react";
import { DRAWING_DOC_TYPES, type DrawingDocType as BaseDocType } from "@/lib/order-schema";
import { isPurchaseDoc, purchaseDocsOf, type PurchaseDocType } from "@/lib/purchase-docs";
import { PurchaseDocsEditButton } from "./purchase-docs-picker";
import { isWebLink, splitLinks } from "@/lib/doc-links";
import { DEPT_VIEWS, dispatchRowTone, drawingDocStatus, drawingVersions, versionLabel, type DrawingStatusTone } from "@/lib/dept-view";
import type { OrderListOptions } from "@/lib/orders";
import type { PageResult } from "@/lib/pagination";
import type { DeptCompletion } from "@/lib/dept-completion";
import { addOrderChildAction, deleteOrderChildAction, updateOrderChildAction } from "@/app/risansi/orders/actions";
import { HoldBadge } from "./hold-badge";
import { VersionTag } from "./version-tag";
import { SortHeader } from "./sort-header";
import { LotTbdCell } from "./lot-tbd-cell";
import { UrlPagination, UrlSearchInput, useUrlTable } from "./url-table";
import { OrderListFilterBar } from "./order-list-filter-bar";
import { useConsumeFocusParam, useFocusRow } from "./use-focus-row";
import { OrderThreadModal } from "./order-thread-modal";
import { MultiSelectFilter } from "./multi-select-filter";
import {
  CURVE_STATUSES,
  DRAWING_FILTER_KEYS,
  GAD_STATUSES,
  PART_STATUSES,
  SO_STATES,
  STD_CHOICES,
} from "@/lib/drawing-filter";
import { GadStandardCell, PartDrawingCell, PartPickerModal, PartProgress } from "./part-drawing";
import { gadStandardOf, partDrawingStatus } from "@/lib/part-drawings";
import { completionFor, DeptCompleteCheck } from "./dept-complete-check";
import { DrawingReadinessCell } from "./drawing-readiness-cell";
import { DrawingAssignCell } from "./drawing-assign-cell";
import { DRAWING_ASSIGNEE_KEY, DRAWING_UNASSIGNED, type DrawingAssignee, type DrawingMember } from "@/lib/drawing-assignee-keys";
import { PendencyCell } from "./pendency-cell";
import { PENDENCY, type Pendency } from "@/lib/pendency";
import { applyDrawingVersionToSoAction, setGadRequiredAction } from "@/app/risansi/orders/drawing-readiness-actions";
import { EcFocus, PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";

type Row = Record<string, unknown>;
/** A document Drawing keeps versions of: GAD, Performance Curve, or a purchase document. */
type DrawingDocType = BaseDocType | PurchaseDocType;
/** A split-view column with inline styles too: the pinned SO and PO columns need them in the table. */
type Col<R> = SplitCol<R> & { thStyle?: CSSProperties; tdStyle?: CSSProperties };
/** The SO No. column's set width, and so where the PO column pinned beside it starts. */
const SO_W = "w-44 min-w-44 max-w-44";
const SO_LEFT = "11rem";
/** The SO Date, pinned after the SO No.; the PO after it. */
const DATE_W = "w-[8.5rem] min-w-[8.5rem] max-w-[8.5rem]";
const PO_LEFT = "19.5rem";
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const yes = (v: unknown) => str(v).trim().toLowerCase() === "yes";

function formatDate(value: unknown): string {
  const s = str(value);
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/** The SO asks for a Performance Curve on each of its ECs. */
const wantsCurve = (r: Row) => yes(r.performance_curve_required);
/** The documents an EC has: a GAD always, a Performance Curve when asked for, and each purchase document it needs. */
const docsFor = (r: Row): DrawingDocType[] => [
  ...DRAWING_DOC_TYPES.filter((d) => d === "GAD" || wantsCurve(r)),
  // Each purchase document on its own, with its own versions.
  ...purchaseDocsOf(r),
];
const versionsOf = (r: Row) => (Array.isArray(r.child_rows) ? (r.child_rows as Row[]) : []);
/** A document as Drawing names it: the GAD is the GAD & Base Plate. */
const docLabel = (d: string) => (d === "GAD" ? "GAD & Base Plate" : d);

/** This EC's GAD is Non Standard, so it needs part drawings. */
const wantsParts = (r: Row) => str(r.part_drawing).trim().toLowerCase() === "yes";
const partsOf = (r: Row) => (Array.isArray(r.part_drawings) ? (r.part_drawings as Row[]) : []);
/** A tab of the pop-up: a document, or the EC's part drawings. */
type DrawingTab = DrawingDocType | "Part Drawing";

/**
 * Drawing's queue, pump ECs only: each SO once on the left with its ECs
 * beside it, every EC's GAD and Performance Curve status on the front, and a
 * pop-up to keep each document's versions.
 */
export function DrawingWorkspace({
  queue,
  canEdit,
  openItemId,
  openThreadId,
  focusOrderId,
  role,
  unreadThreads = {},
  completions = [],
  filterOptions,
  kpis = [],
  embedded = false,
  pendency = {},
  readinessReasons = {},
  assignees = {},
  checkers = {},
  members = [],
  split: splitView = false,
}: {
  /** Split view (the profile menu's): the SO list on the left, the SO picked upright on the right. */
  split?: boolean;
  /** The summary cards under the filter bar. */
  kpis?: KpiCard[];
  /** Why each Open SO is still pending with Drawing, by SO id. */
  pendency?: Record<string, Pendency>;
  /** Why each SO's expected readiness date was last revised. */
  readinessReasons?: Record<string, string>;
  /** Who in Drawing has each SO. */
  assignees?: Record<string, DrawingAssignee>;
  /** Who checks each SO's drawings. */
  checkers?: Record<string, DrawingAssignee>;
  /** Who an SO can be assigned to. */
  members?: DrawingMember[];
  /** Inside a pop-up (the Orders list's): one SO's rows — no filter bar, cards or paging. */
  embedded?: boolean;
  queue: PageResult<Row>;
  canEdit: boolean;
  openItemId?: string;
  openThreadId?: string;
  focusOrderId?: string;
  role: string;
  unreadThreads?: Record<string, number>;
  completions?: DeptCompletion[];
  filterOptions?: OrderListOptions;
}) {
  const rows = queue.rows;
  const { get: getParam, getList, setParams } = useUrlTable();
  const emptyMessage = getParam("q") ? "No orders match your search." : "No orders yet.";
  // The EC whose drawings are open, and which document of it. A notification
  // about an EC arrives with it open.
  const [drawingsFor, setDrawingsFor] = useState<string | null>(() =>
    openItemId && rows.some((r) => r.id === openItemId) ? openItemId : null
  );
  const [docFor, setDocFor] = useState<DrawingTab>("GAD");
  // The EC whose Standard / Non Standard is open to choose.
  const [stdFor, setStdFor] = useState<string | null>(null);
  // The discussion icon's deep link arrives with that SO's thread open.
  const [threadFor, setThreadFor] = useState<{ orderId: string; soLabel: string } | null>(() => {
    const row = openThreadId ? rows.find((r) => String(r.order_id) === openThreadId) : null;
    return row && openThreadId ? { orderId: openThreadId, soLabel: str(row.so_no ?? row.sl_no) } : null;
  });

  const focusClass = useFocusRow([openItemId, focusOrderId], rows.length > 0);
  useConsumeFocusParam(queue.page);

  type SoGroup = { key: string; head: Row; ecs: Row[] };
  const soGroups: SoGroup[] = Array.from(
    rows.reduce((map, r) => {
      const key = str(r.order_id ?? r.so_no);
      const g = map.get(key);
      if (g) g.ecs.push(r);
      else map.set(key, { key, head: r, ecs: [r] });
      return map;
    }, new Map<string, SoGroup>())
  ).map(([, g]) => g);

  const open = (ecId: string, doc: DrawingTab) => {
    setDrawingsFor(ecId);
    setDocFor(doc);
  };

  // The columns, listed once: the table draws them across, the split view's
  // panel stands the same ones upright (SO, then each EC).
  const soCols: Col<SoGroup>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, tdClass: "font-medium tabular-nums", cell: (g) => str(g.head.sl_no), list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: `sticky-so ${SO_W}`,
      thStyle: { boxShadow: "none" },
      tdClass: `sticky-so ${SO_W}`,
      tdStyle: { boxShadow: "none" },
      cell: (g) => (
        <>
          <span className="font-semibold">{str(g.head.so_no) || "—"}</span>
          <VersionTag order={g.head} />
          <HoldBadge order={g.head} />
        </>
      ),
      list: true,
    },
    {
      // Pinned beside the SO No. as the table scrolls.
      key: "so_date",
      label: "SO Date",
      head: <SortHeader label="SO Date" sortKey="so_date" />,
      thClass: `sticky-so whitespace-nowrap ${DATE_W}`,
      thStyle: { left: SO_LEFT, boxShadow: "none" },
      tdClass: `sticky-so whitespace-nowrap ${DATE_W}`,
      tdStyle: { left: SO_LEFT, boxShadow: "none" },
      cell: (g) => formatDate(g.head.so_date),
    },
    {
      // Pinned beside the SO Date as the table scrolls.
      key: "po",
      label: "PO No. / Date",
      thClass: `sticky-so ${SO_W}`,
      thStyle: { left: PO_LEFT },
      tdClass: `sticky-so ${SO_W}`,
      tdStyle: { left: PO_LEFT },
      cell: (g) => (
        <>
          <span className="block break-words font-medium">{str(g.head.po_no) || "—"}</span>
          {str(g.head.customer_po_date) && <span className="block text-xs text-muted">{formatDate(g.head.customer_po_date)}</span>}
        </>
      ),
    },
    {
      key: "chat",
      label: "Chat",
      cell: (g) => (
        <button
          type="button"
          onClick={() => setThreadFor({ orderId: str(g.head.order_id), soLabel: str(g.head.so_no ?? g.head.sl_no) })}
          aria-label="Chat"
          title="Chat"
          className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-input-border text-foreground transition-colors hover:bg-background"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          {(unreadThreads[str(g.head.order_id)] ?? 0) > 0 && (
            <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
              {unreadThreads[str(g.head.order_id)]}
            </span>
          )}
        </button>
      ),
    },
    {
      key: "client",
      label: "Client",
      cell: (g) => (
        <span title={str(g.head.client_name)} className="line-clamp-2 w-32 text-xs leading-snug">
          {str(g.head.client_name) || "—"}
        </span>
      ),
    },
    {
      // The SO's Rep(s), its Zone under them.
      key: "rep",
      label: "Rep / Zone",
      cell: (g) => (
        <span className="block w-28 text-xs leading-snug">
          <span className="block">{str(g.head.reps) || "—"}</span>
          {str(g.head.secondary_reps) && <span className="block text-[11px] text-muted">+ {str(g.head.secondary_reps)}</span>}
          {str(g.head.zone) && <span className="block whitespace-nowrap text-[11px] text-muted">{str(g.head.zone)}</span>}
        </span>
      ),
    },
    {
      // Project or Regular order; a Project's details under it.
      key: "so_category",
      label: "SO Category",
      cell: (g) => {
        const cat = str(g.head.so_category);
        const details = str(g.head.project_details);
        if (!cat) return <span className="text-muted">—</span>;
        return (
          <span className="block w-40 text-xs leading-snug">
            {cat === "Project" ? (
              <span className="inline-flex rounded-md bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">Project</span>
            ) : (
              <span className="block">{cat}</span>
            )}
            {cat === "Project" && details && (
              <span title={details} className="mt-1 line-clamp-3 whitespace-pre-line text-[11px] text-muted">
                {details}
              </span>
            )}
          </span>
        );
      },
    },
    {
      // The day the Drawing target counts from.
      key: "sent_ops",
      label: "SO Sent to Operation",
      head: <SortHeader label="SO Sent to Operation" sortKey="ec_sent_operation_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => formatDate(g.head.ec_sent_operation_date),
      list: true,
    },
    {
      key: "target",
      label: "Drawing Target",
      head: <SortHeader label="Drawing Target" sortKey="drg_target_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap text-muted",
      cell: (g) => formatDate(g.head.drg_target_date),
      list: true,
    },
    {
      // Central Visibility's date for it to go out (Dispatch Plan), lot by lot.
      key: "tbd",
      label: "To Be Dispatch Date",
      head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => <LotTbdCell lots={g.head.lot_tbd} />,
      list: true,
    },
    {
      key: "readiness",
      label: "Expected DRG Readiness Date",
      head: <SortHeader label="Expected DRG Readiness Date" sortKey="drg_readiness_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      // Drawing's own date for the SO, with every value it has held; the last revision's reason under it.
      cell: (g) => (
        <DrawingReadinessCell
          orderId={str(g.head.order_id)}
          value={g.head.drg_readiness_date}
          reason={readinessReasons[str(g.head.order_id)]}
          canEdit={canEdit}
        />
      ),
    },
    {
      key: "perf",
      label: "Perf. Curve",
      thClass: "whitespace-nowrap",
      cell: (g) => (wantsCurve(g.head) ? <span className="font-semibold text-foreground">Yes</span> : <span className="text-muted">No</span>),
    },
    {
      // The client's own drawing documents, from the SO's Terms & Conditions.
      key: "client_drg",
      label: "Client Scope BOI",
      thClass: "whitespace-nowrap",
      cell: (g) => {
        const links = splitLinks(str(g.head.client_drawing_link));
        if (links.length === 0) return <span className="text-muted">{str(g.head.client_scope_boi) === "No" ? "No" : "—"}</span>;
        return (
          <span className="flex flex-col items-start gap-0.5">
            {links.map((l, i) =>
              isWebLink(l) ? (
                <a key={i} href={l} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary hover:underline">
                  <FileText className="h-3.5 w-3.5" />
                  {links.length > 1 ? `Doc ${i + 1}` : "Open"}
                </a>
              ) : (
                <span key={i} className="text-xs text-foreground">{l}</span>
              )
            )}
          </span>
        );
      },
    },
    {
      key: "state",
      label: "SO Status",
      thClass: "whitespace-nowrap",
      // Closed once Drawing is done with every EC on it.
      cell: (g) =>
        g.head.so_drawing_closed ? (
          <span className="flex flex-col items-start gap-0.5">
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Closed</span>
            {str(g.head.so_drawing_closed_date) && (
              <span className="whitespace-nowrap text-[11px] text-muted">{formatDate(g.head.so_drawing_closed_date)}</span>
            )}
          </span>
        ) : (
          <span className="flex flex-col items-start gap-0.5">
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">Open</span>
            {/* Overdue while Drawing still owes something (GAD / curve not sent, parts not all drawn). */}
            {!g.head.so_drawing_sent && <TargetNote target={g.head.drg_readiness_date} until={todayIso()} />}
          </span>
        ),
      list: true,
    },
    {
      key: "assignee",
      label: "Assigned to",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      // The Drawing member who has the SO.
      cell: (g) => (
        <DrawingAssignCell orderId={str(g.head.order_id)} assignee={assignees[str(g.head.order_id)]} members={members} canEdit={canEdit} />
      ),
      list: true,
    },
    {
      key: "checker",
      label: "Checked by",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      // The Drawing member who checks the SO's drawings.
      cell: (g) => (
        <DrawingAssignCell role="checker" orderId={str(g.head.order_id)} assignee={checkers[str(g.head.order_id)]} members={members} canEdit={canEdit} />
      ),
      list: true,
    },
    {
      key: "pendency",
      label: "Pendency Reason",
      thClass: "whitespace-nowrap",
      // Why an open SO is still pending, with remarks; a closed one has none.
      cell: (g) =>
        g.head.so_drawing_closed ? (
          <span className="text-muted">—</span>
        ) : (
          <PendencyCell
            orderId={str(g.head.order_id)}
            soLabel={str(g.head.so_no) || `#${str(g.head.sl_no)}`}
            dept="drawing"
            pendency={pendency[str(g.head.order_id)]}
            canEdit={canEdit}
          />
        ),
    },
  ];
  const ecCols: Col<Row>[] = [
    {
      key: "ec",
      label: "EC No.",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border whitespace-nowrap font-semibold",
      cell: (row) => (
        <>
          {str(row.ec_no) || "—"}
          <EcLink href={row.ec_link} at={row.ec_link_at} links={row.ec_links} newestFirst />
        </>
      ),
    },
    {
      key: "ecdate",
      label: "EC Date",
      head: <SortHeader label="EC Date" sortKey="ec_date" />,
      tdClass: "whitespace-nowrap text-muted",
      cell: (row) => formatDate(row.ec_date),
    },
    { key: "pump", label: "Pump Type", tdClass: "whitespace-nowrap", cell: (row) => str(row.pump_type) || "—" },
    { key: "model", label: "Internal Model", tdClass: "whitespace-nowrap", cell: (row) => str(row.internal_model) || "—" },
    {
      key: "std",
      label: "STD / Non STD",
      thClass: "whitespace-nowrap",
      cell: (row) => <GadStandardCell required={row.part_drawing} parts={partsOf(row)} canEdit={canEdit} onOpen={() => setStdFor(str(row.id))} />,
    },
    { key: "gad", label: "GAD & Base Plate", cell: (row) => <DocCell row={row} doc="GAD" onOpen={() => open(str(row.id), "GAD")} /> },
    {
      key: "curve",
      label: "Performance Curve",
      cell: (row) =>
        wantsCurve(row) ? (
          <DocCell row={row} doc="Performance Curve" onOpen={() => open(str(row.id), "Performance Curve")} />
        ) : (
          <span className="text-xs text-muted">Not required</span>
        ),
    },
    {
      // The EC's purchase documents, each with its own status and version; Drawing can set which.
      key: "purchase_docs",
      label: "Purchase Docs Status",
      cell: (row) => {
        const docs = purchaseDocsOf(row);
        const edit = canEdit && <PurchaseDocsEditButton ec={row} label={[str(row.so_no), `EC ${str(row.ec_no) || "—"}`].filter(Boolean).join(" · ")} />;
        if (docs.length === 0)
          return (
            <span className="inline-flex items-center gap-1">
              <span className="text-xs text-muted">{str(row.purchase_docs_required) === "No" ? "Not required" : "Not set"}</span>
              {edit}
            </span>
          );
        return (
          <span className="flex items-start gap-1">
            <span className="flex flex-col items-start gap-1.5">
              {docs.map((d) => (
                <span key={d} className="flex flex-col items-start gap-0.5">
                  <span className="text-[11px] font-semibold text-foreground">{d}</span>
                  <DocCell row={row} doc={d} onOpen={() => open(str(row.id), d)} />
                </span>
              ))}
            </span>
            {edit}
          </span>
        );
      },
    },
    {
      key: "part",
      label: "Part Drawing",
      cell: (row) =>
        wantsParts(row) ? (
          <button type="button" onClick={() => open(str(row.id), "Part Drawing")} title="Open part drawings" className="text-left">
            <PartDrawingCell required={row.part_drawing} parts={partsOf(row)} ecLink={row.ec_link} />
          </button>
        ) : (
          <span className="text-xs text-muted">Not required</span>
        ),
    },
    {
      key: "actions",
      label: "Actions",
      head: null,
      tdClass: "whitespace-nowrap",
      cell: (row) => (
        <span className="inline-flex items-center gap-2">
          <button
            type="button"
            onClick={() => open(str(row.id), "GAD")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            <PenTool className="h-3.5 w-3.5" />
            Drawings
          </button>
          <DeptCompleteCheck
            scopeId={str(row.id)}
            dept="drawing"
            label={str(row.ec_no ?? row.id)}
            completion={completionFor(completions, "drawing", str(row.id), true)}
            canEdit={canEdit}
          />
        </span>
      ),
    },
  ];
  const headOf = <R,>(c: SplitCol<R>) => ("head" in c ? c.head : c.label);
  // Split view (not inside a pop-up): the SO picked, the first until another is.
  const split = splitView && !embedded;
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // A reminder or notification (?focus=) picks its SO; else the first.
  const focusGroup = split
    ? (soGroups.find((g) => g.key === focusKey) ?? soGroups.find((g) => String(g.head.order_id ?? "") === focusOrderId) ?? soGroups[0] ?? null)
    : null;
  const listCols = soCols.filter((c) => c.list);

  return (
    <div>
      <div className={embedded ? "hidden" : "mb-3"}>
        {filterOptions ? (
          <OrderListFilterBar
            options={filterOptions}
            total={queue.total}
            dept="drawing"
            hasTarget={DEPT_VIEWS["drawing"].hasTarget}
            searchPlaceholder="Search SO, EC…"
            noTypeFilter
            noStatusFilter
            extraKeys={[...Object.values(DRAWING_FILTER_KEYS), PENDENCY.drawing.key, DRAWING_ASSIGNEE_KEY]}
            extraFilters={
              <>
                <MultiSelectFilter
                  label="SO status"
                  allLabel="Any"
                  options={SO_STATES}
                  selected={getList(DRAWING_FILTER_KEYS.so)}
                  onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.so]: next })}
                />
                <MultiSelectFilter
                  label="GAD & Base Plate"
                  allLabel="Any"
                  options={GAD_STATUSES}
                  selected={getList(DRAWING_FILTER_KEYS.gad)}
                  onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.gad]: next })}
                />
                <MultiSelectFilter
                  label="Performance Curve"
                  allLabel="Any"
                  options={CURVE_STATUSES}
                  selected={getList(DRAWING_FILTER_KEYS.curve)}
                  onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.curve]: next })}
                />
                <MultiSelectFilter
                  label="Part Drawing"
                  allLabel="Any"
                  options={PART_STATUSES}
                  selected={getList(DRAWING_FILTER_KEYS.part)}
                  onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.part]: next })}
                />
                <MultiSelectFilter
                  label="STD / Non STD"
                  allLabel="Any"
                  options={STD_CHOICES}
                  selected={getList(DRAWING_FILTER_KEYS.std)}
                  onChange={(next) => setParams({ [DRAWING_FILTER_KEYS.std]: next })}
                />
                <MultiSelectFilter
                  label="Assigned to"
                  allLabel="Anyone"
                  options={[...members.map((m) => m.full_name), "Unassigned"]}
                  // The URL holds member ids (and "none"); the list shows names.
                  selected={getList(DRAWING_ASSIGNEE_KEY).map((v) =>
                    v === DRAWING_UNASSIGNED ? "Unassigned" : (members.find((m) => m.id === v)?.full_name ?? v)
                  )}
                  onChange={(next) =>
                    setParams({
                      [DRAWING_ASSIGNEE_KEY]: next.map((n) =>
                        n === "Unassigned" ? DRAWING_UNASSIGNED : (members.find((m) => m.full_name === n)?.id ?? n)
                      ),
                    })
                  }
                />
                <MultiSelectFilter
                  label="Pendency reason"
                  allLabel="Any"
                  options={PENDENCY.drawing.reasons}
                  selected={getList(PENDENCY.drawing.key)}
                  onChange={(next) => setParams({ [PENDENCY.drawing.key]: next })}
                />
              </>
            }
          />
        ) : (
          <UrlSearchInput placeholder="Search SO, EC…" />
        )}
      </div>

      {!embedded && <KpiStrip cards={kpis} />}

      <SplitShell
        split={split}
        focusKey={focusGroup?.key ?? null}
        focusLabel={focusGroup ? str(focusGroup.head.so_no) || `#${str(focusGroup.head.sl_no)}` : null}
        list={
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        {/* The header row stays under the top bar as the page scrolls (AppShell). */}
        <div className="overflow-x-auto" data-sticky-head={embedded ? undefined : ""}>
          {split ? (
            // Split view: the SO's identity and state; the rest is the panel's.
            <table className="w-full text-sm">
              <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
                <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {listCols.map((c) => (
                    <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`} style={c.thStyle}>{headOf(c)}</th>
                  ))}
                  <th className="px-3 py-2">ECs</th>
                </tr>
              </thead>
              <tbody>
                {soGroups.length === 0 && (
                  <tr>
                    <td colSpan={listCols.length + 1} className="px-4 py-10 text-center text-sm text-muted">
                      {emptyMessage}
                    </td>
                  </tr>
                )}
                {soGroups.map((g) => (
                  <tr
                    key={g.key}
                    data-focus-row={str(g.head.order_id)}
                    onClick={() => setFocusKey(g.key)}
                    className={`cursor-pointer text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${
                      focusGroup?.key === g.key ? "outline-2 -outline-offset-2 outline-primary/50" : ""
                    } ${focusClass(str(g.head.order_id))}`}
                  >
                    {listCols.map((c) => (
                      <td key={c.key} className={`border-b border-card-border px-3 py-2 align-top ${c.tdClass ?? ""}`} style={c.tdStyle}>
                        {c.cell(g)}
                      </td>
                    ))}
                    <td className="border-b border-card-border px-3 py-2 align-top tabular-nums">{g.ecs.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[1600px] text-sm">
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-muted">
                <th colSpan={soCols.length} className="px-3 pt-2.5 pb-1">SO</th>
                <th colSpan={ecCols.length} className="border-l border-card-border px-3 pt-2.5 pb-1 text-center">EC</th>
              </tr>
              <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                {[...soCols, ...ecCols].map((c) => (
                  <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`} style={c.thStyle}>{headOf(c as SplitCol<unknown>)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {soGroups.length === 0 && (
                <tr>
                  <td colSpan={soCols.length + ecCols.length} className="px-4 py-10 text-center text-sm text-muted">
                    {emptyMessage}
                  </td>
                </tr>
              )}
              {soGroups.map((g) => {
                const span = g.ecs.length;
                const soCell = "px-3 py-2 align-top border-b border-card-border";
                return (
                  <Fragment key={g.key}>
                    {g.ecs.map((row, k) => {
                      const last = k === g.ecs.length - 1;
                      const ecCell = `px-3 py-2 align-top ${last ? "border-b border-card-border" : "border-b border-card-border/50"}`;
                      const ecId = str(row.id);
                      return (
                        <tr
                          key={ecId}
                          data-focus-row={ecId}
                          className={`text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${focusClass(ecId)}`}
                        >
                          {k === 0 &&
                            soCols.map((c, i) => (
                              <td
                                key={c.key}
                                rowSpan={span}
                                data-focus-row={i === 0 ? str(g.head.order_id) : undefined}
                                className={`${soCell} ${c.tdClass ?? ""} ${i === 0 ? focusClass(str(g.head.order_id)) : ""}`}
                                style={c.tdStyle}
                              >
                                {c.cell(g)}
                              </td>
                            ))}
                          {ecCols.map((c) => (
                            <td key={c.key} className={`${ecCell} ${c.tdClass ?? ""}`} style={c.tdStyle}>
                              {c.cell(row)}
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
          )}
        </div>
        {!embedded && <UrlPagination page={queue.page} totalPages={queue.totalPages} from={queue.from} to={queue.to} total={queue.total} />}
      </div>
        }
        panel={
          focusGroup ? (
            <>
              <PanelSection title="SO">
                <Portrait cols={soCols} row={focusGroup} />
              </PanelSection>
              {/* The ECs: all, or one picked from the chips. */}
              <EcFocus key={focusGroup.key} ecs={focusGroup.ecs} keyOf={(ec) => str(ec.id)} labelOf={(ec) => str(ec.ec_no) || "—"}>
                {(ec) => (
                <PanelSection key={str(ec.id)} title={`EC ${str(ec.ec_no) || "—"}`}>
                  <Portrait cols={ecCols} row={ec} />
                </PanelSection>
                )}
              </EcFocus>
            </>
          ) : null
        }
      />

      {(() => {
        const ec = drawingsFor ? rows.find((r) => r.id === drawingsFor) : null;
        if (!ec) return null;
        const docs: DrawingTab[] = [...docsFor(ec), ...(wantsParts(ec) ? (["Part Drawing"] as const) : [])];
        const doc = docs.includes(docFor) ? docFor : "GAD";
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Drawings of ${str(ec.ec_no) || "EC"}`}
            className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
            onClick={() => setDrawingsFor(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-foreground">Drawings · EC {str(ec.ec_no) || "—"}</h2>
                  <p className="text-xs text-muted">
                    {[ec.so_no, ec.client_name, ec.pump_type, ec.internal_model].map(str).filter(Boolean).join(" · ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawingsFor(null)}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div role="tablist" aria-label="Documents" className="mb-4 flex flex-wrap gap-2">
                {docs.map((d) => {
                  const on = d === doc;
                  const st =
                    d === "Part Drawing"
                      ? (() => {
                          const p = partDrawingStatus(ec.part_drawing, partsOf(ec), ec.ec_link);
                          return { version: 0, label: p ? `${p.label} · ${p.done}/${p.total}` : "" };
                        })()
                      : drawingDocStatus(versionsOf(ec), d, ec.gad_required, ec.ec_link);
                  return (
                    <button
                      key={d}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setDocFor(d)}
                      className={`inline-flex flex-col items-start rounded-lg border px-3 py-1.5 text-left transition-colors ${
                        on ? "border-primary bg-primary text-primary-foreground" : "border-input-border text-foreground hover:bg-background"
                      }`}
                    >
                      <span className="text-sm font-semibold">{docLabel(d)}</span>
                      <span className={`text-[11px] ${on ? "text-primary-foreground/80" : "text-muted"}`}>
                        {st.version ? `${versionLabel(st.version)} · ` : ""}
                        {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              {doc === "Part Drawing" ? (
                <PartProgress key={`${str(ec.id)}:parts`} itemId={str(ec.id)} parts={partsOf(ec)} canEdit={canEdit} />
              ) : (
                <DocVersions
                  key={`${str(ec.id)}:${doc}`}
                  ec={ec}
                  doc={doc}
                  canEdit={canEdit}
                  siblings={
                    rows.filter(
                      (r) => str(r.order_id) === str(ec.order_id) && str(r.id) !== str(ec.id) && (!isPurchaseDoc(doc) || purchaseDocsOf(r).includes(doc))
                    ).length
                  }
                />
              )}
            </div>
          </div>
        );
      })()}

      {(() => {
        const ec = stdFor ? rows.find((r) => r.id === stdFor) : null;
        if (!ec) return null;
        return (
          <PartPickerModal
            key={str(ec.id)}
            itemId={str(ec.id)}
            label={[str(ec.so_no), `EC ${str(ec.ec_no) || "—"}`].filter(Boolean).join(" · ")}
            pumpType={ec.pump_type}
            required={ec.part_drawing}
            parts={partsOf(ec)}
            canEdit={canEdit}
            onClose={() => setStdFor(null)}
          />
        );
      })()}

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

const TONE: Record<DrawingStatusTone, string> = {
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  part: "bg-sky-50 text-sky-700 ring-sky-200",
  pending: "bg-amber-50 text-amber-700 ring-amber-200",
  rework: "bg-rose-50 text-rose-700 ring-rose-200",
  awaited: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-white/10 dark:text-slate-300 dark:ring-white/15",
};

function StatusPill({ label, tone }: { label: string; tone: DrawingStatusTone }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONE[tone]}`}>
      {tone === "done" && <CheckCircle2 className="h-3 w-3" />}
      {label}
    </span>
  );
}

/** A document on the front: its status, its version and the date that matters. */
function DocCell({ row, doc, onOpen }: { row: Row; doc: DrawingDocType; onOpen: () => void }) {
  const versions = drawingVersions(versionsOf(row), doc);
  const st = drawingDocStatus(versionsOf(row), doc, row.gad_required, row.ec_link);
  const last = versions[versions.length - 1];
  const when = last
    ? yes(last.issued_to_production) && last.issued_to_production_date
      ? `Planning ${formatDate(last.issued_to_production_date)}`
      : last.approved_date && str(last.approved)
        ? `${yes(last.approved) ? "Approved" : "Returned"} ${formatDate(last.approved_date)}`
        : last.issued_to_client_date
          ? `Sent ${formatDate(last.issued_to_client_date)}`
          : ""
    : "";
  return (
    <button type="button" onClick={onOpen} title={`Open ${docLabel(doc)}`} className="flex flex-col items-start gap-0.5 text-left">
      {<StatusPill label={st.label} tone={st.tone} />}
      <span className="text-[11px] text-muted">{[st.version ? versionLabel(st.version) : "", when].filter(Boolean).join(" · ")}</span>
    </button>
  );
}

/** One document's versions: a button per version on top, the chosen one below. */
function DocVersions({ ec, doc, canEdit, siblings = 0 }: { ec: Row; doc: DrawingDocType; canEdit: boolean; siblings?: number }) {
  const router = useRouter();
  const versions = drawingVersions(versionsOf(ec), doc);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // GAD not required: the form open, and its remark as typed (null: untouched).
  const [marking, setMarking] = useState(false);
  const [gadRemark, setGadRemark] = useState<string | null>(null);
  const shown = versions.find((v) => str(v.id) === picked) ?? versions[versions.length - 1];
  const latest = versions[versions.length - 1];
  // A new version follows a resubmit; the first one starts the document.
  const canAdd = canEdit && (!latest || str(latest.approved).toLowerCase() === "no");
  // A GAD is saved only once the EC is called Standard or Non Standard.
  const stdMissing = doc === "GAD" && !gadStandardOf(ec.part_drawing);

  async function addVersion() {
    setBusy(true);
    setError(null);
    const res = await addOrderChildAction(str(ec.id), "order_drawing_revisions", doc);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.id) setPicked(res.id);
    router.refresh();
  }

  // GAD only: Drawing may say this EC needs none.
  const gadOff = doc === "GAD" && str(ec.gad_required) === "No";
  async function setGadRequired(required: boolean, remarks?: string) {
    setBusy(true);
    setError(null);
    const res = await setGadRequiredAction(str(ec.id), required, remarks);
    setBusy(false);
    if (!res.ok) setError(res.error);
    else {
      setMarking(false);
      setGadRemark(null);
      router.refresh();
    }
  }
  if (gadOff) {
    const savedRemark = str(ec.gad_remarks);
    return (
      <div className="space-y-3">
        <p className="rounded-lg border border-card-border bg-background px-3 py-2 text-sm text-foreground">
          <span className="font-semibold">GAD & Base Plate not required</span> for this EC — nothing to send; it counts as done for Drawing.
        </p>
        {/* Why it needs none: Drawing's remark, editable while it stays not required. */}
        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">Remarks</label>
          {canEdit ? (
            <div className="flex flex-wrap items-start gap-2">
              <textarea
                value={gadRemark ?? savedRemark}
                onChange={(e) => setGadRemark(e.target.value)}
                rows={2}
                placeholder="Why the GAD & Base Plate is not required"
                className="min-w-[16rem] flex-1 rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
              />
              {gadRemark !== null && gadRemark.trim() !== savedRemark && (
                <button
                  type="button"
                  onClick={() => setGadRequired(false, gadRemark)}
                  disabled={busy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save remark
                </button>
              )}
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-sm text-foreground">{savedRemark || "—"}</p>
          )}
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setGadRequired(true)}
            disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border px-3 text-sm font-medium text-foreground hover:bg-background disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            GAD & Base Plate is required after all
          </button>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {doc === "GAD" && canEdit && !marking && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setMarking(true)}
            disabled={busy}
            className="text-xs font-medium text-muted underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
          >
            GAD & Base Plate not required for this EC
          </button>
        </div>
      )}
      {/* Marking it not required: a remark on why, then confirm. */}
      {doc === "GAD" && canEdit && marking && (
        <div className="space-y-2 rounded-lg border border-card-border bg-background p-3">
          <p className="text-sm text-foreground">Mark this EC&apos;s GAD & Base Plate as not required? It then counts as done for Drawing.</p>
          <textarea
            autoFocus
            value={gadRemark ?? ""}
            onChange={(e) => setGadRemark(e.target.value)}
            rows={2}
            placeholder="Remarks — why the GAD & Base Plate is not required (optional)"
            className="w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setMarking(false);
                setGadRemark(null);
              }}
              disabled={busy}
              className="inline-flex h-9 items-center rounded-lg border border-input-border px-3 text-sm font-medium text-foreground hover:bg-surface disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setGadRequired(false, gadRemark ?? "")}
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Mark not required
            </button>
          </div>
        </div>
      )}
      {stdMissing && canEdit && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Choose <span className="font-semibold">STD / Non STD</span> for this EC first (STD / Non STD column): a GAD version can&apos;t be saved without it.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {versions.map((v, i) => {
          const on = shown && str(v.id) === str(shown.id);
          const st = drawingDocStatus([v], doc);
          return (
            <button
              key={str(v.id)}
              type="button"
              onClick={() => setPicked(str(v.id))}
              className={`inline-flex flex-col items-start rounded-lg border px-3 py-1.5 text-left transition-colors ${
                on ? "border-primary bg-primary/10 text-foreground" : "border-input-border text-foreground hover:bg-background"
              }`}
            >
              <span className="text-sm font-semibold">{versionLabel(i + 1)}</span>
              <span className="text-[11px] text-muted">{st.label}</span>
            </button>
          );
        })}
        {canAdd && (
          <button
            type="button"
            onClick={addVersion}
            disabled={busy || stdMissing}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-dashed border-primary/50 px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {latest ? `New version ${versionLabel(versions.length + 1)}` : `Start ${versionLabel(1)}`}
          </button>
        )}
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      {shown ? (
        <VersionForm
          key={str(shown.id)}
          version={shown}
          number={versions.findIndex((v) => str(v.id) === str(shown.id)) + 1}
          latest={str(shown.id) === str(latest?.id)}
          ec={ec}
          doc={doc}
          canEdit={canEdit}
          siblings={siblings}
        />
      ) : (
        <p className="rounded-xl border border-dashed border-card-border px-4 py-8 text-center text-sm text-muted">
          No version of the {docLabel(doc)} yet.
        </p>
      )}
    </div>
  );
}

const input =
  "h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:bg-background disabled:text-muted";

function Step({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Choice({
  value,
  options,
  onChange,
  disabled,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" className="inline-flex h-10 rounded-lg border border-input-border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${
            value === o.value ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const VERSION_FIELDS = [
  "issued_to_client",
  "issued_to_client_date",
  "doc_link",
  "approved",
  "approved_date",
  "resubmit_reason",
  "issued_to_production",
  "issued_to_production_date",
  "planning_link",
  "remarks",
] as const;

/** One version, filled in order: sent to the client, the client's answer, the workshop (GAD). */
function VersionForm({
  version,
  number,
  latest,
  ec,
  doc,
  canEdit,
  siblings = 0,
}: {
  version: Row;
  number: number;
  latest: boolean;
  ec: Row;
  doc: DrawingDocType;
  canEdit: boolean;
  /** The SO's other pump ECs on the page: one click gives them this version too. */
  siblings?: number;
}) {
  const router = useRouter();
  const initial = () =>
    Object.fromEntries(
      VERSION_FIELDS.map((k) => {
        const raw = str(version[k]);
        if (k.endsWith("_date")) return [k, raw.slice(0, 10)];
        if (k === "remarks" || k === "planning_link" || k === "doc_link" || k === "resubmit_reason") return [k, raw];
        return [k, raw.trim().toLowerCase() === "yes" ? "Yes" : raw.trim().toLowerCase() === "no" ? "No" : ""];
      })
    ) as Record<string, string>;
  const [v, setV] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (k: string, value: string) => {
    setV((p) => ({ ...p, [k]: value }));
    setSaved(false);
  };
  const dirty = JSON.stringify(v) !== JSON.stringify(initial());
  const ro = !canEdit;
  const gad = doc === "GAD";
  // A purchase document goes to the client with its SharePoint links.
  const withLinks = doc !== "GAD" && doc !== "Performance Curve";
  const sent = v.issued_to_client === "Yes";
  const approved = sent && v.approved === "Yes";
  const live = drawingDocStatus([{ ...v, doc_type: doc }], doc);

  const [note, setNote] = useState<string | null>(null);
  async function save(toAll = false) {
    setSaving(true);
    setError(null);
    setNote(null);
    // A later step means nothing without the one before it.
    const out: Record<string, string> = { ...v };
    if (!sent) Object.assign(out, { issued_to_client_date: "", approved: "", approved_date: "" });
    if (out.approved === "") out.approved_date = "";
    if (!(sent && out.approved === "No")) out.resubmit_reason = "";
    out.resubmit_reason = out.resubmit_reason.trim();
    if (sent && out.approved === "No" && !out.resubmit_reason) {
      setSaving(false);
      setError("Say why the client asked to resubmit.");
      return;
    }
    if (!(sent && out.approved === "Yes") || !gad) Object.assign(out, { issued_to_production: "", issued_to_production_date: "" });
    if (out.issued_to_production !== "Yes") Object.assign(out, { issued_to_production_date: "", planning_link: "" });
    const planningLinks = splitLinks(out.planning_link);
    out.planning_link = planningLinks.join("\n");
    const docLinks = withLinks ? splitLinks(out.doc_link) : [];
    out.doc_link = docLinks.join("\n");
    if (!planningLinks.every(isWebLink) || !docLinks.every(isWebLink)) {
      setSaving(false);
      setError("Each SharePoint link must start with https://");
      return;
    }
    const res = dirty || !toAll ? await updateOrderChildAction(str(version.id), "order_drawing_revisions", out, str(ec.id)) : { ok: true as const };
    if (!res.ok) {
      setSaving(false);
      setError(res.error);
      return;
    }
    // The same version on every other pump EC of the SO.
    if (toAll) {
      const all = await applyDrawingVersionToSoAction(str(ec.id), doc, number, out);
      if (!all.ok) {
        setSaving(false);
        setError(all.error);
        return;
      }
      setNote(
        `Applied to ${all.applied} other EC${all.applied === 1 ? "" : "s"}` +
          (all.skipped.length ? ` · skipped ${all.skipped.join(", ")}` : "")
      );
    }
    setSaving(false);
    setSaved(true);
    router.refresh();
  }

  async function remove() {
    if (!window.confirm(`Delete ${docLabel(doc)} ${versionLabel(number)}?`)) return;
    setSaving(true);
    const res = await deleteOrderChildAction(str(version.id), "order_drawing_revisions", str(ec.id));
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-background/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <FileText className="h-4 w-4" />
          </span>
          <div>
            <p className="text-base font-semibold text-foreground">
              {docLabel(doc)} · {versionLabel(number)}
            </p>
            <p className="text-xs text-muted">{latest ? "Latest version" : "Earlier version"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusPill label={live.label} tone={live.tone} />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Step icon={<Send className="h-4 w-4" />} title="Sent to client">
          <div className="flex flex-wrap items-end gap-3">
            <Choice
              value={sent ? "Yes" : "No"}
              options={[
                { value: "No", label: "No" },
                { value: "Yes", label: "Yes" },
              ]}
              onChange={(x) => set("issued_to_client", x === "Yes" ? "Yes" : "")}
              disabled={ro}
            />
            {sent && (
              <label className="block min-w-[10rem] flex-1">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Sent Date</span>
                <input type="date" value={v.issued_to_client_date} onChange={(e) => set("issued_to_client_date", e.target.value)} disabled={ro} className={input} />
              </label>
            )}
            {withLinks && (
              <label className="block w-full">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">SharePoint Links, one on each line</span>
                {ro ? (
                  <span className="flex flex-col gap-0.5">
                    {splitLinks(v.doc_link).length === 0 && <span className="text-sm text-muted">—</span>}
                    {splitLinks(v.doc_link).map((l, i) =>
                      isWebLink(l) ? (
                        <a key={i} href={l} target="_blank" rel="noreferrer" className="break-all text-sm font-semibold text-primary hover:underline">
                          {l}
                        </a>
                      ) : (
                        <span key={i} className="text-sm">{l}</span>
                      )
                    )}
                  </span>
                ) : (
                  <textarea
                    value={v.doc_link}
                    onChange={(e) => set("doc_link", e.target.value)}
                    rows={2}
                    placeholder="https://…sharepoint.com/…"
                    className={`${input} h-auto py-2`}
                  />
                )}
              </label>
            )}
          </div>
        </Step>

        <Step icon={<CheckCircle2 className="h-4 w-4" />} title="Client response">
          {sent ? (
            <div className="flex flex-wrap items-end gap-3">
              <Choice
                value={v.approved}
                options={[
                  { value: "", label: "Pending" },
                  { value: "Yes", label: "Approved" },
                  { value: "No", label: "Resubmit" },
                ]}
                onChange={(x) => set("approved", x)}
                disabled={ro}
              />
              {v.approved !== "" && (
                <label className="block min-w-[10rem] flex-1">
                  <span className="mb-1 block text-xs font-medium text-muted-foreground">
                    {v.approved === "Yes" ? "Approved Date" : "Returned Date"}
                  </span>
                  <input type="date" value={v.approved_date} onChange={(e) => set("approved_date", e.target.value)} disabled={ro} className={input} />
                </label>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">Once the version is sent to the client.</p>
          )}
          {sent && v.approved === "No" && (
            <label className="mt-3 block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Reason for Resubmit <span className="text-rose-600">*</span>
              </span>
              <textarea
                value={v.resubmit_reason}
                onChange={(e) => set("resubmit_reason", e.target.value)}
                disabled={ro}
                rows={2}
                placeholder="What the client asked to change…"
                className={`${input} h-auto py-2`}
              />
            </label>
          )}
          {sent && v.approved === "No" && latest && (
            <p className="mt-2 text-xs text-rose-700">Client asked to resubmit — save, then start the next version.</p>
          )}
        </Step>

        {gad && (
          <Step icon={<CalendarCheck className="h-4 w-4" />} title="Issued to Planning">
            {approved ? (
              <div className="flex flex-wrap items-end gap-3">
                <Choice
                  value={v.issued_to_production === "Yes" ? "Yes" : "No"}
                  options={[
                    { value: "No", label: "No" },
                    { value: "Yes", label: "Yes" },
                  ]}
                  onChange={(x) => set("issued_to_production", x === "Yes" ? "Yes" : "")}
                  disabled={ro}
                />
                {v.issued_to_production === "Yes" && (
                  <label className="block min-w-[10rem] flex-1">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">Issued Date</span>
                    <input
                      type="date"
                      value={v.issued_to_production_date}
                      onChange={(e) => set("issued_to_production_date", e.target.value)}
                      disabled={ro}
                      className={input}
                    />
                  </label>
                )}
                {v.issued_to_production === "Yes" && (
                  <label className="block w-full">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">SharePoint Links, one on each line</span>
                    <textarea
                      value={v.planning_link}
                      onChange={(e) => set("planning_link", e.target.value)}
                      disabled={ro}
                      rows={2}
                      placeholder="https://…sharepoint.com/…"
                      className={`${input} h-auto py-2`}
                    />
                  </label>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted">Once the client approves the GAD.</p>
            )}
          </Step>
        )}

        <label className={`block ${gad ? "" : "md:col-span-2"}`}>
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Remarks</span>
          <textarea
            value={v.remarks}
            onChange={(e) => set("remarks", e.target.value)}
            disabled={ro}
            rows={3}
            className={`${input} h-auto py-2`}
            placeholder="Client comments, what changed in this version…"
          />
        </label>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {latest && !sent ? (
            <button
              type="button"
              onClick={remove}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete version
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3">
            {error && <span className="text-sm text-rose-600">{error}</span>}
            {saved && !dirty && <span className="text-sm text-emerald-700">{note ?? "Saved"}</span>}
            {siblings > 0 && (
              <button
                type="button"
                onClick={() => save(true)}
                disabled={saving}
                title={`Save this ${docLabel(doc)} ${versionLabel(number)} on every pump EC of this SO`}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
              >
                Save to all {siblings + 1} ECs
              </button>
            )}
            <button
              type="button"
              onClick={() => save()}
              disabled={saving || !dirty}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Today in India, as YYYY-MM-DD. */
function todayIso(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Against the Drawing target: an open SO past it is overdue by so many days;
 * a closed one that closed after it was late by so many.
 */
function TargetNote({ target, until, closed = false }: { target: unknown; until: unknown; closed?: boolean }) {
  const t = str(target).slice(0, 10);
  const u = str(until).slice(0, 10);
  if (!t || !u) return null;
  const days = Math.round((Date.parse(u) - Date.parse(t)) / 86400000);
  if (days <= 0) return null;
  return (
    <span className="whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
      {closed ? `Late by ${days}d` : `Overdue ${days}d`}
    </span>
  );
}
