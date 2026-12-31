"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  ClipboardList,
  Droplets,
  FileSpreadsheet,
  FileStack,
  Gauge,
  GitCompareArrows,
  History,
  ListChecks,
  SlidersHorizontal,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { POINT_ROWS } from "@/components/report-detail/ReportDetailSections";
import { computeRequirementStatus, unmetRequirementLabels } from "@/lib/requirementCheck";
import { getPumpDashboard, listPerformanceReviews } from "@/services/testingService";
import ReviewList, { compareHref } from "@/components/performance-review/ReviewList";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { CurveLink, Empty, ReportLink } from "@/components/data/ReportLinks";
import { StatusBadge } from "@/screens/overview/parts/badges";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";
import type { PerformanceReview, PumpDashboardData, PumpTestReport } from "@/types/testing";
import { formatDate, formatNumber, installedPowerLabel, motorWithKw } from "@/lib/formUtils";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";
/** The parameter-name column of the "over time" sheets: stays put while the dates scroll sideways. */
const STICKY_LABEL = "sticky left-0 z-[1] bg-card shadow-[6px_0_8px_-6px_rgba(10,22,40,0.15)]";

/** One block of the page: a card with an icon, a title and a count, over its table. */
const Section = ({
  icon: Icon,
  title,
  count,
  description,
  tint = "var(--accent)",
  children,
}: {
  icon: LucideIcon;
  title: string;
  count?: number;
  description?: string;
  tint?: string;
  children: ReactNode;
}) => (
  <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
    <div className="flex items-center gap-3 px-5 py-4">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg"
        style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <h2 className="m-0 flex items-center gap-2 text-[15px] font-semibold text-text-h">
          {title}
          {count !== undefined && (
            <Badge variant="secondary" className="rounded-full border-transparent font-semibold tabular-nums">
              {count.toLocaleString()}
            </Badge>
          )}
        </h2>
        {description && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
    </div>
    <div className="border-t border-border">{children}</div>
  </Card>
);

const EmptyNote = ({ children }: { children: ReactNode }) => <p className="m-0 px-5 py-8 text-center text-sm text-muted-foreground">{children}</p>;

const PumpSkeleton = () => (
  <div className="flex w-full flex-col gap-5" aria-hidden="true">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3.5 w-36" />
      <Skeleton className="h-7 w-56" />
    </div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Skeleton key={i} className="h-[92px] rounded-xl" />
      ))}
    </div>
    <Skeleton className="h-56 rounded-xl" />
    <Skeleton className="h-56 rounded-xl" />
  </div>
);

const fmt = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? "-" : v);

interface HeaderRowDef {
  label: string;
  field: keyof PumpTestReport;
  /** True for genuinely-numeric columns -- caps the display at 3 decimal
   * places instead of passing a raw "22.380000"-style DB value through.
   * Free-text/identifier fields (PO No., Motor, Witness, etc.) stay plain. */
  numeric?: boolean;
  /** For a row not backed by its own column -- derives the display value
   * from the report instead of a plain `r[field]` lookup. `field` still
   * has to name a real column (used only to decide whether this row has
   * anything to show for a given report). */
  derive?: (r: PumpTestReport) => string;
}

