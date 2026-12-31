"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CircleCheck,
  CircleDashed,
  ClipboardList,
  FileCheck2,
  FilePlus2,
  FileStack,
  FileText,
  History,
  Info,
  Paperclip,
  Pencil,
  Play,
  RotateCcw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { headToKgcm2 } from "@/lib/unitConversion";
import { formatDate, formatFileSize, formatNumber, installedPowerLabel, motorWithKw, targetDateFor } from "@/lib/formUtils";
import {
  computeRequirementStatus,
  powerLabel,
  unmetRequirementLabels,
} from "@/lib/requirementCheck";
import { dedupCheck, getRequisition, openAttachment, updateRequisition } from "@/services/testingService";
import { useAuth } from "@/contexts/AuthContext";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { ReportLink } from "@/components/data/ReportLinks";
import { StatusBadge } from "@/screens/overview/parts/badges";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";
import { pumpCount, pumpNumbers, pumpsWithReport, reportFormatOf, reportForPump, reportPumpNo } from "@/lib/pumpProgress";
import { CFT_CATEGORY, ecQuotationLabel } from "@/types/testing";
import type { DedupCheckResult, PumpTestReport, TestRequisition } from "@/types/testing";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";

/** Short "did this report meet its rated targets" label for a list row --
 * empty string when there's nothing to flag (still valid either way, this
 * is informational only). */
const reportUnmetTitle = (r: PumpTestReport): string => {
  const labels = unmetRequirementLabels(computeRequirementStatus(r, r.points));
  return labels.length ? `Outside rated ${labels.join(", ")}` : "";
};

/** One block of the page: a card with an icon, a title and an optional count, over its body. */
const Section = ({
  icon: Icon,
  title,
  count,
  description,
  tint = "var(--accent)",
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  count?: number;
  description?: ReactNode;
  tint?: string;
  children?: ReactNode;
}) => (
  <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
    <div className="flex items-start gap-3 px-5 py-4">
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
    {children && <div className="border-t border-border">{children}</div>}
  </Card>
);

/** A label over its value in the details grid. */
const Detail = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <div className={cn("min-w-0", className)}>
    <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
    <dd className="m-0 mt-1 text-sm font-medium break-words text-text-h">{children}</dd>
  </div>
);

/** The action strip at the bottom of a section (Start Testing, Retest Needed, Fill report …). */
const ActionBar = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2 border-t border-border bg-secondary/40 px-5 py-3.5">{children}</div>
);

const DetailSkeleton = () => (
  <div className="tw-reset flex w-full flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-5 w-24 rounded-full" />
    </div>
    <Skeleton className="h-56 rounded-xl" />
    <Skeleton className="h-72 rounded-xl" />
  </div>
);

const RequisitionDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user: currentUser, isView360 } = useAuth();
  // Start Testing, Retest, fill a report: not source, and not 360° View (view only).
  const canProcessTesting = currentUser?.role !== "source" && !isView360;

  const [requisition, setRequisition] = useState<TestRequisition | null>(null);
  const [dedup, setDedup] = useState<DedupCheckResult | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const load = async () => {
    if (!id) return;
    setIsLoading(true);
    setError("");
    try {
      const req = await getRequisition(id);
      setRequisition(req);
      const dedupResult = await dedupCheck(req.model);
      dedupResult.priorReports = dedupResult.priorReports.filter((r) => r.requisition_id !== id);
      setDedup(dedupResult);
    } catch {
      setError("Could not load requisition.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const markRetest = async (retestNeeded: boolean) => {
    if (!id) return;
    setIsSaving(true);
    try {
      const updated = await updateRequisition(id, {
        retest_needed: retestNeeded,
        status: retestNeeded ? "Retest Needed" : "In Testing",
      });
      setRequisition(updated);
    } catch {
      setError("Could not update requisition.");
    } finally {
      setIsSaving(false);
    }
  };

  const startTesting = async () => {
    if (!id) return;
    setIsSaving(true);
    try {
      const updated = await updateRequisition(id, { status: "In Testing" });
      setRequisition(updated);
    } catch {
      setError("Could not update requisition.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <DetailSkeleton />;
  if (error)
    return (
      <div className="tw-reset flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        {error}
      </div>
    );
  if (!requisition)
    return (
      <Card className="tw-reset items-center gap-2 border-dashed px-6 py-14 text-center shadow-none">
        <p className="m-0 text-sm font-medium text-text-h">Requisition not found.</p>
      </Card>
    );

  const hasPriorReports = (dedup?.priorReports.length ?? 0) > 0;
  const submittedReport = requisition.reports?.[0];
  // Test Qty pumps, each with its own report per format (the report form's Pump 1/2/3 tabs).
  const reports = [...(requisition.reports ?? [])].sort(
    (a, b) => reportPumpNo(a) - reportPumpNo(b) || reportFormatOf(a).localeCompare(reportFormatOf(b))
  );
  const pumps = pumpCount(requisition.test_qty);
  const multiPump = pumps > 1;
  const pumpsDone = pumpsWithReport(reports);
  // Once closed, a pump with one format but not the other is still missing that one.
  // (No report at all reads as pump 1 missing both, as it did before pumps.)
  const pumpsReported = pumpsDone.size ? [...pumpsDone].sort((a, b) => a - b) : [1];
  const pumpsDoneCount = pumpNumbers(pumps).filter((n) => pumpsDone.has(n)).length;
  const missingObservation = pumpsReported.filter((n) => !reportForPump(reports, n, "observation"));
  const missingChart = pumpsReported.filter((n) => !reportForPump(reports, n, "viscosity-chart"));
  const reportCards = (
    <>
      {reports.length > 0 && (
        <div className="grid gap-3 p-5 lg:grid-cols-2">
          {reports.map((r) => {
            const unmetTitle = reportUnmetTitle(r);
            const isChart = (r.report_format ?? "observation") === "viscosity-chart";
            return (
              <div
                key={r.id}
                className={cn("rounded-lg border border-border bg-card", unmetTitle && "border-neg/40 bg-neg-soft/30")}
                title={unmetTitle || undefined}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", isChart ? "bg-info-soft text-info" : "bg-accent-soft text-accent")}
                      aria-hidden="true"
                    >
                      <FileStack className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <Link href={`/reports/${r.report_no ?? r.id}`} className="text-sm font-semibold text-text-h hover:text-accent hover:underline">
                        {multiPump && `Pump ${reportPumpNo(r)} · `}
                        {isChart ? "Viscosity Correction Chart" : "Observation Sheet"}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">{r.report_no ?? "-"}</div>
                    </div>
                  </div>
                  <ReportLink id={r.report_no ?? r.id} unmetTitle={unmetTitle || undefined} />
                </div>
                <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3.5">
                  <Detail label="Gearbox No.">{r.gearbox_no ?? "-"}</Detail>
                  <Detail label="Motor">{motorWithKw(r.motor)}</Detail>
                  <Detail label="Rated Head">{formatNumber(r.rated_head)}</Detail>
                  <Detail label="Rated RPM">{formatNumber(r.rated_rpm)}</Detail>
                  <Detail label="Test Points">{r.points.length}</Detail>
                  {unmetTitle && (
                    <Detail label="Requirement">
                      <span className="inline-flex items-center gap-1 text-neg-strong">
                        <TriangleAlert className="size-3.5" aria-hidden="true" />
                        {unmetTitle}
                      </span>
                    </Detail>
                  )}
                </dl>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
  const pumpList = (ns: number[]) => (ns.length === 1 ? `Pump ${ns[0]}` : `Pumps ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);
  const canEditRequisition = currentUser?.role === "source" && requisition.created_by === currentUser.id;
  const headConvertedKgcm2 = headToKgcm2(requisition.head_kgcm2, requisition.head_unit, requisition.specific_gravity);
  const target = targetDateFor(requisition);
  const reqPath = requisition.requisition_no ?? requisition.id;

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Requisition"
        eyebrowIcon={ClipboardList}
        title={requisition.model}
        subtitle={
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <StatusBadge status={requisition.status} />
            {requisition.requisition_no && <span className="font-mono text-xs text-muted-foreground">{requisition.requisition_no}</span>}
            {requisition.status === "Closed" && submittedReport && <ReportLink id={submittedReport.report_no ?? submittedReport.id} label="View Report" />}
          </span>
        }
        actions={
          <>
            {canEditRequisition && (
              <Button asChild variant="outline" className="bg-card">
                <Link href={`/requisitions/${reqPath}/edit`}>
                  <Pencil />
                  Edit
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="bg-card">
              <Link href="/requisitions">
                <ArrowLeft />
                Back to all requisitions
              </Link>
            </Button>
          </>
        }
      />

      <Section icon={ClipboardList} title="Requisition Details">
        <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-5 px-5 py-5 md:grid-cols-3 xl:grid-cols-5">
          <Detail label="Stator Model">{requisition.model}</Detail>
          <Detail label="Model No.">{requisition.model_no ?? "-"}</Detail>
          <Detail label="Category">{requisition.category ?? "-"}</Detail>
          <Detail label="Reason for Testing" className="col-span-2">
            {requisition.testing_reason ?? "-"}
          </Detail>
          <Detail label={ecQuotationLabel(requisition.category)}>
            <span className="font-mono text-[13px]">{requisition.ec_quotation_no ?? "-"}</span>
          </Detail>
          <Detail label="Offer Date">{formatDate(requisition.offer_date)}</Detail>
          <Detail label="Responsible Person">{requisition.responsible_person ?? "-"}</Detail>
          <Detail label="Source Team">{requisition.source_team ?? "-"}</Detail>
          <Detail label="Date of Requisition">{formatDate(requisition.date_of_requisition)}</Detail>
          <Detail label="Target Date">
            {target ? (
              <>
                {formatDate(target.date)}
                {target.isAuto && <span className="ml-1 text-xs font-normal text-text-faint">(auto)</span>}
              </>
            ) : (
              "-"
            )}
          </Detail>
          <Detail label="Test Qty">{requisition.test_qty ?? "-"}</Detail>
          <Detail label="Specific Gravity">{formatNumber(requisition.specific_gravity)}</Detail>
          {/* Shown in the unit it was entered in, with the other unit alongside. */}
          <Detail label="Power">{powerLabel(requisition)}</Detail>
          <Detail label="Head">
            {formatNumber(requisition.head_kgcm2)} {requisition.head_unit ?? ""}
            {headConvertedKgcm2 !== null && <span className="ml-1 text-xs font-normal text-muted-foreground">(= {formatNumber(headConvertedKgcm2)} KG/CM2)</span>}
          </Detail>
          <Detail label="RPM">{formatNumber(requisition.rpm)}</Detail>
          <Detail label="Motor RPM">{formatNumber(requisition.motor_rpm)}</Detail>
          <Detail label="Submitted By">{requisition.submitted_by ?? "-"}</Detail>
          {requisition.category === CFT_CATEGORY && (
            <>
              <Detail label="Media Type">{requisition.media_type ?? "-"}</Detail>
              <Detail label="Open Remarks">{requisition.general_remarks ?? "-"}</Detail>
            </>
          )}
        </dl>
      </Section>

      {(requisition.attachments?.length ?? 0) > 0 && (
        <Section icon={Paperclip} title="Attachments" count={requisition.attachments!.length} tint="var(--info)">
          <ul className="m-0 flex list-none flex-col p-0">
            {requisition.attachments!.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-5 py-3 first:border-t-0">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <button
                  type="button"
                  className="cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-accent hover:underline"
                  onClick={() => openAttachment(requisition.id, a.id)}
                >
                  {a.file_name}
                </button>
                <span className="text-xs text-muted-foreground">
                  {formatFileSize(a.file_size)}
                  {a.uploaded_by_name && ` · ${a.uploaded_by_name}`}
                  {` · ${formatDate(a.created_at)}`}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        icon={History}
        title={<>Prior Test Reports for &quot;{requisition.model}&quot;</>}
        count={hasPriorReports ? dedup!.priorReports.length : undefined}
        tint={hasPriorReports ? "var(--warn)" : "var(--pos)"}
        description={
          hasPriorReports
            ? "This model has been tested before. Confirm with the source team (verbally) whether a retest is actually needed, then record the decision below."
            : undefined
        }
      >
        {!hasPriorReports ? (
          <p className="m-0 flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground">
            <CircleCheck className="size-4 shrink-0 text-pos" aria-hidden="true" />
            No prior test report found for this model. Proceed with testing.
          </p>
        ) : (
          <Table className="min-w-[860px] text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(TH, "pl-5")}>Report Date</TableHead>
                <TableHead className={TH}>Gearbox No.</TableHead>
                <TableHead className={TH}>Motor</TableHead>
                <TableHead className={TH}>Installed Power</TableHead>
                <TableHead className={cn(TH, "text-right")}>Rated Head</TableHead>
                <TableHead className={cn(TH, "text-right")}>Rated Capacity</TableHead>
                <TableHead className={cn(TH, "text-right")}>Rated RPM</TableHead>
                <TableHead className={cn(TH, "text-right")}>Test Points</TableHead>
                <TableHead className={cn(TH, "pr-5 text-right")}>
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dedup!.priorReports.map((r) => {
                const unmetTitle = reportUnmetTitle(r);
                return (
                  <TableRow key={r.id} className={cn(unmetTitle && "bg-neg-soft/40 hover:bg-neg-soft/70")} title={unmetTitle || undefined}>
                    <TableCell className="py-2.5 pr-3 pl-5 tabular-nums">
                      <span className={cn("inline-flex items-center gap-1.5", unmetTitle && "font-semibold text-neg-strong")}>
                        {formatDate(r.test_date ?? r.created_at)}
                        {unmetTitle && <TriangleAlert className="size-3.5" aria-label={unmetTitle} />}
                      </span>
                    </TableCell>
                    <TableCell className="px-3">{r.gearbox_no ?? <span className="text-text-faint">—</span>}</TableCell>
                    <TableCell className="px-3">{r.motor ?? <span className="text-text-faint">—</span>}</TableCell>
                    <TableCell className="px-3 tabular-nums">{installedPowerLabel(r.motor)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums">{formatNumber(r.rated_head)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums">{formatNumber(r.rated_capacity)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums">{formatNumber(r.rated_rpm)}</TableCell>
                    <TableCell className="px-3 text-right tabular-nums">{r.points.length}</TableCell>
                    <TableCell className="py-2.5 pr-5 pl-3 text-right">
                      <ReportLink id={r.report_no ?? r.id} unmetTitle={unmetTitle || undefined} label="View Report" />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {requisition.status === "Pending" && canProcessTesting && (
          <ActionBar>
            {hasPriorReports ? (
              <>
                <span className="mr-1 text-xs font-medium text-muted-foreground">Retest needed?</span>
                <Button type="button" disabled={isSaving} onClick={() => markRetest(true)}>
                  <RotateCcw />
                  Retest Needed: Yes
                </Button>
                <Button type="button" variant="outline" className="bg-card" disabled={isSaving} onClick={() => markRetest(false)}>
                  <X />
                  Retest Needed: No
                </Button>
              </>
            ) : (
              <Button type="button" disabled={isSaving} onClick={startTesting}>
                <Play />
                Start Testing
              </Button>
            )}
          </ActionBar>
        )}
      </Section>

      {(requisition.status === "In Testing" || requisition.status === "Retest Needed") && canProcessTesting && (
        <Section
          icon={FilePlus2}
          title="Test Report"
          description={
            multiPump
              ? `This requisition tests ${pumps} pumps. Fill a report for each pump — it closes once every pump has one.`
              : "Once physical testing is complete, submit the test report below. This will close the requisition."
          }
        >
          {multiPump && (
            <div className="flex flex-wrap items-center gap-2 px-5 py-3.5">
              {pumpNumbers(pumps).map((n) => {
                const done = pumpsDone.has(n);
                const Icon = done ? CircleCheck : CircleDashed;
                return (
                  <span
                    key={n}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
                      done ? "border-pos/30 bg-pos-soft text-pos-strong" : "border-border bg-secondary/50 text-muted-foreground"
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                    Pump {n}
                    <span className="sr-only">{done ? "(submitted)" : "(to fill)"}</span>
                  </span>
                );
              })}
              <span className="ml-auto text-xs font-medium text-muted-foreground tabular-nums">
                {pumpsDoneCount} of {pumps} submitted
              </span>
            </div>
          )}
          {reports.length > 0 && <div className={cn(multiPump && "border-t border-border")}>{reportCards}</div>}
          <ActionBar>
            <Button type="button" onClick={() => router.push(`/requisitions/${reqPath}/report`)}>
              <FilePlus2 />
              {multiPump && pumpsDoneCount > 0 ? "Continue Test Report" : "Fill Test Report"}
            </Button>
          </ActionBar>
        </Section>
      )}

      {requisition.status === "Closed" && (
        <Section
          icon={FileCheck2}
          title="Test Report"
          count={requisition.reports?.length}
          tint="var(--pos)"
          description={
            <>
              This requisition is closed.
              {submittedReport && (
                <>
                  {" "}
                  <Link href={`/reports/${submittedReport.report_no ?? submittedReport.id}`} className="font-semibold text-accent hover:underline">
                    View the full report →
                  </Link>
                </>
              )}
            </>
          }
        >
          {(missingObservation.length > 0 || missingChart.length > 0) && canProcessTesting && (
            <div className="flex flex-col gap-3 border-b border-border bg-warn-soft/50 px-5 py-3.5">
              <p className="m-0 flex items-start gap-2 text-sm text-text-h">
                <Info className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
                {multiPump ? (
                  <span>
                    {missingObservation.length > 0 && (
                      <>
                        {pumpList(missingObservation)} {missingObservation.length === 1 ? "is" : "are"} still missing the <strong>Observation Sheet</strong>.{" "}
                      </>
                    )}
                    {missingChart.length > 0 && (
                      <>
                        {pumpList(missingChart)} {missingChart.length === 1 ? "is" : "are"} still missing the <strong>Viscosity Correction Chart</strong>.{" "}
                      </>
                    )}
                    Submit them below so both reports exist for every pump.
                  </span>
                ) : (
                  <span>
                    This pump is still missing its <strong>{missingObservation.length > 0 ? "Observation Sheet" : "Viscosity Correction Chart"}</strong> — submit it below so both
                    reports exist for this pump.
                  </span>
                )}
              </p>
              <div className="flex flex-wrap gap-2 pl-6">
                {missingObservation.length > 0 && (
                  <Button type="button" size="sm" onClick={() => router.push(`/requisitions/${reqPath}/report/observation?pump=${missingObservation[0]}`)}>
                    <FilePlus2 />
                    Fill Observation Sheet
                  </Button>
                )}
                {missingChart.length > 0 && (
                  <Button type="button" size="sm" onClick={() => router.push(`/requisitions/${reqPath}/report/viscosity-chart?pump=${missingChart[0]}`)}>
                    <FilePlus2 />
                    Fill Viscosity Correction Chart
                  </Button>
                )}
              </div>
            </div>
          )}

          {reportCards}
        </Section>
      )}
    </div>
  );
};

export default RequisitionDetailPage;
