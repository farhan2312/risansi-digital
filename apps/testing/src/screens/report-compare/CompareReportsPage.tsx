"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowLeftRight,
  ClipboardCheck,
  ExternalLink,
  GitCompareArrows,
  History,
  ListChecks,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { createPerformanceReview, deletePerformanceReview, getPumpDashboard, listPerformanceReviews } from "@/services/testingService";
import { useAuth } from "@/contexts/AuthContext";
import ScreenHeader from "@/components/ui/ScreenHeader";
import NativeSelect from "@/components/ui/NativeSelect";
import ConfirmModal from "@/components/ui/ConfirmModal";
import ReviewForm, { type ReviewFormValues } from "@/components/performance-review/ReviewForm";
import ReviewList, { compareHref } from "@/components/performance-review/ReviewList";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { formatDate, formatNumber } from "@/lib/formUtils";
import {
  changeOf,
  COMPARE_PARAMS,
  COMPARISON_BASIS_LABEL,
  compareReports,
  defaultCompareHead,
  suggestedOutcome,
  type ComparisonBasis,
} from "@/lib/reportComparison";
import { canRecordPerformanceReview } from "@/lib/requisitionPermissions";
import { ME_SUSPECT_ABOVE, VE_SUSPECT_ABOVE } from "@/lib/veMeAcceptance";
import { cn } from "@/lib/utils";
import type { PerformanceReview, PumpDashboardData, PumpTestReport } from "@/types/testing";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";

const reportDate = (r: PumpTestReport) => r.test_date ?? r.created_at.slice(0, 10);
const byDate = (a: PumpTestReport, b: PumpTestReport) => reportDate(a).localeCompare(reportDate(b)) || a.created_at.localeCompare(b.created_at);
const isObservation = (r: PumpTestReport) => (r.report_format ?? "observation") === "observation";

const reportLabel = (r: PumpTestReport) =>
  [
    r.report_no ?? "Report",
    formatDate(reportDate(r)),
    (r.pump_no ?? 1) > 1 ? `Pump ${r.pump_no}` : null,
    isObservation(r) ? "Observation Sheet" : "Viscosity Chart",
  ]
    .filter(Boolean)
    .join(" · ");

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The newest test as "after", and the latest test from an earlier day as "before" -- Observation Sheets first,
 * since a Viscosity Chart repeats its Observation Sheet's points. */
const defaultPair = (sorted: PumpTestReport[]): [string, string] => {
  if (sorted.length < 2) return [sorted[0]?.id ?? "", ""];
  const observations = sorted.filter(isObservation);
  const pool = observations.length >= 2 ? observations : sorted;
  const newer = pool[pool.length - 1];
  const earlierDays = pool.filter((r) => reportDate(r) < reportDate(newer));
  const older = earlierDays.length ? earlierDays[earlierDays.length - 1] : pool[pool.length - 2];
  return [older.id, newer.id];
};

