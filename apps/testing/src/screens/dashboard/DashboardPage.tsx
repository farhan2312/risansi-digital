"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, ChartSpline, ClipboardList, FileBarChart2, FileText, Inbox, Loader2, Pencil, Plus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { formatDate, targetDateFor } from "@/lib/formUtils";
import { deleteRequisition, getRequisitionFilterOptions, listRequisitions, updateRequisition } from "@/services/testingService";
import { canDeleteRequisition, canSetTestSchedule } from "@/lib/requisitionPermissions";
import type { RequisitionSortKey, SortDir } from "@/lib/requisitionSort";
import DelayReasonCell from "./DelayReasonCell";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { useAuth } from "@/contexts/AuthContext";
import { SkeletonTableRows } from "@/components/ui/Skeleton";
import ScreenHeader from "@/components/ui/ScreenHeader";
import FilterSelect from "@/components/filters/FilterSelect";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { StatusBadge } from "@/screens/overview/parts/badges";
import { localIsoDay, rangeFor } from "@/lib/dateRangePresets";
import { RAISED_BY_GROUPS, RAISED_BY_LABELS, RAISED_BY_SHORT } from "@/lib/raisedBy";
import { cn } from "@/lib/utils";
import { useNewRequisition } from "@/components/requisition/NewRequisitionDialog";
import {
  REQUISITION_CATEGORIES,
  RESPONSIBLE_PERSONS,
  SOURCE_TEAMS,
  type RequisitionStatus,
  type TestRequisition,
} from "@/types/testing";

const ALL = "All";

/** The table's columns, each sortable on the server (lib/requisitionSort.ts). */
const COLUMNS: { key: RequisitionSortKey; label: string; title?: string }[] = [
  { key: "model", label: "Stator Model" },
  { key: "model_no", label: "Model No." },
  { key: "category", label: "Category" },
  { key: "ec_quotation_no", label: "EC / Quotation" },
  { key: "responsible_person", label: "RES.", title: "Responsible person" },
  { key: "source_team", label: "Source Team" },
  { key: "date_of_requisition", label: "Req. Date" },
  { key: "target", label: "Target" },
  { key: "expected_completion", label: "Exp. Completion", title: "Expected completion date" },
  { key: "delay_reason", label: "Reason for Delay" },
  { key: "retest_needed", label: "Retest" },
  { key: "submitted_by", label: "Submitted By" },
  { key: "status", label: "Status" },
];

/** The Expected Completion Date box: saved when it loses focus (or on Enter), not on every keystroke,
 * so typing a year digit by digit never saves a half-typed date. */
const ExpectedCompletionInput = ({ value, label, onSave }: { value: string | null; label: string; onSave: (value: string) => void }) => {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const commit = () => {
    if (draft !== (value ?? "")) onSave(draft);
  };
  return (
    <Input
      type="date"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(value ?? "");
      }}
      aria-label={label}
      className="h-7 w-[136px] bg-card px-2 text-xs tabular-nums"
    />
  );
};

const STATUS_TABS: { label: string; value: RequisitionStatus | "All" }[] = [
  { label: "All", value: "All" },
  { label: "Pending", value: "Pending" },
  { label: "In Testing", value: "In Testing" },
  { label: "Retest Needed", value: "Retest Needed" },
  { label: "Closed", value: "Closed" },
];

const SCOPE_OPTIONS = [
  { value: "open", label: "Open (not closed)" },
  { value: "overdue", label: "Overdue" },
  { value: "due_soon", label: "Due in 5 days" },
] as const;

/** Date shortcuts next to the From / To pickers; a chip is "on" when the picked range matches it exactly. */
const DATE_PRESETS: { label: string; range: () => { from: string; to: string } }[] = [
  { label: "Today", range: () => rangeFor(1) },
  {
    label: "Yesterday",
    range: () => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return { from: localIsoDay(d), to: localIsoDay(d) };
    },
  },
  { label: "Last 7 days", range: () => rangeFor(7) },
  { label: "Last 30 days", range: () => rangeFor(30) },
  { label: "This month", range: () => rangeFor(new Date().getDate()) },
  {
    label: "This year",
    range: () => ({ from: `${new Date().getFullYear()}-01-01`, to: localIsoDay(new Date()) }),
  },
];

