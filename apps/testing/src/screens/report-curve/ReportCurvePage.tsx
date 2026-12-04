"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CalendarDays, FileText, Gauge, LineChart, ListOrdered, Printer, TriangleAlert, Waves } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import "../report-detail/ReportDetailPage.css";
import { getReport } from "@/services/testingService";
import { formatDate, reportExportFileName } from "@/lib/formUtils";
import { maxOf } from "@/lib/requirementCheck";
import PerformanceCurve from "@/components/report-detail/PerformanceCurve";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import type { PumpTestReport } from "@/types/testing";

const FORMAT_LABELS: Record<string, string> = {
  observation: "Observation Sheet",
  "viscosity-chart": "Viscosity Correction Chart",
};

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

const fmt = (value: number | null, unit: string) =>
  value === null ? "—" : `${Number(value.toFixed(2)).toLocaleString()} ${unit}`;

const StatTile = ({ icon: Icon, label, value, tint }: { icon: LucideIcon; label: string; value: string; tint: string }) => (
  <div className={`flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3.5 ${CARD_SHADOW}`}>
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-lg"
      style={{ background: `color-mix(in oklab, ${tint} 14%, transparent)`, color: tint }}
      aria-hidden="true"
    >
      <Icon className="size-4" />
    </span>
    <div className="min-w-0">
      <p className="m-0 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="m-0 mt-0.5 truncate text-base font-bold text-text-h tabular-nums">{value}</p>
    </div>
  </div>
);

const CurveSkeleton = () => (
  <div className="tw-reset flex w-full flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-7 w-56" />
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
    <Skeleton className="h-[480px] rounded-xl" />
  </div>
);

/** The three performance curves for one test, on their own page so they can
 * be opened (and printed) per testing rather than only inline on the report. */
const ReportCurvePage = () => {
  const { id } = useParams<{ id: string }>();
  const [report, setReport] = useState<PumpTestReport | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!id) return;
    getReport(id).then(setReport).catch(() => setError("Could not load report."));
  }, [id]);

  // See ReportDetailPage's identical effect -- browsers use document.title
  // as the default "Save as PDF" filename.
  useEffect(() => {
    if (!report) return;
    const previousTitle = document.title;
    document.title = reportExportFileName(report, "Curve");
    return () => {
      document.title = previousTitle;
    };
  }, [report]);

  if (error)
    return (
      <div className="tw-reset tw-links flex w-full flex-col items-start gap-4">
        <div
          className="flex w-full items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong"
          role="alert"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
        <Button asChild variant="outline" className="bg-card">
          <Link href="/reports">
            <ArrowLeft />
            Back to archive
          </Link>
        </Button>
      </div>
    );
  if (!report) return <CurveSkeleton />;

  const formatLabel = FORMAT_LABELS[report.report_format ?? ""] ?? "Observation Sheet";
  const canPlot = report.points.length >= 2;

  return (
    <div className="report-detail-page">
      {/* Only visible when printing (Export PDF). */}
      <div className="print-header">
        <img src="/logo.png" alt="Risansi Industries" />
        <div>
          <strong>Risansi Industries Ltd</strong>
          <span>
            Performance Curve — {report.model}
            {report.report_no ? ` — ${report.report_no}` : ""}
          </span>
        </div>
      </div>

      <div className="tw-reset tw-links flex flex-col gap-5 print:hidden">
        <ScreenHeader
          eyebrow={`${formatLabel} · Performance Curve`}
          eyebrowIcon={LineChart}
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              {report.model}
              {report.report_no && (
                <Badge variant="secondary" className="rounded-md border-transparent font-mono text-xs font-semibold text-muted-foreground">
                  {report.report_no}
                </Badge>
              )}
            </span>
          }
          subtitle={`Tested on ${formatDate(report.test_date ?? report.created_at)}`}
          actions={
            <>
              <Button type="button" onClick={() => window.print()}>
                <Printer />
                Export PDF
              </Button>
              <Button asChild variant="outline" className="bg-card">
                <Link href={`/reports/${report.report_no ?? report.id}`}>
                  <FileText />
                  View full report
                </Link>
              </Button>
              <Button asChild variant="outline" className="bg-card">
                <Link href="/reports">
                  <ArrowLeft />
                  Back to archive
                </Link>
              </Button>
            </>
          }
        />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile icon={CalendarDays} label="Test date" value={formatDate(report.test_date ?? report.created_at)} tint="var(--info)" />
          <StatTile icon={ListOrdered} label="Test points" value={String(report.points.length)} tint="var(--accent)" />
          <StatTile icon={Gauge} label="Max head" value={fmt(maxOf(report.points, "head_kgcm2"), "kg/cm²")} tint="var(--warn)" />
          <StatTile icon={Waves} label="Max capacity" value={fmt(maxOf(report.points, "capacity_calculated_m3hr"), "m³/hr")} tint="var(--pos)" />
        </div>
      </div>

      <section className="detail-card">
        <h2>Performance Curves</h2>
        {canPlot ? (
          <PerformanceCurve points={report.points} />
        ) : (
          <div className="tw-reset flex flex-col items-center gap-2 py-12 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-secondary text-muted-foreground" aria-hidden="true">
              <LineChart className="size-5" />
            </span>
            <p className="m-0 text-sm font-semibold text-text-h">Nothing to plot yet</p>
            <p className="m-0 max-w-sm text-sm text-muted-foreground">
              This report has fewer than two test points, so there is nothing to plot.
            </p>
          </div>
        )}
      </section>
    </div>
  );
};

export default ReportCurvePage;
