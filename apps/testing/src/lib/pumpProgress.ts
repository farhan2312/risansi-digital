/**
 * Per-pump report progress for a requisition.
 *
 * A requisition's Test Qty is how many pumps it tests. Each pump gets its own
 * report per format (Observation Sheet / Viscosity Correction Chart), filled
 * from the Pump 1 / Pump 2 / ... tabs on the report form, and the requisition
 * closes once every pump has at least one report. A report's pump_no says
 * which pump it is for; reports from before pump_no existed (and any with no
 * requisition) read as pump 1.
 *
 * Shared by the report POST route (the close rule) and the pages (tabs and
 * progress), so both agree on what "done" means. Plain data in, no imports
 * from the server or React.
 */

export type PumpReportRef = {
  pump_no?: number | null;
  report_format?: string | null;
};

/** Pumps a requisition tests: its Test Qty, never fewer than 1. */
export const pumpCount = (testQty: number | string | null | undefined): number => {
  const n = Math.floor(Number(testQty));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};

/** A Test Qty a requisition may be saved with: a whole number, 1 or more. Required on every new
 * requisition, and an edit may change it but never clear it. */
export const isValidTestQty = (value: unknown): boolean => {
  if (value === null || value === undefined || value === "") return false;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1;
};

export const TEST_QTY_REQUIRED_MESSAGE = "Test Qty is required: how many pumps to test (a whole number, 1 or more).";

/** 1..count. */
export const pumpNumbers = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

/** A report's pump, with the pre-pump_no default. */
export const reportPumpNo = (report: PumpReportRef): number => report.pump_no ?? 1;

/** A report's format, with the pre-format default (the Observation Sheet). */
export const reportFormatOf = (report: PumpReportRef): string => report.report_format ?? "observation";

/** Pumps that have a report -- in `format` when given, in any format otherwise. */
export const pumpsWithReport = (reports: PumpReportRef[], format?: string): Set<number> =>
  new Set(reports.filter((r) => !format || reportFormatOf(r) === format).map(reportPumpNo));

/** Pumps 1..count still without a report (in `format` when given). */
export const missingPumps = (count: number, reports: PumpReportRef[], format?: string): number[] => {
  const done = pumpsWithReport(reports, format);
  return pumpNumbers(count).filter((n) => !done.has(n));
};

/** sessionStorage scope for a pump's in-progress report draft. Pump 1 keeps
 * the plain requisition scope so drafts started before pumps existed carry on;
 * the draft is shared by both formats of the same pump, as it always was. */
export const pumpDraftScope = (requisitionId: string, pumpNo: number | undefined): string =>
  !pumpNo || pumpNo === 1 ? requisitionId : `${requisitionId}:pump-${pumpNo}`;

/** The report for one pump in one format, if submitted. */
export const reportForPump = <T extends PumpReportRef>(reports: T[], pumpNo: number, format: string): T | undefined =>
  reports.find((r) => reportPumpNo(r) === pumpNo && reportFormatOf(r) === format);
