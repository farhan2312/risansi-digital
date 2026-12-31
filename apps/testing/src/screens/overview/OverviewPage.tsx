"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Building2,
  CalendarClock,
  CalendarDays,
  CircleCheckBig,
  CircleX,
  ClipboardList,
  Clock,
  FileText,
  FolderOpen,
  Grid3x3,
  LayoutList,
  Plus,
  Target,
  Timer,
  TrendingUp,
  UserRoundPen,
  Users,
} from "lucide-react";
import { getOverview, listPumpModels } from "@/services/testingService";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate } from "@/lib/formUtils";
import LineChart from "@/components/charts/LineChart";
import BarList from "@/components/charts/BarList";
import Heatmap, { monthRange } from "@/components/charts/Heatmap";
import { monthLong } from "@/components/charts/chartUtils";
import DrillDownModal from "@/components/ui/DrillDownModal";
import ImprovementModelsPanel from "@/components/ui/ImprovementModels";
import { Button } from "@/components/shadcn/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { presetValue, type DateRangeValue, type PresetKey } from "@/lib/dateRangePresets";
import { RAISED_BY_LABELS } from "@/lib/raisedBy";
import { cn } from "@/lib/utils";
import { REQUISITION_CATEGORIES, type PortalOverview, type RequisitionStatus } from "@/types/testing";
import ActivityDrillDown from "./parts/ActivityDrillDown";
import DashCard from "./parts/DashCard";
import DashboardSkeleton from "./parts/DashboardSkeleton";
import FilterToolbar from "./parts/FilterToolbar";
import StatGroupCard from "./parts/StatGroupCard";
import { DeadlineBadge, ResultBadge, StatusBadge } from "./parts/badges";
import type { DataSource } from "@/lib/dataSource";
import { useNewRequisition } from "@/components/requisition/NewRequisitionDialog";

const STATUS_OPTIONS: RequisitionStatus[] = ["Pending", "In Testing", "Retest Needed", "Closed"];

const OVERVIEW_PRESETS: Exclude<PresetKey, "custom">[] = ["today", "week", "month", "7d", "30d", "90d", "all"];

/** Picking this category swaps the dashboard's figures for the list of improvement models (VE & ME Performance). */
const IMPROVEMENT_CATEGORY = "Against Improvement Project";

const FORMAT_LABELS: Record<string, string> = {
  observation: "Observation Sheet",
  "viscosity-chart": "Viscosity Chart",
};

const timeOfDayGreeting = (): string => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
};

const TODAY_LABEL = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
}).format(new Date());

const NUM = "tabular-nums";

/** Pass rate as a ring: the met share in the "good" status colour over a neutral track. */
const PassRing = ({ pct }: { pct: number }) => {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-[112px] shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label={`Pass rate ${pct}%`}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--bg-sunk)" strokeWidth="9" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke="var(--status-good)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          className="transition-[stroke-dasharray] duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cn("text-2xl leading-none font-bold text-text-h", NUM)}>{pct}%</span>
        <span className="mt-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">Pass rate</span>
      </div>
    </div>
  );
};

/** A count in the category table, opening its list -- green / red pills for Completed / Pending, plain for Total. */
const CountLink = ({ href, value, tone, title }: { href: string; value: number; tone?: "pos" | "neg"; title: string }) => (
  <Link
    href={href}
    title={title}
    className={cn(
      "inline-flex min-w-9 justify-center rounded-md px-2 py-0.5 font-semibold hover:underline",
      NUM,
      tone === "pos" && "bg-pos-soft text-pos-strong",
      tone === "neg" && (value > 0 ? "bg-neg-soft text-neg-strong" : "bg-bg-sunk text-muted-foreground"),
      !tone && "text-foreground hover:text-accent"
    )}
  >
    {value}
  </Link>
);

