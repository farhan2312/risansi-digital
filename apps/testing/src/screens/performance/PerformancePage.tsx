"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CircleCheck,
  CircleX,
  ClipboardPlus,
  Database,
  FlaskConical,
  Gauge,
  GitCompareArrows,
  List,
  Search,
  Sheet,
  Sparkles,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { getPerformance } from "@/services/testingService";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { compareHref } from "@/components/performance-review/ReviewList";
import { ExpandChevron } from "@/components/data/ReportLinks";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { cn } from "@/lib/utils";
import { formatDate, formatNumber } from "@/lib/formUtils";
import { reportCategoryLabel } from "@/lib/reportCategory";
import { ME_SUSPECT_ABOVE, VE_SUSPECT_ABOVE } from "@/lib/veMeAcceptance";
import type { PerformanceHistoryEntry, PerformanceImprovement, PerformanceModel, PerformanceResult } from "@/types/testing";
import "@/components/charts/charts.css"; // .viz-root: the --series-* colours the trend lines use

const SERIES = ["All", "H", "2H", "L", "L6", "Other"] as const;
type Series = (typeof SERIES)[number];
const SERIES_LABEL: Record<Series, string> = { All: "All", H: "H-series", "2H": "2H-series", L: "L-series", L6: "L6-series", Other: "Other" };

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";
const TAG = "rounded-md border-transparent px-1.5 py-0 text-[11px] font-semibold";

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

/** Red when below this model's acceptance figure -- only the value itself, never the row. */
const valueClass = (meets: boolean | null) =>
  meets === false ? "rounded-md bg-neg-soft px-1.5 py-0.5 font-semibold text-neg-strong" : "text-foreground";

const Delta = ({ value }: { value: number | null }) => {
  if (value === null) return <span className="text-text-faint">—</span>;
  if (value === 0) return <span className="text-muted-foreground">± 0</span>;
  return value > 0 ? (
    <span className="font-semibold text-pos-strong">▲ +{value}</span>
  ) : (
    <span className="font-semibold text-neg-strong">▼ {value}</span>
  );
};

const delta = (now: number | null, before: number | null) => (now === null || before === null ? null : Math.round((now - before) * 10) / 10);

/** How an Improvement Project test compares with the model's previous test. */
const verdictOf = (i: { ve: number | null; me: number | null; prev_ve: number | null; prev_me: number | null }) => {
  const changes = [delta(i.ve, i.prev_ve), delta(i.me, i.prev_me)].filter((d): d is number => d !== null);
  if (!changes.length) return { label: "No earlier test to compare", tone: "muted" as const };
  if (changes.every((d) => d >= 0) && changes.some((d) => d > 0)) return { label: "Improved", tone: "good" as const };
  if (changes.every((d) => d <= 0) && changes.some((d) => d < 0)) return { label: "Declined", tone: "bad" as const };
  if (changes.every((d) => d === 0)) return { label: "No change", tone: "muted" as const };
  return { label: "Mixed", tone: "warn" as const };
};

const VERDICT_CLASS = {
  good: "bg-pos-soft text-pos-strong",
  bad: "bg-neg-soft text-neg-strong",
  warn: "bg-warn-soft text-warn",
  muted: "bg-secondary text-muted-foreground",
};

/** VE (blue) and ME (orange) across the model's tests, with the acceptance lines dashed. */
const Trend = ({ history, acceptance }: { history: { ve: number | null; me: number | null }[]; acceptance: PerformanceModel["acceptance"] }) => {
  const points = history.filter((h) => h.ve !== null || h.me !== null);
  if (points.length < 2) return <span className="text-[11px] text-text-faint">{points.length ? "1 test" : "—"}</span>;
  const w = 96;
  const h = 28;
  const all = points.flatMap((p) => [p.ve, p.me]).filter((v): v is number => v !== null);
  const top = Math.max(100, ...all, acceptance?.ve ?? 0);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - 2 - (v / top) * (h - 4);
  const line = (field: "ve" | "me") =>
    points
      .map((p, i) => (p[field] === null ? null : `${x(i).toFixed(1)},${y(p[field]!).toFixed(1)}`))
      .filter(Boolean)
      .join(" ");
  return (
    <svg width={w} height={h} className="overflow-visible" role="img" aria-label={`VE and ME across ${points.length} tests`}>
      {acceptance && <line x1={0} x2={w} y1={y(acceptance.ve)} y2={y(acceptance.ve)} stroke="var(--series-1)" strokeWidth={1} strokeDasharray="2 2" opacity={0.5} />}
      {acceptance && <line x1={0} x2={w} y1={y(acceptance.me)} y2={y(acceptance.me)} stroke="var(--series-2)" strokeWidth={1} strokeDasharray="2 2" opacity={0.5} />}
      <polyline points={line("ve")} fill="none" stroke="var(--series-1)" strokeWidth={1.75} strokeLinejoin="round" />
      <polyline points={line("me")} fill="none" stroke="var(--series-2)" strokeWidth={1.75} strokeLinejoin="round" />
    </svg>
  );
};

