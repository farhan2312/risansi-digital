/**
 * Unread messages, per person: the types, filters and roll-ups shared by the
 * Audit Log's Unread Messages tab and its PDF. Plain module — no server code —
 * so the page, the view and the report agree on every number.
 */

/** One person's backlog. Counts only: no message text ever leaves the server. */
export type UnreadUserRow = {
  id: string;
  name: string;
  email: string;
  /** Their main role; a person with more roles is counted here only. */
  role: string;
  /** Whether their role has SO chats at all (CRM and 360° View only read). */
  hasChat: boolean;
  /** Unread SO-chat messages, across every SO. */
  messages: number;
  /** SOs with at least one of them. */
  orders: number;
  /** When the oldest unread SO-chat message was posted (ISO). */
  oldest: string | null;
  /** Unread SO-chat messages per age band (AGE_BANDS). */
  ages: number[];
  /** Unread SO-chat messages by the side that wrote them. */
  bySource: Record<string, number>;
  /** Unread direct messages — a count, never who or what. */
  dms: number;
  dmOldest: string | null;
  lastLogin: string | null;
};

export type UnreadAnalytics = {
  generatedAt: string;
  rows: UnreadUserRow[];
};

/** The age bands, matching UNREAD_AGE_DAYS in lib/order-messages. */
export const AGE_BANDS = ["Under 1 day", "1–3 days", "3–7 days", "7–30 days", "30+ days"] as const;

/** The "unread for" filter: everyone, anyone with something unread, or unread longer than N days. */
export const UNREAD_AGE_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "Everyone" },
  { key: "any", label: "Has unread" },
  { key: "1", label: "Over 1 day" },
  { key: "3", label: "Over 3 days" },
  { key: "7", label: "Over 7 days" },
  { key: "30", label: "Over 30 days" },
];

export type UnreadFilters = { dept: string; age: string; q: string };

export function parseUnreadFilters(p: { dept?: string | null; age?: string | null; q?: string | null }): UnreadFilters {
  const age = UNREAD_AGE_FILTERS.some((f) => f.key === p.age) ? (p.age as string) : "";
  return { dept: (p.dept ?? "").trim(), age, q: (p.q ?? "").trim().toLowerCase() };
}

const DAY = 86_400_000;

/** The oldest thing unread, chat or direct message. */
export function oldestUnread(r: UnreadUserRow): string | null {
  if (!r.oldest) return r.dmOldest;
  if (!r.dmOldest) return r.oldest;
  return r.oldest < r.dmOldest ? r.oldest : r.dmOldest;
}

export function totalUnread(r: UnreadUserRow): number {
  return r.messages + r.dms;
}

/** Whole days since `iso`, measured at `now`. */
export function ageInDays(iso: string | null, now: number): number | null {
  if (!iso) return null;
  return Math.max(0, (now - new Date(iso).getTime()) / DAY);
}

/** "3 h", "5 d", "2 mo" — the age of the oldest unread, short enough for a cell. */
export function formatAge(iso: string | null, now: number): string {
  if (!iso) return "—";
  const ms = Math.max(0, now - new Date(iso).getTime());
  const h = ms / 3_600_000;
  if (h < 1) return "< 1 h";
  if (h < 24) return `${Math.floor(h)} h`;
  const d = h / 24;
  if (d < 60) return `${Math.floor(d)} d`;
  return `${Math.floor(d / 30)} mo`;
}

/** Severity of an age: fresh under a day, ageing up to a week, stale beyond. */
export function ageSeverity(iso: string | null, now: number): "none" | "fresh" | "ageing" | "stale" {
  const d = ageInDays(iso, now);
  if (d === null) return "none";
  return d < 1 ? "fresh" : d < 7 ? "ageing" : "stale";
}

export function filterUnread(rows: UnreadUserRow[], f: UnreadFilters, now: number): UnreadUserRow[] {
  return rows.filter((r) => {
    if (f.dept && r.role !== f.dept) return false;
    if (f.q && !`${r.name} ${r.email}`.toLowerCase().includes(f.q)) return false;
    if (f.age === "any") return totalUnread(r) > 0;
    if (f.age) {
      const d = ageInDays(oldestUnread(r), now);
      return d !== null && d > Number(f.age);
    }
    return true;
  });
}

/** Most behind first: unread SO messages, then direct messages, then the oldest. */
export function rankUnread(rows: UnreadUserRow[]): UnreadUserRow[] {
  return [...rows].sort(
    (a, b) =>
      b.messages - a.messages ||
      b.dms - a.dms ||
      (oldestUnread(a) ?? "9").localeCompare(oldestUnread(b) ?? "9") ||
      a.name.localeCompare(b.name)
  );
}

export type DeptSummary = {
  role: string;
  people: number;
  behind: number;
  messages: number;
  dms: number;
  ages: number[];
  oldest: string | null;
};

export type UnreadSummary = {
  people: number;
  behind: number;
  messages: number;
  orders: number;
  dms: number;
  /** Unread SO messages older than 7 days. */
  stale: number;
  oldest: string | null;
  ages: number[];
  bySource: { lane: string; count: number }[];
  depts: DeptSummary[];
};

/** Everything the tiles, charts and report headings read, from the rows on screen. */
export function summarizeUnread(rows: UnreadUserRow[]): UnreadSummary {
  const ages = AGE_BANDS.map(() => 0);
  const source = new Map<string, number>();
  const depts = new Map<string, DeptSummary>();
  let oldest: string | null = null;
  let messages = 0;
  let orders = 0;
  let dms = 0;
  let behind = 0;
  for (const r of rows) {
    messages += r.messages;
    orders += r.orders;
    dms += r.dms;
    if (totalUnread(r) > 0) behind += 1;
    r.ages.forEach((n, i) => (ages[i] += n));
    for (const [lane, n] of Object.entries(r.bySource)) source.set(lane, (source.get(lane) ?? 0) + n);
    const o = oldestUnread(r);
    if (o && (!oldest || o < oldest)) oldest = o;

    const d =
      depts.get(r.role) ??
      { role: r.role, people: 0, behind: 0, messages: 0, dms: 0, ages: AGE_BANDS.map(() => 0), oldest: null };
    d.people += 1;
    if (totalUnread(r) > 0) d.behind += 1;
    d.messages += r.messages;
    d.dms += r.dms;
    r.ages.forEach((n, i) => (d.ages[i] += n));
    if (o && (!d.oldest || o < d.oldest)) d.oldest = o;
    depts.set(r.role, d);
  }
  return {
    people: rows.length,
    behind,
    messages,
    orders,
    dms,
    stale: ages[3] + ages[4],
    oldest,
    ages,
    bySource: [...source].map(([lane, count]) => ({ lane, count })).sort((a, b) => b.count - a.count),
    depts: [...depts.values()].sort((a, b) => b.messages - a.messages || b.dms - a.dms || a.role.localeCompare(b.role)),
  };
}