const Section = ({
  icon: Icon,
  title,
  description,
  tint = "var(--accent)",
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  tint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
    <div className="flex flex-wrap items-center gap-3 px-5 py-4">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg"
        style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="m-0 text-[15px] font-semibold text-text-h">{title}</h2>
        {description && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    <div className="border-t border-border">{children}</div>
  </Card>
);

/** One side of the comparison: which report, and what it was tested against. */
const ReportPicker = ({
  id,
  label,
  reports,
  value,
  onChange,
}: {
  id: string;
  label: string;
  reports: PumpTestReport[];
  value: string;
  onChange: (id: string) => void;
}) => {
  const report = reports.find((r) => r.id === value);
  const heads = (report?.points ?? []).map((p) => num(p.head_kgcm2)).filter((v): v is number => v !== null);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <label htmlFor={id} className="text-[13px] font-medium text-foreground">
        {label}
      </label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {reports.map((r) => (
          <option key={r.id} value={r.id}>
            {reportLabel(r)}
          </option>
        ))}
      </NativeSelect>
      {report && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>Tested by {report.tested_by ?? "—"}</span>
          <span>
            Rated {formatNumber(report.rated_head)} kg/cm² · {formatNumber(report.rated_capacity)} m³/hr · {formatNumber(report.rated_power_kw)} kW
          </span>
          <span>
            {report.points.length} point{report.points.length === 1 ? "" : "s"}
            {heads.length > 0 && `, head ${formatNumber(Math.min(...heads))} to ${formatNumber(Math.max(...heads))} kg/cm²`}
          </span>
          <Link href={`/reports/${report.report_no ?? report.id}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
            Open report
            <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
};

const TONE_CLASS = {
  better: "text-pos-strong",
  worse: "text-neg-strong",
  same: "text-muted-foreground",
  neutral: "text-foreground",
} as const;

const ChangeCell = ({ param, older, newer }: { param: (typeof COMPARE_PARAMS)[number]; older: number | null; newer: number | null }) => {
  const { diff, percent, tone } = changeOf(param, older, newer);
  if (diff === null) return <span className="text-text-faint">—</span>;
  const sign = diff > 0 ? "+" : "";
  const arrow = tone === "same" ? "≈" : diff > 0 ? "▲" : diff < 0 ? "▼" : "±";
  return (
    <span className={cn("font-semibold", TONE_CLASS[tone])}>
      {arrow} {sign}
      {formatNumber(Math.round(diff * 1000) / 1000)}
      {percent !== null && param.key !== "ve" && param.key !== "me" && (
        <span className="ml-1 text-xs font-medium opacity-80">
          ({sign}
          {formatNumber(Math.round(percent * 10) / 10)}%)
        </span>
      )}
      {(param.key === "ve" || param.key === "me") && <span className="ml-1 text-xs font-medium opacity-80">points</span>}
    </span>
  );
};

/** A report's test points, head lowest first (same order as the report page). */
const PointsTable = ({ report, side }: { report: PumpTestReport; side: string }) => {
  const points = [...report.points].sort(
    (a, b) => (num(a.head_kgcm2) ?? Infinity) - (num(b.head_kgcm2) ?? Infinity) || (num(a.rpm) ?? 0) - (num(b.rpm) ?? 0)
  );
  const suspect = (v: unknown, limit: number) => (num(v) ?? 0) > limit;
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border bg-secondary/60 px-4 py-2 text-xs">
        <span className="font-semibold tracking-wide text-muted-foreground uppercase">{side}</span>
        <span className="font-mono font-semibold text-text-h">{report.report_no ?? "Report"}</span>
        <span className="text-muted-foreground">{formatDate(reportDate(report))}</span>
      </div>
      {points.length === 0 ? (
        <p className="m-0 px-4 py-6 text-center text-sm text-muted-foreground">No test points recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table className="text-[13px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {COMPARE_PARAMS.map((p) => (
                  <TableHead key={p.key} className={cn(TH, "text-right first:pl-4 last:pr-4")}>
                    {p.label}
                    <span className="ml-1 font-normal normal-case">{p.unit}</span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {points.map((p, i) => (
                <TableRow key={p.id ?? i}>
                  <TableCell className="py-2 pr-3 pl-4 text-right tabular-nums">{formatNumber(p.head_kgcm2)}</TableCell>
                  <TableCell className="px-3 text-right tabular-nums">{formatNumber(p.capacity_calculated_m3hr)}</TableCell>
                  <TableCell className="px-3 text-right tabular-nums">{formatNumber(p.power_calculated_kw)}</TableCell>
                  <TableCell className="px-3 text-right tabular-nums">{formatNumber(p.rpm)}</TableCell>
                  <TableCell
                    className={cn("px-3 text-right tabular-nums", suspect(p.volumetric_efficiency, VE_SUSPECT_ABOVE) && "text-warn line-through")}
                    title={suspect(p.volumetric_efficiency, VE_SUSPECT_ABOVE) ? "Too high to be real: left out of the comparison" : undefined}
                  >
                    {formatNumber(p.volumetric_efficiency)}
                  </TableCell>
                  <TableCell
                    className={cn("pr-4 pl-3 text-right tabular-nums", suspect(p.mechanical_efficiency, ME_SUSPECT_ABOVE) && "text-warn line-through")}
                    title={suspect(p.mechanical_efficiency, ME_SUSPECT_ABOVE) ? "Too high to be real: left out of the comparison" : undefined}
                  >
                    {formatNumber(p.mechanical_efficiency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
};

const CompareSkeleton = () => (
  <div className="flex w-full flex-col gap-5" aria-hidden="true">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3.5 w-36" />
      <Skeleton className="h-7 w-72" />
    </div>
    <Skeleton className="h-32 rounded-xl" />
    <Skeleton className="h-72 rounded-xl" />
    <Skeleton className="h-56 rounded-xl" />
  </div>
);

const errorMessage = (err: unknown, fallback: string): string => {
  const response = (err as { response?: { data?: { error?: string } } })?.response;
  return response?.data?.error ?? fallback;
};

/**
 * Compare Reports (/pumps/[model]/compare): two tests of one pump side by side -- Head, Capacity, Power, RPM,
 * VE and ME, either the highest each reached or all read at the same head -- and the Performance reviews that
 * record why it improved or deteriorated, with action points. ?old= and ?new= take a report id or number;
 * ?basis=at_head&head= opens it read at that head.
 */
const CompareReportsPage = () => {
  const { model: modelParam } = useParams<{ model: string }>();
  const model = decodeURIComponent(modelParam ?? "");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isView360 } = useAuth();
  const canRecord = !isView360 && canRecordPerformanceReview(user?.role);

  const [data, setData] = useState<PumpDashboardData | null>(null);
  const [reviews, setReviews] = useState<PerformanceReview[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  // The reviews load on their own: if they can't, the comparison still shows.
  const [reviewsError, setReviewsError] = useState(false);

  const [oldId, setOldId] = useState("");
  const [newId, setNewId] = useState("");
  const [basis, setBasis] = useState<ComparisonBasis>("best");
  const [headInput, setHeadInput] = useState("");

  const [pendingRemove, setPendingRemove] = useState<PerformanceReview | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState("");

  const sorted = useMemo(() => [...(data?.reports ?? [])].sort(byDate), [data]);
  const older = sorted.find((r) => r.id === oldId) ?? null;
  const newer = sorted.find((r) => r.id === newId) ?? null;

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError("");
    setReviewsError(false);
    Promise.all([
      getPumpDashboard(model),
      listPerformanceReviews(model).catch(() => {
        if (!cancelled) setReviewsError(true);
        return [];
      }),
    ])
      .then(([pump, saved]) => {
        if (cancelled) return;
        setData(pump);
        setReviews(saved);
        // The reports and the reading named in the link, else the newest test against the one before it.
        const reports = [...pump.reports].sort(byDate);
        const find = (ref: string | null) => (ref ? reports.find((r) => r.id === ref || r.report_no === ref) : undefined);
        const [defOld, defNew] = defaultPair(reports);
        setOldId(find(searchParams.get("old"))?.id ?? defOld);
        setNewId(find(searchParams.get("new"))?.id ?? defNew);
        if (searchParams.get("basis") === "at_head") {
          setBasis("at_head");
          setHeadInput(searchParams.get("head") ?? "");
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError("Could not load this pump's reports.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Read the link's choices once, on load; after that the page owns them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  const head = basis === "at_head" ? num(headInput) : null;
  const headValid = head !== null && head > 0;

  // Keep the address in step, so the comparison on screen can be bookmarked or sent.
  useEffect(() => {
    if (!older || !newer) return;
    const href = compareHref(model, older.report_no ?? older.id, newer.report_no ?? newer.id, basis, headValid ? head : null);
    router.replace(href, { scroll: false });
  }, [model, older, newer, basis, head, headValid, router]);

  const snapshot = useMemo(() => {
    if (!older || !newer) return null;
    return compareReports(older.points, newer.points, basis === "at_head" && headValid ? "at_head" : "best", headValid ? head : null);
  }, [older, newer, basis, head, headValid]);

  const samePick = !!older && !!newer && older.id === newer.id;
  const wrongOrder = !!older && !!newer && !samePick && byDate(older, newer) > 0;

  const saveReview = async (values: ReviewFormValues) => {
    if (!older || !newer) return;
    try {
      const saved = await createPerformanceReview({
        old_report_id: older.id,
        new_report_id: newer.id,
        basis: basis === "at_head" && headValid ? "at_head" : "best",
        compared_at_head: basis === "at_head" && headValid ? head : null,
        outcome: values.outcome,
        reason: values.reason || undefined,
        remarks: values.remarks || undefined,
        action_points: values.action_points,
      });
      setReviews((prev) => [saved, ...prev]);
    } catch (err) {
      throw new Error(errorMessage(err, "Could not save the review. Please try again."));
    }
  };

  const confirmRemove = async () => {
    if (!pendingRemove) return;
    setRemovingId(pendingRemove.id);
    setRemoveError("");
    try {
      await deletePerformanceReview(pendingRemove.id);
      setReviews((prev) => prev.filter((r) => r.id !== pendingRemove.id));
      setPendingRemove(null);
    } catch (err) {
      setRemoveError(errorMessage(err, "Could not remove the review. Please try again."));
      setPendingRemove(null);
    } finally {
      setRemovingId(null);
    }
  };

  if (isLoading) return <CompareSkeleton />;

  const backHref = `/pumps/${encodeURIComponent(model)}`;
  const header = (
    <ScreenHeader
      eyebrow="Report Compilation"
      eyebrowIcon={GitCompareArrows}
      title={`Compare Reports · ${data?.model ?? model}`}
      subtitle="Two tests of this pump side by side, and why its performance improved or deteriorated."
      actions={
        <Button asChild variant="outline" className="bg-card">
          <Link href={backHref}>
            <ArrowLeft />
            Back to pump
          </Link>
        </Button>
      }
    />
  );

  if (loadError || !data) {
    return (
      <div className="tw-reset flex w-full flex-col gap-5">
        {header}
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {loadError || "Could not load this pump's reports."}
        </div>
      </div>
    );
  }

  if (sorted.length < 2) {
    return (
      <div className="tw-reset flex w-full flex-col gap-5">
        {header}
        <Card className="items-center gap-2 border-dashed px-6 py-12 text-center shadow-none">
          <p className="m-0 text-sm font-medium text-text-h">This pump has {sorted.length === 0 ? "no test reports" : "only one test report"} yet.</p>
          <p className="m-0 text-xs text-muted-foreground">A comparison needs two reports of the same pump.</p>
        </Card>
      </div>
    );
  }

  const headRange = (r: PumpTestReport) => {
    const heads = r.points.map((p) => num(p.head_kgcm2)).filter((v): v is number => v !== null);
    return heads.length ? `${formatNumber(Math.min(...heads))} to ${formatNumber(Math.max(...heads))} kg/cm²` : "no head readings";
  };
  const suggestion = snapshot ? suggestedOutcome(snapshot) : null;
  const ratedHead = newer ? (num(newer.rated_head) ?? num(older?.rated_head)) : null;

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      {header}

      <Card className={cn("gap-4 p-5", CARD_SHADOW)}>
        <div className="flex flex-col items-stretch gap-4 lg:flex-row lg:items-start">
          <ReportPicker id="compare_old" label="Before (older test)" reports={sorted} value={oldId} onChange={setOldId} />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0 self-center bg-card lg:mt-7"
            aria-label="Swap the two reports"
            title="Swap the two reports"
            onClick={() => {
              setOldId(newId);
              setNewId(oldId);
            }}
          >
            <ArrowLeftRight />
          </Button>
          <ReportPicker id="compare_new" label="After (newer test)" reports={sorted} value={newId} onChange={setNewId} />
        </div>
        {samePick && (
          <p className="m-0 flex items-center gap-2 text-sm font-medium text-warn">
            <TriangleAlert className="size-4" aria-hidden="true" />
            Pick two different reports.
          </p>
        )}
        {wrongOrder && (
          <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground">
            <TriangleAlert className="size-3.5 text-warn" aria-hidden="true" />
            The &quot;before&quot; report is the newer of the two. Use the swap button if that was not meant.
          </p>
        )}
      </Card>

      {older && newer && !samePick && snapshot && (
        <>
          <Section
            icon={GitCompareArrows}
            title="Side by side"
            description={
              snapshot.basis === "at_head"
                ? "Every value read at the same head, from the line between the two test points either side of it."
                : "The highest value each parameter reached across the report's test points (VE and ME leave out readings too high to be real)."
            }
            actions={
              <ToggleGroup
                type="single"
                value={basis}
                onValueChange={(v) => {
                  if (!v) return;
                  setBasis(v as ComparisonBasis);
                  // The first time, start from the rated head (or the highest head both reached).
                  if (v === "at_head" && headInput === "") {
                    const start = defaultCompareHead(older, newer);
                    if (start !== null) setHeadInput(String(start));
                  }
                }}
                className={SEGMENTED}
                aria-label="How to read each report"
              >
                {(["best", "at_head"] as const).map((b) => (
                  <ToggleGroupItem key={b} value={b} className={SEGMENT}>
                    {COMPARISON_BASIS_LABEL[b]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            }
          >
            {basis === "at_head" && (
              <div className="flex flex-wrap items-end gap-3 border-b border-border bg-muted/30 px-5 py-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="compare_head" className="text-[13px] font-medium text-foreground">
                    Compare at head
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="compare_head"
                      type="number"
                      step="any"
                      min={0}
                      value={headInput}
                      onChange={(e) => setHeadInput(e.target.value)}
                      aria-invalid={!headValid}
                      className="w-28 bg-card"
                    />
                    <span className="text-sm text-muted-foreground">kg/cm²</span>
                  </div>
                </div>
                {ratedHead !== null && head !== ratedHead && (
                  <Button type="button" variant="outline" size="sm" className="bg-card" onClick={() => setHeadInput(String(ratedHead))}>
                    Use rated head ({formatNumber(ratedHead)})
                  </Button>
                )}
                <p className="m-0 text-xs text-muted-foreground">
                  Before tested from {headRange(older)}; after from {headRange(newer)}.
                  {!headValid && " Enter a head to compare at."}
                </p>
              </div>
            )}

            <div className="overflow-x-auto">
              <Table className="min-w-[640px] text-[13px]">
                <TableHeader className="bg-secondary">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className={cn(TH, "pl-5")}>Parameter</TableHead>
                    <TableHead className={cn(TH, "text-right")}>
                      Before <span className="font-mono normal-case">{older.report_no ?? ""}</span>
                    </TableHead>
                    <TableHead className={cn(TH, "text-right")}>
                      After <span className="font-mono normal-case">{newer.report_no ?? ""}</span>
                    </TableHead>
                    <TableHead className={cn(TH, "pr-5 text-right")}>Change</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {COMPARE_PARAMS.map((p) => {
                    const fixedHead = snapshot.basis === "at_head" && p.key === "head";
                    const o = snapshot.old_out_of_range && !fixedHead ? null : snapshot.old[p.key];
                    const n = snapshot.new_out_of_range && !fixedHead ? null : snapshot.new[p.key];
                    const cell = (value: number | null, outOfRange: boolean) =>
                      outOfRange && !fixedHead ? (
                        <span className="text-xs text-warn">Not tested at this head</span>
                      ) : (
                        <span className="font-semibold text-text-h tabular-nums">{formatNumber(value)}</span>
                      );
                    return (
                      <TableRow key={p.key}>
                        <TableCell className="py-2.5 pr-3 pl-5">
                          <span className="font-medium text-foreground">{p.label}</span>
                          <span className="ml-1.5 text-xs text-muted-foreground">{p.unit}</span>
                          {p.better === "lower" && <span className="ml-1.5 text-[11px] text-text-faint">(lower is better)</span>}
                        </TableCell>
                        <TableCell className="px-3 text-right">{cell(o, snapshot.old_out_of_range)}</TableCell>
                        <TableCell className="px-3 text-right">{cell(n, snapshot.new_out_of_range)}</TableCell>
                        <TableCell className="py-2.5 pr-5 pl-3 text-right tabular-nums">
                          {fixedHead ? <span className="text-xs text-muted-foreground">Same head</span> : <ChangeCell param={p} older={o} newer={n} />}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </Section>

          <Section icon={ListChecks} title="Test points" description="Every point of both reports, head lowest first." tint="var(--info)">
            <div className="grid grid-cols-1 xl:grid-cols-2 xl:divide-x xl:divide-border">
              <PointsTable report={older} side="Before" />
              <div className="border-t border-border xl:border-t-0">
                <PointsTable report={newer} side="After" />
              </div>
            </div>
          </Section>

          {canRecord && (
            <Section
              icon={ClipboardCheck}
              title="Record why it changed"
              description={`Saved with the figures above (${snapshot.basis === "at_head" ? `at ${formatNumber(snapshot.head)} kg/cm²` : "highest recorded"}), so the review still reads the same later.`}
              tint="var(--pos)"
            >
              <div className="px-5 py-4">
                <ReviewForm suggested={suggestion} onSave={saveReview} />
              </div>
            </Section>
          )}
        </>
      )}

      <Section
        icon={History}
        title="Performance reviews of this pump"
        description="Every comparison recorded for this model, newest first."
        tint="var(--warn)"
        actions={
          <Badge variant="secondary" className="rounded-full border-transparent font-semibold tabular-nums">
            {reviews.length}
          </Badge>
        }
      >
        <div className="flex flex-col gap-3 px-5 py-4">
          {removeError && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-3 py-2 text-sm font-medium text-neg-strong">
              <TriangleAlert className="size-4 shrink-0" />
              {removeError}
            </div>
          )}
          {reviewsError && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-3 py-2 text-sm font-medium text-neg-strong">
              <TriangleAlert className="size-4 shrink-0" />
              Could not load the reviews of this pump.
            </div>
          )}
          {reviewsError ? null : reviews.length === 0 ? (
            <p className="m-0 py-4 text-center text-sm text-muted-foreground">
              No reviews recorded yet.{canRecord ? " Pick two reports above and record why the performance changed." : ""}
            </p>
          ) : (
            <ReviewList
              reviews={reviews}
              model={data.model}
              current={older && newer ? { oldId: older.id, newId: newer.id } : undefined}
              canRemove={(r) => !isView360 && (user?.role === "admin" || r.recorded_by === user?.id)}
              onRemove={setPendingRemove}
              removingId={removingId}
            />
          )}
        </div>
      </Section>

      {pendingRemove && (
        <ConfirmModal
          title="Remove Review"
          message={`Remove the ${pendingRemove.outcome.toLowerCase()} review of ${pendingRemove.old_report_no ?? "this report"} vs ${pendingRemove.new_report_no ?? "that report"}? This can't be undone.`}
          confirmLabel="Remove"
          danger
          isConfirming={removingId === pendingRemove.id}
          onConfirm={confirmRemove}
          onCancel={() => setPendingRemove(null)}
        />
      )}
    </div>
  );
};

export default CompareReportsPage;