/** "12.3 / 12.0" -- best measured point over the rated value, red when it didn't meet it. "—" when
 * there's no rated value on this report to judge against. */
const MeasuredVsRated = ({ measured, rated, meets }: { measured: number | null; rated: number | null; meets: boolean | null }) => {
  if (rated === null) return <span className="text-text-faint">—</span>;
  return (
    <span title={`Rated ${formatNumber(rated)}`}>
      <span className={valueClass(meets)}>{measured === null ? "—" : formatNumber(measured)}</span>
      <span className="text-text-faint"> / {formatNumber(rated)}</span>
    </span>
  );
};

const SuspectNote = ({ entry }: { entry: PerformanceHistoryEntry }) => {
  const parts = [...entry.suspect_ve.map((v) => `VE ${v}%`), ...entry.suspect_me.map((v) => `ME ${v}%`)];
  if (!parts.length) return null;
  return (
    <Badge
      className={cn(TAG, "ml-2 gap-1 bg-warn-soft text-warn")}
      title="Physically impossible -- almost always a unit or typing slip in the readings (e.g. LPH typed as m3/hr). Not counted anywhere on this page until the report is corrected."
    >
      <TriangleAlert className="size-3" aria-hidden="true" />
      Check readings: {parts.slice(0, 3).join(", ")}
      {parts.length > 3 ? ` +${parts.length - 3} more` : ""}
    </Badge>
  );
};

/** A small VE / ME line key. */
const Legend = () => (
  <span className="flex items-center gap-3 text-xs text-muted-foreground" aria-label="Legend">
    <span className="flex items-center gap-1.5">
      <span className="h-0.5 w-3.5 rounded-full" style={{ background: "var(--series-1)" }} />
      VE
    </span>
    <span className="flex items-center gap-1.5">
      <span className="h-0.5 w-3.5 rounded-full" style={{ background: "var(--series-2)" }} />
      ME
    </span>
  </span>
);

/** One block of the page: icon, title and description over its body, with a "Table" switch to read
 * every value as one flat table (the same twin the old chart cards had). */
