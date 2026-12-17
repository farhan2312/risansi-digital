// Planning's time rules for a Pump SO (review with Ma'am, Nov 2026), as a
// Spare's (lib/spare-planning-rules), counted from the SO Sent to PPC Date:
//  - a readiness (In plan) date is given within 3 days — still Date awaited
//    after that, the SO is highlighted (no reason asked, as a Spare's 24 hours);
//  - the readiness date falls within 3 weeks for a Standard EC, 6 weeks for a
//    Non Standard one (Drawing's STD / Non STD; not set yet counts as
//    Standard) — past that, it is highlighted and Planning says why
//    (PUMP_READINESS_DELAY_REASONS). Quantity does not change the limit.
// All in working days (Monday to Saturday; a Sunday is not counted,
// lib/workdays): 3 working days; 21 and 42 working days for the 3 and 6 weeks.
// No PPC date yet: no rule. Plain module: the browser and the server share it.

import { todayIst } from "@/lib/spare-planning-rules";
import { workdaysBetween, workdaysBetweenSql } from "@/lib/workdays";

/** Working days after the SO Sent to PPC Date a Pump may stay Date awaited. */
export const PUMP_DATE_AWAITED_DAYS = 3;
/** Working days after the SO Sent to PPC Date a pump EC's readiness date may fall: Standard, Non Standard. */
export const PUMP_READINESS_DAYS_STD = 21;
export const PUMP_READINESS_DAYS_NON_STD = 42;

/** Why a pump's readiness date is past its limit. */
export const PUMP_READINESS_DELAY_REASONS = ["BOI", "Part drawing", "RM issue", "Other"] as const;

/** Non Standard: Drawing's part_drawing Yes (lib/part-drawings' gadStandardOf). Not set counts as Standard. */
export const isNonStandard = (partDrawing: unknown) => String(partDrawing ?? "").trim().toLowerCase() === "yes";

/** An EC's limit in days: 3 weeks, or 6 for a Non Standard one. */
export function pumpReadinessLimitDays(partDrawing: unknown): number {
  return isNonStandard(partDrawing) ? PUMP_READINESS_DAYS_NON_STD : PUMP_READINESS_DAYS_STD;
}

/** How many working days past its limit a pump EC's readiness date is (0 when within, or no date). */
export function pumpReadinessDaysOver(ppcDate: unknown, readinessDate: unknown, partDrawing: unknown): number {
  const d = workdaysBetween(ppcDate, readinessDate);
  return d == null ? 0 : Math.max(0, d - pumpReadinessLimitDays(partDrawing));
}

/** Still Date awaited past the 3 working days after the SO Sent to PPC Date: how many working days late (0 when not). */
export function pumpDateAwaitedDaysLate(ppcDate: unknown, status: unknown, today = todayIst()): number {
  if ((String(status ?? "").trim() || "Date awaited") !== "Date awaited") return 0;
  const d = workdaysBetween(ppcDate, today);
  return d == null ? 0 : Math.max(0, d - PUMP_DATE_AWAITED_DAYS);
}

/** The 3-day rule in SQL: a pump EC (pl: its order_planning, may be absent; o: its order) still Date awaited past it. */
export function pumpAwaitedLateSql(pl: string, o: string): string {
  return `(COALESCE(NULLIF(btrim(${pl}.actual_spare_status), ''), 'Date awaited') = 'Date awaited'
           AND ${o}.so_handover_date IS NOT NULL
           AND ${workdaysBetweenSql(`${o}.so_handover_date`, "(now() AT TIME ZONE 'Asia/Kolkata')::date")} > ${PUMP_DATE_AWAITED_DAYS})`;
}

/** The limit in SQL: a pump EC (pl, o) not Fully ready, its readiness date past 3 weeks (6 Non Standard). */
export function pumpReadinessOverSql(pl: string, o: string): string {
  return `(COALESCE(${pl}.actual_spare_status, '') <> 'Fully ready'
           AND ${pl}.planning_readiness_date IS NOT NULL AND ${o}.so_handover_date IS NOT NULL
           AND ${workdaysBetweenSql(`${o}.so_handover_date`, `${pl}.planning_readiness_date`)}
                 > (CASE WHEN lower(btrim(COALESCE(${pl}.part_drawing, ''))) = 'yes' THEN ${PUMP_READINESS_DAYS_NON_STD} ELSE ${PUMP_READINESS_DAYS_STD} END))`;
}
