"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import ReportFormatChoice from "@/components/test-report/ReportFormatChoice";
import { getRequisition } from "@/services/testingService";
import { pumpCount, pumpNumbers, pumpsWithReport } from "@/lib/pumpProgress";
import type { TestRequisition } from "@/types/testing";

const ReportFormatChoicePage = () => {
  const { id } = useParams<{ id: string }>();
  const [requisition, setRequisition] = useState<TestRequisition | null>(null);

  useEffect(() => {
    if (!id) return;
    getRequisition(id).then(setRequisition).catch(() => {});
  }, [id]);

  const pumps = pumpCount(requisition?.test_qty);
  const subheading =
    pumps > 1
      ? `Choose which physical form this test was recorded on. This testing summary tests ${pumps} pumps — the form has a tab for each, and the summary closes once every pump has a report.`
      : "Choose which physical form this test was recorded on. Submitting either will close this requisition.";
  // "2 of 3 pumps submitted" per format, only when there are several pumps.
  const progress = (format: string) => {
    if (pumps <= 1) return undefined;
    const done = pumpsWithReport(requisition?.reports ?? [], format);
    return `${pumpNumbers(pumps).filter((n) => done.has(n)).length} of ${pumps} pumps submitted`;
  };

  return (
    <ReportFormatChoice
      heading={requisition?.model ?? "…"}
      subheading={subheading}
      observationHref={`/requisitions/${id}/report/observation`}
      viscosityChartHref={`/requisitions/${id}/report/viscosity-chart`}
      backHref={`/requisitions/${id}`}
      backLabel="Back to testing summary"
      observationProgress={progress("observation")}
      viscosityChartProgress={progress("viscosity-chart")}
    />
  );
};

export default ReportFormatChoicePage;
