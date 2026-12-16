/**
 * The Overview's groupings and highlights, shared by the Overview tab and the
 * audit PDF so both read the period the same way. Plain module.
 */
import { ALL_ROLES, roleLabel } from "@/lib/roles";
import type { AuditOverview } from "@/lib/audit-overview";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

const nf = new Intl.NumberFormat("en-IN");

/** "2026-09-14" → "14 Sep". The day is already an IST calendar date. */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

export function weekday(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
}

/** A part of a whole. `slot` is its fixed colour slot (0–4), or null for the gray Other / Unknown. */
export type Part = { label: string; count: number; slot: number | null };

export const SLOTS = 5;

/**
 * Colour follows the entity, never its rank: each known value keeps its slot
 * whatever the period's counts, and anything outside the list folds into a
 * gray Other with Unknown.
 */
export function parts(
  rows: { label: string; count: number }[],
  order: string[],
  otherLabel = "Other"
): Part[] {
  const known: Part[] = [];
  let other = 0;
  let unknown = 0;
  for (const r of rows) {
    const slot = order.indexOf(r.label);
    if (r.label === "Unknown") unknown += r.count;
    else if (slot >= 0 && slot < SLOTS) known.push({ ...r, slot });
    else other += r.count;
  }
  known.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  if (other) known.push({ label: otherLabel, count: other, slot: null });
  if (unknown) known.push({ label: "Unknown", count: unknown, slot: null });
  return known;
}

/** Actions grouped into what they mean, so the breakdown stays at five parts. */
export const ACTION_GROUPS: { label: string; match: (a: string) => boolean }[] = [
  { label: "Order edits", match: (a) => a === "order.update" || a === "order.target_date" },
  { label: "Sign-offs", match: (a) => a === "order.dept_complete" },
  { label: "Orders added / removed", match: (a) => /^order\.(create|delete|import)$/.test(a) },
  // Sign-ins are at Risansi Digital since 14 Oct 2026; older ones stay in this group.
  { label: "Sessions & role switches", match: (a) => a === "login" || a === "logout" || a === "login_failed" || a === "role.switch" },
  { label: "Users & access", match: (a) => /^(user|access|password)\./.test(a) },
];

export function actionParts(rows: { action: string; count: number }[]): Part[] {
  const merged = new Map<string, number>();
  for (const r of rows) {
    const label = ACTION_GROUPS.find((g) => g.match(r.action))?.label ?? "Other";
    merged.set(label, (merged.get(label) ?? 0) + r.count);
  }
  return parts(
    [...merged].map(([label, count]) => ({ label, count })),
    ACTION_GROUPS.map((g) => g.label)
  );
}

export const DEVICE_ORDER = ["Desktop", "Mobile", "Tablet"];

/**
 * The common browser-and-system pairs, each keeping its colour whatever the
 * period's counts; any other pair folds into Other.
 */
export const PLATFORM_ORDER = [
  "Chrome · Windows",
  "Edge · Windows",
  "Chrome · Android",
  "Safari · iOS",
  "Chrome · macOS",
];

/**
 * Every role, including those with no activity in the period — a department
 * missing from the list reads as an oversight, a zero reads as a fact.
 */
export function roleRows(rows: AuditOverview["roles"]): { key: string; label: string; count: number; users: number }[] {
  const byRole = new Map(rows.map((r) => [r.role ?? "", r]));
  const known = ALL_ROLES.map((role) => ({
    role: role as string,
    count: byRole.get(role)?.count ?? 0,
    users: byRole.get(role)?.users ?? 0,
  }));
  // Events from a role since renamed or removed, or with none recorded.
  const extra = rows.filter((r) => !(ALL_ROLES as string[]).includes(r.role ?? ""));
  return [...known, ...extra.map((r) => ({ role: r.role ?? "", count: r.count, users: r.users }))]
    .sort((a, b) => b.count - a.count)
    .map((r) => ({
      key: r.role || "none",
      label: r.role ? roleLabel(r.role) : "No role recorded",
      count: r.count,
      users: r.users,
    }));
}

/** The few facts a reader would otherwise work out from the charts. */
export function overviewHighlights(data: AuditOverview): { label: string; value: string }[] {
  let peak = { dow: -1, hour: -1, count: 0 };
  data.heatmap.forEach((row, d) =>
    row.forEach((c, h) => {
      if (c > peak.count) peak = { dow: d, hour: h, count: c };
    })
  );
  const hourTotals = Array.from({ length: 24 }, (_, h) => data.heatmap.reduce((s, row) => s + row[h], 0));
  const peakHour = hourTotals.indexOf(Math.max(...hourTotals));
  const busiest = data.daily.reduce<(typeof data.daily)[number] | null>(
    (best, d) => (!best || d.events > best.events ? d : best),
    null
  );
  const topRole = data.roles.find((r) => r.role);

  return [
    {
      label: "Busiest hour",
      value: hourTotals[peakHour] ? `${hourLabel(peakHour)}–${hourLabel((peakHour + 1) % 24)}` : "—",
    },
    { label: "Busiest slot", value: peak.count ? `${WEEKDAYS[peak.dow]} ${hourLabel(peak.hour)}` : "—" },
    {
      label: "Busiest day",
      value: busiest && busiest.events ? `${dayLabel(busiest.day)} · ${nf.format(busiest.events)}` : "—",
    },
    { label: "Most active role", value: topRole?.role ? `${roleLabel(topRole.role)} · ${nf.format(topRole.count)}` : "—" },
    { label: "Distinct IP addresses", value: nf.format(data.kpis.uniqueIps) },
  ];
}

/** Change against the previous period, in words: "+12%", "new this period", "same as before". */
export function deltaText(now: number, before: number | undefined): string | null {
  if (before === undefined) return null;
  if (before === 0) return now === 0 ? null : "new this period";
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return "same as before";
  return `${pct > 0 ? "+" : ""}${pct}%`;
}
