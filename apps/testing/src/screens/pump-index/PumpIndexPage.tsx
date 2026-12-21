"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Boxes,
  CalendarDays,
  CircleCheck,
  CircleHelp,
  CircleX,
  FileStack,
  Filter,
  History,
  Inbox,
  Layers,
  MonitorUp,
  RotateCcw,
  Search,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { listGroupedPumps } from "@/services/testingService";
import { useAuth } from "@/contexts/AuthContext";
import { buildUnmetRows } from "@/lib/requirementCheck";
import { reportMatchesStat, type PumpStatFilter } from "@/lib/reportVerdict";
import { hasActiveRequisitionFilters, requisitionMatchesFilters, type RequisitionFilterValues } from "@/lib/requisitionFilters";
import AssignRetestModal from "@/components/ui/AssignRetestModal";
import { SkeletonTableRows } from "@/components/ui/Skeleton";
import ScreenHeader from "@/components/ui/ScreenHeader";
import FilterSelect from "@/components/filters/FilterSelect";
import PagerBar from "@/components/data/PagerBar";
import { CurveLink, ExpandChevron, PILL, ReportLink } from "@/components/data/ReportLinks";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import { cn } from "@/lib/utils";
import {
  REQUISITION_CATEGORIES,
  RESPONSIBLE_PERSONS,
  SOURCE_TEAMS,
  type ArchiveReportSummary,
  type PortalReportRef,
  type PumpIndexGroup,
  type PumpIndexSummary,
} from "@/types/testing";
import { formatDate, formatNumber } from "@/lib/formUtils";

const PAGE_SIZE = 50;

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";
const SUB_TH = "h-8 px-2.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase";

/** Highest non-null value in a measured-points column, same "what the
 * report was actually judged against" figure the requirement check itself
 * maxes over -- shared by the rated/measured display and the Assign Retest
 * modal's snapshot. */
const maxOfColumn = (values: (number | null)[]): number | null => {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length ? Math.max(...nums) : null;
};

/** Rated target + every measured point for one field (Head/Capacity/Power),
 * as a small two-line list rather than a single "rated / measured" string.
 * When the report failed this field, the one measured value that actually
 * decided that -- the max, since that's what a floor (Head/Capacity) or
 * ceiling (Power) check compares against the rating -- is highlighted red,
 * same as the rated figure it's being judged against. */
const RatedVsMeasured = ({
  rated,
  values,
  failed,
}: {
  rated: number | string | null | undefined;
  values: (number | null)[];
  failed: boolean;
}) => {
  const maxVal = maxOfColumn(values);
  const bad = "rounded bg-neg-soft px-1 font-semibold text-neg";

  return (
    <div className="flex min-w-[150px] flex-col gap-0.5 leading-snug whitespace-normal tabular-nums">
      <div>
        <span className="text-muted-foreground">Rated </span>
        <span className={failed ? bad : "font-semibold text-foreground"}>{formatNumber(rated)}</span>
      </div>
      <div>
        <span className="text-muted-foreground">Measured </span>
        {values.length === 0
          ? "-"
          : values.map((v, i) => (
              <span key={i}>
                <span className={failed && v !== null && v === maxVal ? bad : undefined}>{formatNumber(v)}</span>
                {i < values.length - 1 ? ", " : ""}
              </span>
            ))}
      </div>
    </div>
  );
};

/** Icon and colour for each stat tile, by the filter it applies. */
const TILE_LOOK: Record<string, { icon: LucideIcon; tint: string }> = {
  all: { icon: Boxes, tint: "var(--accent)" },
  reports: { icon: FileStack, tint: "var(--info)" },
  historical: { icon: History, tint: "var(--text-muted)" },
  portal: { icon: MonitorUp, tint: "var(--accent)" },
  met: { icon: CircleCheck, tint: "var(--pos)" },
  unmet: { icon: CircleX, tint: "var(--neg)" },
  not_judged: { icon: CircleHelp, tint: "var(--warn)" },
};

const ALL = "All";

