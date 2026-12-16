"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileDown, FileSpreadsheet, Info, Search, X } from "lucide-react";
import {
  ESCALATIONS_KEY,
  LATE_BANDS,
  bandCounts,
  deptLabel,
  dmy,
  filterEscalations,
  filterOverdueRows,
  summarizeOverdue,
  topBy,
  type EscalationItem,
  type OverdueAnalytics,
  type OverdueFilter,
  type OverdueRow,
} from "@/lib/overdue-analytics-shared";
import { Card, Empty, VIZ_TOKENS, rampColor } from "./audit-overview";

const nf = new Intl.NumberFormat("en-IN");
const num = (n: number) => nf.format(n);
const inr = (n: number) => `₹${nf.format(Math.round(n))}`;

/** How late, on the one-hue ramp: the later, the darker. */
const BAND_COLORS = LATE_BANDS.map((_, i) => rampColor(i + 1));

function stamp(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

function LateBadge({ days }: { days: number }) {
  const cls =
    days > 30
      ? "bg-red-500/10 text-red-700 dark:text-red-300"
      : days > 7
        ? "bg-orange-500/10 text-orange-700 dark:text-orange-300"
        : "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${cls}`}>{days} d</span>;
}

function BandStack({ days, height = 6 }: { days: number[]; height?: number }) {
  const counts = bandCounts(days);
  const total = days.length;
  return (
    <div
      className="flex w-full overflow-hidden rounded-full bg-[var(--viz-grid)]"
      style={{ height }}
      title={LATE_BANDS.map((b, i) => `${b.label}: ${counts[i]}`).join(" · ")}
    >
      {total > 0 &&
        counts.map((n, i) => (n ? <div key={i} style={{ width: `${(n / total) * 100}%`, background: BAND_COLORS[i] }} /> : null))}
    </div>
  );
}

function BandLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {LATE_BANDS.map((b, i) => (
        <span key={b.key} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAND_COLORS[i] }} aria-hidden />
          {b.label}
        </span>
      ))}
    </div>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note: ReactNode; tone?: "red" | "amber" | "green" }) {
  const accent = tone === "red" ? "before:bg-red-500" : tone === "amber" ? "before:bg-amber-500" : tone === "green" ? "before:bg-emerald-500" : "before:bg-primary";
  return (
    <div className={`relative overflow-hidden rounded-xl border border-card-border bg-surface p-4 pl-5 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1 ${accent}`}>
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-foreground">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted">{note}</div>
    </div>
  );
}

/** A count per label, as bars against the largest. */
function BarList({ rows, empty }: { rows: { label: string; count: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,10rem)_1fr_2.5rem] items-center gap-3 text-xs">
          <span className="truncate text-foreground" title={r.label}>{r.label}</span>
          <span className="h-2 overflow-hidden rounded-full bg-[var(--viz-grid)]">
            <span className="block h-full rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: "var(--viz-1)" }} />
          </span>
          <span className="text-right font-medium tabular-nums text-foreground">{num(r.count)}</span>
        </li>
      ))}
    </ul>
  );
}

function SoCell({ id, soNo, client }: { id: string; soNo: string; client: string }) {
  return (
    <div className="leading-tight">
      <Link href={`/risansi/orders/${id}`} className="font-medium text-primary hover:text-primary-hover">
        {soNo}
      </Link>
      <div className="mt-0.5 max-w-[16rem] truncate text-xs text-muted" title={client}>{client || "—"}</div>
    </div>
  );
}

function DelayCell({ delay }: { delay: OverdueRow["delay"] }) {
  if (!delay) return <span className="text-xs italic text-muted-foreground">none logged</span>;
  return (
    <div className="max-w-[18rem] leading-tight">
      <div className="line-clamp-2 text-xs text-foreground" title={delay.reason}>{delay.reason}</div>
      <div className="mt-0.5 text-[11px] text-muted">{delay.by} · {stamp(delay.at)}</div>
    </div>
  );
}