const HEADER_ROWS: HeaderRowDef[] = [
  { label: "PO No.", field: "po_no" },
  { label: "EC No.", field: "ec_no" },
  { label: "Pump S.No.", field: "pump_serial_no" },
  { label: "Gearbox No.", field: "gearbox_no" },
  { label: "Gearbox Ratio", field: "gearbox_ratio" },
  { label: "Motor", field: "motor" },
  // Installed motor power -- the source team only ever enters this as free
  // text embedded in Motor ("CGL 30HP"), so it's derived, never its own
  // column. Always shown in KW, never the raw HP (see installedPowerLabel).
  { label: "Installed Power (KW)", field: "motor", derive: (r) => installedPowerLabel(r.motor) },
  { label: "Motor RPM", field: "motor_rpm", numeric: true },
  { label: "Capacity Method", field: "test_type" },
  { label: "NPSHa", field: "npsha_status" },
  { label: "Tested By", field: "tested_by" },
  { label: "Capacity Unit", field: "capacity_unit" },
  { label: "Head Unit", field: "head_unit" },
  { label: "Liquid", field: "liquid" },
  { label: "Rated Capacity", field: "rated_capacity", numeric: true },
  { label: "Rated Head", field: "rated_head", numeric: true },
  { label: "Rated RPM", field: "rated_rpm", numeric: true },
  { label: "Specific Gravity", field: "specific_gravity", numeric: true },
  { label: "Viscosity (CPS)", field: "viscosity_cps", numeric: true },
  { label: "K for Given CPS", field: "k_for_given_cps", numeric: true },
  { label: "Q Theoretical / 100 Rev", field: "q_theoretical_100rev", numeric: true },
  { label: "Calculated Head", field: "calculated_head", numeric: true },
  { label: "Suction", field: "suction_type" },
  { label: "Reference Voltage (Vin)", field: "reference_voltage", numeric: true },
  { label: "Reference Current (Iin)", field: "reference_current", numeric: true },
  { label: "V-Notch Baseline (Hin)", field: "vnotch_baseline", numeric: true },
  { label: "Vibration — Sound (Db)", field: "vibration_sound_db", numeric: true },
  { label: "Vibration — X (mm/sec)", field: "vibration_x_mm_sec", numeric: true },
  { label: "Vibration — Y (mm/sec)", field: "vibration_y_mm_sec", numeric: true },
  { label: "Vibration — Z (mm/sec)", field: "vibration_z_mm_sec", numeric: true },
  { label: "Pump Started At", field: "pump_started_at" },
  { label: "Pump Stopped At", field: "pump_stopped_at" },
  { label: "Total Run", field: "total_run" },
  { label: "Ambient Temp (°C)", field: "ambient_temp_c", numeric: true },
  { label: "Max. Bearing Temp (°C)", field: "max_bearing_temp_c", numeric: true },
  { label: "Total Rise (°C)", field: "total_rise_c", numeric: true },
  { label: "Witness", field: "witness" },
  { label: "Inspector", field: "inspector" },
  { label: "Recorder", field: "recorder" },
  { label: "Remarks", field: "remarks" },
];

const reportDate = (r: PumpTestReport) => r.test_date ?? r.created_at.slice(0, 10);

