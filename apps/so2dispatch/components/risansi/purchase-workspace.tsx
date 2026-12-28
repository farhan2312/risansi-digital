"use client";

import { EcLink } from "./ec-link";
import { KpiStrip } from "./kpi-strip";
import type { KpiCard } from "@/lib/kpis";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { History, MessageSquare, PackageSearch, Truck, X } from "lucide-react";
import type { BoiVendor, PurchaseQueueRow } from "@/lib/orders";
import { VendorsModal } from "./vendors-modal";
import { isCentral } from "@/lib/roles";
import { BoiItemForm } from "./boi-item-form";
import { SortHeader } from "./sort-header";
import { LotTbdCell } from "./lot-tbd-cell";
import { HoldBadge } from "./hold-badge";
import { VersionTag } from "./version-tag";
import { boiInHand, boiStatus, dispatchRowTone } from "@/lib/dept-view";
import { UrlPagination, UrlSearchInput, UrlTabs, useUrlTable } from "./url-table";
import { OrderListFilterBar } from "./order-list-filter-bar";
import type { OrderListOptions } from "@/lib/orders";
import { DEPT_VIEWS } from "@/lib/dept-view";
import { useConsumeFocusParam, useFocusRow } from "./use-focus-row";
import type { PageResult } from "@/lib/pagination";
import { OrderThreadModal } from "./order-thread-modal";
import { completionFor, DeptCompleteCheck } from "./dept-complete-check";
import type { DeptCompletion } from "@/lib/dept-completion";
import { MultiSelectFilter } from "./multi-select-filter";
import { PendencyCell } from "./pendency-cell";
import { PENDENCY, type Pendency } from "@/lib/pendency";
import { BOI_ITEMS, BOI_STATUSES, PURCHASE_FILTER_KEYS, PURCHASE_STATES, STD_STATES } from "@/lib/purchase-filter";
import { gadStandardOf } from "@/lib/part-drawings";
import { EcFocus, PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";
import { DispatchStatusWithReason } from "./dispatch-status-pill";
import type { PurchaseDocState } from "@/lib/purchase-docs";
import { isWebLink } from "@/lib/doc-links";
import { versionLabel } from "@/lib/dept-view";
import { ReportDialogButton } from "./report-dialog";
import { useSearchParams } from "next/navigation";

type Row = Record<string, unknown>;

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


export function PurchaseWorkspace({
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
  vendors = [],
  vendorList = [],
  embedded = false,
  pendency = {},
  split: splitView = false,
}: {
  /** Split view (the profile menu's): the SO list on the left, the SO picked upright on the right. */
  split?: boolean;
  /** Why each Open SO is still pending with Purchase, by SO id. */
  pendency?: Record<string, Pendency>;
  /** Purchase's vendor list, with the items each supplies. */
  vendorList?: BoiVendor[];
  /** Inside a pop-up (the Orders list's): one SO's rows — no filter bar, cards or paging. */
  embedded?: boolean;
  /** The vendors items have been ordered from, for the Vendor filter. */
  vendors?: string[];
  /** The summary cards under the filter bar. */
  kpis?: KpiCard[];
  // One server-fetched page of SOs, with every EC of those SOs.
  queue: PageResult<PurchaseQueueRow>;
  canEdit: boolean;
  openItemId?: string;
  // Deep-link from the discussion icon: open this SO's thread on load.
  openThreadId?: string;
  // The SO a notification deep link resolved to — scrolled to and highlighted.
  focusOrderId?: string;
  // The viewer's role — decides which discussion lane they get.
  role: string;
  // Unread discussion messages keyed by order id, for the row badge.
  unreadThreads?: Record<string, number>;
  // Purchase's sign-offs for the SOs on this page.
  completions?: DeptCompletion[];
  // Facet values for the filter bar; omitted, the plain search box stays.
  filterOptions?: OrderListOptions;
  // Drawing documents shared with Purchase, per EC id.
  drawingDocCounts?: Record<string, number>;
}) {
  const rows = queue.rows;
  const { get: getParam, getList, setParams } = useUrlTable();
  // SO view (each SO with its ECs) or BOI view (one row per bought-out item).
  const boiView = getParam("view") === "boi";
  // The BOI report carries the page's filters, search and sort (every SO, not this page).
  const searchParams = useSearchParams();
  const boiReportHref = (() => {
    const p = new URLSearchParams(searchParams.toString());
    for (const k of ["page", "edit", "thread", "focus", "view"]) p.delete(k);
    return `/risansi/departments/purchase/boi-report${p.size ? `?${p}` : ""}`;
  })();
  // An empty table means one of two very different things — say which, so a
  // search that matched nothing isn't read as an empty queue.
  const emptyMessage = getParam("q")
    ? "No orders match your search."
    : "No orders yet.";
  // The EC whose bought-out items are open in the pop-up.
  const [boiFor, setBoiFor] = useState<string | null>(null);
  // …and which of its items is shown (the first until another is picked).
  const [boiItem, setBoiItem] = useState<string | null>(null);
  // A bought-out item whose Vendor Expected Date history is open.
  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [showVendors, setShowVendors] = useState(false);
  const [threadFor, setThreadFor] = useState<{
    orderId: string;
    soLabel: string;
  } | null>(null);

  // Deep link from the discussion icon: open that SO's thread on arrival.
  useEffect(() => {
    if (!openThreadId) return;
    const row = rows.find((r) => String(r.order_id) === openThreadId);
    if (!row) return;
    setThreadFor({
      orderId: openThreadId,
      soLabel: String(row.so_no ?? row.sl_no ?? ""),
    });
  }, [openThreadId, rows]);

  const pageRows = rows;

  useEffect(() => {
    if (!openItemId) return;
    // A notification about an EC opens its bought-out items.
    if (rows.some((r) => r.id === openItemId)) setBoiFor(openItemId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openItemId]);

  const focusClass = useFocusRow([openItemId, focusOrderId], rows.length > 0);
  useConsumeFocusParam(queue.page);



  // Group EC queue rows by SO so the workspace lists one row per SO with a
  // chevron to reveal the ECs and their per-EC "Manage" buttons.
  type SoGroup = { key: string; head: PurchaseQueueRow; ecs: PurchaseQueueRow[] };
  // Purchase is for pumps: a Spare EC has nothing bought out.
  const soGroups: SoGroup[] = Array.from(
    pageRows.filter((r) => String(r.item_type ?? "").trim().toLowerCase() !== "spare").reduce((map, r) => {
      const key = String(r.so_no ?? r.sl_no ?? "");
      const g = map.get(key);
      if (g) g.ecs.push(r);
      else map.set(key, { key, head: r, ecs: [r] });
      return map;
    }, new Map<string, SoGroup>())
  ).map(([, g]) => g);

  // The SO view's columns, listed once: the table draws them across, the split
  // view's panel stands the same ones upright (SO, then each EC).
  const chatButton = (head: PurchaseQueueRow) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setThreadFor({ orderId: String(head.order_id), soLabel: head.so_no ?? String(head.sl_no) });
      }}
      aria-label="Chat"
      title="Chat"
      className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-input-border text-foreground transition-colors hover:bg-background"
    >
      <MessageSquare className="h-3.5 w-3.5" />
      {(unreadThreads[String(head.order_id)] ?? 0) > 0 && (
        <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
          {unreadThreads[String(head.order_id)]}
        </span>
      )}
    </button>
  );
  const soCols: SplitCol<SoGroup>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, tdClass: "font-medium tabular-nums", cell: (g) => g.head.sl_no, list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: "sticky-so whitespace-nowrap",
      tdClass: "sticky-so whitespace-nowrap font-semibold",
      cell: (g) => (
        <>
          {g.head.so_no ?? "—"}
          <VersionTag order={g.head} />
          <HoldBadge order={g.head} />
          <SoFlags g={g} />
        </>
      ),
      list: true,
    },
    {
      key: "so_date",
      label: "SO Date",
      head: <SortHeader label="SO Date" sortKey="so_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => formatDate(g.head.so_date),
    },
    { key: "chat", label: "Chat", cell: (g) => chatButton(g.head) },
    { key: "boi", label: "BOI", cell: (g) => g.head.boi ?? "—" },
    {
      key: "so_category",
      label: "SO Category",
      thClass: "whitespace-nowrap",
      cell: (g) =>
        g.head.so_category ? (
          <span className="flex flex-col items-start gap-0.5">
            <span className="whitespace-nowrap font-medium">{g.head.so_category}</span>
            {g.head.so_category === "Project" && g.head.project_details && (
              <span title={g.head.project_details} className="line-clamp-3 max-w-56 whitespace-pre-wrap text-[11px] text-muted">
                {g.head.project_details}
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      // Which purchase documents the SO asks the client to approve; each EC's status is in its own column.
      key: "purchase_docs_req",
      label: "Purchase Docs",
      thClass: "whitespace-nowrap",
      cell: (g) => {
        // Every document any of its ECs needs.
        const docs = [...new Set(g.ecs.flatMap((e) => (e.purchase_docs_status ?? []).map((d) => d.doc)))];
        return docs.length === 0 ? (
          <span className="text-muted">No</span>
        ) : (
          <span className="flex flex-col items-start gap-0.5">
            {docs.map((d) => (
              <span key={d} className="whitespace-nowrap text-xs font-semibold text-foreground">{d}</span>
            ))}
          </span>
        );
      },
    },
    {
      key: "ld",
      label: "LD / Date",
      head: <SortHeader label="LD / Date" sortKey="ld_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => (
        <>
          {g.head.ld ?? "—"}
          {g.head.ld_date && <span className="block text-xs text-muted">{formatDate(g.head.ld_date)}</span>}
        </>
      ),
    },
    {
      key: "target",
      label: "Purchase Target",
      head: <SortHeader label="Purchase Target" sortKey="purchase_target_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap text-muted",
      cell: (g) => formatDate(g.head.purchase_target_date),
      list: true,
    },
    {
      key: "tbd",
      label: "To Be Dispatch Date",
      head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => <LotTbdCell lots={(g.head as Record<string, unknown>).lot_tbd} so={g.head.final_dispatch_target_date} />,
    },
    {
      key: "state",
      label: "SO Status",
      cell: (g) => {
        // Closed once every EC with bought-out items has them all in hand.
        // Worked out on the server from all the SO's ECs, before a filter narrows them.
        return <StateChip state={stateOf(g.head.pur_so_state) ?? soStateOf(g.ecs)} />;
      },
      list: true,
    },
    {
      key: "pendency",
      label: "Pendency Reason",
      thClass: "whitespace-nowrap",
      // Why an open SO is still pending, with remarks; a closed one has none.
      cell: (g) =>
        (stateOf(g.head.pur_so_state) ?? soStateOf(g.ecs)) === "open" ? (
          <PendencyCell
            orderId={String(g.head.order_id)}
            soLabel={g.head.so_no ?? `#${g.head.sl_no}`}
            dept="purchase"
            pendency={pendency[String(g.head.order_id)]}
            canEdit={canEdit}
          />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      // Where Dispatch has got to on the SO; a Hold / Final lot pending with why.
      key: "dispatch_status",
      label: "Dispatch Status",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => (
        <DispatchStatusWithReason
          status={g.head.so_dispatch_status}
          override={g.head.status_override}
          reason={g.head.status_reason}
          reached={g.head.in_dispatch}
        />
      ),
    },
  ];
  const ecCols: SplitCol<PurchaseQueueRow>[] = [
    {
      key: "ec",
      label: "EC No.",
      thClass: "border-l border-card-border whitespace-nowrap",
      tdClass: "border-l border-card-border whitespace-nowrap font-semibold",
      cell: (row) => (
        <>
          {row.ec_no ?? "—"}
          <EcLink href={row.ec_link} at={row.ec_link_at} links={row.ec_links} latest />
        </>
      ),
    },
    {
      key: "ec_date",
      label: "EC Date",
      head: <SortHeader label="EC Date" sortKey="ec_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => formatDate(row.ec_date ?? null),
    },
    { key: "pump", label: "Pump Type", tdClass: "whitespace-nowrap", cell: (row) => row.pump_type ?? "—" },
    { key: "model", label: "Model No.", tdClass: "whitespace-nowrap", cell: (row) => row.model_no ?? "—" },
    {
      key: "std",
      label: "STD / Non STD",
      thClass: "whitespace-nowrap",
      cell: (row) => {
        const st = gadStandardOf(row.part_drawing);
        return st ? (
          <span
            className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
              st === "Standard" ? "bg-background text-foreground ring-card-border" : "bg-sky-50 text-sky-700 ring-sky-200"
            }`}
          >
            {st}
          </span>
        ) : (
          <span className="text-xs text-muted">Not selected</span>
        );
      },
    },
    {
      key: "ecstate",
      label: "EC Status",
      cell: (row) => {
        const items = (row.boi_items ?? []) as Row[];
        const got = items.filter(boiInHand).length;
        return (
          <>
            <StateChip state={stateOf(row.pur_ec_state) ?? ecState(row)} />
            {items.length > 0 && (
              <span className={`block text-[11px] font-semibold ${got === items.length ? "text-emerald-700" : "text-amber-700"}`}>
                {got}/{items.length} in hand
              </span>
            )}
          </>
        );
      },
    },
    {
      // Each item and where it stands, without opening anything.
      key: "items",
      label: "Bought-out items",
      wide: true,
      cell: (row) => {
        const items = (row.boi_items ?? []) as Row[];
        return items.length === 0 ? (
          <span className="text-xs text-muted">{(row.ec_boi ?? "") === "Yes" ? "None listed" : "No BOI"}</span>
        ) : (
          <BoiDetailTable
            items={items}
            onHistory={(b) => setHistoryFor(b)}
            onOpen={(b) => {
              setBoiFor(row.id);
              setBoiItem(String(b.id));
            }}
          />
        );
      },
      // The panel: the same items as cards that wrap to its width.
      panelCell: (row) => {
        const items = (row.boi_items ?? []) as Row[];
        return items.length === 0 ? (
          <span className="text-xs text-muted">{(row.ec_boi ?? "") === "Yes" ? "None listed" : "No BOI"}</span>
        ) : (
          <BoiDetailCards
            items={items}
            onHistory={(b) => setHistoryFor(b)}
            onOpen={(b) => {
              setBoiFor(row.id);
              setBoiItem(String(b.id));
            }}
          />
        );
      },
    },
    {
      // The purchase documents Drawing sends the client: view only.
      key: "purchase_docs",
      label: "Purchase Docs Status",
      cell: (row) => <PurchaseDocsCell docs={row.purchase_docs_status} />,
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
            onClick={() => {
              setBoiFor(row.id);
              setBoiItem(null);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            <PackageSearch className="h-3.5 w-3.5" />
            BOI
          </button>
          <DeptCompleteCheck
            scopeId={String(row.id)}
            dept="purchase"
            label={String(row.ec_no ?? row.id)}
            completion={completionFor(completions, "purchase", String(row.id), true)}
            canEdit={canEdit}
          />
        </span>
      ),
    },
  ];
  const headOf = <R,>(c: SplitCol<R>) => ("head" in c ? c.head : c.label);
  // Split view (SO view, not inside a pop-up): the SO picked, the first until another is.
  const split = splitView && !boiView && !embedded;
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // A reminder or notification (?focus=) picks its SO; else the first.
  const focusGroup = split
    ? (soGroups.find((g) => g.key === focusKey) ?? soGroups.find((g) => String(g.head.order_id ?? "") === focusOrderId) ?? soGroups[0] ?? null)
    : null;
  const listCols = soCols.filter((c) => c.list);

  return (
    <div>
      <div className={embedded ? "hidden" : "mb-3"}>
        {/* The same filter bar the orders list carries, with this
            department pinned: its own statuses, its own target. */}
        {filterOptions && "purchase" ? (
          <OrderListFilterBar
            options={filterOptions}
            total={queue.total}
            dept={"purchase"}
            hasTarget={DEPT_VIEWS["purchase"].hasTarget}
            searchPlaceholder={"Search SO, EC…"}
            noTypeFilter
            noStatusFilter
            extraKeys={[...Object.values(PURCHASE_FILTER_KEYS), PENDENCY.purchase.key]}
            extraFilters={
              <>
                <MultiSelectFilter
                  label="SO status"
                  allLabel="Any"
                  options={PURCHASE_STATES}
                  selected={getList(PURCHASE_FILTER_KEYS.so)}
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.so]: next })}
                />
                <MultiSelectFilter
                  label="EC status"
                  allLabel="Any"
                  options={PURCHASE_STATES}
                  selected={getList(PURCHASE_FILTER_KEYS.ec)}
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.ec]: next })}
                />
                <MultiSelectFilter
                  label="BOI item"
                  allLabel="Any"
                  options={BOI_ITEMS}
                  selected={getList(PURCHASE_FILTER_KEYS.item)}
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.item]: next })}
                />
                <MultiSelectFilter
                  label="STD / Non STD"
                  allLabel="Any"
                  options={STD_STATES}
                  selected={getList(PURCHASE_FILTER_KEYS.std)}
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.std]: next })}
                />
                <MultiSelectFilter
                  label="BOI status"
                  allLabel="Any"
                  options={BOI_STATUSES}
                  selected={getList(PURCHASE_FILTER_KEYS.boi)}
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.boi]: next })}
                />
                <MultiSelectFilter
                  label="Vendor"
                  allLabel="Any"
                  searchable
                  options={vendors}
                  selected={(getParam(PURCHASE_FILTER_KEYS.vendor) ?? "").split("|").filter(Boolean)}
                  // Kept apart by "|": a vendor name can hold a comma.
                  onChange={(next) => setParams({ [PURCHASE_FILTER_KEYS.vendor]: next.length ? next.join("|") : null })}
                />
                <MultiSelectFilter
                  label="Pendency reason"
                  allLabel="Any"
                  options={PENDENCY.purchase.reasons}
                  selected={getList(PENDENCY.purchase.key)}
                  onChange={(next) => setParams({ [PENDENCY.purchase.key]: next })}
                />
              </>
            }
          />
        ) : (
          <UrlSearchInput placeholder={"Search SO, EC…"} />
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <UrlTabs
          paramKey="view"
          fallback="so"
          options={[
            { value: "so", label: "SO view" },
            { value: "boi", label: "BOI view" },
          ]}
        />
        {boiView && (
          <span className="ml-auto">
            <ReportDialogButton title="BOI report" href={boiReportHref} />
          </span>
        )}
        {/* Who each bought-out item is bought from; Purchase adds to it. */}
        <button
          type="button"
          onClick={() => setShowVendors(true)}
          className={`${boiView ? "" : "ml-auto "}inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-background`}
        >
          <Truck className="h-4 w-4 text-primary" />
          Vendors
          <span className="rounded-full bg-primary/10 px-1.5 text-[11px] font-semibold text-primary">{vendorList.length}</span>
        </button>
      </div>
      {showVendors && <VendorsModal vendors={vendorList} canEdit={canEdit} onClose={() => setShowVendors(false)} />}

      {!embedded && <KpiStrip cards={kpis} stack={["SO", "EC"]} />}

      <SplitShell
        split={split}
        focusKey={focusGroup?.key ?? null}
        focusLabel={focusGroup ? (focusGroup.head.so_no ?? `#${focusGroup.head.sl_no}`) : null}
        list={
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        {/* The header row stays under the top bar as the page scrolls (AppShell). */}
        <div className="overflow-x-auto" data-sticky-head={embedded ? undefined : ""}>
          {boiView ? (
            <BoiListTable
              groups={soGroups}
              onOpen={(ecId, itemId) => {
                setBoiFor(ecId);
                setBoiItem(itemId);
              }}
              onHistory={(b) => setHistoryFor(b)}
            />
          ) : split ? (
            // Split view: the SO's identity and state; the rest is the panel's.
            <table className="w-full text-sm">
              <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
                <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {listCols.map((c) => (
                    <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`}>{headOf(c)}</th>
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
                    data-focus-row={String(g.head.order_id)}
                    onClick={() => setFocusKey(g.key)}
                    className={`cursor-pointer text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${
                      focusGroup?.key === g.key ? "outline-2 -outline-offset-2 outline-primary/50" : ""
                    } ${focusClass(String(g.head.order_id))}`}
                  >
                    {listCols.map((c) => (
                      <td key={c.key} className={`border-b border-card-border px-3 py-2 align-top ${c.tdClass ?? ""}`}>
                        {c.cell(g)}
                      </td>
                    ))}
                    <td className="border-b border-card-border px-3 py-2 align-top tabular-nums">{g.ecs.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[1900px] text-sm">
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-muted">
                <th colSpan={soCols.length} className="px-3 pt-2.5 pb-1">SO</th>
                <th colSpan={ecCols.length} className="border-l border-card-border px-3 pt-2.5 pb-1 text-center">EC</th>
              </tr>
              <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                {[...soCols, ...ecCols].map((c) => (
                  <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`}>{headOf(c as SplitCol<unknown>)}</th>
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
                      const ecCell = `px-3 py-2 ${last ? "border-b border-card-border" : "border-b border-card-border/50"}`;
                      return (
                        <tr
                          key={row.id}
                          data-focus-row={String(row.id)}
                          className={`text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${focusClass(String(row.id))}`}
                        >
                          {k === 0 &&
                            soCols.map((c, i) => (
                              <td
                                key={c.key}
                                rowSpan={span}
                                data-focus-row={i === 0 ? String(g.head.order_id) : undefined}
                                className={`${soCell} ${c.tdClass ?? ""} ${i === 0 ? focusClass(String(g.head.order_id)) : ""}`}
                              >
                                {c.cell(g)}
                              </td>
                            ))}
                          {ecCols.map((c) => (
                            <td key={c.key} className={`${ecCell} ${c.tdClass ?? ""}`}>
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
                <Portrait cols={soCols} row={focusGroup} />
              </PanelSection>
              {/* The ECs: all, or one picked from the chips. */}
              <EcFocus key={focusGroup.key} ecs={focusGroup.ecs} keyOf={(ec) => String(ec.id)} labelOf={(ec) => String(ec.ec_no ?? "—")}>
                {(ec) => (
                <PanelSection key={ec.id} title={`EC ${ec.ec_no ?? "—"}`}>
                  <Portrait cols={ecCols} row={ec} />
                </PanelSection>
                )}
              </EcFocus>
            </>
          ) : null
        }
      />

      {/* One EC's bought-out items, as cards to fill: the item, RIL stock, the vendor order. */}
      {(() => {
        const ec = boiFor ? rows.find((r) => r.id === boiFor) : null;
        if (!ec) return null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Bought-out items of ${ec.ec_no ?? "EC"}`}
            className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
            onClick={() => {
              setBoiFor(null);
              setBoiItem(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-foreground">
                    Bought-out items · EC {ec.ec_no ?? "—"}
                  </h2>
                  <p className="text-xs text-muted">
                    {[ec.so_no, ec.pump_type, ec.model_no, ec.quantity != null ? `Qty ${ec.quantity}` : ""].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBoiFor(null)}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {(() => {
                const all = (ec.boi_items ?? []) as Row[];
                const shown = all.find((b) => String(b.id) === boiItem) ?? all[0];
                return (
                  <>
                    {all.length > 0 && (
                      <div role="tablist" aria-label="Bought-out items" className="mb-4 flex flex-wrap gap-2">
                        {all.map((b) => {
                          const on = shown && String(b.id) === String(shown.id);
                          return (
                            <button
                              key={String(b.id)}
                              type="button"
                              role="tab"
                              aria-selected={!!on}
                              onClick={() => setBoiItem(String(b.id))}
                              className={`inline-flex flex-col items-start rounded-lg border px-3 py-1.5 text-left transition-colors ${
                                on ? "border-primary bg-primary text-primary-foreground" : "border-input-border text-foreground hover:bg-background"
                              }`}
                            >
                              <span className="text-sm font-semibold">{boiName(b)}</span>
                              <span className={`text-[11px] ${on ? "text-primary-foreground/80" : "text-muted"}`}>
                                {boiStatus(b).label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
              {shown ? (
                <BoiItemForm
                  key={String(shown.id)}
                  item={shown}
                  ecId={ec.id}
                  canEdit={canEdit}
                  canEditItem={isCentral(role)}
                  vendors={vendorList}
                />
              ) : (
                <p className="text-sm text-muted">No bought-out items listed on this EC.</p>
              )}
                  </>
                );
              })()}
            </div>
          </div>
        );
      })()}

      {historyFor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vendor expected date history"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
          onClick={() => setHistoryFor(null)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-foreground">Vendor expected date history</h2>
                <p className="text-xs text-muted">
                  {[boiName(historyFor), historyFor.vendor_name ? String(historyFor.vendor_name) : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryFor(null)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ExpectedHistory item={historyFor} />
          </div>
        </div>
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

/** Each change to a bought-out item's Vendor Expected Date: from, to, who and when. */
function ExpectedHistory({ item }: { item: Row }) {
  const events = (Array.isArray(item.expected_history) ? item.expected_history : []) as Row[];
  const day = (v: unknown) =>
    v ? new Date(String(v)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "no date";
  if (events.length === 0) return <p className="text-xs text-muted">No changes yet.</p>;
  return (
    <ol className="space-y-1 text-xs">
      {events.map((e, i) => (
        <li key={i} className="flex flex-wrap gap-x-2">
          <span className="text-muted line-through">{day(e.prev)}</span>
          <span>→</span>
          <span className="font-semibold text-foreground">{day(e.next)}</span>
          <span className="text-muted">
            · {new Date(String(e.at)).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}
            {e.by ? ` · ${String(e.by)}` : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The bought-out list's date columns, sorted by their own date. */
const ITEM_DATE_HEADS: Record<string, string> = {
  ril_po_date: "RIL PO",
  vendor_so_date: "Vendor SO",
  expected_receipt_date: "Expected",
  receipt_date: "Recd Date",
};

/**
 * An EC is Closed once every bought-out item it lists is in hand (RIL stock
 * plus what the vendor delivered); Open until then (none listed yet is Open too).
 */
function ecState(row: PurchaseQueueRow): "open" | "closed" | "na" {
  const items = (row.boi_items ?? []) as Row[];
  return items.length > 0 && items.every(boiInHand) ? "closed" : "open";
}

/** A state the server worked out ("Open" / "Closed" / "N/A"), as the chip reads it. */
function stateOf(v: unknown): "open" | "closed" | "na" | null {
  return v === "Open" ? "open" : v === "Closed" ? "closed" : v === "N/A" ? "na" : null;
}

function soStateOf(ecs: PurchaseQueueRow[]): "open" | "closed" | "na" {
  return ecs.length > 0 && ecs.every((r) => ecState(r) === "closed") ? "closed" : "open";
}

function StateChip({ state }: { state: "open" | "closed" | "na" }) {
  const cls =
    state === "closed"
      ? "bg-emerald-50 text-emerald-700"
      : state === "open"
        ? "bg-amber-50 text-amber-700"
        : "bg-gray-100 text-gray-500";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {state === "closed" ? "Close" : state === "open" ? "Open" : "N/A"}
    </span>
  );
}

/** A bought-out item's name: the list's, or what Others was called. */
function boiName(b: Row): string {
  const item = String(b.boi_item ?? "").trim();
  return item === "Others" ? String(b.boi_item_other ?? "").trim() || "Others" : item || "Item";
}

/** An item's status as a tag: vendor order's, else RIL stock's (boiStatus). */
function BoiTag({ item }: { item: Row }) {
  const s = boiStatus(item);
  const cls =
    s.tone === "done" ? "bg-emerald-50 text-emerald-700" : s.tone === "part" ? "bg-sky-50 text-sky-700" : "bg-amber-50 text-amber-700";
  return <span className={`rounded-full px-1.5 text-[10px] font-semibold ${cls}`}>{s.label}</span>;
}

/**
 * Every bought-out item of an EC with all its details, on the front: the item,
 * RIL stock allocated, the vendor order and what has come in, and its status.
 * A row opens that item's form.
 */
/**
 * The split panel's bought-out items: every field of the table, as one card
 * per item whose fields wrap to the panel's width (no sideways scroll).
 */
function BoiDetailCards({
  items,
  onOpen,
  onHistory,
}: {
  items: Row[];
  onOpen: (b: Row) => void;
  onHistory: (b: Row) => void;
}) {
  const t = (v: unknown) => (v == null || String(v).trim() === "" ? "—" : String(v));
  const d = (v: unknown) => (v ? formatDate(String(v)) : "—");
  const money = (v: unknown) =>
    v == null || v === "" ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const field = (label: string, value: ReactNode) => (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="break-words text-foreground">{value}</div>
    </div>
  );
  return (
    <div className="space-y-2">
      {items.map((b) => {
        const vendor = b.vendor_order === "Yes";
        const v = (x: unknown) => (vendor ? x : null);
        return (
          <div
            key={String(b.id)}
            role="button"
            tabIndex={0}
            onClick={() => onOpen(b)}
            onKeyDown={(e) => e.key === "Enter" && onOpen(b)}
            title="Open this item"
            className="cursor-pointer rounded-lg border border-card-border p-2.5 text-xs transition-colors hover:bg-background"
          >
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-foreground">{boiName(b)}</span>
                <span className="text-muted"> · {t(b.boi_make)} · Qty {t(b.boi_qty)}</span>
                {String(b.boi_description ?? "").trim() && <div className="mt-0.5 break-words text-muted">{t(b.boi_description)}</div>}
              </div>
              <BoiTag item={b} />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-3 gap-y-2">
              {field("RIL Alloc.", t(b.stock_allocated_qty))}
              {field(
                "Vendor",
                vendor ? [b.vendor_code, b.vendor_name].filter((x) => x != null && String(x).trim()).join(" · ") || "—" : "No order"
              )}
              {field("RIL PO No.", t(v(b.ril_po_no)))}
              {field("RIL PO Date", d(v(b.ril_po_date)))}
              {field("Vendor SO No.", t(v(b.vendor_so_no)))}
              {field("Vendor SO Date", d(v(b.vendor_so_date)))}
              {field("Order Qty", t(v(b.order_qty)))}
              {field(
                "Expected",
                <span className="inline-flex items-center gap-1">
                  {d(v(b.expected_receipt_date))}
                  {vendor && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onHistory(b);
                      }}
                      aria-label="Expected date history"
                      title="Expected date history"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-surface hover:text-primary"
                    >
                      <History className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              )}
              {field("Rate", money(v(b.rate_per_unit)))}
              {field("Total", money(v(b.total_value)))}
              {field("Recd Qty", t(v(b.received_qty)))}
              {field("Recd Date", d(v(b.receipt_date)))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BoiDetailTable({
  items,
  onOpen,
  onHistory,
}: {
  items: Row[];
  onOpen: (b: Row) => void;
  onHistory: (b: Row) => void;
}) {
  const t = (v: unknown) => (v == null || String(v).trim() === "" ? "—" : String(v));
  const d = (v: unknown) => (v ? formatDate(String(v)) : "—");
  const money = (v: unknown) =>
    v == null || v === "" ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  // Fixed widths (rem), so every EC's list lines up under the one above it.
  const head: [string, number][] = [
    ["Item", 8], ["Make", 7], ["Qty", 3], ["Description", 14], ["RIL Alloc.", 4.5], ["Vendor", 12], ["RIL PO No.", 6],
    ["RIL PO Date", 6.5], ["Vendor SO No.", 6.5], ["Vendor SO Date", 6.5], ["Order Qty", 4.5], ["Expected", 7.5],
    ["Rate", 5], ["Total", 5.5], ["Recd Qty", 4.5], ["Recd Date", 6.5], ["Status", 7],
  ];
  const width = head.reduce((s, [, w]) => s + w, 0);
  return (
    <table className="table-fixed text-xs" style={{ width: `${width}rem` }}>
      <colgroup>
        {head.map(([h, w]) => (
          <col key={h} style={{ width: `${w}rem` }} />
        ))}
      </colgroup>
      <thead>
        <tr className="text-left align-bottom text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {head.map(([h]) => (
            <th key={h} className="px-1.5 pb-1 leading-tight">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-card-border/60">
        {items.map((b) => {
          const vendor = b.vendor_order === "Yes";
          const v = (x: unknown) => (vendor ? x : null);
          return (
            <tr
              key={String(b.id)}
              onClick={() => onOpen(b)}
              title="Open this item"
              className="cursor-pointer align-top hover:bg-background"
            >
              <td className="break-words px-1.5 py-1 font-semibold text-foreground">{boiName(b)}</td>
              <td className="break-words px-1.5 py-1">{t(b.boi_make)}</td>
              <td className="px-1.5 py-1 tabular-nums">{t(b.boi_qty)}</td>
              <td className="break-words px-1.5 py-1 text-muted">{t(b.boi_description)}</td>
              <td className="px-1.5 py-1 tabular-nums">{t(b.stock_allocated_qty)}</td>
              <td className="break-words px-1.5 py-1">
                {vendor ? [b.vendor_code, b.vendor_name].filter((x) => x != null && String(x).trim()).join(" · ") || "—" : "No order"}
              </td>
              <td className="whitespace-nowrap px-1.5 py-1">{t(v(b.ril_po_no))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">{d(v(b.ril_po_date))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">{t(v(b.vendor_so_no))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">{d(v(b.vendor_so_date))}</td>
              <td className="px-1.5 py-1 tabular-nums">{t(v(b.order_qty))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">
                {d(v(b.expected_receipt_date))}
                {/* How the vendor's date has moved. */}
                {vendor && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onHistory(b);
                    }}
                    title={`Expected date history${Array.isArray(b.expected_history) && b.expected_history.length ? ` (${b.expected_history.length} change${b.expected_history.length === 1 ? "" : "s"})` : ""}`}
                    aria-label="Expected date history"
                    className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded text-muted hover:bg-surface hover:text-primary"
                  >
                    <History className="h-3.5 w-3.5" />
                  </button>
                )}
              </td>
              <td className="px-1.5 py-1 tabular-nums">{money(v(b.rate_per_unit))}</td>
              <td className="px-1.5 py-1 tabular-nums">{money(v(b.total_value))}</td>
              <td className="px-1.5 py-1 tabular-nums">{t(v(b.received_qty))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">{d(v(b.receipt_date))}</td>
              <td className="whitespace-nowrap px-1.5 py-1">{<BoiTag item={b} />}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * Purchase's BOI view: one row per bought-out item, with its SO and EC, every
 * detail of the item and its status. A row opens the item in the pop-up.
 */
function BoiListTable({
  groups,
  onOpen,
  onHistory,
}: {
  groups: { head: PurchaseQueueRow; ecs: PurchaseQueueRow[] }[];
  onOpen: (ecId: string, itemId: string) => void;
  onHistory: (b: Row) => void;
}) {
  const t = (v: unknown) => (v == null || String(v).trim() === "" ? "—" : String(v));
  const d = (v: unknown) => (v ? formatDate(String(v)) : "—");
  const money = (v: unknown) =>
    v == null || v === "" ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const { get } = useUrlTable();
  const items = groups.flatMap((g) =>
    g.ecs.flatMap((ec) => ((ec.boi_items ?? []) as Row[]).map((b) => ({ so: g.head, ec, b }))),
  );
  // Sorted by an item's own date, or its SO's / EC's date: the server pages the SOs by it, and the page's items follow it (undated last).
  const sort = get("sort") ?? "";
  const key = sort.replace("-", "");
  const dateOf: ((x: { so: PurchaseQueueRow; ec: PurchaseQueueRow; b: Row }) => unknown) | null = ITEM_DATE_HEADS[key]
    ? (x) => x.b[key]
    : key === "so_date"
      ? (x) => x.so.so_date
      : key === "ec_date"
        ? (x) => x.ec.ec_date
        : null;
  if (dateOf) {
    const at = (x: { so: PurchaseQueueRow; ec: PurchaseQueueRow; b: Row }) => String(dateOf(x) ?? "").slice(0, 10);
    items.sort((x, y) => {
      if (!at(x) || !at(y)) return at(x) ? -1 : at(y) ? 1 : 0;
      return sort.startsWith("-") ? at(y).localeCompare(at(x)) : at(x).localeCompare(at(y));
    });
  }
  const th = "whitespace-nowrap px-3 py-2";
  // SO No., SO Date, EC No., EC Date, Item and Make stay at the left as the table scrolls sideways: set widths, each one's offset the sum before it.
  const STICK = [8.5, 6.5, 8.5, 6.5, 10, 7];
  const stick = (i: number) => ({
    left: `${STICK.slice(0, i).reduce((a, w) => a + w, 0)}rem`,
    width: `${STICK[i]}rem`,
    minWidth: `${STICK[i]}rem`,
    maxWidth: `${STICK[i]}rem`,
  });
  // Opaque, so the scrolled columns pass under; the last one edged.
  const stickTd = (i: number) =>
    `sticky z-[1] bg-surface group-hover:bg-background ${i === STICK.length - 1 ? "shadow-[inset_-1px_0_0_var(--color-card-border)]" : ""}`;
  const stickTh = (i: number) => `sticky z-[2] ${i === STICK.length - 1 ? "shadow-[inset_-1px_0_0_var(--color-card-border)]" : ""}`;
  const itemHeads = [
    "Item", "Make", "Qty", "Description", "RIL Allocated", "Vendor", "RIL PO", "Vendor SO",
    "Order Qty", "Expected", "Rate", "Total", "Recd Qty", "Recd Date", "Status",
  ];
  // A number with its date under it (vendor figures only when an order is placed).
  const noDate = (no: unknown, date: unknown) =>
    no == null && !date ? (
      "—"
    ) : (
      <>
        <div>{t(no)}</div>
        <div className="text-xs text-muted">{d(date)}</div>
      </>
    );
  return (
    <table className="w-full min-w-[2100px] text-sm">
      <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
        <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
          <th className={`${th} ${stickTh(0)}`} style={stick(0)}><SortHeader label="SO No." sortKey="so_no" /></th>
          <th className={`${th} ${stickTh(1)}`} style={stick(1)}><SortHeader label="SO Date" sortKey="so_date" /></th>
          <th className={`${th} ${stickTh(2)}`} style={stick(2)}>EC No.</th>
          <th className={`${th} ${stickTh(3)}`} style={stick(3)}><SortHeader label="EC Date" sortKey="ec_date" /></th>
          {itemHeads.map((h, i) => {
            const dateKey = Object.keys(ITEM_DATE_HEADS).find((k) => ITEM_DATE_HEADS[k] === h);
            return (
              <th key={h} className={`${th} ${i < 2 ? stickTh(i + 4) : ""}`} style={i < 2 ? stick(i + 4) : undefined}>
                {dateKey ? <SortHeader label={h} sortKey={dateKey} /> : h}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody className="divide-y divide-card-border">
        {items.length === 0 && (
          <tr>
            <td colSpan={4 + itemHeads.length} className="px-4 py-10 text-center text-sm text-muted">
              No bought-out items on these SOs.
            </td>
          </tr>
        )}
        {items.map(({ so, ec, b }) => {
          const vendor = b.vendor_order === "Yes";
          // Vendor figures only when an order is placed.
          const v = (x: unknown) => (vendor ? x : null);
          return (
            <tr
              key={String(b.id)}
              onClick={() => onOpen(ec.id, String(b.id))}
              title="Open this item"
              className="group cursor-pointer align-top text-foreground hover:bg-background/60"
            >
              <td className={`whitespace-nowrap px-3 py-2 ${stickTd(0)}`} style={stick(0)}>
                <div className="font-semibold">{so.so_no ?? `#${so.sl_no}`}</div>
              </td>
              <td className={`whitespace-nowrap px-3 py-2 ${stickTd(1)}`} style={stick(1)}>{formatDate(so.so_date)}</td>
              <td className={`whitespace-nowrap px-3 py-2 ${stickTd(2)}`} style={stick(2)}>
                <div className="font-medium">
                  {ec.ec_no ?? "—"}
                  <EcLink href={ec.ec_link} at={ec.ec_link_at} links={ec.ec_links} latest />
                </div>
              </td>
              <td className={`whitespace-nowrap px-3 py-2 ${stickTd(3)}`} style={stick(3)}>{formatDate(ec.ec_date ?? null)}</td>
              <td className={`break-words px-3 py-2 font-semibold ${stickTd(4)}`} style={stick(4)}>{boiName(b)}</td>
              <td className={`break-words px-3 py-2 ${stickTd(5)}`} style={stick(5)}>{t(b.boi_make)}</td>
              <td className="px-3 py-2 tabular-nums">{t(b.boi_qty)}</td>
              <td className="max-w-[16rem] px-3 py-2 text-muted">{t(b.boi_description)}</td>
              <td className="px-3 py-2 tabular-nums">{t(b.stock_allocated_qty)}</td>
              <td className="min-w-[10rem] max-w-[16rem] px-3 py-2">
                {vendor ? (
                  <>
                    <div>{t(b.vendor_name)}</div>
                    <div className="text-xs text-muted">{t(b.vendor_code)}</div>
                  </>
                ) : (
                  <span className="text-muted">No order</span>
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2">{noDate(v(b.ril_po_no), v(b.ril_po_date))}</td>
              <td className="whitespace-nowrap px-3 py-2">{noDate(v(b.vendor_so_no), v(b.vendor_so_date))}</td>
              <td className="px-3 py-2 tabular-nums">{t(v(b.order_qty))}</td>
              <td className="whitespace-nowrap px-3 py-2">
                {d(v(b.expected_receipt_date))}
                {vendor && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onHistory(b);
                    }}
                    aria-label="Expected date history"
                    title="Expected date history"
                    className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded align-middle text-muted hover:bg-surface hover:text-primary"
                  >
                    <History className="h-3.5 w-3.5" />
                  </button>
                )}
              </td>
              <td className="px-3 py-2 tabular-nums">{money(v(b.rate_per_unit))}</td>
              <td className="px-3 py-2 tabular-nums">{money(v(b.total_value))}</td>
              <td className="px-3 py-2 tabular-nums">{t(v(b.received_qty))}</td>
              <td className="whitespace-nowrap px-3 py-2">{d(v(b.receipt_date))}</td>
              <td className="whitespace-nowrap px-3 py-2">{<BoiTag item={b} />}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const DOC_TONE: Record<PurchaseDocState["tone"], string> = {
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  part: "bg-sky-50 text-sky-700 ring-sky-200",
  pending: "bg-amber-50 text-amber-700 ring-amber-200",
  rework: "bg-rose-50 text-rose-700 ring-rose-200",
  awaited: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-white/10 dark:text-slate-300 dark:ring-white/15",
};

/** The EC's purchase documents, each on its own: Drawing's status, version, SharePoint links and remarks. */
function PurchaseDocsCell({ docs }: { docs?: PurchaseDocState[] }) {
  if (!docs?.length) return <span className="text-xs text-muted">Not required</span>;
  return (
    <span className="flex flex-col items-start gap-2">
      {docs.map((d) => (
        <OnePurchaseDoc key={d.doc} d={d} />
      ))}
    </span>
  );
}

function OnePurchaseDoc({ d }: { d: PurchaseDocState }) {
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className="text-[11px] font-semibold text-foreground">{d.doc}</span>
      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${DOC_TONE[d.tone]}`}>
        {d.label}
      </span>
      {d.version > 0 && <span className="text-[11px] text-muted">{versionLabel(d.version)}</span>}
      {d.links.map((l, i) =>
        isWebLink(l) ? (
          <a key={i} href={l} target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-primary hover:underline">
            {d.links.length > 1 ? `Link ${i + 1}` : "Open"}
          </a>
        ) : null
      )}
      {d.remarks && <span title={d.remarks} className="line-clamp-2 max-w-48 text-[11px] text-muted">{d.remarks}</span>}
    </span>
  );
}

/** Flags beside the SO No.: a Project SO, and one with a Non Standard EC. */
function SoFlags({ g }: { g: { head: PurchaseQueueRow; ecs: PurchaseQueueRow[] } }) {
  const project = g.head.so_category === "Project";
  const nonStd = g.ecs.some((e) => gadStandardOf(e.part_drawing) === "Non Standard");
  if (!project && !nonStd) return null;
  return (
    <span className="mt-0.5 flex flex-wrap gap-1">
      {project && (
        <span title={g.head.project_details ?? "Project"} className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">
          Project
        </span>
      )}
      {nonStd && (
        <span title="An EC's GAD is Non Standard" className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700">
          Non STD
        </span>
      )}
    </span>
  );
}
