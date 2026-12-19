"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, CircleCheck, FileText } from "lucide-react";
import TestReportForm from "@/components/test-report/TestReportForm";
import ViscosityChartForm from "@/components/test-report/ViscosityChartForm";
import PumpTabs from "@/components/test-report/PumpTabs";
import { getRequisition } from "@/services/testingService";
import { SkeletonPage } from "@/components/ui/Skeleton";
import { ReportFormShell } from "@/components/test-report/ReportFormParts";
import { Button } from "@/components/shadcn/button";
import { missingPumps, pumpCount, pumpsWithReport, reportForPump } from "@/lib/pumpProgress";
import type { PumpTestReport, ReportFormat, TestRequisition } from "@/types/testing";

const FORMAT_LABEL: Record<ReportFormat, string> = {
  observation: "Observation Sheet",
  "viscosity-chart": "Viscosity Correction Chart",
};

/** The pump to open: ?pump=N when it is one of this requisition's pumps,
 * otherwise the first pump still without a report in this format. */
const initialPump = (count: number, reports: PumpTestReport[], format: ReportFormat): number => {
  const asked = Number(new URLSearchParams(window.location.search).get("pump"));
  if (Number.isInteger(asked) && asked >= 1 && asked <= count) return asked;
  return missingPumps(count, reports, format)[0] ?? 1;
};

/**
 * Fill a requisition's test report in one format. A requisition testing
 * several pumps (Test Qty > 1) shows a Pump 1 / Pump 2 / ... tab per pump --
 * each tab is its own report -- and the requisition closes once every pump
 * has one. With Test Qty 1 there are no tabs and it behaves as it always did.
 */
const RequisitionReportPage = ({ format }: { format: ReportFormat }) => {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [requisition, setRequisition] = useState<TestRequisition | null>(null);
  const [error, setError] = useState("");
  const [activePump, setActivePump] = useState(1);
  const [notice, setNotice] = useState("");

  const load = useCallback(() => getRequisition(id), [id]);

  useEffect(() => {
    if (!id) return;
    load()
      .then((r) => {
        setRequisition(r);
        setActivePump(initialPump(pumpCount(r.test_qty), r.reports ?? [], format));
      })
      .catch(() => setError("Could not load testing summary."));
  }, [id, load, format]);

  if (error) return <div className="form-error-banner">{error}</div>;
  if (!requisition) return <SkeletonPage />;

  const reqLabel = requisition.requisition_no ?? requisition.id.slice(0, 8);
  const formatLabel = FORMAT_LABEL[format];
  const count = pumpCount(requisition.test_qty);
  const reports = requisition.reports ?? [];
  const multi = count > 1;
  const doneInFormat = pumpsWithReport(reports, format);
  const submittedHere = reportForPump(reports, activePump, format);

  // Whether submitting this pump's report closes the requisition: it is still
  // open and every other pump already has a report in some format.
  const isClosed = requisition.status === "Closed";
  const otherPumpsMissing = missingPumps(count, reports).filter((n) => n !== activePump);
  const willClose = !isClosed && otherPumpsMissing.length === 0;

  // The format is the header's eyebrow; the title is the pump being tested.
  const heading = multi ? `${requisition.model} · Pump ${activePump} of ${count}` : requisition.model;
  const subheading = isClosed
    ? `Testing summary ${reqLabel} is closed — this adds ${multi ? `Pump ${activePump}'s` : "its"} ${formatLabel}.`
    : willClose
      ? `Submitting this report will close testing summary ${reqLabel}.`
      : `Testing summary ${reqLabel} tests ${count} pumps. It closes once every pump has a report — ${otherPumpsMissing.length} other pump${otherPumpsMissing.length === 1 ? "" : "s"} still to go.`;
  const submitLabel = willClose ? "Submit Report & Close Requisition" : multi ? `Submit Pump ${activePump} Report` : "Submit Report";

  const selectPump = (n: number) => {
    setActivePump(n);
    setNotice("");
    window.scrollTo({ top: 0 });
  };

  const onSubmitted = async (report: PumpTestReport) => {
    if (!multi) {
      router.push(`/requisitions/${id}`);
      return;
    }
    try {
      const fresh = await load();
      const stillToFill = missingPumps(count, fresh.reports ?? [], format);
      if (stillToFill.length === 0) {
        router.push(`/requisitions/${id}`);
        return;
      }
      setRequisition(fresh);
      const next = stillToFill.find((n) => n > activePump) ?? stillToFill[0];
      setActivePump(next);
      setNotice(`Pump ${activePump}'s ${formatLabel}${report.report_no ? ` (${report.report_no})` : ""} is submitted. Now filling Pump ${next}.`);
      window.scrollTo({ top: 0 });
    } catch {
      router.push(`/requisitions/${id}`);
    }
  };

  const tabs = multi ? (
    <>
      {notice && (
        <div className="tw-reset flex items-center gap-2 rounded-lg border border-pos/30 bg-pos-soft px-4 py-3 text-sm font-medium text-pos-strong" role="status">
          <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
          {notice}
        </div>
      )}
      <PumpTabs count={count} active={activePump} done={doneInFormat} onSelect={selectPump} />
    </>
  ) : null;

  const formProps = {
    lockedModel: requisition.model,
    requisitionId: id,
    pumpNo: activePump,
    beforeForm: tabs,
    heading,
    subheading,
    submitLabel,
    onSubmitted,
    onCancel: () => router.push(`/requisitions/${id}`),
  };

  // This pump's report in this format is already in: say so instead of
  // offering a second copy (the server refuses one anyway).
  if (submittedHere) {
    const nextMissing = missingPumps(count, reports, format).find((n) => n !== activePump);
    return (
      <ReportFormShell eyebrow={formatLabel} heading={heading} subheading={`Testing summary ${reqLabel}`} beforeForm={tabs}>
        <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card px-5 py-5">
          <p className="m-0 flex items-center gap-2 text-sm font-semibold text-text-h">
            <CircleCheck className="size-4 text-pos" aria-hidden="true" />
            {multi ? `Pump ${activePump}'s` : "The"} {formatLabel} is already submitted
            {submittedHere.report_no ? ` (${submittedHere.report_no})` : ""}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="bg-card">
              <Link href={`/reports/${submittedHere.report_no ?? submittedHere.id}`}>
                <FileText />
                View report
              </Link>
            </Button>
            {nextMissing !== undefined && (
              <Button type="button" onClick={() => selectPump(nextMissing)}>
                Fill Pump {nextMissing}
                <ArrowRight />
              </Button>
            )}
            <Button asChild variant="outline" className="bg-card">
              <Link href={`/requisitions/${id}`}>Back to testing summary</Link>
            </Button>
          </div>
        </div>
      </ReportFormShell>
    );
  }

  // Keyed by pump so each tab mounts its own form, defaults and draft.
  return format === "viscosity-chart" ? (
    <ViscosityChartForm key={activePump} {...formProps} />
  ) : (
    <TestReportForm key={activePump} {...formProps} />
  );
};

export default RequisitionReportPage;