const PumpDashboardPage = () => {
  const { model } = useParams<{ model: string }>();
  const [data, setData] = useState<PumpDashboardData | null>(null);
  // Performance reviews recorded on Compare Reports; a failure here only hides that section.
  const [reviews, setReviews] = useState<PerformanceReview[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    setIsLoading(true);
    setError("");

    listPerformanceReviews(decodeURIComponent(model))
      .then((saved) => {
        if (!cancelled) setReviews(saved);
      })
      .catch(() => {
        if (!cancelled) setReviews([]);
      });

    getPumpDashboard(decodeURIComponent(model))
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load this pump's dashboard.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [model]);

  if (isLoading) return <PumpSkeleton />;
  if (error)
    return (
      <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
        <TriangleAlert className="size-4 shrink-0" />
        {error}
      </div>
    );
  if (!data) return null;

  // Every report is a column (sorted chronologically) -- header/vibration
  // fields are one value per report, so each parameter's history over time
  // reads left to right, oldest to newest. No report identity (report_no,
  // links) is shown -- just the date each value came from.
  const sortedReports = [...data.reports].sort(
    (a, b) => reportDate(a).localeCompare(reportDate(b)) || a.created_at.localeCompare(b.created_at)
  );
  const activeHeaderRows = HEADER_ROWS.filter((row) =>
    sortedReports.some((r) => r[row.field] !== null && r[row.field] !== undefined && r[row.field] !== "")
  );

  // Did each report actually reach its rated head/capacity/power? Still a
  // valid report either way (informational only) -- flags its whole column.
  const unmetTitleByReportId = new Map(
    sortedReports.map((r) => {
      const labels = unmetRequirementLabels(computeRequirementStatus(r, r.points));
      return [r.id, labels.length ? `Outside rated ${labels.join(", ")}` : ""];
    })
  );

  // Every individual test point across every report is its own column, in
  // the same chronological order -- points recorded on the same date (same
  // report) simply repeat that date.
  const sortedPoints = sortedReports.flatMap((r) => r.points.map((p) => ({ report: r, point: p })));
  const activePointRows = POINT_ROWS.filter((row) =>
    sortedPoints.some(({ point }) => point[row.field] !== null && point[row.field] !== undefined)
  );

  const hasObservation = data.reports.some((r) => (r.report_format ?? "observation") === "observation");
  const hasViscosityChart = data.reports.some((r) => r.report_format === "viscosity-chart");
  const latestTestDate = sortedReports.length ? reportDate(sortedReports[sortedReports.length - 1]) : "-";

  const stats: { label: string; value: ReactNode; icon: LucideIcon; tint: string }[] = [
    { label: "Requisitions", value: data.requisitions.length, icon: ClipboardList, tint: "var(--accent)" },
    { label: "Test Reports", value: data.reports.length, icon: FileStack, tint: "var(--info)" },
    { label: "Observation Sheet", value: hasObservation ? "Yes" : "No", icon: FileSpreadsheet, tint: hasObservation ? "var(--pos)" : "var(--text-faint)" },
    { label: "Viscosity Chart", value: hasViscosityChart ? "Yes" : "No", icon: Droplets, tint: hasViscosityChart ? "var(--pos)" : "var(--text-faint)" },
    { label: "Latest Test Date", value: formatDate(latestTestDate), icon: CalendarClock, tint: "var(--warn)" },
  ];

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Report Compilation"
        eyebrowIcon={Gauge}
        title={data.model}
        subtitle="Every requisition and report for this pump, aligned over time."
        actions={
          <>
            {sortedReports.length >= 2 && (
              <Button asChild>
                <Link href={compareHref(data.model)}>
                  <GitCompareArrows />
                  Compare reports
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="bg-card">
              <Link href="/pumps">
                <ArrowLeft />
                Back to Report Compilation
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label} className={cn("flex-row items-center gap-3 p-4", CARD_SHADOW)}>
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-lg"
              style={{ background: `color-mix(in oklab, ${s.tint} 14%, transparent)`, color: s.tint }}
              aria-hidden="true"
            >
              <s.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="text-xl leading-tight font-bold text-text-h tabular-nums">{s.value}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </div>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
        <Section icon={ClipboardList} title="Requisitions" count={data.requisitions.length}>
          {data.requisitions.length === 0 ? (
            <EmptyNote>No requisitions raised for this pump.</EmptyNote>
          ) : (
            <Table className="min-w-[760px] text-[13px]">
              <TableHeader className="bg-secondary">
                <TableRow className="hover:bg-transparent">
                  {["Category", "EC / Quotation", "RES.", "Source Team", "Req. Date", "Submitted By", "Status"].map((h) => (
                    <TableHead key={h} className={cn(TH, "first:pl-5")}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.requisitions.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="py-2.5 pr-3 pl-5">
                      <Link href={`/requisitions/${r.requisition_no ?? r.id}`} className="font-semibold text-accent hover:underline">
                        {r.category ?? "-"}
                      </Link>
                      {r.requisition_no && <div className="font-mono text-[11px] text-text-faint">{r.requisition_no}</div>}
                    </TableCell>
                    <TableCell className="px-3">{r.ec_quotation_no ?? <Empty />}</TableCell>
                    <TableCell className="px-3">{r.responsible_person ?? <Empty />}</TableCell>
                    <TableCell className="px-3">{r.source_team ?? <Empty />}</TableCell>
                    <TableCell className="px-3 tabular-nums">{formatDate(r.date_of_requisition)}</TableCell>
                    <TableCell className="px-3">{r.submitted_by ?? <Empty />}</TableCell>
                    <TableCell className="px-3 pr-5">
                      <StatusBadge status={r.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section icon={FileStack} title="Test Reports" count={sortedReports.length} tint="var(--info)">
          {sortedReports.length === 0 ? (
            <EmptyNote>No test reports for this pump.</EmptyNote>
          ) : (
            <Table className="min-w-[700px] text-[13px]">
              <TableHeader className="bg-secondary">
                <TableRow className="hover:bg-transparent">
                  {["Report No.", "Test Date", "Format", "Motor", "Points", ""].map((h, i) => (
                    <TableHead key={i} className={cn(TH, "first:pl-5")}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...sortedReports].reverse().map((r) => {
                  const unmetTitle = unmetTitleByReportId.get(r.id);
                  const isChart = (r.report_format ?? "observation") === "viscosity-chart";
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="py-2.5 pr-3 pl-5 font-mono font-semibold">{r.report_no ?? <Empty />}</TableCell>
                      <TableCell className="px-3 tabular-nums">{formatDate(reportDate(r))}</TableCell>
                      <TableCell className="px-3">
                        <Badge
                          variant="secondary"
                          className={cn("rounded-md border-transparent font-semibold", isChart ? "bg-info-soft text-info" : "bg-accent-soft text-accent")}
                        >
                          {isChart ? "Viscosity Correction Chart" : "Observation Sheet"}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3">{motorWithKw(r.motor)}</TableCell>
                      <TableCell className="px-3 tabular-nums">{r.points.length}</TableCell>
                      <TableCell className="px-3 pr-5">
                        <span className="flex justify-end gap-1.5">
                          <ReportLink id={r.report_no ?? r.id} unmetTitle={unmetTitle || undefined} />
                          <CurveLink id={r.report_no ?? r.id} />
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>

      {reviews.length > 0 && (
        <Section
          icon={History}
          title="Performance Reviews"
          count={reviews.length}
          description="Why this pump improved or deteriorated between two tests, with action points. Recorded on Compare Reports."
          tint="var(--warn)"
        >
          <div className="px-5 py-4">
            <ReviewList reviews={reviews} model={data.model} />
          </div>
        </Section>
      )}

      <Section
        icon={SlidersHorizontal}
        title="Header Parameters Over Time"
        description="One column per report, oldest to newest. A red column missed a rated target."
        tint="var(--pos)"
      >
        {sortedReports.length === 0 ? (
          <EmptyNote>No test reports for this pump.</EmptyNote>
        ) : (
          <Table className="text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(TH, STICKY_LABEL, "bg-secondary pl-5")}>Parameter</TableHead>
                {sortedReports.map((r) => {
                  const unmetTitle = unmetTitleByReportId.get(r.id);
                  return (
                    <TableHead
                      key={r.id}
                      className={cn(TH, "text-right tabular-nums", unmetTitle && "bg-neg-soft text-neg")}
                      title={unmetTitle || undefined}
                    >
                      <span className="inline-flex items-center gap-1">
                        {unmetTitle && <TriangleAlert className="size-3.5" aria-label={unmetTitle} />}
                        {formatDate(reportDate(r))}
                      </span>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {activeHeaderRows.map((row) => (
                <TableRow key={row.label} className="group hover:bg-muted">
                  <TableCell className={cn(STICKY_LABEL, "py-2 pl-5 font-medium text-foreground group-hover:bg-muted")}>{row.label}</TableCell>
                  {sortedReports.map((r) => {
                    const unmetTitle = unmetTitleByReportId.get(r.id);
                    return (
                      <TableCell key={r.id} className={cn("px-3 text-right tabular-nums", unmetTitle && "bg-neg-soft/50")} title={unmetTitle || undefined}>
                        {row.derive
                          ? row.derive(r)
                          : row.numeric
                            ? formatNumber(r[row.field] as string | number | null)
                            : fmt(r[row.field] as string | number | null)}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section
        icon={ListChecks}
        title="Test Point Parameters Over Time"
        count={sortedPoints.length}
        description="Every test point from every report, oldest to newest. Points from the same report share its date."
        tint="var(--warn)"
      >
        {sortedPoints.length === 0 ? (
          <EmptyNote>No test points recorded for this pump.</EmptyNote>
        ) : (
          <Table className="text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(TH, STICKY_LABEL, "bg-secondary pl-5")}>Parameter</TableHead>
                <TableHead className={TH}>Unit</TableHead>
                {sortedPoints.map(({ report, point }, i) => (
                  <TableHead key={point.id ?? i} className={cn(TH, "text-right tabular-nums")}>
                    {formatDate(reportDate(report))}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {activePointRows.map((row) => (
                <TableRow key={`${row.label}-${row.unit ?? ""}`} className="group hover:bg-muted">
                  <TableCell className={cn(STICKY_LABEL, "py-2 pl-5 font-medium text-foreground group-hover:bg-muted")}>{row.label}</TableCell>
                  <TableCell className="px-3 text-xs text-muted-foreground">{row.unit ?? ""}</TableCell>
                  {sortedPoints.map(({ point }, i) => (
                    <TableCell key={point.id ?? i} className="px-3 text-right tabular-nums">
                      {formatNumber(point[row.field])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
};

export default PumpDashboardPage;