function PeopleCell({ zone, reps }: { zone: string; reps: string }) {
  return (
    <div className="leading-tight text-xs">
      <div className="text-foreground">{reps || "—"}</div>
      <div className="mt-0.5 text-muted">{zone || "—"}</div>
    </div>
  );
}

const TH = "px-3 py-2.5 font-medium";
const TD = "px-3 py-2.5 align-top";

function DeptTable({ rows, data, showDept }: { rows: OverdueRow[]; data: OverdueAnalytics; showDept: boolean }) {
  if (!rows.length) return <Empty>Nothing overdue matches these filters.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-sm">
        <thead>
          <tr className="border-b border-card-border text-left text-xs uppercase tracking-wide text-muted">
            {showDept && <th className={TH}>Department</th>}
            <th className={TH}>SO / Client</th>
            <th className={TH}>Type</th>
            <th className={TH}>Due</th>
            <th className={TH}>Late</th>
            <th className={TH}>Status in department</th>
            <th className={`${TH} text-right`}>Target revised</th>
            <th className={TH}>Last delay reason</th>
            <th className={TH}>Rep / Zone</th>
            <th className={`${TH} text-right`}>Order value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {rows.map((r) => (
            <tr key={`${r.dept}|${r.id}`}>
              {showDept && <td className={`${TD} whitespace-nowrap text-xs font-medium text-foreground`}>{deptLabel(data, r.dept)}</td>}
              <td className={TD}><SoCell id={r.id} soNo={r.so_no} client={r.client} /></td>
              <td className={`${TD} whitespace-nowrap text-xs`}>{r.order_type || "—"}</td>
              <td className={`${TD} whitespace-nowrap text-xs`}>{dmy(r.due)}</td>
              <td className={TD}><LateBadge days={r.days_late} /></td>
              <td className={`${TD} max-w-[16rem] text-xs`}>{r.status || "—"}</td>
              <td className={`${TD} text-right text-xs tabular-nums`}>{r.revisions === null ? "—" : r.revisions ? `${r.revisions}×` : "0"}</td>
              <td className={TD}><DelayCell delay={r.delay} /></td>
              <td className={TD}><PeopleCell zone={r.zone} reps={r.reps} /></td>
              <td className={`${TD} whitespace-nowrap text-right text-xs tabular-nums`}>{inr(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EscalationTable({ rows }: { rows: EscalationItem[] }) {
  if (!rows.length) return <Empty>No escalation matches these filters.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-sm">
        <thead>
          <tr className="border-b border-card-border text-left text-xs uppercase tracking-wide text-muted">
            <th className={TH}>SO / Client</th>
            <th className={TH}>Type</th>
            <th className={TH}>To Be Dispatch</th>
            <th className={TH}>Late</th>
            <th className={TH}>Dispatch status</th>
            <th className={`${TH} text-right`}>Date revised</th>
            <th className={TH}>Also overdue in</th>
            <th className={TH}>Last delay reason</th>
            <th className={TH}>Rep / Zone</th>
            <th className={`${TH} text-right`}>Order value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-card-border">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className={TD}><SoCell id={r.id} soNo={r.so_no} client={r.client} /></td>
              <td className={`${TD} whitespace-nowrap text-xs`}>{r.order_type || "—"}</td>
              <td className={`${TD} whitespace-nowrap text-xs`}>{dmy(r.due)}</td>
              <td className={TD}><LateBadge days={r.days_late} /></td>
              <td className={`${TD} text-xs`}>{r.status || "—"}</td>
              <td className={`${TD} text-right text-xs tabular-nums`}>{r.revisions ? `${r.revisions}×` : "0"}</td>
              <td className={`${TD} text-xs`}>
                {r.also.length ? (
                  <div className="flex flex-wrap gap-1">
                    {r.also.map((a) => (
                      <span key={a} className="whitespace-nowrap rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">{a}</span>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
              <td className={TD}><DelayCell delay={r.delay} /></td>
              <td className={TD}><PeopleCell zone={r.zone} reps={r.reps} /></td>
              <td className={`${TD} whitespace-nowrap text-right text-xs tabular-nums`}>{inr(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The Audit Log's Escalations & Overdue tab: the escalations, and the SOs
 * each department's own Overdue card shows now; a card opens its list.
 */
export function AuditOverduePanel({ data }: { data: OverdueAnalytics }) {
  const params = useSearchParams();
  const [sel, setSel] = useState<string>("");
  const [band, setBand] = useState<string>("");
  const [q, setQ] = useState("");
  const f: OverdueFilter = { sel: sel === ESCALATIONS_KEY ? "" : sel, band, q: q.trim() };
  const s = summarizeOverdue(data);
  const [topKind, setTopKind] = useState<"client" | "reps" | "zone">("client");
  const top = useMemo(() => topBy(data, topKind), [data, topKind]);

  const showEsc = sel === ESCALATIONS_KEY;
  const deptRows = useMemo(() => filterOverdueRows(data.rows, f), [data.rows, f.sel, f.band, f.q]); // eslint-disable-line react-hooks/exhaustive-deps
  const escRows = useMemo(() => filterEscalations(data.escalations, f), [data.escalations, f.band, f.q]); // eslint-disable-line react-hooks/exhaustive-deps

  // The reports print exactly the card, band and search picked here, and the period on the page.
  const reportHref = (format: "pdf" | "xlsx") => {
    const qs = new URLSearchParams();
    for (const k of ["range", "from", "to"]) {
      const v = params?.get(k);
      if (v) qs.set(k, v);
    }
    qs.set("tab", "overdue");
    qs.set("format", format);
    if (sel) qs.set("sel", sel);
    if (band) qs.set("band", band);
    if (q.trim()) qs.set("q", q.trim());
    return `/risansi/audit-log/report?${qs.toString()}`;
  };

  const cards = [
    { key: ESCALATIONS_KEY, label: "Escalations", count: data.escalations.length, note: "Past To Be Dispatch Date", days: data.escalations.map((e) => e.days_late) },
    ...data.depts.map((d) => ({
      key: d.key,
      label: d.label,
      count: d.count,
      note: d.ecs !== undefined ? `${num(d.ecs)} EC${d.ecs === 1 ? "" : "s"} past 24 h` : "Overdue SOs",
      days: data.rows.filter((r) => r.dept === d.key).map((r) => r.days_late),
    })),
  ];
  const listTitle = showEsc ? "Escalations" : sel ? `Overdue · ${deptLabel(data, sel)}` : "Overdue · every department";
  const shown = showEsc ? escRows.length : deptRows.length;

  return (
    <div className="audit-viz space-y-4">
      <style>{VIZ_TOKENS}</style>

      <div className="flex flex-wrap items-start gap-3">
        <p className="flex min-w-0 flex-1 items-start gap-2 rounded-lg border border-card-border bg-surface px-4 py-2.5 text-xs text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            As of {stamp(data.generatedAt)} IST. Overdue is each department&apos;s own Overdue card, as its page shows it now;
            an escalation is an SO not fully dispatched past its To Be Dispatch Date. Target dates changed and delays logged
            cover the period picked above.
          </span>
        </p>
        <div className="flex shrink-0 gap-2">
          <a href={reportHref("pdf")} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover">
            <FileDown className="h-4 w-4" />
            PDF
          </a>
          <a href={reportHref("xlsx")} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-background">
            <FileSpreadsheet className="h-4 w-4" />
            Excel
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Escalations" value={num(s.escalations)} note={`${num(s.escalationsOver30)} over 30 days late`} tone={s.escalations ? "red" : "green"} />
        <Tile label="Overdue in departments" value={num(s.overdue)} note={`${num(s.overdueSos)} SOs`} tone={s.overdue ? "amber" : "green"} />
        <Tile label="Average days late" value={`${num(s.avgLate)} d`} note="Department overdue" />
        <Tile
          label="Longest late"
          value={s.longest ? `${num(s.longest.days_late)} d` : "—"}
          note={s.longest ? `${s.longest.so_no} · ${deptLabel(data, s.longest.dept)}` : "Nothing overdue"}
          tone={s.longest && s.longest.days_late > 30 ? "red" : undefined}
        />
        <Tile label="No delay reason logged" value={`${num(s.noReason)} / ${num(s.overdue)}`} note="Overdue without a reason from the department" tone={s.noReason ? "amber" : "green"} />
        <Tile
          label="Escalated and overdue"
          value={num(data.escalations.filter((e) => e.also.length).length)}
          note="Escalations still late in a department"
        />
      </div>

      {/* A card per department, as its page counts it: a click lists its SOs below. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {cards.map((c) => {
          const on = sel === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setSel(on ? "" : c.key)}
              aria-pressed={on}
              className={`rounded-xl border bg-surface p-3 text-left shadow-sm transition-colors ${
                on ? "border-primary ring-2 ring-primary/20" : "border-card-border hover:border-primary/50"
              }`}
            >
              <div className="truncate text-xs font-medium text-muted">{c.label}</div>
              <div className={`mt-1 font-display text-2xl font-semibold tabular-nums ${c.count ? "text-rose-600 dark:text-rose-400" : "text-foreground"}`}>{num(c.count)}</div>
              <div className="mb-2 truncate text-[11px] text-muted">{c.note}</div>
              <BandStack days={c.days} />
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="How late, by department" subtitle="Each SO by days past its date" action={<BandLegend />}>
          <ul className="space-y-3">
            {cards.map((c) => (
              <li key={c.key} className="grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-3 text-xs">
                <span className="truncate text-foreground">{c.label}</span>
                <BandStack days={c.days} height={10} />
                <span className="text-right font-medium tabular-nums text-foreground">{num(c.count)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card
          title="Most late SOs"
          subtitle="Escalated or overdue anywhere, each SO once"
          action={
            <div role="group" className="inline-flex rounded-lg border border-input-border p-0.5 text-xs">
              {(["client", "reps", "zone"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTopKind(k)}
                  className={`rounded-md px-2 py-0.5 font-medium ${topKind === k ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-background"}`}
                >
                  {k === "client" ? "Client" : k === "reps" ? "Rep" : "Zone"}
                </button>
              ))}
            </div>
          }
        >
          <BarList rows={top} empty="Nothing late." />
        </Card>
        <Card title="Target dates changed" subtitle="Revisions in the period, by target">
          <BarList rows={data.revisions} empty="No target date changed in this period." />
        </Card>
        <Card title="Delays logged" subtitle="Delay reasons posted on SO chats in the period, by department">
          <BarList rows={data.delays} empty="No delay logged in this period." />
        </Card>
      </div>

      <section className="rounded-xl border border-card-border bg-surface shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-card-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{listTitle}</h2>
            <p className="text-xs text-muted">{num(shown)} shown · the latest first</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[{ key: "", label: "Any lateness" }, ...LATE_BANDS].map((b) => (
              <button
                key={b.key || "any"}
                type="button"
                onClick={() => setBand(b.key)}
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  band === b.key ? "border-primary bg-primary text-primary-foreground" : "border-input-border text-foreground hover:bg-background"
                }`}
              >
                {b.label}
              </button>
            ))}
            <label className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search SO, client, rep, zone…"
                aria-label="Search the list"
                className="h-8 w-56 rounded-lg border border-input-border bg-surface pl-7 pr-7 text-xs text-foreground focus:border-primary focus:outline-none"
              />
              {q && (
                <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>
            {sel && (
              <button type="button" onClick={() => setSel("")} className="inline-flex h-8 items-center gap-1 rounded-lg border border-input-border px-2 text-xs font-medium text-foreground hover:bg-background">
                <X className="h-3.5 w-3.5" />
                All departments
              </button>
            )}
          </div>
        </div>
        {showEsc ? <EscalationTable rows={escRows} /> : <DeptTable rows={deptRows} data={data} showDept={!sel} />}
      </section>
    </div>
  );
}
