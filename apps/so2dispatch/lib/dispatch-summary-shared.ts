// The month-wise Pump & Spare dispatch summary (the Dispatch Plan's Dispatch
// summary pop-up and its PDF): what went out each month — a dispatch is one
// invoice or challan with its Dispatch Date — split by the SO's order type.
// Plain module: the pop-up, the route and the PDF read the same shapes.

export type DispatchKind = "pump" | "spare";
export const DISPATCH_KINDS: DispatchKind[] = ["pump", "spare"];
export const KIND_LABEL: Record<DispatchKind, string> = { pump: "Pump", spare: "Spare" };

/** One kind's dispatches in a month (or over the whole period). */
export type KindFigures = {
  /** Invoices and challans with a Dispatch Date in the month. */
  dispatches: number;
  /** Distinct SOs they went out on. */
  sos: number;
  /** Quantity dispatched: pumps on a Pump SO; items on a Spare SO. */
  qty: number;
  /** Invoice value (as entered on the invoice), in rupees. */
  value: number;
  /** Challans among the dispatches, and their declared value (not in `value`). */
  challans: number;
  challanValue: number;
  /** SOs whose last dispatch in the month made them Fully dispatched. */
  fullyDispatched: number;
  /** Dispatches on or before the SO's Dispatch Target, of those with one. */
  onTime: number;
  withTarget: number;
  /** Average days from the SO Date to the Dispatch Date. */
  avgDays: number | null;
};

export type MonthRow = { month: string } & Record<DispatchKind, KindFigures>;

export type RankRow = { label: string; value: number; sos: number; qty: number };

export type DispatchSummary = {
  generatedAt: string;
  /**
   * With rupee values and client names (the Dashboard's), or quantities only
   * (the Dispatch Plan's): values zeroed, no clients, zones by quantity.
   */
  valued: boolean;
  /** YYYY-MM, first and last month of the period. */
  from: string;
  to: string;
  months: MonthRow[];
  totals: Record<DispatchKind, KindFigures>;
  /** Clients and zones by invoice value, per kind. */
  clients: Record<DispatchKind, RankRow[]>;
  zones: Record<DispatchKind, RankRow[]>;
};

/** The summary as the Dispatch Plan shows it: no rupee value, no client name. */
export function withoutValues(d: DispatchSummary): DispatchSummary {
  const strip = (f: KindFigures): KindFigures => ({ ...f, value: 0, challanValue: 0 });
  const byQty = (rows: RankRow[]) => rows.map((r) => ({ ...r, value: 0 })).sort((a, b) => b.qty - a.qty || b.sos - a.sos);
  return {
    ...d,
    valued: false,
    months: d.months.map((m) => ({ month: m.month, pump: strip(m.pump), spare: strip(m.spare) })),
    totals: { pump: strip(d.totals.pump), spare: strip(d.totals.spare) },
    clients: { pump: [], spare: [] },
    zones: { pump: byQty(d.zones.pump), spare: byQty(d.zones.spare) },
  };
}

export const EMPTY_FIGURES: KindFigures = {
  dispatches: 0,
  sos: 0,
  qty: 0,
  value: 0,
  challans: 0,
  challanValue: 0,
  fullyDispatched: 0,
  onTime: 0,
  withTarget: 0,
  avgDays: null,
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Today's month in India, YYYY-MM. */
export function thisMonthIst(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
}

/** The April that starts the Indian financial year `month` is in. */
export function fyStartOf(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04`;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Every month from `from` to `to`, both in. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 120; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** "Dec 2026". */
export function monthLabel(month: string, short = false): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { month: "short", year: short ? "2-digit" : "numeric", timeZone: "UTC" });
}

/** "FY 2026-27". */
export function fyLabel(aprilMonth: string): string {
  const y = Number(aprilMonth.slice(0, 4));
  return `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/**
 * The period asked for: `from` and `to` as YYYY-MM, the current financial
 * year to this month unless given; swapped if picked backwards, at most ten
 * years.
 */
export function parseSummaryPeriod(get: (key: string) => string | null | undefined, now = new Date()): { from: string; to: string } {
  const current = thisMonthIst(now);
  let from = String(get("from") ?? "");
  let to = String(get("to") ?? "");
  if (!MONTH.test(to)) to = current;
  if (!MONTH.test(from)) from = fyStartOf(to);
  if (from > to) [from, to] = [to, from];
  if (monthsBetween(from, to).length >= 120) from = addMonths(to, -119);
  return { from, to };
}

/** Quick periods for the pop-up: this and last financial year, the last 12 months. */
export function quickPeriods(now = new Date()): { key: string; label: string; from: string; to: string }[] {
  const m = thisMonthIst(now);
  const fy = fyStartOf(m);
  return [
    { key: "fy", label: fyLabel(fy), from: fy, to: m },
    { key: "lastfy", label: fyLabel(addMonths(fy, -12)), from: addMonths(fy, -12), to: addMonths(fy, -1) },
    { key: "12m", label: "Last 12 months", from: addMonths(m, -11), to: m },
    { key: "3m", label: "Last 3 months", from: addMonths(m, -2), to: m },
  ];
}

/** Two kinds' figures added (averages weighted by dispatches). */
export function addFigures(a: KindFigures, b: KindFigures): KindFigures {
  const days = (f: KindFigures) => (f.avgDays === null ? 0 : f.avgDays * f.dispatches);
  const counted = (a.avgDays === null ? 0 : a.dispatches) + (b.avgDays === null ? 0 : b.dispatches);
  return {
    dispatches: a.dispatches + b.dispatches,
    sos: a.sos + b.sos,
    qty: a.qty + b.qty,
    value: a.value + b.value,
    challans: a.challans + b.challans,
    challanValue: a.challanValue + b.challanValue,
    fullyDispatched: a.fullyDispatched + b.fullyDispatched,
    onTime: a.onTime + b.onTime,
    withTarget: a.withTarget + b.withTarget,
    avgDays: counted ? (days(a) + days(b)) / counted : null,
  };
}

/** On time as a whole percent, or null with no target to measure against. */
export function onTimePct(f: Pick<KindFigures, "onTime" | "withTarget">): number | null {
  return f.withTarget ? Math.round((f.onTime / f.withTarget) * 100) : null;
}

/** Rupees in short: ₹1.23 Cr, ₹45.60 L, or in full below a lakh. */
export function inrShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/** An axis label: ₹50 L, ₹1.5 Cr — no trailing zeros. */
export function inrAxis(n: number, rupee = "₹"): string {
  if (n === 0) return "0";
  const trim = (v: number) => String(Number(v.toFixed(2)));
  if (n >= 1e7) return `${rupee}${trim(n / 1e7)} Cr`;
  if (n >= 1e5) return `${rupee}${trim(n / 1e5)} L`;
  return `${rupee}${Math.round(n).toLocaleString("en-IN")}`;
}

/** A rounded-up axis maximum and its step: 1, 2, 2.5 or 5 × a power of ten. */
export function niceAxis(max: number, ticks = 4): { top: number; step: number } {
  if (max <= 0) return { top: ticks, step: 1 };
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  return { top: step * ticks, step };
}

export const inrFull = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const fmtNum = (n: number) => Math.round(n).toLocaleString("en-IN");