/** Which stat tile is currently narrowing the pump list ("all" = no tile selected). The rule for what
 * counts as met / did not meet / not judged is shared with the server (lib/reportVerdict.ts), so the
 * tile numbers and this list always agree. */
type StatFilter = PumpStatFilter;

/** A pump's own reports that actually satisfy the active filter -- a pump
 * can have reports on both sides (some met, some didn't), so "matches the
 * filter" alone doesn't tell you that split. Backs both the count column
 * and the expanded "View Report" list below each row. Purely a display
 * concern now (which of THIS pump's already-fetched reports to show in its
 * expand row) -- the server already decided which pumps qualify overall. */
const matchingReports = (reports: ArchiveReportSummary[], filter: StatFilter): ArchiveReportSummary[] =>
  filter === "all" ? reports : reports.filter((r) => reportMatchesStat(r, filter));

const EMPTY_SUMMARY: PumpIndexSummary = {
  total_reports: 0,
  historical: 0,
  portal: 0,
  met: 0,
  unmet: 0,
  not_judged: 0,
  pump_count: 0,
  pumps_with_reports: 0,
};

const PumpIndexPage = () => {
  const [pumps, setPumps] = useState<PumpIndexGroup[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState<PumpIndexSummary>(EMPTY_SUMMARY);
  const [portalReports, setPortalReports] = useState<PortalReportRef[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [submittedByOptions, setSubmittedByOptions] = useState<string[]>([]);
  const [monthOptions, setMonthOptions] = useState<string[]>([]);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statFilter, setStatFilter] = useState<StatFilter>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Assign Retest (Admin / Central Admin only) -- see ReportDetailPage's
  // identical feature. Per-report state since this list can hold many
  // reports at once: which one has its modal open, and which have already
  // gotten a new requisition this session (report id -> its id).
  const { canAssignRetest } = useAuth();
  const [assignRetestTarget, setAssignRetestTarget] = useState<ArchiveReportSummary | null>(null);
  const [assignedRetestByReport, setAssignedRetestByReport] = useState<Record<string, string>>({});

  // Same requisition-level filters as the All Requisitions page, applied here
  // so a pump only shows up if it has a requisition matching every active
  // one -- lets you narrow the Pump Dashboard the same way, e.g. "which
  // pumps has Research raised in August".
  const [modelFilter, setModelFilter] = useState(ALL);
  const [ecInput, setEcInput] = useState("");
  const [ecFilter, setEcFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState(ALL);
  const [sourceTeamFilter, setSourceTeamFilter] = useState(ALL);
  const [responsiblePersonFilter, setResponsiblePersonFilter] = useState(ALL);
  const [submittedByFilter, setSubmittedByFilter] = useState(ALL);
  const [retestFilter, setRetestFilter] = useState(ALL);
  const [monthFilter, setMonthFilter] = useState(ALL);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const toggleExpanded = (model: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });
  };

  // Debounce the two free-text fields -- everything else (dropdowns, dates,
  // stat tiles) applies immediately, same as before.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);
  useEffect(() => {
    const t = setTimeout(() => setEcFilter(ecInput.trim()), 300);
    return () => clearTimeout(t);
  }, [ecInput]);

  const reqFilterValues: RequisitionFilterValues = useMemo(
    () => ({
      ecQuotationNo: ecFilter || undefined,
      category: categoryFilter === ALL ? undefined : categoryFilter,
      sourceTeam: sourceTeamFilter === ALL ? undefined : sourceTeamFilter,
      responsiblePerson: responsiblePersonFilter === ALL ? undefined : responsiblePersonFilter,
      submittedBy: submittedByFilter === ALL ? undefined : submittedByFilter,
      retestNeeded: retestFilter === ALL ? undefined : (retestFilter as "Yes" | "No"),
      month: monthFilter === ALL ? undefined : monthFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    }),
    [ecFilter, categoryFilter, sourceTeamFilter, responsiblePersonFilter, submittedByFilter, retestFilter, monthFilter, dateFrom, dateTo]
  );
  const hasActiveReqFilters = hasActiveRequisitionFilters(reqFilterValues);
  const hasAnyFilterActive = hasActiveReqFilters || modelFilter !== ALL;

  const clearReqFilters = () => {
    setModelFilter(ALL);
    setEcInput("");
    setEcFilter("");
    setCategoryFilter(ALL);
    setSourceTeamFilter(ALL);
    setResponsiblePersonFilter(ALL);
    setSubmittedByFilter(ALL);
    setRetestFilter(ALL);
    setMonthFilter(ALL);
    setDateFrom("");
    setDateTo("");
  };

  useEffect(() => {
    setPage(1);
  }, [statFilter, modelFilter, search, ecFilter, categoryFilter, sourceTeamFilter, responsiblePersonFilter, submittedByFilter, retestFilter, monthFilter, dateFrom, dateTo]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError("");

    listGroupedPumps(page, {
      model: modelFilter === ALL ? undefined : modelFilter,
      ec_quotation_no: ecFilter || undefined,
      category: categoryFilter === ALL ? undefined : categoryFilter,
      source_team: sourceTeamFilter === ALL ? undefined : sourceTeamFilter,
      responsible_person: responsiblePersonFilter === ALL ? undefined : responsiblePersonFilter,
      submitted_by: submittedByFilter === ALL ? undefined : submittedByFilter,
      retest_needed: retestFilter === ALL ? undefined : (retestFilter as "Yes" | "No"),
      month: monthFilter === ALL ? undefined : monthFilter,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      stat_filter: statFilter === "all" ? undefined : statFilter,
      search: search || undefined,
    })
      .then((result) => {
        if (cancelled) return;
        setPumps(result.entries);
        setTotal(result.total);
        setSummary(result.summary);
        setPortalReports(result.portal_reports ?? []);
        setModelOptions(result.filter_options.models);
        setSubmittedByOptions(result.filter_options.submitted_by);
        setMonthOptions(result.filter_options.months);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load pumps.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, statFilter, modelFilter, search, ecFilter, categoryFilter, sourceTeamFilter, responsiblePersonFilter, submittedByFilter, retestFilter, monthFilter, dateFrom, dateTo]);

  const monthLabel = (ym: string) => {
    const [y, m] = ym.split("-");
    return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
      new Date(Number(y), Number(m) - 1, 1)
    );
  };

  const STAT_LABELS: Record<Exclude<StatFilter, "all">, string> = {
    reports: "Reports Submitted",
    historical: "Historical Reports",
    portal: "Filed in Portal",
    met: "Met Requirement",
    unmet: "Did Not Meet Requirement",
    not_judged: "Not Judged",
  };

  // What the pump list is narrowed to, in plain words (shown under the tiles when one is selected).
  const STAT_NOTES: Record<Exclude<StatFilter, "all">, string> = {
    reports: "has at least one test report",
    historical: "has at least one historical (imported) report",
    portal: "has at least one report filed through the portal",
    met: "has at least one report that met its rated requirement",
    unmet: "has at least one report that did not meet its rated requirement",
    not_judged: "has at least one report that can't be judged (no rated target, or nothing measured to compare)",
  };

  // Hover details for each tile -- what it counts, and how it relates to the others. All numbers are
  // the portal-wide totals shown on the tiles (they don't change with the filters below).
  const tip = {
    models: `${summary.pump_count} pump models in total (the same pump written with different spaces or dashes counts once). ${summary.pumps_with_reports} have at least one test report; ${summary.pump_count - summary.pumps_with_reports} have only requisitions so far. Click to show every pump.`,
    reports: `Every test report in the portal: ${summary.historical} historical imports + ${summary.portal} filed through the portal = ${summary.total_reports}. Click to show the pumps that have at least one report.`,
    historical: `Old reports imported from Excel/PDF files (prepared by "Legacy Import"). They are already counted inside Reports Submitted (${summary.total_reports} − ${summary.historical} = ${summary.portal} filed through the portal). Click to list the pumps that have one.`,
    portal: `Reports the testing team filled in through the portal, not imported history: ${summary.portal} of the ${summary.total_reports}${portalReports.length ? " — " + portalReports.map((r) => `${r.report_no ?? "?"} (${r.model})`).join(", ") : ""}. Click to list the pumps that have one.`,
    met: `Reports where every rated target that could be checked was reached: highest Head and Capacity at or above the rating, highest Power at or below it. Counted across all ${summary.total_reports} reports, historical included. Click to list the pumps.`,
    unmet: `Reports where a rated Head or Capacity was never reached, or Power went above its rating. Counted across all ${summary.total_reports} reports, historical included. Click to list the pumps.`,
    notJudged: `Reports that can't be judged: they have no rated Head, Capacity or Power, or nothing measured to compare it with. This is why Met + Did Not Meet is not always the total: ${summary.met} + ${summary.unmet} + ${summary.not_judged} = ${summary.met + summary.unmet + summary.not_judged} (Reports Submitted ${summary.total_reports}). Click to list the pumps.`,
  };

  // Seven tiles, every one clickable. Historical + Filed in Portal = Reports Submitted; Met + Did Not Meet + Not Judged = Reports Submitted.
  const statTiles: { filter: StatFilter; label: string; value: number; tip: string; tone?: string }[] = [
    { filter: "all", label: "Pump Models", value: summary.pump_count, tip: tip.models },
    { filter: "reports", label: "Reports Submitted", value: summary.total_reports, tip: tip.reports },
    { filter: "historical", label: "Historical Reports", value: summary.historical, tip: tip.historical },
    { filter: "portal", label: "Filed in Portal", value: summary.portal, tip: tip.portal },
    { filter: "met", label: "Met Requirement", value: summary.met, tip: tip.met, tone: "text-pos" },
    { filter: "unmet", label: "Did Not Meet Requirement", value: summary.unmet, tip: tip.unmet, tone: "text-neg" },
    { filter: "not_judged", label: "Not Judged", value: summary.not_judged, tip: tip.notJudged, tone: "text-muted-foreground" },
  ];

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const statColumn = statFilter !== "all";
  const columns = statColumn ? 6 : 5;
  const toSelect = (v: string) => (v === ALL ? "" : v);
  const fromSelect = (v: string) => v || ALL;

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Reports"
        eyebrowIcon={Layers}
        title="Report Compilation"
        subtitle="Every pump with its requisitions and test reports · click a figure to narrow the list."
        actions={
          <div className="relative w-full sm:w-[280px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by model..."
              aria-label="Search by model"
              className="h-9 bg-card pl-8"
            />
          </div>
        }
      />

      {/* ---- Seven figures, each one a filter ---- */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {isLoading && !error
          ? Array.from({ length: 7 }).map((_, i) => (
              <Card key={i} className="gap-3 p-4">
                <Skeleton className="size-8 rounded-lg" />
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-24" />
              </Card>
            ))
          : !error &&
            statTiles.map((t) => {
              const look = TILE_LOOK[t.filter];
              const Icon = look.icon;
              const active = t.filter !== "all" && statFilter === t.filter;
              return (
                <Tooltip key={t.filter + t.label} delayDuration={300}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-pressed={t.filter === "all" ? statFilter === "all" : active}
                      // Clicking the selected tile again clears it; "Pump Models" always means "show every pump".
                      onClick={() => setStatFilter((f) => (t.filter === "all" || f === t.filter ? "all" : t.filter))}
                      className={cn(
                        "group relative flex cursor-pointer flex-col items-start gap-2 overflow-hidden rounded-xl border bg-card p-4 text-left transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        CARD_SHADOW,
                        active ? "border-accent ring-2 ring-accent/25" : "border-border hover:-translate-y-0.5 hover:border-border-strong"
                      )}
                    >
                      <span
                        className="absolute inset-x-0 top-0 h-[3px] opacity-0 transition-opacity group-hover:opacity-100 group-aria-pressed:opacity-100"
                        style={{ background: look.tint }}
                        aria-hidden="true"
                      />
                      <span
                        className="flex size-8 items-center justify-center rounded-lg"
                        style={{ background: `color-mix(in oklab, ${look.tint} 14%, transparent)`, color: look.tint }}
                        aria-hidden="true"
                      >
                        <Icon className="size-4" />
                      </span>
                      <span className={cn("text-2xl leading-none font-bold tracking-tight text-text-h tabular-nums", t.tone)}>{t.value.toLocaleString()}</span>
                      <span className="text-xs leading-tight font-medium text-muted-foreground">{t.label}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[300px] text-xs leading-relaxed">
                    {t.tip}
                  </TooltipContent>
                </Tooltip>
              );
            })}
      </div>

      {/* ---- Requisition filters ---- */}
      <Card className="gap-0 py-0 shadow-[0_1px_2px_rgba(10,22,40,0.04)]">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            <Filter className="size-3.5" aria-hidden="true" />
            Requisitions
          </span>
          <FilterSelect
            inlineLabel
            label="Model"
            allLabel="All"
            value={toSelect(modelFilter)}
            options={modelOptions.map((m) => ({ value: m, label: m }))}
            onChange={(v) => setModelFilter(fromSelect(v))}
          />
          <div className="relative min-w-[200px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={ecInput}
              onChange={(e) => setEcInput(e.target.value)}
              placeholder="EC / Quotation No."
              aria-label="Filter by EC / Quotation No."
              className={cn("h-8 bg-card pl-7 text-sm", ecInput && "border-accent-line bg-accent-soft/60")}
            />
          </div>
          <FilterSelect
            inlineLabel
            label="Category"
            allLabel="All"
            value={toSelect(categoryFilter)}
            options={REQUISITION_CATEGORIES.map((c) => ({ value: c, label: c }))}
            onChange={(v) => setCategoryFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Source team"
            allLabel="All"
            value={toSelect(sourceTeamFilter)}
            options={SOURCE_TEAMS.map((t) => ({ value: t, label: t }))}
            onChange={(v) => setSourceTeamFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Responsible"
            allLabel="All"
            value={toSelect(responsiblePersonFilter)}
            options={RESPONSIBLE_PERSONS.map((p) => ({ value: p, label: p }))}
            onChange={(v) => setResponsiblePersonFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Submitted by"
            allLabel="All"
            value={toSelect(submittedByFilter)}
            options={submittedByOptions.map((p) => ({ value: p, label: p }))}
            onChange={(v) => setSubmittedByFilter(fromSelect(v))}
          />
          <FilterSelect
            inlineLabel
            label="Retest needed"
            allLabel="All"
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
        <div className="flex flex-wrap items-center gap-2 rounded-b-xl border-t border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <CalendarDays className="size-4" aria-hidden="true" />
          <label htmlFor="pumps-from">From</label>
          <Input id="pumps-from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8 w-[140px] bg-card text-xs" />
          <label htmlFor="pumps-to" className="ml-1">
            To
          </label>
          <Input id="pumps-to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8 w-[140px] bg-card text-xs" />
          {hasAnyFilterActive && (
            <Button variant="ghost" size="sm" className="ml-auto h-8 gap-1 text-xs font-semibold text-neg-strong hover:bg-neg-soft hover:text-neg-strong" onClick={clearReqFilters}>
              <X />
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      {statColumn && (
        <Card className="flex-row flex-wrap items-center gap-3 border-accent-line bg-accent-soft/60 px-4 py-3 shadow-none">
          <span className="flex size-8 items-center justify-center rounded-lg bg-card text-accent" aria-hidden="true">
            <Filter className="size-4" />
          </span>
          <p className="m-0 min-w-0 flex-1 text-sm text-foreground">
            Showing pumps that {STAT_NOTES[statFilter]} (<strong className="text-text-h">{STAT_LABELS[statFilter]}</strong>).
          </p>
          <Button variant="outline" size="sm" className="bg-card" onClick={() => setStatFilter("all")}>
            <X />
            Clear filter
          </Button>
        </Card>
      )}

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {error}
        </div>
      )}

      {!isLoading && pumps.length === 0 ? (
        <Card className="items-center gap-3 border-dashed px-6 py-14 text-center shadow-none">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Inbox className="size-6" />
          </span>
          <p className="m-0 text-sm font-medium text-text-h">No pumps found.</p>
        </Card>
      ) : (
        <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
          <Table className="min-w-[720px] text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(TH, "w-12 pl-4")}>
                  <span className="sr-only">Open</span>
                </TableHead>
                <TableHead className={TH}>Pump Model</TableHead>
                <TableHead className={TH}>Requisitions</TableHead>
                <TableHead className={TH}>Test Reports</TableHead>
                {statColumn && <TableHead className={TH}>{STAT_LABELS[statFilter]}</TableHead>}
                <TableHead className={TH}>Latest Activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && <SkeletonTableRows columns={columns} cellClassName="px-3 py-3.5" />}
              {!isLoading &&
                pumps.map((p) => {
                  const isOpen = expanded.has(p.model);
                  // With a KPI filter active, expanding shows just the reports
                  // that satisfy it (the whole point of "how many were met") --
                  // with no filter, every report for the pump.
                  const rowsToShow = [...matchingReports(p.reports, statFilter)].sort((a, b) =>
                    (b.test_date ?? b.created_at).localeCompare(a.test_date ?? a.created_at)
                  );
                  const matchingRequisitionCount = hasActiveReqFilters
                    ? p.requisitions.filter((r) => requisitionMatchesFilters(r, reqFilterValues)).length
                    : p.requisition_count;
                  const partial = hasActiveReqFilters && p.requisition_count > 0;
                  return (
                    <Fragment key={p.model}>
                      <TableRow className={cn("group cursor-pointer", isOpen && "bg-muted/60 hover:bg-muted")} onClick={() => toggleExpanded(p.model)}>
                        <TableCell className="py-2.5 pr-0 pl-4">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? "Hide" : "Show"} reports for ${p.model}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpanded(p.model);
                            }}
                            className="cursor-pointer rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <ExpandChevron open={isOpen} />
                          </button>
                        </TableCell>
                        <TableCell className="px-3">
                          <Link href={`/pumps/${encodeURIComponent(p.model)}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-accent hover:underline">
                            {p.model}
                          </Link>
                        </TableCell>
                        <TableCell className="px-3 tabular-nums" title={partial ? `${matchingRequisitionCount} of ${p.requisition_count} match the filters` : undefined}>
                          {partial ? (
                            <span>
                              <strong className="text-accent">{matchingRequisitionCount}</strong>
                              <span className="text-muted-foreground"> of {p.requisition_count}</span>
                            </span>
                          ) : (
                            p.requisition_count
                          )}
                        </TableCell>
                        <TableCell className="px-3">
                          <Badge variant="secondary" className="rounded-full border-transparent font-semibold tabular-nums">
                            {p.report_count}
                          </Badge>
                        </TableCell>
                        {statColumn && (
                          <TableCell
                            className={cn(
                              "px-3 font-semibold tabular-nums",
                              statFilter === "met" ? "text-pos" : statFilter === "unmet" ? "text-neg" : "text-foreground"
                            )}
                          >
                            {rowsToShow.length} <span className="font-normal text-muted-foreground">of {p.report_count}</span>
                          </TableCell>
                        )}
                        <TableCell className="px-3 tabular-nums">{formatDate(p.latest_date)}</TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={columns} className="bg-muted/40 px-4 pt-1 pb-4 whitespace-normal">
                            {rowsToShow.length === 0 ? (
                              <p className="m-0 rounded-lg border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
                                {statFilter === "all" ? `No test reports have been filled for ${p.model} yet.` : `No reports match this filter for ${p.model}.`}
                              </p>
                            ) : (
                              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                                <Table className="min-w-[900px] text-xs">
                                  <TableHeader>
                                    <TableRow className="hover:bg-transparent">
                                      {["Report No.", "Test Date", "Points", "Head (KG/CM2)", "Capacity (M3/Hr)", "Power (KW)", ""].map((h, i) => (
                                        <TableHead key={i} className={SUB_TH}>
                                          {h}
                                        </TableHead>
                                      ))}
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {rowsToShow.map((r) => {
                                      const unmetFields = r.requirement_unmet_fields ?? [];
                                      const unmetTitle = unmetFields.length ? `Outside rated ${unmetFields.join(", ")}` : "";
                                      return (
                                        <TableRow key={r.id} className="align-top">
                                          <TableCell className="px-2.5 py-2.5 font-mono font-semibold text-foreground">{r.report_no ?? r.motor ?? "-"}</TableCell>
                                          <TableCell className="px-2.5 py-2.5 tabular-nums">{formatDate(r.test_date ?? r.created_at)}</TableCell>
                                          <TableCell className="px-2.5 py-2.5 tabular-nums">{r.pointCount}</TableCell>
                                          <TableCell className="px-2.5 py-2.5">
                                            <RatedVsMeasured rated={r.rated_head} values={r.points_head_kgcm2} failed={unmetFields.includes("Head")} />
                                          </TableCell>
                                          <TableCell className="px-2.5 py-2.5">
                                            <RatedVsMeasured rated={r.rated_capacity} values={r.points_capacity_m3hr} failed={unmetFields.includes("Capacity")} />
                                          </TableCell>
                                          <TableCell className="px-2.5 py-2.5">
                                            <RatedVsMeasured rated={r.rated_power_kw} values={r.points_power_kw} failed={unmetFields.includes("Power")} />
                                          </TableCell>
                                          <TableCell className="px-2.5 py-2.5">
                                            <span className="flex flex-wrap justify-end gap-1.5">
                                              <ReportLink id={r.report_no ?? r.id} unmetTitle={unmetTitle || undefined} />
                                              <CurveLink id={r.report_no ?? r.id} />
                                              {canAssignRetest &&
                                                unmetTitle &&
                                                (assignedRetestByReport[r.id] ? (
                                                  <Link
                                                    href={`/requisitions/${assignedRetestByReport[r.id]}`}
                                                    className={cn(PILL, "bg-pos-soft text-pos hover:bg-pos hover:text-white")}
                                                  >
                                                    <CircleCheck aria-hidden="true" />
                                                    Retest assigned
                                                  </Link>
                                                ) : (
                                                  <button
                                                    type="button"
                                                    onClick={() => setAssignRetestTarget(r)}
                                                    className={cn(PILL, "bg-warn-soft text-warn hover:bg-warn hover:text-white")}
                                                  >
                                                    <RotateCcw aria-hidden="true" />
                                                    Assign retest
                                                  </button>
                                                ))}
                                            </span>
                                          </TableCell>
                                        </TableRow>
                                      );
                                    })}
                                  </TableBody>
                                </Table>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
            </TableBody>
          </Table>
          <PagerBar page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} noun="pumps" />
        </Card>
      )}

      {assignRetestTarget && (
        <AssignRetestModal
          reportId={assignRetestTarget.id}
          model={assignRetestTarget.model}
          reportNo={assignRetestTarget.report_no}
          unmetRows={buildUnmetRows(
            assignRetestTarget,
            {
              head: maxOfColumn(assignRetestTarget.points_head_kgcm2),
              capacity: maxOfColumn(assignRetestTarget.points_capacity_m3hr),
              power: maxOfColumn(assignRetestTarget.points_power_kw),
            },
            assignRetestTarget.requirement_unmet_fields
          )}
          onClose={() => setAssignRetestTarget(null)}
          onAssigned={(result) => {
            setAssignedRetestByReport((prev) => ({
              ...prev,
              [assignRetestTarget.id]: result.requisition.requisition_no ?? result.requisition.id,
            }));
            setAssignRetestTarget(null);
          }}
        />
      )}
    </div>
  );
};

export default PumpIndexPage;