/** The filters keep "All" for "no filter"; FilterSelect speaks "". */
const toSelect = (v: string) => (v === ALL ? "" : v);
const fromSelect = (v: string) => v || ALL;

/** Actions column stays pinned to the right edge while the rest of the table scrolls under it. */
const STICKY_END = "sticky right-0 z-[1] shadow-[-8px_0_10px_-8px_rgba(10,22,40,0.18)]";

const RAISED_BY_TONES: Record<string, string> = {
  source: "bg-info-soft text-info",
  testing: "bg-pos-soft text-pos-strong",
  other: "bg-secondary text-muted-foreground",
};

/** A small coloured link pill in the Status column (View report / Curve). */
const PILL =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors [&_svg]:size-3";

const fromQuery = (value: string | null, allowed: readonly string[]) =>
  value && allowed.includes(value) ? value : ALL;

const isoDateParam = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

const DashboardPage = () => {
  const searchParams = useSearchParams();
  const [requisitions, setRequisitions] = useState<TestRequisition[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [reportResultCounts, setReportResultCounts] = useState({ green: 0, red: 0 });
  // Lets a link like /requisitions?status=Pending (the Overview page's
  // Requisitions by Status card) land here pre-filtered, instead of always
  // opening on "All" and making the user click the tab themselves.
  const [activeStatus, setActiveStatus] = useState<RequisitionStatus | "All">(() => {
    const fromQuery = searchParams.get("status");
    return STATUS_TABS.some((t) => t.value === fromQuery) ? (fromQuery as RequisitionStatus) : "All";
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const { user: loggedInUser, isView360 } = useAuth();
  const { openNewRequisition } = useNewRequisition();
  const canReassign = loggedInUser?.role === "testing";
  const canSetExpected = canSetTestSchedule(loggedInUser?.role);
  // Column sort: first click A→Z (oldest first for dates), second Z→A, third back to newest first.
  const [sort, setSort] = useState<{ key: RequisitionSortKey; dir: SortDir } | null>(null);
  const toggleSort = (key: RequisitionSortKey) =>
    setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));
  const canDelete = canDeleteRequisition(loggedInUser?.role);
  // Same rule as PATCH /api/requisitions/[id]: the Source Team edits only what it raised; 360° View edits nothing.
  const canEditRow = (r: TestRequisition) =>
    !isView360 && !!loggedInUser && (loggedInUser.role !== "source" || r.created_by === loggedInUser.id);
  const showActions = canDelete || !isView360;
  // Admin-only delete: the row awaiting confirmation.
  const [deleteTarget, setDeleteTarget] = useState<TestRequisition | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [modelFilter, setModelFilter] = useState(ALL);
  // ecInput is the live textbox value; ecFilter is the debounced value that
  // actually drives the server fetch, so typing doesn't fire a request per
  // keystroke.
  const [ecInput, setEcInput] = useState(() => searchParams.get("ec") ?? "");
  const [ecFilter, setEcFilter] = useState(() => (searchParams.get("ec") ?? "").trim());
  // "Open" / "Overdue" / "Due in 5 days" -- Overview KPI drill-downs.
  const [scopeFilter, setScopeFilter] = useState(() => fromQuery(searchParams.get("scope"), SCOPE_OPTIONS.map((o) => o.value)));
  // Overview drill-downs (/requisitions?category=...&from=...&to=...) land here
  // pre-filtered. Only values the dropdowns actually offer are accepted, so a
  // stale or hand-edited link can never leave a select showing a blank value.
  const [categoryFilter, setCategoryFilter] = useState(() =>
    fromQuery(searchParams.get("category"), [...REQUISITION_CATEGORIES, "none"])
  );
  const [sourceTeamFilter, setSourceTeamFilter] = useState(() => fromQuery(searchParams.get("source_team"), [...SOURCE_TEAMS, "none"]));
  // Who raised it: a Source Team account, a Testing Team account, or anyone else.
  const [raisedByFilter, setRaisedByFilter] = useState(() => fromQuery(searchParams.get("raised_by"), RAISED_BY_GROUPS));
  const [responsiblePersonFilter, setResponsiblePersonFilter] = useState(() =>
    fromQuery(searchParams.get("responsible_person"), [...RESPONSIBLE_PERSONS, "none"])
  );
  const [submittedByFilter, setSubmittedByFilter] = useState(ALL);
  const [retestFilter, setRetestFilter] = useState(ALL);
  // Quick "Month" pick (e.g. "2026-08") -- a shortcut for the common case of
  // "show me last month's requisitions" without having to work out exact
  // From/To dates. Combines (AND) with the From/To range below when both
  // are set, same as every other filter here.
  const [monthFilter, setMonthFilter] = useState(ALL);
  const [dateFrom, setDateFrom] = useState(() => isoDateParam(searchParams.get("from")));
  const [dateTo, setDateTo] = useState(() => isoDateParam(searchParams.get("to")));
  // Only meaningful once a single Category is selected -- a second-level
  // filter for how many of that category's filled reports met their rated
  // requirements vs didn't ("Red").
  // Also seeded from ?report_result= (the Overview's Met / Missed links).
  const [reportResultFilter, setReportResultFilter] = useState<"All" | "Green" | "Red">(() => {
    const fromQuery = searchParams.get("report_result");
    return fromQuery === "green" ? "Green" : fromQuery === "red" ? "Red" : "All";
  });

  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [submittedByOptions, setSubmittedByOptions] = useState<string[]>([]);
  const [monthOptions, setMonthOptions] = useState<string[]>([]);

  const hasActiveFilters =
    modelFilter !== ALL ||
    ecFilter.trim() !== "" ||
    scopeFilter !== ALL ||
    categoryFilter !== ALL ||
    sourceTeamFilter !== ALL ||
    raisedByFilter !== ALL ||
    responsiblePersonFilter !== ALL ||
    submittedByFilter !== ALL ||
    retestFilter !== ALL ||
    monthFilter !== ALL ||
    dateFrom !== "" ||
    dateTo !== "" ||
    reportResultFilter !== "All";

  const clearFilters = () => {
    setModelFilter(ALL);
    setEcInput("");
    setEcFilter("");
    setScopeFilter(ALL);
    setCategoryFilter(ALL);
    setSourceTeamFilter(ALL);
    setRaisedByFilter(ALL);
    setResponsiblePersonFilter(ALL);
    setSubmittedByFilter(ALL);
    setRetestFilter(ALL);
    setMonthFilter(ALL);
    setDateFrom("");
    setDateTo("");
    setReportResultFilter("All");
  };

  const handleCategoryChange = (value: string) => {
    setCategoryFilter(value);
    setReportResultFilter("All");
  };

  const handleReassign = async (id: string, responsiblePerson: string) => {
    try {
      const updated = await updateRequisition(id, { responsible_person: responsiblePerson });
      // Merged, because the list rows also carry report fields that a single requisition doesn't.
      setRequisitions((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
    } catch {
      setError("Could not update responsible person. Please try again.");
    }
  };

  // Throws the server's message so the pop-over can show it and stay open.
  const handleDelayReason = async (id: string, reason: string, remarks: string) => {
    try {
      const updated = await updateRequisition(id, { delay_reason: reason || null, delay_remarks: remarks.trim() || null });
      setRequisitions((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
    } catch (e) {
      const message = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      throw new Error(message ?? "Could not save the reason for delay. Please try again.");
    }
  };

  const handleExpectedDate = async (id: string, date: string) => {
    try {
      const updated = await updateRequisition(id, { expected_completion_date: date || null });
      setRequisitions((prev) => prev.map((r) => (r.id === id ? { ...r, ...updated } : r)));
    } catch (e) {
      const message = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setError(message ?? "Could not save the expected completion date. Please try again.");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteRequisition(deleteTarget.id);
      // Scroll pagination has no "page" to step back to -- just drop the row from what's
      // already loaded and adjust the running total, instead of re-fetching everything.
      setRequisitions((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setTotal((prev) => Math.max(0, prev - 1));
      setDeleteTarget(null);
    } catch (e) {
      const message = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setDeleteTarget(null);
      setError(message ?? "Could not delete the requisition. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  // Debounces the free-text EC/Quotation No. field -- everything else
  // (dropdowns, dates) applies immediately on change, same as before.
  useEffect(() => {
    const t = setTimeout(() => setEcFilter(ecInput.trim()), 300);
    return () => clearTimeout(t);
  }, [ecInput]);

  // Any filter (or the status tab) changing invalidates whatever page we
  // were on -- always land back on page 1 rather than a now-meaningless
  // page number against the new, narrower result set.
  useEffect(() => {
    setPage(1);
  }, [
    activeStatus,
    modelFilter,
    ecFilter,
    scopeFilter,
    categoryFilter,
    sourceTeamFilter,
    raisedByFilter,
    responsiblePersonFilter,
    submittedByFilter,
    retestFilter,
    monthFilter,
    dateFrom,
    dateTo,
    reportResultFilter,
    sort,
  ]);

  useEffect(() => {
    let cancelled = false;
    // Page 1 (a fresh load or a filter change) replaces the list and shows the skeleton; page > 1
    // (scrolling further down) appends and only shows the small "Loading more" row at the bottom,
    // so the rows already on screen don't disappear while the next batch comes in.
    if (page === 1) setIsLoading(true);
    else setIsLoadingMore(true);
    setError("");

    listRequisitions(activeStatus === "All" ? undefined : activeStatus, page, {
      model: modelFilter === ALL ? undefined : modelFilter,
      ec_quotation_no: ecFilter || undefined,
      scope: scopeFilter === ALL ? undefined : (scopeFilter as (typeof SCOPE_OPTIONS)[number]["value"]),
      category: categoryFilter === ALL ? undefined : categoryFilter,
      source_team: sourceTeamFilter === ALL ? undefined : sourceTeamFilter,
      raised_by: raisedByFilter === ALL ? undefined : (raisedByFilter as (typeof RAISED_BY_GROUPS)[number]),
      responsible_person: responsiblePersonFilter === ALL ? undefined : responsiblePersonFilter,
      submitted_by: submittedByFilter === ALL ? undefined : submittedByFilter,
      retest_needed: retestFilter === ALL ? undefined : retestFilter === "Yes" ? "true" : "false",
      month: monthFilter === ALL ? undefined : monthFilter,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      report_result:
        reportResultFilter === "All" ? undefined : reportResultFilter === "Green" ? "green" : "red",
      sort: sort?.key,
      dir: sort?.dir,
    })
      .then((result) => {
        if (cancelled) return;
        setRequisitions((prev) => (page === 1 ? result.entries : [...prev, ...result.entries]));
        setTotal(result.total);
        if (result.report_result_counts) setReportResultCounts(result.report_result_counts);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load requisitions.");
      })
      .finally(() => {
        if (cancelled) return;
        setIsLoading(false);
        setIsLoadingMore(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeStatus,
    page,
    modelFilter,
    ecFilter,
    scopeFilter,
    categoryFilter,
    sourceTeamFilter,
    raisedByFilter,
    responsiblePersonFilter,
    submittedByFilter,
    retestFilter,
    monthFilter,
    dateFrom,
    dateTo,
    reportResultFilter,
    sort,
  ]);

  // Filter-bar dropdown options depend only on the status tab, not the
  // other filters (matches the pre-pagination behavior) -- fetched
  // separately since the row list itself is now just one page of 25.
  useEffect(() => {
    let cancelled = false;
    getRequisitionFilterOptions(activeStatus === "All" ? undefined : activeStatus)
      .then((opts) => {
        if (cancelled) return;
        setModelOptions(opts.models);
        setSubmittedByOptions(opts.submitted_by);
        setMonthOptions(opts.months);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeStatus]);

  const monthLabel = (ym: string) => {
    const [y, m] = ym.split("-");
    return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
      new Date(Number(y), Number(m) - 1, 1)
    );
  };

  const emptyMessage = hasActiveFilters
    ? "No requisitions match these filters."
    : "No requisitions in this status.";

  // Scroll pagination: load the next 25 automatically once the sentinel row at the bottom of the
  // table scrolls into view, instead of Prev/Next page buttons. Guards against firing while a page
  // is already in flight, and against firing again once every row is loaded.
  const hasMore = requisitions.length < total;
  const sentinelRef = useRef<HTMLTableRowElement | null>(null);
  const loadingRef = useRef(false);
  loadingRef.current = isLoading || isLoadingMore;
  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;

  const handleIntersect = useCallback<IntersectionObserverCallback>((entries) => {
    if (entries[0]?.isIntersecting && !loadingRef.current && hasMoreRef.current) {
      setPage((p) => p + 1);
    }
  }, []);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(handleIntersect, { rootMargin: "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [handleIntersect, requisitions.length]);

  const columns = COLUMNS.length + (showActions ? 1 : 0);
  const datePreset = DATE_PRESETS.find((p) => {
    const r = p.range();
    return r.from === dateFrom && r.to === dateTo;
  })?.label;
  const showReportResults = categoryFilter !== ALL || activeStatus === "Closed" || reportResultFilter !== "All";
  const reportsFilled = reportResultCounts.green + reportResultCounts.red;

  return (
    // Full width beside the sidebar, like the Dashboard.
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Requisitions"
        eyebrowIcon={ClipboardList}
        title="All Requisitions"
        subtitle={
          isLoading && requisitions.length === 0
            ? "Loading requisitions…"
            : `${total.toLocaleString()} requisition${total === 1 ? "" : "s"}${hasActiveFilters ? " match your filters" : " in this view"}`
        }
        actions={
          // 360° View raises nothing.
          isView360 ? undefined : (
            <Button type="button" onClick={openNewRequisition}>
              <Plus />
              New Requisition
            </Button>
          )
        }
      />

      {/* ---- Status, search and filters ---- */}
      <Card className="gap-0 py-0 shadow-[0_1px_2px_rgba(10,22,40,0.04)]">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <ToggleGroup
            type="single"
            value={activeStatus}
            onValueChange={(v) => v && setActiveStatus(v as RequisitionStatus | "All")}
            className={cn(SEGMENTED, "flex-wrap")}
            aria-label="Status"
          >
            {STATUS_TABS.map((tab) => (
              <ToggleGroupItem key={tab.value} value={tab.value} className={SEGMENT}>
                {tab.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <div className="relative min-w-[220px] flex-1 sm:max-w-[320px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={ecInput}
              onChange={(e) => setEcInput(e.target.value)}
              placeholder="Search EC / quotation no."
              aria-label="Search EC / quotation no."
              className="h-8 bg-card pl-8 text-sm"
            />
          </div>

          {(isLoading || isLoadingMore) && requisitions.length > 0 && (
            <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Updating…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
          <FilterSelect
            inlineLabel
            label="Model"
            allLabel="All"
            value={toSelect(modelFilter)}
            options={modelOptions.map((m) => ({ value: m, label: m }))}
            onChange={(v) => setModelFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Deadline"
            allLabel="All"
            value={toSelect(scopeFilter)}
            options={SCOPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            onChange={(v) => setScopeFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Category"
            allLabel="All"
            value={toSelect(categoryFilter)}
            options={REQUISITION_CATEGORIES.map((c) => ({ value: c, label: c }))}
            extras={[{ value: "none", label: "No category" }]}
            onChange={(v) => handleCategoryChange(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Raised by"
            allLabel="Anyone"
            value={toSelect(raisedByFilter)}
            options={RAISED_BY_GROUPS.map((g) => ({ value: g, label: RAISED_BY_LABELS[g] }))}
            onChange={(v) => setRaisedByFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Source team"
            allLabel="All"
            value={toSelect(sourceTeamFilter)}
            options={SOURCE_TEAMS.map((t) => ({ value: t, label: t }))}
            extras={[{ value: "none", label: "Unspecified" }]}
            onChange={(v) => setSourceTeamFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Responsible"
            allLabel="All"
            value={toSelect(responsiblePersonFilter)}
            options={RESPONSIBLE_PERSONS.map((p) => ({ value: p, label: p }))}
            extras={[{ value: "none", label: "Unassigned" }]}
            onChange={(v) => setResponsiblePersonFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Submitted by"
            allLabel="Anyone"
            value={toSelect(submittedByFilter)}
            options={submittedByOptions.map((p) => ({ value: p, label: p }))}
            onChange={(v) => setSubmittedByFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Retest"
            allLabel="Any"
            value={toSelect(retestFilter)}
            options={[
              { value: "Yes", label: "Yes" },
              { value: "No", label: "No" },
            ]}
            onChange={(v) => setRetestFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Month"
            allLabel="All"
            value={toSelect(monthFilter)}
            options={monthOptions.map((ym) => ({ value: ym, label: monthLabel(ym) }))}
            onChange={(v) => setMonthFilter(fromSelect(v))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-b-xl border-t border-border bg-muted/40 px-4 py-2.5">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
          <ToggleGroup
            type="single"
            value={datePreset ?? ""}
            onValueChange={(label) => {
              const preset = DATE_PRESETS.find((p) => p.label === label);
              if (!preset) return;
              const range = preset.range();
              setDateFrom(range.from);
              setDateTo(range.to);
            }}
            className={cn(SEGMENTED, "flex-wrap bg-card/70")}
            aria-label="Date range"
          >
            {DATE_PRESETS.map((p) => (
              <ToggleGroupItem key={p.label} value={p.label} className={SEGMENT}>
                {p.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <label htmlFor="summary-from">From</label>
            <Input
              id="summary-from"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 w-[140px] bg-card text-xs"
            />
            <label htmlFor="summary-to" className="ml-1">
              To
            </label>
            <Input
              id="summary-to"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 w-[140px] bg-card text-xs"
            />
          </div>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" className="ml-auto h-8 gap-1 text-xs font-semibold text-neg-strong hover:bg-neg-soft hover:text-neg-strong" onClick={clearFilters}>
              <X />
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {/* ---- Met / not met, for the reports behind this view ---- */}
      {showReportResults && (
        <Card className="flex-row flex-wrap items-center gap-3 px-4 py-3 shadow-[0_1px_2px_rgba(10,22,40,0.04)]">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
            <FileBarChart2 className="size-4" />
          </span>
          <span className="mr-1 text-sm font-semibold text-text-h">
            Reports filled
            {categoryFilter !== ALL ? ` for "${categoryFilter === "none" ? "No category" : categoryFilter}"` : ""}:{" "}
            <span className="tabular-nums">{reportsFilled.toLocaleString()}</span>
          </span>
          <ToggleGroup
            type="single"
            value={reportResultFilter}
            onValueChange={(v) => v && setReportResultFilter(v as "All" | "Green" | "Red")}
            className={SEGMENTED}
            aria-label="Report result"
          >
            <ToggleGroupItem value="All" className={SEGMENT}>
              All <span className="tabular-nums opacity-70">{reportsFilled}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="Green" className={cn(SEGMENT, "data-[state=on]:bg-pos-soft data-[state=on]:text-pos-strong")}>
              Met <span className="tabular-nums opacity-70">{reportResultCounts.green}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="Red" className={cn(SEGMENT, "data-[state=on]:bg-neg-soft data-[state=on]:text-neg-strong")}>
              Not met <span className="tabular-nums opacity-70">{reportResultCounts.red}</span>
            </ToggleGroupItem>
          </ToggleGroup>
        </Card>
      )}

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {error}
        </div>
      )}

      {/* ---- The list ---- */}
      {!isLoading && requisitions.length === 0 ? (
        <Card className="items-center gap-3 border-dashed px-6 py-14 text-center shadow-none">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Inbox className="size-6" />
          </span>
          <p className="m-0 text-sm font-medium text-text-h">{emptyMessage}</p>
          {hasActiveFilters && (
            <Button variant="outline" size="sm" onClick={clearFilters}>
              <X />
              Clear filters
            </Button>
          )}
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0 shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]">
          <Table className="min-w-[1460px] text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                {COLUMNS.map((c) => {
                  const dir = sort?.key === c.key ? sort.dir : null;
                  return (
                    <TableHead
                      key={c.key}
                      aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}
                      className="h-10 px-2.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase first:pl-5"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        title={`Sort by ${c.title ?? c.label}`}
                        className={cn(
                          "-mx-1 inline-flex cursor-pointer items-center gap-1 rounded border-0 bg-transparent px-1 py-0.5 text-[11px] font-semibold tracking-wide uppercase hover:text-foreground",
                          dir ? "text-foreground" : "text-muted-foreground"
                        )}
                      >
                        {c.label}
                        {dir === "asc" ? (
                          <ArrowUp className="size-3" aria-hidden="true" />
                        ) : dir === "desc" ? (
                          <ArrowDown className="size-3" aria-hidden="true" />
                        ) : (
                          <ArrowUpDown className="size-3 opacity-40" aria-hidden="true" />
                        )}
                      </button>
                    </TableHead>
                  );
                })}
                {showActions && (
                  <TableHead className={cn(STICKY_END, "h-10 bg-secondary px-2 pr-4 text-right text-[11px] font-semibold tracking-wide text-muted-foreground uppercase")}>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && <SkeletonTableRows columns={columns} cellClassName="px-3 py-3.5 first:pl-5" />}
              {!isLoading &&
                requisitions.map((r) => {
                  const target = targetDateFor(r);
                  const unmetFields = r.report_requirement_unmet_fields ?? [];
                  const unmetTitle = unmetFields.length ? `Outside rated ${unmetFields.join(", ")}` : undefined;
                  return (
                    <TableRow key={r.id} className="group hover:bg-muted">
                      <TableCell className="py-2.5 pr-3 pl-5">
                        <Link href={`/requisitions/${r.requisition_no ?? r.id}`} className="font-semibold text-accent hover:underline">
                          {r.model}
                        </Link>
                        {r.requisition_no && <div className="font-mono text-[11px] text-text-faint">{r.requisition_no}</div>}
                      </TableCell>
                      <TableCell className="px-2.5">{r.model_no ?? <span className="text-text-faint">—</span>}</TableCell>
                      <TableCell className="min-w-[130px] max-w-[190px] px-2.5 leading-snug whitespace-normal">
                        {r.category ?? <span className="text-text-faint">—</span>}
                      </TableCell>
                      <TableCell className="px-2.5">{r.ec_quotation_no ?? <span className="text-text-faint">—</span>}</TableCell>
                      <TableCell className="px-2.5">
                        {canReassign ? (
                          <Select value={r.responsible_person ?? ""} onValueChange={(v) => handleReassign(r.id, v)}>
                            <SelectTrigger size="sm" aria-label={`Responsible person for ${r.requisition_no ?? r.model}`} className="h-7 min-w-[104px] bg-card text-xs">
                              <SelectValue placeholder="—" />
                            </SelectTrigger>
                            <SelectContent>
                              {RESPONSIBLE_PERSONS.map((p) => (
                                <SelectItem key={p} value={p}>
                                  {p}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          r.responsible_person ?? <span className="text-text-faint">—</span>
                        )}
                      </TableCell>
                      <TableCell className="px-2.5">{r.source_team ?? <span className="text-text-faint">—</span>}</TableCell>
                      <TableCell className="px-2.5 tabular-nums">{formatDate(r.date_of_requisition)}</TableCell>
                      <TableCell className="px-2.5 tabular-nums">
                        {target ? (
                          <span className="inline-flex items-center gap-1.5">
                            {formatDate(target.date)}
                            {target.isAuto && (
                              <span className="rounded bg-secondary px-1 text-[10px] font-semibold text-muted-foreground" title="No target date set: 7 days after the requisition date">
                                auto
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-text-faint">—</span>
                        )}
                      </TableCell>
                      <TableCell className="min-w-[150px] px-2.5">
                        {canSetExpected ? (
                          <ExpectedCompletionInput
                            value={r.expected_completion_date}
                            label={`Expected completion date for ${r.requisition_no ?? r.model}`}
                            onSave={(date) => handleExpectedDate(r.id, date)}
                          />
                        ) : r.expected_completion_date ? (
                          <span className="tabular-nums">{formatDate(r.expected_completion_date)}</span>
                        ) : (
                          <span className="text-text-faint">—</span>
                        )}
                        {r.expected_completion_date && r.expected_completion_by && (
                          <div
                            className="mt-0.5 max-w-[150px] truncate text-[10px] text-text-faint"
                            title={`Set by ${r.expected_completion_by}${r.expected_completion_at ? ` on ${new Date(r.expected_completion_at).toLocaleString("en-GB")}` : ""}`}
                          >
                            by {r.expected_completion_by}
                            {r.expected_completion_at && ` · ${formatDate(r.expected_completion_at)}`}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="min-w-[170px] px-2.5 whitespace-normal">
                        <DelayReasonCell
                          requisition={r}
                          canEdit={canSetExpected}
                          onSave={(reason, remarks) => handleDelayReason(r.id, reason, remarks)}
                        />
                      </TableCell>
                      <TableCell className="px-2.5">
                        {r.retest_needed === null ? (
                          <span className="text-text-faint">—</span>
                        ) : r.retest_needed ? (
                          <Badge variant="secondary" className="rounded-full border-transparent bg-neg-soft font-semibold text-neg-strong">
                            Yes
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">No</span>
                        )}
                      </TableCell>
                      <TableCell className="min-w-[96px] px-2.5 whitespace-normal">
                        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          {r.submitted_by ?? <span className="text-text-faint">—</span>}
                          {r.raised_by_group && (
                            <span
                              className={cn("rounded-full px-1.5 py-px text-[10px] font-bold", RAISED_BY_TONES[r.raised_by_group])}
                              title={RAISED_BY_LABELS[r.raised_by_group]}
                            >
                              {RAISED_BY_SHORT[r.raised_by_group]}
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="px-2.5">
                        {r.status === "Closed" && r.report_id ? (
                          <span className="inline-flex gap-1.5">
                            <Link
                              href={`/reports/${r.report_no ?? r.report_id}`}
                              title={unmetTitle ? `View report: ${unmetTitle}` : "View report"}
                              className={cn(
                                PILL,
                                unmetTitle ? "bg-neg-soft text-neg hover:bg-neg hover:text-white" : "bg-pos-soft text-pos hover:bg-pos hover:text-white"
                              )}
                            >
                              {unmetTitle ? <TriangleAlert aria-hidden="true" /> : <FileText aria-hidden="true" />}
                              Report
                            </Link>
                            <Link
                              href={`/reports/${r.report_no ?? r.report_id}/curve`}
                              title="View curve"
                              className={cn(PILL, "bg-info-soft text-info hover:bg-info hover:text-white")}
                            >
                              <ChartSpline aria-hidden="true" />
                              Curve
                            </Link>
                          </span>
                        ) : (
                          <StatusBadge status={r.status} />
                        )}
                      </TableCell>
                      {showActions && (
                        <TableCell className={cn(STICKY_END, "bg-card px-2 pr-4 text-right group-hover:bg-muted")}>
                          <div className="flex items-center justify-end gap-1.5">
                            {canEditRow(r) && (
                              <Button
                                asChild
                                variant="outline"
                                size="icon"
                                title={`Edit ${r.requisition_no ?? r.model}`}
                                className="size-7 bg-card text-muted-foreground hover:border-accent hover:bg-accent hover:text-white"
                              >
                                <Link href={`/requisitions/${r.requisition_no ?? r.id}/edit`} aria-label={`Edit ${r.requisition_no ?? r.model}`}>
                                  <Pencil />
                                </Link>
                              </Button>
                            )}
                            {canDelete && (
                              <Button
                                variant="outline"
                                size="icon"
                                onClick={() => setDeleteTarget(r)}
                                title={`Delete ${r.requisition_no ?? r.model}`}
                                aria-label={`Delete ${r.requisition_no ?? r.model}`}
                                className="size-7 border-neg/30 bg-card text-neg-strong hover:border-neg hover:bg-neg hover:text-white"
                              >
                                <Trash2 />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              {!isLoading && requisitions.length > 0 && (
                <TableRow ref={sentinelRef} className="hover:bg-transparent">
                  <TableCell colSpan={columns} className="py-3 text-center text-xs text-muted-foreground">
                    {isLoadingMore ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="size-3.5 animate-spin" />
                        Loading more…
                      </span>
                    ) : hasMore ? (
                      ""
                    ) : (
                      `All ${total.toLocaleString()} loaded`
                    )}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
      )}

      {deleteTarget && (
        <ConfirmModal
          title="Delete requisition"
          message={`Are you sure you want to delete requisition ${deleteTarget.requisition_no ?? deleteTarget.model} (${deleteTarget.model}, ${deleteTarget.status})?`}
          warning="This permanently deletes the requisition and all of its attachments. It cannot be undone. The deletion will be recorded in the audit log under your name."
          confirmLabel="Delete"
          danger
          isConfirming={isDeleting}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
};

export default DashboardPage;
