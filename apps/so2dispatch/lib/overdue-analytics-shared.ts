// The Audit Log's Escalations & Overdue tab: its shapes, how late is banded,
// and the on-screen filters. Plain module (client, server and the reports).

/** One SO overdue in one department, as that department's Overdue card has it. */
export type OverdueRow = {
  /** The department card it counts in, e.g. "planning:pump". */
  dept: string;
  id: string;
  sl_no: number;
  so_no: string;
  client: string;
  order_type: string;
  /** The date it is late against (the earliest one passed), YYYY-MM-DD. */
  due: string | null;
  days_late: number;
  /** Where its ECs stand in the department, e.g. "2 Pending · 1 Done". */
  status: string;
  zone: string;
  reps: string;
  value: number;
  /** How many times the department's target date was revised (null: the department has none). */
  revisions: number | null;
  /** The latest delay the department logged on the SO. */
  delay: { reason: string; at: string; by: string } | null;
};

/** One escalation: an SO not fully dispatched past its To Be Dispatch Date. */
export type EscalationItem = {
  id: string;
  sl_no: number;
  so_no: string;
  client: string;
  order_type: string;
  due: string | null;
  days_late: number;
  /** Where its dispatch stands (Pending, LOT dispatch…). */
  status: string;
  zone: string;
  reps: string;
  value: number;
  /** How many times the dispatch date was revised. */
  revisions: number;
  /** The departments it is also overdue in now. */
  also: string[];
  /** The latest delay logged on the SO, by any department. */
  delay: { reason: string; at: string; by: string } | null;
};

/** A department card: its overdue SOs (Quality: and its ECs past the 24 hours, which its card counts). */
export type OverdueDept = { key: string; label: string; count: number; ecs?: number };

export type OverdueAnalytics = {
  generatedAt: string;
  depts: OverdueDept[];
  rows: OverdueRow[];
  escalations: EscalationItem[];
  /** Target dates revised in the period, by department. */
  revisions: { key: string; label: string; count: number }[];
  /** Delays logged in the period, by department. */
  delays: { key: string; label: string; count: number }[];
};

/** The escalations' card key, beside the departments'. */
export const ESCALATIONS_KEY = "escalations";

/** How late, in days: 1–3, 4–7, 8–15, 16–30, over 30. */
export const LATE_BANDS = [
  { key: "1-3", label: "1–3 days", min: 1, max: 3 },
  { key: "4-7", label: "4–7 days", min: 4, max: 7 },
  { key: "8-15", label: "8–15 days", min: 8, max: 15 },
  { key: "16-30", label: "16–30 days", min: 16, max: 30 },
  { key: "30+", label: "Over 30 days", min: 31, max: Infinity },
] as const;

export function lateBand(days: number): number {
  const i = LATE_BANDS.findIndex((b) => days >= b.min && days <= b.max);
  return i < 0 ? 0 : i;
}

/** Each band's count. */
export function bandCounts(days: number[]): number[] {
  const out = LATE_BANDS.map(() => 0);
  for (const d of days) out[lateBand(d)]++;
  return out;
}

export type OverdueFilter = { sel: string; band: string; q: string };

/** The on-screen filters from the query string (the report reads the same). */
export function parseOverdueFilter(get: (k: string) => string | null | undefined): OverdueFilter {
  const band = get("band") ?? "";
  return {
    sel: get("sel") ?? "",
    band: LATE_BANDS.some((b) => b.key === band) ? band : "",
    q: (get("q") ?? "").trim(),
  };
}

function matches(r: { so_no: string; client: string; reps: string; zone: string; days_late: number }, f: OverdueFilter): boolean {
  if (f.band) {
    const b = LATE_BANDS.find((x) => x.key === f.band)!;
    if (r.days_late < b.min || r.days_late > b.max) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    if (![r.so_no, r.client, r.reps, r.zone].some((v) => v.toLowerCase().includes(q))) return false;
  }
  return true;
}

/** The department rows the filters keep: one department's (sel), or all with none picked. */
export function filterOverdueRows(rows: OverdueRow[], f: OverdueFilter): OverdueRow[] {
  return rows.filter((r) => (!f.sel || f.sel === r.dept) && matches(r, f));
}

export function filterEscalations(rows: EscalationItem[], f: OverdueFilter): EscalationItem[] {
  return rows.filter((r) => matches(r, f));
}

/** The figures over the top: as they stand, not filtered. */
export function summarizeOverdue(data: OverdueAnalytics) {
  const days = data.rows.map((r) => r.days_late);
  const late = [...data.rows].sort((a, b) => b.days_late - a.days_late)[0] ?? null;
  return {
    escalations: data.escalations.length,
    escalationsOver30: data.escalations.filter((e) => e.days_late > 30).length,
    overdue: data.rows.length,
    overdueSos: new Set(data.rows.map((r) => r.id)).size,
    avgLate: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : 0,
    longest: late,
    noReason: data.rows.filter((r) => !r.delay).length,
  };
}

/** The clients, reps or zones with the most late SOs (escalated or overdue anywhere), most first. */
export function topBy(data: OverdueAnalytics, pick: "client" | "reps" | "zone", limit = 8): { label: string; count: number }[] {
  const sos = new Map<string, string>();
  for (const r of [...data.rows, ...data.escalations]) sos.set(r.id, r[pick] || "—");
  const tally = new Map<string, number>();
  for (const v of sos.values()) {
    // A shared SO counts once for each of its reps.
    const keys = pick === "reps" ? v.split(/\s*[,;/]\s*/).filter(Boolean) : [v];
    for (const k of keys.length ? keys : ["—"]) tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  return [...tally.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

export function deptLabel(data: Pick<OverdueAnalytics, "depts">, key: string): string {
  if (key === ESCALATIONS_KEY) return "Escalations";
  return data.depts.find((d) => d.key === key)?.label ?? key;
}

export function dmy(date: string | null): string {
  if (!date) return "—";
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? date
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}
