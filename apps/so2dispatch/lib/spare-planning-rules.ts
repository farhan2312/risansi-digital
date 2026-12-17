// Planning's time rules for a Spare SO (review with Ma'am, Nov 2026):
//  - a readiness (In plan) date is given within 24 hours of the SO reaching
//    PPC (SO Sent to PPC Date) — still Date awaited after that, the SO is
//    highlighted;
//  - the readiness date falls within 5 days of the SO Sent to PPC Date — past
//    that, it is highlighted and Planning says why (READINESS_DELAY_REASONS).
// Both count working days (Monday to Saturday; a Sunday is not counted,
// lib/workdays): "within 24 hours" is that day or the next working day;
// "within 5 days" is up to 5 working days after it. No PPC date yet: no rule
// (the SO has not reached Planning).
// Plain module: the browser and the server share it.

import { workdaysBetween, workdaysBetweenSql } from "@/lib/workdays";

/** Working days after the SO Sent to PPC Date a Spare's readiness date may fall. */
export const SPARE_READINESS_DAYS = 5;
/** Working days after the SO Sent to PPC Date a Spare may stay Date awaited (24 hours: the next working day). */
export const SPARE_DATE_AWAITED_DAYS = 1;

/** Why a Spare's readiness date is past 5 days. */
export const READINESS_DELAY_REASONS = ["BOI item", "Dispatch with pump", "Non Standard", "Other"] as const;

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Whole days from a to b (b − a), or null when either is missing. */
export function daysBetween(a: unknown, b: unknown): number | null {
  const x = day(a);
  const y = day(b);
  if (!ISO.test(x) || !ISO.test(y)) return null;
  return Math.round((Date.parse(`${y}T00:00:00Z`) - Date.parse(`${x}T00:00:00Z`)) / 86_400_000);
}

/** Today in India, YYYY-MM-DD. */
export function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** How many working days past the 5 a readiness date is (0 when within, or no date). */
export function readinessDaysOver(ppcDate: unknown, readinessDate: unknown): number {
  const d = workdaysBetween(ppcDate, readinessDate);
  return d == null ? 0 : Math.max(0, d - SPARE_READINESS_DAYS);
}

/** Still Date awaited past the 24 hours after the SO Sent to PPC Date: how many working days late (0 when not). */
export function dateAwaitedDaysLate(ppcDate: unknown, status: unknown, today = todayIst()): number {
  if (String(status ?? "").trim() !== "Date awaited") return 0;
  const d = workdaysBetween(ppcDate, today);
  return d == null ? 0 : Math.max(0, d - SPARE_DATE_AWAITED_DAYS);
}

/** The 24-hour rule in SQL: a Spare EC (pl: its order_planning, may be absent; o: its order) still Date awaited past it. */
export function dateAwaitedLateSql(pl: string, o: string): string {
  return `(COALESCE(NULLIF(btrim(${pl}.actual_spare_status), ''), 'Date awaited') = 'Date awaited'
           AND ${o}.so_handover_date IS NOT NULL
           AND ${workdaysBetweenSql(`${o}.so_handover_date`, "(now() AT TIME ZONE 'Asia/Kolkata')::date")} > ${SPARE_DATE_AWAITED_DAYS})`;
}

/** The reason as it reads: Other's own words, else the choice. */
export function readinessDelayLabel(reason: unknown, other: unknown): string {
  const r = String(reason ?? "").trim();
  if (r === "Other") return String(other ?? "").trim() || "Other";
  return r;
}

/**
 * The 5-day rule holds while a Spare is still to be made ready: once Fully
 * ready there is no date left to plan (an older SO's date is not questioned),
 * though a reason given stays shown.
 */
export function readinessRuleApplies(status: unknown): boolean {
  return String(status ?? "").trim() !== "Fully ready";
}

/** The same rule in SQL: a Spare EC (pl: its order_planning, o: its order) not Fully ready, its date past 5 working days. */
export function readinessOverSql(pl: string, o: string): string {
  return `(COALESCE(${pl}.actual_spare_status, '') <> 'Fully ready'
           AND ${pl}.planning_readiness_date IS NOT NULL AND ${o}.so_handover_date IS NOT NULL
           AND ${workdaysBetweenSql(`${o}.so_handover_date`, `${pl}.planning_readiness_date`)} > ${SPARE_READINESS_DAYS})`;
}