const OverviewPage = () => {
  const { user, isView360 } = useAuth();
  const { openNewRequisition } = useNewRequisition();
  const [data, setData] = useState<PortalOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [range, setRange] = useState<DateRangeValue>(() => presetValue("all"));
  const [mine, setMine] = useState(false);
  // Portal data / Legacy data / All data (lib/dataSource.ts): narrows every figure, and every list a card opens.
  const [dataSource, setDataSource] = useState<DataSource>("all");
  // Category / model / status narrow every card, chart and list below; "" = no filter.
  const [category, setCategory] = useState("");
  const [model, setModel] = useState("");
  const [status, setStatus] = useState("");
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const improvementMode = category === IMPROVEMENT_CATEGORY;
  useEffect(() => {
    listPumpModels()
      .then(setModelOptions)
      .catch(() => setModelOptions([]));
  }, []);
  // Clicking any card / bar / cell whose link is a filtered list opens that list here instead of leaving the dashboard.
  const [drillHref, setDrillHref] = useState<string | null>(null);
  // The activity chart's clicked month (YYYY-MM) or day (YYYY-MM-DD), opened as a pop-up.
  const [activityBucket, setActivityBucket] = useState<string | null>(null);
  const openDrillDown = (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    // Clicks inside the drill-down itself (its "Open full page" link is a /requisitions? link too) are real
    // navigation -- React bubbles them up here through the dialog's portal, so they are let through by hand.
    if ((e.target as HTMLElement).closest('[role="dialog"]')) return;
    const target = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!target || !/^\/(requisitions|reports)\?/.test(target)) return;
    // Runs in the capture phase (see onClickCapture below): next/link's own click handler would otherwise
    // fire first and navigate away, so this has to stop the click before it reaches the link.
    e.preventDefault();
    e.stopPropagation();
    setDrillHref(target);
  };

  useEffect(() => {
    let cancelled = false;
    // The improvement view does not use these figures at all, so there is nothing to fetch for it.
    if (improvementMode) {
      setIsLoading(false);
      setLoadError("");
      return;
    }
    setIsLoading(true);
    setLoadError("");
    getOverview({
      from: range.from || undefined,
      to: range.to || undefined,
      mine,
      source: dataSource,
      category: category || undefined,
      model: model || undefined,
      status: status || undefined,
    })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Could not load the dashboard. Please try again.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, mine, dataSource, category, model, status, improvementMode]);

  // Every drill-down carries the dashboard's current window with it.
  const summaryHref = useMemo(
    () => (extra: Record<string, string> = {}) => {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      if (category) params.set("category", category);
      if (model) params.set("model", model);
      if (status) params.set("status", status);
      if (dataSource !== "all") params.set("source", dataSource);
      for (const [k, v] of Object.entries(extra)) params.set(k, v);
      const qs = params.toString();
      return `/requisitions${qs ? `?${qs}` : ""}`;
    },
    [range.from, range.to, category, model, status, dataSource]
  );

  // Report Archive, narrowed to reports tested inside the same window.
  const reportsHref = useMemo(
    () => (extra: Record<string, string> = {}) => {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      if (category) params.set("category", category);
      if (model) params.set("model", model);
      if (status) params.set("status", status);
      if (dataSource !== "all") params.set("source", dataSource);
      for (const [k, v] of Object.entries(extra)) params.set(k, v);
      const qs = params.toString();
      return `/reports${qs ? `?${qs}` : ""}`;
    },
    [range.from, range.to, category, model, status, dataSource]
  );

  if (isLoading && !data && !improvementMode) return <DashboardSkeleton />;

  const rawFirstName = (user?.name ?? user?.email ?? "there").trim().split(" ")[0];
  const firstName = rawFirstName.charAt(0).toUpperCase() + rawFirstName.slice(1);

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="m-0 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CalendarDays className="size-3.5" aria-hidden="true" />
          {TODAY_LABEL}
        </p>
        <h1 className="mt-1.5 mb-0 text-2xl font-bold tracking-tight text-text-h">
          {timeOfDayGreeting()}, {firstName}
        </h1>
        <p className="mt-1 mb-0 text-sm text-muted-foreground">Requisitions, reports and deadlines at a glance</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" className="bg-card">
          <Link href="/requisitions">
            <ClipboardList />
            All Requisitions
          </Link>
        </Button>
        {!isView360 && (
          <Button type="button" onClick={openNewRequisition}>
            <Plus />
            New Requisition
          </Button>
        )}
      </div>
    </div>
  );

  const toolbar = (
    <FilterToolbar
      presets={OVERVIEW_PRESETS}
      dataSource={dataSource}
      onDataSourceChange={(v) => {
        setDataSource(v);
        // Legacy reports were never raised by anyone here, so "Created by me" has nothing to show.
        if (v === "legacy") setMine(false);
      }}
      range={range}
      onRangeChange={setRange}
      mine={mine}
      onMineChange={setMine}
      category={category}
      categoryOptions={REQUISITION_CATEGORIES}
      onCategoryChange={setCategory}
      model={model}
      modelOptions={modelOptions}
      onModelChange={setModel}
      status={status}
      statusOptions={STATUS_OPTIONS}
      onStatusChange={setStatus}
      onClear={() => {
        setCategory("");
        setModel("");
        setStatus("");
      }}
      isLoading={isLoading}
    />
  );

  if (improvementMode || !data) {
    return (
      <div className="tw-reset tw-links flex w-full flex-col gap-5" onClickCapture={openDrillDown}>
        {drillHref && <DrillDownModal href={drillHref} onClose={() => setDrillHref(null)} />}
        {header}
        {toolbar}
        {improvementMode ? (
          <ImprovementModelsPanel modelFilter={model} />
        ) : (
          <p className="rounded-xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
            {loadError || "Nothing to show."}
          </p>
        )}
      </div>
    );
  }

  const byStatus = data.requisitions_by_status;
  const openCount = data.open_statuses.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0);
  const judged = data.requirement_met + data.requirement_unmet;
  const metPct = judged ? Math.round((data.requirement_met / judged) * 100) : null;
  const months = data.monthly_trend.map((m) => m.month);
  const daily = data.trend_granularity === "day";
  const bucket = daily ? "Day" : "Month";
  const per = daily ? "day" : "month";

  const pctOfAll = (n: number) => (data.total_requisitions ? `${Math.round((n / data.total_requisitions) * 100)}% of all` : "—");

  // Footer row for the "Requisitions by category" table -- same total/completed/pending identity as each row.
  const categoryTotals = data.requisitions_by_category_status.reduce(
    (sum, c) => ({
      requisitions: sum.requisitions + c.requisitions,
      reports: sum.reports + c.reports,
      total: sum.total + c.total,
      completed: sum.completed + c.completed,
      pending: sum.pending + c.pending,
    }),
    { requisitions: 0, reports: 0, total: 0, completed: 0, pending: 0 }
  );

  return (
    // Full width beside the sidebar -- no centred column, so wide screens use their space.
    <div className="tw-reset tw-links flex w-full flex-col gap-5" onClickCapture={openDrillDown}>
      {drillHref && <DrillDownModal href={drillHref} onClose={() => setDrillHref(null)} />}
      {activityBucket && (
        <ActivityDrillDown
          bucket={activityBucket}
          filters={{
            from: range.from || undefined,
            to: range.to || undefined,
            mine,
            source: dataSource,
            category: category || undefined,
            model: model || undefined,
            status: status || undefined,
          }}
          onClose={() => setActivityBucket(null)}
        />
      )}
      {header}
      {toolbar}

      {loadError && <p className="m-0 text-sm font-medium text-neg">{loadError}</p>}

      {/* Refetch keeps the frame: the previous render dims rather than flashing a skeleton. */}
      <div className={cn("flex flex-col gap-5 transition-opacity", isLoading && "pointer-events-none opacity-60")}>
        {/* ---- KPI cards: each a header over a pair of figures ---- */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 min-[1700px]:grid-cols-5">
          <StatGroupCard className="lg:col-span-2 min-[1700px]:col-span-1"
            title="Totals"
            icon={FolderOpen}
            tint="var(--series-1)"
            tiles={[
              {
                // Everything on record: requisitions raised plus test reports filed.
                label: "Total reports",
                value: (data.total_requisitions + data.total_reports).toLocaleString(),
                sub: `${data.total_requisitions.toLocaleString()} req. + ${data.total_reports.toLocaleString()} reports`,
                href: reportsHref({ view: "all" }),
                hint: [
                  "Everything on record in this view: requisitions raised plus test reports filed.",
                  `${data.total_requisitions.toLocaleString()} requisitions + ${data.total_reports.toLocaleString()} reports = ${(data.total_requisitions + data.total_reports).toLocaleString()}`,
                  "Click to open the reports.",
                ],
              },
            ]}
          />
          <StatGroupCard className="lg:col-span-2 min-[1700px]:col-span-1"
            title="Pending"
            icon={Clock}
            tint="var(--series-4)"
            tiles={[
              {
                label: "Requisitions",
                value: (byStatus.Pending ?? 0).toLocaleString(),
                sub: pctOfAll(byStatus.Pending ?? 0),
                href: summaryHref({ status: "Pending" }),
                hint: [
                  `${(byStatus.Pending ?? 0).toLocaleString()} requisitions with status Pending (${pctOfAll(byStatus.Pending ?? 0)}).`,
                  "Raised, but testing has not started yet.",
                  "Click to open them.",
                ],
              },
              {
                label: "Overdue",
                value: data.overdue_count.toLocaleString(),
                sub: `${data.due_soon_count} due in 5 days`,
                tone: data.overdue_count > 0 ? "critical" : undefined,
                href: summaryHref({ scope: "overdue" }),
                hint: [
                  `${data.overdue_count.toLocaleString()} open requisitions are past their target date.`,
                  "Open = Pending, In Testing or Retest Needed. Target date is the date set, or date of requisition + 7 days.",
                  `Another ${data.due_soon_count.toLocaleString()} fall due within the next 5 days.`,
                ],
              },
            ]}
          />
          <StatGroupCard className="lg:col-span-2 min-[1700px]:col-span-1"
            title="In progress"
            icon={Activity}
            tint="var(--series-2)"
            tiles={[
              {
                label: "In testing",
                value: (byStatus["In Testing"] ?? 0).toLocaleString(),
                sub: pctOfAll(byStatus["In Testing"] ?? 0),
                href: summaryHref({ status: "In Testing" }),
                hint: [
                  `${(byStatus["In Testing"] ?? 0).toLocaleString()} requisitions currently being tested (${pctOfAll(byStatus["In Testing"] ?? 0)}).`,
                  "Testing has started and the test report is not filed yet.",
                  "Click to open them.",
                ],
              },
              {
                label: "Retest needed",
                value: (byStatus["Retest Needed"] ?? 0).toLocaleString(),
                sub: pctOfAll(byStatus["Retest Needed"] ?? 0),
                href: summaryHref({ status: "Retest Needed" }),
                hint: [
                  `${(byStatus["Retest Needed"] ?? 0).toLocaleString()} requisitions that must be tested again (${pctOfAll(byStatus["Retest Needed"] ?? 0)}).`,
                  "Marked Retest Needed by the testing team, or raised through Assign Retest.",
                  "Click to open them.",
                ],
              },
            ]}
          />
          <StatGroupCard className="lg:col-span-3 min-[1700px]:col-span-1"
            title="Completed"
            icon={CircleCheckBig}
            tint="var(--series-3)"
            tiles={[
              {
                // Closed requisitions + every report -- a filed report is finished testing on its own,
                // same "completed" rule as the Requisitions by category table below.
                label: "Completed",
                value: ((byStatus.Closed ?? 0) + data.total_reports).toLocaleString(),
                sub: `${(byStatus.Closed ?? 0).toLocaleString()} req. + ${data.total_reports.toLocaleString()} reports`,
                href: summaryHref({ status: "Closed", view: "completed" }),
                hint: [
                  "Finished work: Closed requisitions plus every filed report. A filed report counts as finished testing.",
                  `${(byStatus.Closed ?? 0).toLocaleString()} closed requisitions + ${data.total_reports.toLocaleString()} reports = ${((byStatus.Closed ?? 0) + data.total_reports).toLocaleString()}`,
                  "Click to list the closed requisitions and the reports.",
                ],
              },
              {
                label: "Pass rate",
                value: metPct === null ? "—" : `${metPct}%`,
                sub: judged ? `${data.requirement_met} of ${judged} met` : "No judged reports",
                href: reportsHref({ view: "all" }),
                hint: [
                  judged ? `${data.requirement_met} of ${judged} reports met their rated target (${metPct}%). ${data.requirement_unmet} missed.` : "No report in this view has a rated target to judge.",
                  "Met = highest Head and Capacity reached the rated values and highest Power stayed within the rated power.",
                  `Missed by parameter: Head ${data.unmet_by_parameter.head}, Capacity ${data.unmet_by_parameter.capacity}, Power ${data.unmet_by_parameter.power}.`,
                ],
              },
            ]}
          />
          <StatGroupCard className="sm:col-span-2 lg:col-span-3 min-[1700px]:col-span-1"
            title="Open & turnaround"
            icon={Timer}
            tint="var(--accent)"
            tiles={[
              {
                label: "Open now",
                value: openCount.toLocaleString(),
                sub: "pending · testing · retest",
                href: summaryHref({ scope: "open" }),
                hint: [
                  "Everything not Closed yet.",
                  `Pending ${(byStatus.Pending ?? 0).toLocaleString()} + In Testing ${(byStatus["In Testing"] ?? 0).toLocaleString()} + Retest Needed ${(byStatus["Retest Needed"] ?? 0).toLocaleString()} = ${openCount.toLocaleString()}`,
                  "Click to open them.",
                ],
              },
              {
                label: "Avg turnaround",
                value: data.avg_turnaround_days === null ? "—" : `${data.avg_turnaround_days.toFixed(1)}d`,
                sub: "raised → closed",
                href: summaryHref({ status: "Closed" }),
                hint: [
                  data.avg_turnaround_days === null ? "No closed requisitions in this view yet." : `On average ${data.avg_turnaround_days.toFixed(1)} days from a requisition being raised to it being Closed.`,
                  "Calculated over the Closed requisitions in this view.",
                  "Click to open them.",
                ],
              },
            ]}
          />
        </div>

        {/* ---- Activity trend beside the pass / fail picture ---- */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <DashCard
            className="lg:col-span-2"
            icon={TrendingUp}
            title={daily ? "Daily activity" : "Monthly activity"}
            description={`Requisitions raised, reports filed and requisitions closed per ${per}${daily ? " · last 7 days at least" : ""} · click a ${per} to see the list`}
            legend={[
              { label: "Raised", color: "var(--series-1)", shape: "line" },
              { label: "Reports filed", color: "var(--series-2)", shape: "line" },
              { label: "Closed", color: "var(--series-3)", shape: "line" },
            ]}
            table={{
              columns: [bucket, "Raised", "Reports filed", "Closed"],
              rows: data.monthly_trend.map((m) => [monthLong(m.month), m.raised, m.reports, m.closed]),
            }}
          >
            <LineChart
              months={months}
              height={280}
              series={[
                { key: "raised", label: "Raised", color: "var(--series-1)", values: data.monthly_trend.map((m) => m.raised) },
                { key: "reports", label: "Reports filed", color: "var(--series-2)", values: data.monthly_trend.map((m) => m.reports) },
                { key: "closed", label: "Closed", color: "var(--series-3)", values: data.monthly_trend.map((m) => m.closed) },
              ]}
              onSelect={(i) => months[i] && setActivityBucket(months[i])}
            />
          </DashCard>

          <DashCard
            icon={Target}
            tint="var(--series-3)"
            title="Requirement results"
            description="Every report with a rated target to check against"
            href={reportsHref()}
            hrefLabel="Archive"
            table={{
              columns: ["Result", "Reports"],
              rows: [
                ["Met rated target", data.requirement_met],
                ["Missed rated target", data.requirement_unmet],
                ["Missed Head", data.unmet_by_parameter.head],
                ["Missed Capacity", data.unmet_by_parameter.capacity],
                ["Missed Power", data.unmet_by_parameter.power],
              ],
            }}
          >
            {judged === 0 || metPct === null ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No judged reports in this range.</p>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex items-center gap-5">
                  <PassRing pct={metPct} />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <Link
                      href={reportsHref({ report_result: "green" })}
                      className="flex items-center justify-between gap-2 rounded-lg bg-pos-soft px-3 py-2 text-pos-strong transition-opacity hover:opacity-85"
                      title="Open the reports that met their rated target"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <CircleCheckBig className="size-3.5" />
                        Met
                      </span>
                      <span className={cn("text-lg font-bold", NUM)}>{data.requirement_met}</span>
                    </Link>
                    <Link
                      href={reportsHref({ report_result: "red" })}
                      className="flex items-center justify-between gap-2 rounded-lg bg-neg-soft px-3 py-2 text-neg-strong transition-opacity hover:opacity-85"
                      title="Open the reports that missed their rated target"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <CircleX className="size-3.5" />
                        Missed
                      </span>
                      <span className={cn("text-lg font-bold", NUM)}>{data.requirement_unmet}</span>
                    </Link>
                  </div>
                </div>
                <div>
                  <p className="mt-0 mb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Where reports miss</p>
                  <BarList
                    color="var(--status-critical)"
                    items={[
                      { key: "head", label: "Head", value: data.unmet_by_parameter.head },
                      { key: "capacity", label: "Capacity", value: data.unmet_by_parameter.capacity },
                      { key: "power", label: "Power", value: data.unmet_by_parameter.power },
                    ]}
                  />
                </div>
              </div>
            )}
          </DashCard>
        </div>

        {/* ---- Category table beside the open workload ---- */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <DashCard
            className="lg:col-span-2"
            icon={LayoutList}
            title="Requisitions by category"
            description="Requisitions raised + reports filed, vs. how much of that is done"
            table={{
              columns: ["Category", "Requisitions", "Reports", "Total", "Completed", "Pending"],
              rows: [
                ...data.requisitions_by_category_status.map((c) => [c.label, c.requisitions, c.reports, c.total, c.completed, c.pending]),
                [
                  "Total",
                  categoryTotals.requisitions,
                  categoryTotals.reports,
                  categoryTotals.total,
                  categoryTotals.completed,
                  categoryTotals.pending,
                ],
              ],
            }}
          >
            {data.requisitions_by_category_status.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No requisitions or reports in this range.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Category</TableHead>
                    <TableHead className="w-24 text-right text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Total</TableHead>
                    <TableHead className="w-28 text-right text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Completed</TableHead>
                    <TableHead className="w-24 text-right text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Pending</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.requisitions_by_category_status.map((c) => {
                    const donePct = c.total ? Math.round((c.completed / c.total) * 100) : 0;
                    return (
                      <TableRow key={c.label}>
                        <TableCell className="py-3">
                          <div className="font-medium text-foreground">{c.label}</div>
                          {/* How much of the row is done, at a glance -- the exact split is in the numbers beside it. */}
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-bg-sunk">
                              <div className="h-full rounded-full bg-[var(--status-good)]" style={{ width: `${donePct}%` }} />
                            </div>
                            <span className={cn("text-[11px] text-muted-foreground", NUM)}>{donePct}% done</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <CountLink
                            href={summaryHref({ category: c.label })}
                            value={c.total}
                            title={`${c.requisitions} requisition${c.requisitions === 1 ? "" : "s"} + ${c.reports} report${c.reports === 1 ? "" : "s"}. Click to open this category's requisitions.`}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <CountLink
                            href={summaryHref({ category: c.label, status: "Closed", view: "completed" })}
                            value={c.completed}
                            tone="pos"
                            title={`Closed requisitions + every report (a filed report is finished testing): ${c.completed - c.reports} closed requisition${c.completed - c.reports === 1 ? "" : "s"} + ${c.reports} report${c.reports === 1 ? "" : "s"}. Click to list them.`}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <CountLink
                            href={summaryHref({ category: c.label, scope: "open" })}
                            value={c.pending}
                            tone="neg"
                            title="Open requisitions in this category (Pending + In Testing + Retest Needed): everything raised here that is not Closed yet"
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter className="bg-muted/50">
                  <TableRow className="hover:bg-transparent">
                    <TableCell className="font-semibold text-text-h">Total</TableCell>
                    <TableCell className="text-right">
                      <CountLink
                        href={summaryHref({ view: "all" })}
                        value={categoryTotals.total}
                        title={`${categoryTotals.requisitions} requisitions + ${categoryTotals.reports} reports. Click to open all requisitions.`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <CountLink
                        href={summaryHref({ status: "Closed", view: "completed" })}
                        value={categoryTotals.completed}
                        tone="pos"
                        title={`Closed requisitions + every report: ${categoryTotals.completed - categoryTotals.reports} closed requisitions + ${categoryTotals.reports} reports. Click to list them.`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <CountLink
                        href={summaryHref({ scope: "open" })}
                        value={categoryTotals.pending}
                        tone="neg"
                        title="Open requisitions in every category. Click to open them."
                      />
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            )}
          </DashCard>

          <DashCard
            icon={Users}
            tint="var(--series-4)"
            title="Workload"
            description="Open requisitions per responsible person"
            table={{
              columns: ["Person", "Pending", "In Testing", "Retest Needed", "Total"],
              rows: data.workload.map((w) => [w.person, w.pending, w.in_testing, w.retest_needed, w.total]),
            }}
          >
            <BarList
              color="var(--series-4)"
              emptyText="No open requisitions in this range."
              items={data.workload.map((w) => ({
                key: w.person,
                label: w.person,
                value: w.total,
                detail: `${w.pending} pending · ${w.in_testing} in testing · ${w.retest_needed} retest needed`,
                href: summaryHref({ responsible_person: w.person === "Unassigned" ? "none" : w.person, scope: "open" }),
              }))}
            />
          </DashCard>
        </div>

        {/* ---- Who raises the work, and the latest reports ---- */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          <DashCard
            icon={UserRoundPen}
            title="Raised by"
            description="Who put the requisition in · by account type"
            table={{ columns: ["Raised by", "Requisitions"], rows: data.by_raiser.map((g) => [RAISED_BY_LABELS[g.group], g.count]) }}
          >
            <BarList
              items={data.by_raiser.map((g) => ({
                key: g.group,
                label: RAISED_BY_LABELS[g.group],
                value: g.count,
                href: summaryHref({ raised_by: g.group }),
              }))}
            />
          </DashCard>

          <DashCard
            icon={Building2}
            tint="var(--series-2)"
            title="By source team"
            description="The Source Team field on each requisition"
            table={{ columns: ["Source team", "Requisitions"], rows: data.by_source_team.map((t) => [t.label, t.count]) }}
          >
            <BarList
              color="var(--series-2)"
              items={data.by_source_team.map((t) => ({
                key: t.label,
                label: t.label,
                value: t.count,
                href: summaryHref({ source_team: t.label === "Unspecified" ? "none" : t.label }),
              }))}
            />
          </DashCard>

          <DashCard
            className="md:col-span-2 xl:col-span-1"
            icon={FileText}
            tint="var(--series-3)"
            title="Recent reports"
            description="Latest filed test reports"
            href={reportsHref()}
            hrefLabel="Archive"
          >
            {data.recent_reports.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No reports in this range.</p>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {data.recent_reports.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/reports/${r.report_no ?? r.id}`}
                      className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
                        <FileText className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-text-h">{r.model}</div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {r.report_no ?? "—"} · {FORMAT_LABELS[r.report_format ?? "observation"]} · {formatDate(r.date)}
                        </div>
                      </div>
                      <ResultBadge unmet={r.unmet_fields} hasTarget={r.has_target} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </DashCard>
        </div>

        {/* ---- Wide cards run the full width ---- */}
        <DashCard
          icon={Grid3x3}
          title={`Category × ${per}`}
          description="Where requisitions came from over time · click a cell to open it"
          table={{
            columns: ["Category", ...data.category_matrix.months.map(monthLong)],
            rows: data.category_matrix.rows.map((r) => [r.category, ...r.counts]),
          }}
        >
          <Heatmap
            months={data.category_matrix.months}
            rows={data.category_matrix.rows.map((r) => ({ label: r.category, counts: r.counts }))}
            cellHref={(category, month) => {
              if (category === "Uncategorised") return null;
              const { from, to } = monthRange(month);
              const params = new URLSearchParams({ category, from, to });
              return `/requisitions?${params.toString()}`;
            }}
          />
        </DashCard>

        <DashCard
          icon={CalendarClock}
          tint="var(--neg)"
          title="Upcoming deadlines"
          description="Open requisitions nearest their target date"
          href={summaryHref({ scope: "open" })}
          hrefLabel="All open"
        >
          {data.upcoming_deadlines.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing open in this range.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {["Model", "EC / Quotation No.", "Responsible", "Status", "Target"].map((h) => (
                    <TableHead key={h} className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {h}
                    </TableHead>
                  ))}
                  <TableHead className="text-right text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.upcoming_deadlines.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="py-3">
                      <Link href={`/requisitions/${d.requisition_no ?? d.id}`} className="font-semibold text-accent hover:underline">
                        {d.model}
                      </Link>
                      {d.requisition_no && <div className="text-[11px] text-text-faint">{d.requisition_no}</div>}
                    </TableCell>
                    <TableCell>
                      {d.ec_quotation_no ? (
                        <Link
                          href={`/requisitions?${new URLSearchParams({ ec: d.ec_quotation_no }).toString()}`}
                          className="text-[13px] text-foreground hover:text-accent hover:underline"
                          title="Show every requisition with this EC / Quotation No."
                        >
                          {d.ec_quotation_no}
                        </Link>
                      ) : (
                        <span className="text-text-faint">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {d.responsible_person ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="flex size-6 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent" aria-hidden="true">
                            {d.responsible_person.charAt(0).toUpperCase()}
                          </span>
                          {d.responsible_person}
                        </span>
                      ) : (
                        <span className="text-text-faint">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={d.status} />
                    </TableCell>
                    <TableCell className={cn("text-muted-foreground", NUM)}>{formatDate(d.target_date)}</TableCell>
                    <TableCell className="text-right">
                      <DeadlineBadge daysLeft={d.days_left} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DashCard>
      </div>
    </div>
  );
};

export default OverviewPage;
