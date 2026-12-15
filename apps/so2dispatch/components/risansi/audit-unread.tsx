"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FileDown, Info, MessageSquareText } from "lucide-react";
import { chatLabel, roleLabel } from "@/lib/roles";
import {
  AGE_BANDS,
  UNREAD_AGE_FILTERS,
  ageSeverity,
  formatAge,
  oldestUnread,
  rankUnread,
  summarizeUnread,
  type UnreadUserRow,
} from "@/lib/unread-analytics-shared";
import { Card, Empty, VIZ_TOKENS, rampColor } from "./audit-overview";
import { useUrlTable } from "./url-table";

export type UnreadPanelData = {
  generatedAt: string;
  departments: string[];
  rows: UnreadUserRow[];
};

const nf = new Intl.NumberFormat("en-IN");
const num = (n: number) => nf.format(n);
const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

/** Age bands on the one-hue ramp: the older, the darker. */
const BAND_COLORS = AGE_BANDS.map((_, i) => rampColor(i + 1));

function stamp(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

const SEVERITY_CLASS: Record<string, string> = {
  none: "text-muted",
  fresh: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  ageing: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  stale: "bg-red-500/10 text-red-700 dark:text-red-300",
};

function AgeBadge({ iso, now }: { iso: string | null; now: number }) {
  const sev = ageSeverity(iso, now);
  if (sev === "none") return <span className="text-muted">—</span>;
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${SEVERITY_CLASS[sev]}`}
      title={`Oldest unread posted ${stamp(iso)} IST`}
    >
      {formatAge(iso, now)}
    </span>
  );
}

/** Five age bands side by side, each as wide as its share. */
function AgeStack({ ages, width, height = 8 }: { ages: number[]; width: string; height?: number }) {
  const total = ages.reduce((a, b) => a + b, 0);
  return (
    <div
      className="flex overflow-hidden rounded-full bg-[var(--viz-grid)]"
      style={{ width, height }}
      title={AGE_BANDS.map((b, i) => `${b}: ${num(ages[i])}`).join(" · ")}
    >
      {total > 0 &&
        ages.map((n, i) =>
          n ? (
            <div key={i} style={{ width: `${(n / total) * 100}%`, background: BAND_COLORS[i] }} />
          ) : null
        )}
    </div>
  );
}

function AgeLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {AGE_BANDS.map((b, i) => (
        <span key={b} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAND_COLORS[i] }} aria-hidden />
          {b}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** Department and "unread for" filters; the search box beside them is the page's own. */
export function UnreadFiltersBar({ departments }: { departments: string[] }) {
  const { get, setParams, pending } = useUrlTable();
  const dept = get("dept");
  const age = get("age");
  const sorted = [...departments].sort((a, b) => roleLabel(a).localeCompare(roleLabel(b)));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={dept}
        onChange={(e) => setParams({ dept: e.target.value || null })}
        aria-label="Department"
        className={`h-8 rounded-lg border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none ${
          dept ? "border-primary" : "border-input-border"
        }`}
      >
        <option value="">All departments</option>
        {sorted.map((r) => (
          <option key={r} value={r}>
            {roleLabel(r)}
          </option>
        ))}
      </select>
      <span className="mx-1 h-5 w-px bg-card-border" aria-hidden />
      {UNREAD_AGE_FILTERS.map((f) => (
        <button
          key={f.key || "all"}
          type="button"
          disabled={pending}
          onClick={() => setParams({ age: f.key || null })}
          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
            age === f.key
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input-border text-foreground hover:bg-background"
          }`}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPI tiles
// ---------------------------------------------------------------------------

function Tile({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: ReactNode;
  tone?: "stale" | "ageing" | "fresh";
}) {
  const accent =
    tone === "stale"
      ? "before:bg-red-500"
      : tone === "ageing"
        ? "before:bg-amber-500"
        : tone === "fresh"
          ? "before:bg-emerald-500"
          : "before:bg-primary";
  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-card-border bg-surface p-4 pl-5 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1 ${accent}`}
    >
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-foreground">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted">{note}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Department breakdown — volume, with its age mix
// ---------------------------------------------------------------------------

function DepartmentRows({
  depts,
  now,
}: {
  depts: ReturnType<typeof summarizeUnread>["depts"];
  now: number;
}) {
  const max = Math.max(1, ...depts.map((d) => d.messages));
  if (!depts.length) return <Empty>No one matches these filters.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-xs">
        <thead>
          <tr className="border-b border-card-border text-left text-muted">
            <th className="py-2 pr-3 font-medium">Department</th>
            <th className="py-2 pr-3 font-medium">Unread SO messages, by age</th>
            <th className="py-2 pr-3 text-right font-medium">Messages</th>
            <th className="py-2 pr-3 text-right font-medium">Avg / person</th>
            <th className="py-2 pr-3 text-right font-medium">Behind</th>
            <th className="py-2 text-right font-medium">Oldest</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {depts.map((d) => (
            <tr key={d.role}>
              <td className="py-2.5 pr-3 font-medium text-foreground">{roleLabel(d.role)}</td>
              <td className="w-[38%] py-2.5 pr-3">
                {d.messages ? (
                  <AgeStack ages={d.ages} width={`${Math.max(2, (d.messages / max) * 100)}%`} height={10} />
                ) : (
                  <span className="text-muted">All read</span>
                )}
              </td>
              <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-foreground">{num(d.messages)}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-foreground">
                {num(Math.round(d.messages / Math.max(1, d.people)))}
              </td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-foreground">
                {d.behind}
                <span className="text-muted"> / {d.people}</span>
              </td>
              <td className="py-2.5 text-right">
                <AgeBadge iso={d.oldest} now={now} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Age profile — columns, oldest darkest
// ---------------------------------------------------------------------------

function AgeColumns({ ages }: { ages: number[] }) {
  const total = ages.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...ages);
  if (!total) return <Empty>Nothing unread.</Empty>;
  return (
    <div className="flex h-56 items-end gap-3 pt-6">
      {ages.map((n, i) => (
        <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <div className="text-xs font-semibold tabular-nums text-foreground">{num(n)}</div>
          <div
            className="w-full max-w-14 rounded-t-md"
            style={{ height: `${Math.max(n ? 3 : 0, (n / max) * 100)}%`, background: BAND_COLORS[i] }}
            title={`${AGE_BANDS[i]}: ${num(n)} (${pct(n, total)}%)`}
          />
          <div className="text-center text-[11px] leading-tight text-muted">
            {AGE_BANDS[i]}
            <div className="tabular-nums">{pct(n, total)}%</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// People by backlog size, and where the messages come from
// ---------------------------------------------------------------------------

const LOAD_BANDS: { label: string; test: (n: number) => boolean; color: string }[] = [
  { label: "All read", test: (n) => n === 0, color: "var(--viz-3)" },
  { label: "1–10", test: (n) => n >= 1 && n <= 10, color: "var(--viz-1)" },
  { label: "11–100", test: (n) => n > 10 && n <= 100, color: "var(--viz-4)" },
  { label: "Over 100", test: (n) => n > 100, color: "var(--viz-2)" },
];

function LoadSpread({ rows }: { rows: UnreadUserRow[] }) {
  const counts = LOAD_BANDS.map((b) => rows.filter((r) => b.test(r.messages)).length);
  const total = rows.length;
  if (!total) return <Empty>No one matches these filters.</Empty>;
  return (
    <div className="space-y-4">
      <div className="flex h-4 overflow-hidden rounded-full bg-[var(--viz-grid)]">
        {counts.map((n, i) =>
          n ? (
            <div
              key={i}
              style={{ width: `${(n / total) * 100}%`, background: LOAD_BANDS[i].color }}
              title={`${LOAD_BANDS[i].label}: ${n} people`}
            />
          ) : null
        )}
      </div>
      <ul className="grid grid-cols-2 gap-3">
        {LOAD_BANDS.map((b, i) => (
          <li key={b.label} className="rounded-lg border border-card-border px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: b.color }} aria-hidden />
              {b.label}
              {i > 0 && " unread"}
            </div>
            <div className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
              {counts[i]}
              <span className="ml-1 text-xs font-normal text-muted">
                {counts[i] === 1 ? "person" : "people"} · {pct(counts[i], total)}%
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourceBars({ rows, total }: { rows: { lane: string; count: number }[]; total: number }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <Empty>Nothing unread.</Empty>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.lane}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate text-foreground">{chatLabel(r.lane)}</span>
            <span className="shrink-0 tabular-nums text-foreground">
              {num(r.count)}
              <span className="ml-1.5 text-muted">{pct(r.count, total)}%</span>
            </span>
          </div>
          <div className="h-2 rounded-full bg-[var(--viz-grid)]">
            <div className="h-2 rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: "var(--viz-1)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// People — ranked, sortable
// ---------------------------------------------------------------------------

type SortKey = "rank" | "name" | "role" | "messages" | "orders" | "stale" | "oldest" | "dms" | "login";

const SORTERS: Record<Exclude<SortKey, "rank">, (a: UnreadUserRow, b: UnreadUserRow) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  role: (a, b) => roleLabel(a.role).localeCompare(roleLabel(b.role)),
  messages: (a, b) => a.messages - b.messages,
  orders: (a, b) => a.orders - b.orders,
  stale: (a, b) => a.ages[3] + a.ages[4] - (b.ages[3] + b.ages[4]),
  // Older first reads as "bigger": an earlier time sorts higher.
  oldest: (a, b) => (oldestUnread(b) ?? "9").localeCompare(oldestUnread(a) ?? "9"),
  dms: (a, b) => a.dms - b.dms,
  login: (a, b) => (a.lastLogin ?? "").localeCompare(b.lastLogin ?? ""),
};

function PeopleTable({ rows, now }: { rows: UnreadUserRow[]; now: number }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "rank", desc: false });
  const ranked = useMemo(() => rankUnread(rows), [rows]);
  const rankOf = useMemo(() => new Map(ranked.map((r, i) => [r.id, i + 1])), [ranked]);
  const shown = useMemo(() => {
    if (sort.key === "rank") return sort.desc ? [...ranked].reverse() : ranked;
    const by = SORTERS[sort.key];
    return [...ranked].sort((a, b) => (sort.desc ? by(b, a) : by(a, b)));
  }, [ranked, sort]);
  const max = Math.max(1, ...rows.map((r) => r.messages));

  const head = (key: SortKey, label: string, right = false, firstDesc = true) => {
    const active = sort.key === key;
    const Icon = sort.desc ? ArrowDown : ArrowUp;
    return (
      <th className={`px-3 py-2.5 font-medium ${right ? "text-right" : "text-left"}`} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button
          type="button"
          onClick={() => setSort(active ? { key, desc: !sort.desc } : { key, desc: firstDesc })}
          className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground" : ""}`}
        >
          {label}
          {active && <Icon className="h-3 w-3" aria-hidden />}
        </button>
      </th>
    );
  };

  if (!rows.length) return <Empty>No one matches these filters.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px] text-sm">
        <thead>
          <tr className="border-b border-card-border text-xs text-muted">
            {head("rank", "#", true, false)}
            {head("name", "Person", false, false)}
            {head("role", "Department", false, false)}
            {head("messages", "Unread SO messages")}
            {head("orders", "SOs", true)}
            <th className="px-3 py-2.5 text-left font-medium">Age mix</th>
            {head("stale", "Over 7 days", true)}
            {head("oldest", "Oldest unread", true)}
            {head("dms", "Direct msgs", true)}
            {head("login", "Last sign-in", false)}
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {shown.map((r) => {
            const stale = r.ages[3] + r.ages[4];
            return (
              <tr key={r.id} className="hover:bg-background/60">
                <td className="px-3 py-2.5 text-right text-xs tabular-nums text-muted">{rankOf.get(r.id)}</td>
                <td className="max-w-60 px-3 py-2.5">
                  <div className="truncate font-medium text-foreground">{r.name}</div>
                  <div className="truncate text-xs text-muted">{r.email}</div>
                </td>
                <td className="px-3 py-2.5 text-foreground">
                  {roleLabel(r.role)}
                  {!r.hasChat && <div className="text-[11px] text-muted">no SO chat</div>}
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-right font-semibold tabular-nums text-foreground">{num(r.messages)}</span>
                    <div className="h-1.5 w-24 rounded-full bg-[var(--viz-grid)]">
                      {r.messages > 0 && (
                        <div
                          className="h-1.5 rounded-full"
                          style={{ width: `${Math.max(3, (r.messages / max) * 100)}%`, background: "var(--viz-1)" }}
                        />
                      )}
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{num(r.orders)}</td>
                <td className="px-3 py-2.5">
                  {r.messages ? <AgeStack ages={r.ages} width="7rem" /> : <span className="text-xs text-muted">—</span>}
                </td>
                <td className={`px-3 py-2.5 text-right tabular-nums ${stale ? "text-foreground" : "text-muted"}`}>
                  {num(stale)}
                </td>
                <td className="px-3 py-2.5 text-right">
                  <AgeBadge iso={oldestUnread(r)} now={now} />
                </td>
                <td className={`px-3 py-2.5 text-right tabular-nums ${r.dms ? "font-semibold text-foreground" : "text-muted"}`}>
                  {num(r.dms)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">
                  {r.lastLogin ? stamp(r.lastLogin) : "never recorded"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

export function AuditUnreadPanel({ data, reportHref }: { data: UnreadPanelData; reportHref: string }) {
  const now = new Date(data.generatedAt).getTime();
  const s = summarizeUnread(data.rows);
  const oldestTone = ageSeverity(s.oldest, now);

  return (
    <div className="audit-viz space-y-4">
      <style>{VIZ_TOKENS}</style>

      <div className="flex flex-wrap items-start gap-3">
      <p className="flex min-w-0 flex-1 items-start gap-2 rounded-lg border border-card-border bg-surface px-4 py-2.5 text-xs text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Every SO, as of {stamp(data.generatedAt)} IST. Read state is each person&apos;s own: a message stays unread
          for everyone on that side who has not opened the chat since, whoever else has. People with more than one
          role count under their main role; admins, and accounts withdrawn at Risansi Digital, are left out. Counts only — no message text, and direct messages by number alone.
        </span>
      </p>
        {/* A plain link: the route answers with the file. It prints exactly
            the department, age and search on screen. */}
        <a
          href={reportHref}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          <FileDown className="h-4 w-4" />
          Export unread report (PDF)
        </a>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile
          label="Unread SO messages"
          value={num(s.messages)}
          note={`${num(s.orders)} SO chats, per person`}
        />
        <Tile
          label="People behind"
          value={`${num(s.behind)} / ${num(s.people)}`}
          note={`${pct(s.behind, s.people)}% have something unread`}
          tone={s.behind ? "ageing" : "fresh"}
        />
        <Tile
          label="Avg per person"
          value={num(s.people ? Math.round(s.messages / s.people) : 0)}
          note="unread SO messages"
        />
        <Tile
          label="Older than 7 days"
          value={num(s.stale)}
          note={`${pct(s.stale, s.messages)}% of unread`}
          tone={s.stale ? "stale" : "fresh"}
        />
        <Tile
          label="Oldest unread"
          value={formatAge(s.oldest, now)}
          note={s.oldest ? `since ${stamp(s.oldest)}` : "nothing waiting"}
          tone={oldestTone === "none" ? "fresh" : oldestTone}
        />
        <Tile
          label="Unread direct messages"
          value={num(s.dms)}
          note={`${data.rows.filter((r) => r.dms > 0).length} people · count only`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="By department"
          subtitle="Unread SO messages per main role; the bar is volume, its colours how long they have waited"
          className="xl:col-span-2"
          action={<AgeLegend />}
        >
          <DepartmentRows depts={s.depts} now={now} />
        </Card>
        <Card title="How long messages have waited" subtitle="Unread SO messages by age">
          <AgeColumns ages={s.ages} />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="People by backlog" subtitle="How many unread SO messages each person has">
          <LoadSpread rows={data.rows} />
        </Card>
        <Card
          title="Who the unread messages are from"
          subtitle="By the side that wrote them"
          action={<MessageSquareText className="h-4 w-4 text-muted" aria-hidden />}
        >
          <SourceBars rows={s.bySource} total={s.messages} />
        </Card>
      </div>

      <Card
        title="By person"
        subtitle={`${data.rows.length} ${data.rows.length === 1 ? "person" : "people"}, most behind first — click a heading to sort`}
      >
        <PeopleTable rows={data.rows} now={now} />
      </Card>
    </div>
  );
}