const Panel = ({
  icon: Icon,
  tint,
  title,
  description,
  actions,
  table,
  children,
}: {
  icon: LucideIcon;
  tint: string;
  title: string;
  description: string;
  actions?: ReactNode;
  table?: { columns: string[]; rows: (string | number)[][] };
  children: ReactNode;
}) => {
  const [showTable, setShowTable] = useState(false);
  return (
    <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg"
            style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
            aria-hidden="true"
          >
            <Icon className="size-[18px]" />
          </span>
          <div className="min-w-0">
            <h2 className="m-0 text-[15px] font-semibold text-text-h">{title}</h2>
            <p className="m-0 mt-0.5 max-w-3xl text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!showTable && actions}
          {table && (
            <Button type="button" variant="outline" size="sm" className="h-8 bg-card text-xs" aria-pressed={showTable} onClick={() => setShowTable((v) => !v)}>
              {showTable ? <List /> : <Sheet />}
              {showTable ? "List" : "Table"}
            </Button>
          )}
        </div>
      </div>
      <div className="border-t border-border">
        {showTable && table ? (
          <div className="max-h-[480px] overflow-auto">
            <Table className="text-xs">
              <TableHeader className="sticky top-0 z-[1] bg-secondary">
                <TableRow className="hover:bg-transparent">
                  {table.columns.map((c) => (
                    <TableHead key={c} className={TH}>
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.rows.map((row, i) => (
                  <TableRow key={i}>
                    {row.map((cell, j) => (
                      <TableCell key={j} className={cn("px-3 py-2", typeof cell === "number" && "tabular-nums")}>
                        {cell}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          children
        )}
      </div>
    </Card>
  );
};

interface Stat {
  label: string;
  value: number;
  sub: string;
  icon: LucideIcon;
  tint: string;
  /** Turns the figure red while it is above zero. */
  critical?: boolean;
}

const StatTile = ({ s }: { s: Stat }) => (
  <Card className={cn("gap-3 p-4", CARD_SHADOW)}>
    <span
      className="flex size-9 items-center justify-center rounded-lg"
      style={{ background: `color-mix(in oklab, ${s.tint} 14%, transparent)`, color: s.tint }}
      aria-hidden="true"
    >
      <s.icon className="size-[18px]" />
    </span>
    <div className="min-w-0">
      <div className={cn("text-2xl leading-tight font-bold tabular-nums", s.critical && s.value > 0 ? "text-neg" : "text-text-h")}>{s.value.toLocaleString()}</div>
      <div className="text-xs font-medium text-foreground">{s.label}</div>
      <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={s.sub}>
        {s.sub}
      </div>
    </div>
  </Card>
);

const PerformanceSkeleton = () => (
  <div className="tw-reset flex w-full flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-7 w-72" />
    </div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-32 rounded-xl" />
      ))}
    </div>
    <Skeleton className="h-48 rounded-xl" />
    <Skeleton className="h-96 rounded-xl" />
  </div>
);

const PerformancePage = () => {
  const [data, setData] = useState<PerformanceResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getPerformance()
      .then(setData)
      .catch(() => setError("Could not load VE & ME performance."));
  }, []);

  if (error)
    return (
      <div className="tw-reset flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        {error}
      </div>
    );
  if (!data) return <PerformanceSkeleton />;
  return <PerformanceView data={data} />;
};

/** The page body, given the loaded data. */
export const PerformanceView = ({ data }: { data: PerformanceResult }) => {
  const [series, setSeries] = useState<Series>("All");
  const [search, setSearch] = useState("");
  const [belowOnly, setBelowOnly] = useState(false);
  const [suspectOnly, setSuspectOnly] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const belowAtLatest = (m: PerformanceModel) => !!m.acceptance && !!m.latest && (m.latest.ve_meets === false || m.latest.me_meets === false);
  const meetsAtLatest = (m: PerformanceModel) => !!m.acceptance && !!m.latest && m.latest.ve_meets === true && m.latest.me_meets === true;

  const visible = useMemo(() => {
    const q = search.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    return data.models.filter(
      (m) =>
        (series === "All" || m.series === series) &&
        (!q || m.model.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(q)) &&
        (!belowOnly || belowAtLatest(m)) &&
        (!suspectOnly || m.suspect_count > 0)
    );
  }, [data, series, search, belowOnly, suspectOnly]);

  const onSheet = data.models.filter((m) => m.acceptance);
  const noData = data.models.filter((m) => m.reports_with_data === 0);
  const suspectReadings = data.models.reduce((n, m) => n + m.suspect_count, 0);
  // Improvement models: reports below acceptance (or filed as an Improvement Project) on a model with no
  // report that meets both VE and ME. One such report clears the whole model off the list.
  const improvementModelCount = new Set(data.improvements.map((i) => i.model)).size;
  const clearedModels = data.models.filter((m) => m.improvement_cleared).map((m) => m.model);

  const toggle = (model: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });

  const stats: Stat[] = [
    { label: "Meeting VE & ME", value: onSheet.filter(meetsAtLatest).length, sub: `of ${onSheet.length} models on the sheet · latest test`, icon: CircleCheck, tint: "var(--pos)" },
    { label: "Below acceptance", value: onSheet.filter(belowAtLatest).length, sub: "VE or ME short · latest test", icon: CircleX, tint: "var(--neg)", critical: true },
    { label: "Models with data", value: data.models.length - noData.length, sub: `of ${data.models.length} models`, icon: Database, tint: "var(--accent)" },
    { label: "No VE/ME yet", value: noData.length, sub: noData.length ? noData.map((m) => m.model).join(", ") : "every model covered", icon: FlaskConical, tint: "var(--text-muted)" },
    {
      label: "Improvement tests",
      value: data.improvements.length,
      sub: `in ${improvementModelCount} model${improvementModelCount === 1 ? "" : "s"}, none yet meeting both`,
      icon: TrendingUp,
      tint: "var(--info)",
    },
    { label: "Readings to check", value: suspectReadings, sub: `VE > ${VE_SUSPECT_ABOVE}% or ME > ${ME_SUSPECT_ABOVE}%`, icon: TriangleAlert, tint: "var(--warn)", critical: true },
  ];

  const filterChip = (on: boolean, tone: "neg" | "warn") =>
    cn(
      "h-8 bg-card text-xs",
      on && (tone === "neg" ? "border-neg/40 bg-neg-soft text-neg-strong hover:bg-neg-soft" : "border-warn/40 bg-warn-soft text-warn hover:bg-warn-soft")
    );

  return (
    <div className="tw-reset tw-links viz-root flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Testing"
        eyebrowIcon={Gauge}
        title="VE & ME Performance"
        subtitle="Every model's best Volumetric and Mechanical Efficiency, judged against its acceptance criteria, test by test."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {stats.map((s) => (
          <StatTile key={s.label} s={s} />
        ))}
      </div>

      <ImprovementTracker improvements={data.improvements} clearedModels={clearedModels} />

      <Panel
        icon={Gauge}
        tint="var(--accent)"
        title="By model"
        description="Each report counts its best point · red = below that model's acceptance · open a row for every test in date order"
        actions={<Legend />}
        table={{
          columns: ["Model", "Series", "VE acceptance", "ME acceptance", "Reports", "Latest VE", "Latest ME", "Best VE", "Best ME", "VE change", "ME change"],
          rows: visible.map((m) => [
            m.model,
            SERIES_LABEL[m.series],
            m.acceptance ? `${m.acceptance.ve}%` : "—",
            m.acceptance ? `${m.acceptance.me}%` : "—",
            m.report_count,
            pct(m.latest?.ve ?? null),
            pct(m.latest?.me ?? null),
            pct(m.best_ve),
            pct(m.best_me),
            m.ve_change ?? "—",
            m.me_change ?? "—",
          ]),
        }}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 px-5 py-3">
          <ToggleGroup type="single" value={series} onValueChange={(v) => v && setSeries(v as Series)} className={cn(SEGMENTED, "flex-wrap")} aria-label="Series">
            {SERIES.map((s) => (
              <ToggleGroupItem key={s} value={s} className={SEGMENT}>
                {SERIES_LABEL[s]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button type="button" variant="outline" size="sm" className={filterChip(belowOnly, "neg")} aria-pressed={belowOnly} onClick={() => setBelowOnly((v) => !v)}>
            <CircleX />
            Below acceptance
          </Button>
          <Button type="button" variant="outline" size="sm" className={filterChip(suspectOnly, "warn")} aria-pressed={suspectOnly} onClick={() => setSuspectOnly((v) => !v)}>
            <TriangleAlert />
            Readings to check
          </Button>
          <div className="relative ml-auto w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="performance-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search model…"
              aria-label="Search model"
              className="h-8 bg-card pl-8 text-sm"
            />
          </div>
        </div>

        <Table className="min-w-[980px] text-[13px]">
          <TableHeader className="bg-secondary">
            <TableRow className="hover:bg-transparent">
              <TableHead className={cn(TH, "w-12 pl-4")}>
                <span className="sr-only">Open</span>
              </TableHead>
              <TableHead className={TH}>Model</TableHead>
              <TableHead className={cn(TH, "text-right")}>Acceptance VE / ME</TableHead>
              <TableHead className={cn(TH, "text-right")}>Reports</TableHead>
              <TableHead className={cn(TH, "text-right")}>Latest VE</TableHead>
              <TableHead className={cn(TH, "text-right")}>Latest ME</TableHead>
              <TableHead className={cn(TH, "text-right")}>Best VE / ME</TableHead>
              <TableHead className={cn(TH, "text-right")}>Change, first → latest</TableHead>
              <TableHead className={cn(TH, "pl-5")}>Trend</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                  No models match these filters.
                </TableCell>
              </TableRow>
            )}
            {visible.map((m) => {
              const open = expanded.has(m.model);
              const canOpen = m.history.length > 0;
              return (
                <Fragment key={m.model}>
                  <TableRow className={cn("group cursor-pointer", open && "bg-muted/60 hover:bg-muted")} onClick={() => toggle(m.model)}>
                    <TableCell className="py-2.5 pr-0 pl-4">
                      {canOpen && (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`${open ? "Hide" : "Show"} tests for ${m.model}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(m.model);
                          }}
                          className="cursor-pointer rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        >
                          <ExpandChevron open={open} />
                        </button>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 whitespace-normal">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {m.report_count ? (
                          <Link href={`/pumps/${encodeURIComponent(m.model)}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-accent hover:underline">
                            {m.model}
                          </Link>
                        ) : (
                          <span className="font-semibold text-foreground">{m.model}</span>
                        )}
                        <span className="text-[11px] text-text-faint">{SERIES_LABEL[m.series]}</span>
                        {m.improvement_count > 0 && (
                          <Badge className={cn(TAG, "bg-info-soft text-info")}>
                            {m.improvement_count} improvement test{m.improvement_count === 1 ? "" : "s"}
                          </Badge>
                        )}
                        {m.suspect_count > 0 && (
                          <Badge className={cn(TAG, "gap-1 bg-warn-soft text-warn")} title="Readings that can't be real -- open the row to see which reports">
                            <TriangleAlert className="size-3" aria-hidden="true" />
                            {m.suspect_count} to check
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 text-right text-muted-foreground tabular-nums">
                      {m.acceptance ? `${m.acceptance.ve}% / ${m.acceptance.me}%` : <span title="Not on the acceptance sheet">—</span>}
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums">
                      {m.report_count === 0 ? (
                        <span className="text-text-faint">Not tested yet</span>
                      ) : m.reports_with_data < m.report_count ? (
                        <span title={`${m.report_count - m.reports_with_data} without VE/ME`}>
                          {m.reports_with_data} <span className="text-muted-foreground">of {m.report_count}</span>
                        </span>
                      ) : (
                        m.report_count
                      )}
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums">
                      <span className={valueClass(m.latest?.ve_meets ?? null)}>{pct(m.latest?.ve ?? null)}</span>
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums">
                      <span className={valueClass(m.latest?.me_meets ?? null)}>{pct(m.latest?.me ?? null)}</span>
                    </TableCell>
                    <TableCell className="px-3 text-right text-muted-foreground tabular-nums">
                      {pct(m.best_ve)} / {pct(m.best_me)}
                    </TableCell>
                    <TableCell className="px-3 text-right tabular-nums">
                      <span className="text-muted-foreground">VE</span> <Delta value={m.ve_change} /> <span className="text-text-faint">·</span>{" "}
                      <span className="text-muted-foreground">ME</span> <Delta value={m.me_change} />
                    </TableCell>
                    <TableCell className="py-2.5 pr-4 pl-5">
                      <Trend history={m.history} acceptance={m.acceptance} />
                    </TableCell>
                  </TableRow>
                  {open && canOpen && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={9} className="bg-muted/40 px-4 pt-1 pb-4 whitespace-normal">
                        <div className="overflow-x-auto rounded-lg border border-border bg-card">
                          <Table className="min-w-[900px] text-xs">
                            <TableHeader>
                              <TableRow className="hover:bg-transparent">
                                <TableHead className={TH}>Test date</TableHead>
                                <TableHead className={TH}>Report</TableHead>
                                <TableHead className={TH}>Category</TableHead>
                                <TableHead className={cn(TH, "text-right")}>Capacity, m³/hr</TableHead>
                                <TableHead className={cn(TH, "text-right")}>Head, kg/cm²</TableHead>
                                <TableHead className={cn(TH, "text-right")}>Power, kW</TableHead>
                                <TableHead className={cn(TH, "text-right")}>VE</TableHead>
                                <TableHead className={cn(TH, "text-right")}>vs previous</TableHead>
                                <TableHead className={cn(TH, "text-right")}>ME</TableHead>
                                <TableHead className={cn(TH, "text-right")}>vs previous</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {[...m.history].reverse().map((h) => (
                                <TableRow key={h.id} className={cn(h.is_improvement && "bg-info-soft/60 hover:bg-info-soft")}>
                                  <TableCell className="px-3 py-2 text-muted-foreground tabular-nums">{formatDate(h.date)}</TableCell>
                                  <TableCell className="px-3 py-2 whitespace-normal">
                                    <Link href={`/reports/${h.report_no ?? h.id}`} className="font-mono font-semibold text-accent hover:underline">
                                      {h.report_no ?? "View"}
                                    </Link>
                                    {h.report_no && h.prev_report_no && (
                                      <Link
                                        href={compareHref(m.model, h.prev_report_no, h.report_no)}
                                        className="ml-2 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-accent hover:underline"
                                        title={`Compare with ${h.prev_report_no} and record why it changed`}
                                      >
                                        <GitCompareArrows className="size-3" aria-hidden="true" />
                                        Compare
                                      </Link>
                                    )}
                                    <SuspectNote entry={h} />
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-muted-foreground">
                                    {h.is_improvement ? (
                                      <Badge className={cn(TAG, "gap-1 bg-info text-white")}>
                                        <Sparkles className="size-3" aria-hidden="true" />
                                        Improvement Project
                                      </Badge>
                                    ) : h.category !== "none" ? (
                                      reportCategoryLabel(h.category).replace(/^Against\s+/i, "")
                                    ) : (
                                      "—"
                                    )}
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <MeasuredVsRated measured={h.max_capacity} rated={h.rated_capacity} meets={h.capacity_meets} />
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <MeasuredVsRated measured={h.max_head} rated={h.rated_head} meets={h.head_meets} />
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <MeasuredVsRated measured={h.max_power} rated={h.rated_power_kw} meets={h.power_meets} />
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <span className={valueClass(h.ve_meets)}>{pct(h.ve)}</span>
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <Delta value={delta(h.ve, h.prev_ve)} />
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <span className={valueClass(h.me_meets)}>{pct(h.me)}</span>
                                  </TableCell>
                                  <TableCell className="px-3 py-2 text-right tabular-nums">
                                    <Delta value={delta(h.me, h.prev_me)} />
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </Panel>
    </div>
  );
};

/** True when a report has an earlier test to be compared with (the first test of a model does not). */
const hasEarlierTest = (i: PerformanceImprovement) => i.prev_ve !== null || i.prev_me !== null;

const signed = (v: number | null) => (v === null ? "—" : v > 0 ? `+${v}` : String(v));

/** Left edge of each row: green when it improved on the test before, red when it declined, amber when mixed. */
const ROW_EDGE = { good: "border-l-pos-strong", bad: "border-l-neg-strong", warn: "border-l-warn", muted: "border-l-border" } as const;

/** Which of VE / ME is still under the model's required value on this report. */
const belowNote = (i: PerformanceImprovement) => {
  if (!i.acceptance) return null;
  const below = [i.ve_meets === false ? "VE" : null, i.me_meets === false ? "ME" : null].filter(Boolean);
  return below.length ? `${below.join(" & ")} below required` : null;
};

/** One "label: value" fact in the model summary strip. */
const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
    <div className="text-[13px] font-semibold text-foreground tabular-nums">{children}</div>
  </div>
);

/** The model at a glance: what is required, where it started, where it is now, and the overall move. */
const ModelSummary = ({ items }: { items: PerformanceImprovement[] }) => {
  const first = items[0];
  const last = items[items.length - 1];
  const acc = first.acceptance;
  return (
    <div className="mb-3 rounded-lg border border-border bg-card px-4 py-3">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        {acc && (
          <Fact label="Required">
            VE ≥ {acc.ve}% · ME ≥ {acc.me}%
          </Fact>
        )}
        {items.length > 1 ? (
          <>
            <Fact label={`First ${first.report_no ?? "test"} (${formatDate(first.date)})`}>
              VE {pct(first.ve)} · ME {pct(first.me)}
            </Fact>
            <Fact label={`Latest ${last.report_no ?? "test"} (${formatDate(last.date)})`}>
              VE {pct(last.ve)} · ME {pct(last.me)}
            </Fact>
            <Fact label="Overall">
              VE <Delta value={delta(last.ve, first.ve)} /> · ME <Delta value={delta(last.me, first.me)} />
            </Fact>
          </>
        ) : (
          <p className="m-0 self-center text-xs text-muted-foreground">Only one test so far, so there is nothing earlier to compare with.</p>
        )}
      </div>
      <p className="m-0 mt-2 text-[11px] text-text-faint">
        Oldest → newest · ▲ better / ▼ worse than the test before it · red = below the required value · tests on the same date are in report-number order
      </p>
    </div>
  );
};

/** Improvement Projects grouped by model: click a model to open its reports, oldest first, so reading down the list
 * reads forward in time and each change is the step from the test before it. */
const ImprovementTracker = ({ improvements, clearedModels }: { improvements: PerformanceImprovement[]; clearedModels: string[] }) => {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (model: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(model)) next.add(model);
      return next;
    });

  // Oldest -> newest inside each model (ties on the date fall back to the report number); the models themselves
  // stay ordered by their most recent test.
  const groups = useMemo(() => {
    const byModel = new Map<string, PerformanceImprovement[]>();
    for (const i of improvements) byModel.set(i.model, [...(byModel.get(i.model) ?? []), i]);
    return [...byModel.entries()]
      .map(([model, items]) => ({
        model,
        items: [...items].sort((a, b) => a.date.localeCompare(b.date) || (a.report_no ?? "").localeCompare(b.report_no ?? "")),
      }))
      .sort(
        (a, b) =>
          b.items[b.items.length - 1].date.localeCompare(a.items[a.items.length - 1].date) || a.model.localeCompare(b.model, undefined, { numeric: true })
      );
  }, [improvements]);

  const tableRows = groups.flatMap(({ model, items }) =>
    items.map((i, n) => [
      model,
      n + 1,
      i.report_no ?? "",
      i.date,
      pct(i.prev_ve),
      pct(i.ve),
      signed(delta(i.ve, i.prev_ve)),
      pct(i.prev_me),
      pct(i.me),
      signed(delta(i.me, i.prev_me)),
      hasEarlierTest(i) ? verdictOf(i).label : "First test",
      i.prev_report_no ?? "",
    ])
  );

  return (
    <Panel
      icon={TrendingUp}
      tint="var(--info)"
      title="Improvement Projects"
      description="Reports below VE or ME acceptance, plus Improvement Project tests · each model runs oldest → newest so you can follow it up or down · a model leaves this list once any one of its reports meets both"
      actions={groups.length > 0 ? <Legend /> : undefined}
      table={{
        columns: ["Model", "Test #", "Report", "Date", "VE before", "VE after", "VE change", "ME before", "ME after", "ME change", "Verdict", "Compared with"],
        rows: tableRows,
      }}
    >
      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-pos-soft text-pos" aria-hidden="true">
            <CircleCheck className="size-5" />
          </span>
          <p className="m-0 text-sm font-semibold text-text-h">No model needs improvement right now.</p>
          <p className="m-0 max-w-xl text-xs text-muted-foreground">
            A model shows up here when a test falls below its VE or ME acceptance, or when its report is filed as improvement work. Each one sits next to
            that model&apos;s previous test, with VE and ME before and after, and whether it now meets the acceptance criteria.
          </p>
          <Button asChild size="sm" className="mt-2">
            <Link href="/requisitions/new">
              <ClipboardPlus />
              Raise an Improvement Project requisition
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {groups.map(({ model, items }) => {
            const isOpen = open.has(model);
            const last = items[items.length - 1];
            // A test can be compared with one that is not in this list (it meets the required values, or has no VE / ME).
            const listed = new Set(items.map((x) => x.report_no));
            const latest = hasEarlierTest(last) ? verdictOf(last) : { label: "Only test so far", tone: "muted" as const };
            return (
              <li key={model} className="border-t border-border first:border-t-0">
                <button
                  type="button"
                  onClick={() => toggle(model)}
                  aria-expanded={isOpen}
                  className={cn(
                    "group flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-2 border-0 bg-transparent px-5 py-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
                    isOpen && "bg-muted/60"
                  )}
                >
                  <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="flex items-center gap-2">
                      <ExpandChevron open={isOpen} />
                      <span className="text-sm font-semibold text-text-h">{model}</span>
                      <Badge variant="secondary" className="rounded-full border-transparent font-semibold tabular-nums">
                        {items.length} report{items.length === 1 ? "" : "s"}
                      </Badge>
                    </span>
                    <Trend history={items} acceptance={items[0].acceptance} />
                  </span>
                  <span className="flex items-center gap-2" title="The newest test compared with the one before it">
                    <span className="text-[11px] text-muted-foreground">Latest test</span>
                    <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", VERDICT_CLASS[latest.tone])}>{latest.label}</span>
                  </span>
                </button>
                {isOpen && (
                  <div className="bg-muted/40 px-5 pt-1 pb-4">
                    <ModelSummary items={items} />
                    <div className="overflow-x-auto rounded-lg border border-border bg-card">
                      <Table className="min-w-[640px] text-[13px]">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className={cn(TH, "w-12")}>#</TableHead>
                            <TableHead className={TH}>Report</TableHead>
                            <TableHead className={TH}>Date</TableHead>
                            <TableHead className={cn(TH, "text-right")}>VE (change)</TableHead>
                            <TableHead className={cn(TH, "text-right")}>ME (change)</TableHead>
                            <TableHead className={cn(TH, "pl-5")}>Verdict vs previous test</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {items.map((i, n) => {
                            const earlier = hasEarlierTest(i);
                            const verdict = earlier ? verdictOf(i) : { label: "First test", tone: "muted" as const };
                            const note = belowNote(i);
                            const against = earlier ? `Previous test${i.prev_report_no ? ` ${i.prev_report_no}` : ""}` : "First test in this list";
                            return (
                              <TableRow key={i.id}>
                                <TableCell className={cn("border-l-4 px-3 py-2.5 text-muted-foreground tabular-nums", ROW_EDGE[verdict.tone])}>{n + 1}</TableCell>
                                <TableCell className="px-3 py-2.5">
                                  <Link href={`/reports/${i.report_no ?? i.id}`} className="inline-flex items-center gap-1 font-mono font-semibold text-accent hover:underline">
                                    {i.report_no ?? "View"}
                                    <ArrowRight className="size-3" aria-hidden="true" />
                                  </Link>
                                </TableCell>
                                <TableCell className="px-3 py-2.5 text-muted-foreground tabular-nums">{formatDate(i.date)}</TableCell>
                                <TableCell className="px-3 py-2.5 text-right tabular-nums" title={`${against}: VE ${pct(i.prev_ve)}`}>
                                  <span className={valueClass(i.ve_meets)}>{pct(i.ve)}</span> <Delta value={delta(i.ve, i.prev_ve)} />
                                  {i.prev_ve !== null && <div className="text-[11px] text-text-faint">from {pct(i.prev_ve)}</div>}
                                </TableCell>
                                <TableCell className="px-3 py-2.5 text-right tabular-nums" title={`${against}: ME ${pct(i.prev_me)}`}>
                                  <span className={valueClass(i.me_meets)}>{pct(i.me)}</span> <Delta value={delta(i.me, i.prev_me)} />
                                  {i.prev_me !== null && <div className="text-[11px] text-text-faint">from {pct(i.prev_me)}</div>}
                                </TableCell>
                                <TableCell className="py-2.5 pr-3 pl-5 whitespace-normal">
                                  <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", VERDICT_CLASS[verdict.tone])}>{verdict.label}</span>
                                  {earlier && i.prev_report_no && (
                                    <div className="mt-1 text-[11px] text-text-faint">
                                      vs{" "}
                                      {i.report_no ? (
                                        <Link
                                          href={compareHref(i.model, i.prev_report_no, i.report_no)}
                                          className="font-medium text-accent hover:underline"
                                          title="Compare the two reports side by side and record why it changed"
                                        >
                                          {i.prev_report_no}
                                        </Link>
                                      ) : (
                                        i.prev_report_no
                                      )}
                                      {!listed.has(i.prev_report_no) && (
                                        <span title="That test is not in this list: it meets the required values or has no VE / ME readings"> (not listed here)</span>
                                      )}
                                    </div>
                                  )}
                                  {note && <div className="mt-0.5 text-[11px] text-muted-foreground">{note}</div>}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {clearedModels.length > 0 && (
        <p className="m-0 flex items-start gap-2 border-t border-border bg-secondary/40 px-5 py-3 text-xs text-muted-foreground">
          <CircleCheck className="mt-px size-3.5 shrink-0 text-pos" aria-hidden="true" />
          <span>
            <span className="font-semibold text-foreground">Not listed ({clearedModels.length}):</span> {clearedModels.join(", ")} — each has at least one report that
            meets both VE and ME acceptance. All of their tests are still in the By model table below.
          </span>
        </p>
      )}
    </Panel>
  );
};

export default PerformancePage;
