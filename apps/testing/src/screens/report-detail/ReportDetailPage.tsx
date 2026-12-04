"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CircleCheck, FileText, Pencil, Printer, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import "./ReportDetailPage.css";
import { deleteReport, getReport } from "@/services/testingService";
import { useAuth } from "@/contexts/AuthContext";
import { reportExportFileName } from "@/lib/formUtils";
import { isWithinReportEditWindow } from "@/lib/reportEditWindow";
import { buildUnmetRows, computeRequirementStatus, maxOf, unmetRequirementLabels } from "@/lib/requirementCheck";
import ConfirmModal from "@/components/ui/ConfirmModal";
import AssignRetestModal from "@/components/ui/AssignRetestModal";
import ScreenHeader from "@/components/ui/ScreenHeader";
import ReportDetailSections from "@/components/report-detail/ReportDetailSections";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { cn } from "@/lib/utils";
import type { PumpTestReport } from "@/types/testing";

const FORMAT_LABELS: Record<string, string> = {
  observation: "Observation Sheet",
  "viscosity-chart": "Viscosity Correction Chart",
};

const ReportSkeleton = () => (
  <div className="tw-reset flex w-full flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-7 w-56" />
    </div>
    <Skeleton className="h-80 rounded-xl" />
    <Skeleton className="h-96 rounded-xl" />
  </div>
);

const ReportDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [report, setReport] = useState<PumpTestReport | null>(null);
  const [error, setError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const { user: loggedInUser, canAssignRetest } = useAuth();
  const canEditOrDelete = loggedInUser?.role === "testing";
  const [showAssignRetest, setShowAssignRetest] = useState(false);
  const [assignedRetestId, setAssignedRetestId] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    getReport(id).then(setReport).catch(() => setError("Could not load report."));
  }, [id]);

  // Browsers use document.title as the default "Save as PDF" filename --
  // suggest the EC/Quotation number (what these are actually filed by)
  // instead of the generic "Pump Testing Portal" tab title.
  useEffect(() => {
    if (!report) return;
    const previousTitle = document.title;
    document.title = reportExportFileName(report);
    return () => {
      document.title = previousTitle;
    };
  }, [report]);

  const handleDelete = async () => {
    if (!report) return;
    setIsDeleting(true);
    try {
      await deleteReport(report.id);
      router.push("/reports");
    } catch {
      setError("Could not delete report. Please try again.");
      setIsDeleting(false);
    }
  };

  if (error)
    return (
      <div className="tw-reset flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        {error}
      </div>
    );
  if (!report) return <ReportSkeleton />;

  // Did testing actually satisfy the rated requirements? Same rule every
  // other "outside rated requirement" flag in the app uses -- Assign Retest
  // only makes sense once this comes back non-empty.
  const unmetLabels = unmetRequirementLabels(computeRequirementStatus(report, report.points));
  const unmetRows = buildUnmetRows(
    report,
    {
      head: maxOf(report.points, "head_kgcm2"),
      capacity: maxOf(report.points, "capacity_calculated_m3hr"),
      power: maxOf(report.points, "power_calculated_kw"),
    },
    unmetLabels
  );
  const formatLabel = FORMAT_LABELS[report.report_format ?? ""] ?? "Observation Sheet";

  return (
    <div className="report-detail-page">
      {/* Only visible when printing (Export PDF) — a plain header showing
       * the Risansi logo doesn't belong in the on-screen app chrome. */}
      <div className="print-header">
        <img src="/logo.png" alt="Risansi Industries" />
        <div>
          <strong>Risansi Industries Ltd</strong>
          <span>
            Pump Test Report — {report.model} — {formatLabel}
            {report.report_no ? ` — ${report.report_no}` : ""}
          </span>
        </div>
      </div>

      <div className="tw-reset tw-links print:hidden">
        <ScreenHeader
          eyebrow={formatLabel}
          eyebrowIcon={FileText}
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
          subtitle={
            unmetLabels.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-neg-strong">
                <TriangleAlert className="size-3.5" aria-hidden="true" />
                Outside rated {unmetLabels.join(", ")}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-pos-strong">
                <CircleCheck className="size-3.5" aria-hidden="true" />
                Meets the rated requirements
              </span>
            )
          }
          actions={
            <>
              <Button type="button" onClick={() => window.print()}>
                <Printer />
                Export PDF
              </Button>
              {canEditOrDelete && isWithinReportEditWindow(report.created_at) && (
                <Button asChild variant="outline" className="bg-card">
                  <Link href={`/reports/${report.report_no ?? report.id}/edit`}>
                    <Pencil />
                    Edit
                  </Link>
                </Button>
              )}
              {canAssignRetest &&
                unmetLabels.length > 0 &&
                (assignedRetestId ? (
                  <Button asChild variant="outline" className="border-pos/40 bg-pos-soft text-pos-strong hover:bg-pos-soft">
                    <Link href={`/requisitions/${assignedRetestId}`}>
                      <CircleCheck />
                      Retest Assigned — View
                    </Link>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="border-warn/40 bg-warn-soft text-warn hover:bg-warn hover:text-white"
                    onClick={() => setShowAssignRetest(true)}
                    title={`Outside rated ${unmetLabels.join(", ")}`}
                  >
                    <RotateCcw />
                    Assign Retest
                  </Button>
                ))}
              {canEditOrDelete && (
                <Button
                  type="button"
                  variant="outline"
                  className={cn("border-neg/30 bg-card text-neg-strong hover:bg-neg hover:text-white")}
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={isDeleting}
                >
                  <Trash2 />
                  {isDeleting ? "Deleting..." : "Delete"}
                </Button>
              )}
              <Button asChild variant="outline" className="bg-card">
                <Link href="/reports">
                  <ArrowLeft />
                  Back to archive
                </Link>
              </Button>
            </>
          }
        />
      </div>

      <ReportDetailSections report={report} />

      {showAssignRetest && (
        <AssignRetestModal
          reportId={report.id}
          model={report.model}
          reportNo={report.report_no}
          unmetRows={unmetRows}
          onClose={() => setShowAssignRetest(false)}
          onAssigned={(result) => {
            setAssignedRetestId(result.requisition.requisition_no ?? result.requisition.id);
            setShowAssignRetest(false);
          }}
        />
      )}

      {showDeleteConfirm && (
        <ConfirmModal
          title="Delete report"
          message={`Delete report ${report.report_no ?? report.id}? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          isConfirming={isDeleting}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}
    </div>
  );
};

export default ReportDetailPage;
