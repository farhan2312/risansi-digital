"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BarChart3, ExternalLink, FileDown, Loader2, X } from "lucide-react";
import { Card, Empty, VIZ_TOKENS } from "./audit-overview";
import {
  DISPATCH_KINDS,
  KIND_LABEL,
  addFigures,
  fmtNum,
  inrAxis,
  inrFull,
  inrShort,
  monthLabel,
  niceAxis,
  onTimePct,
  parseSummaryPeriod,
  quickPeriods,
  thisMonthIst,
  type DispatchKind,
  type DispatchSummary,
  type KindFigures,
  type RankRow,
} from "@/lib/dispatch-summary-shared";

const ROUTE = "/risansi/dispatch-plan/summary";
/** Pump and Spare keep their colour in every chart. */
const KIND_COLOR: Record<DispatchKind, string> = { pump: "var(--viz-1)", spare: "var(--viz-2)" };

const pctText = (f: KindFigures) => {
  const p = onTimePct(f);
  return p === null ? "—" : `${p}%`;
};
const daysText = (f: KindFigures) => (f.avgDays === null ? "—" : `${Math.round(f.avgDays)} d`);

/**
 * The month-wise Pump & Spare dispatch summary: a button opening a pop-up
 * with the period's figures, monthly charts, the month table and where it
 * went — and the same as a PDF to open or download. `valued` (the
 * Dashboard's) adds rupee values and client names; without it (the Dispatch
 * Plan's) it is quantities only, the server leaving the rest out.
 */
export function DispatchSummaryButton({ valued = false }: { valued?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          valued
            ? "inline-flex h-10 items-center gap-2 rounded-lg border border-input-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-background"
            : "inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F5496]/30 bg-surface px-3.5 text-sm font-semibold text-[#1F3864] shadow-sm transition-colors hover:bg-[#2F5496]/5 dark:text-blue-200"
        }
      >
        <BarChart3 className="h-4 w-4" />
        Dispatch summary
      </button>
      {open && <DispatchSummaryDialog valued={valued} onClose={() => setOpen(false)} />}
    </>
  );
}

function DispatchSummaryDialog({ valued, onClose }: { valued: boolean; onClose: () => void }) {
  const periods = useMemo(() => quickPeriods(), []);
  const current = useMemo(() => thisMonthIst(), []);
  const [pick, setPick] = useState({ from: periods[0].from, to: periods[0].to });
  // What is asked of the server: blanks filled in, a backwards pick swapped.
  const period = parseSummaryPeriod((k) => (k === "from" ? pick.from : k === "to" ? pick.to : null));
  const query = `from=${period.from}&to=${period.to}${valued ? "&view=full" : ""}`;
  const [cache, setCache] = useState<Record<string, DispatchSummary | "error">>({});
  const loaded = cache[query];
  const data = loaded && loaded !== "error" ? loaded : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  useEffect(() => {
    if (cache[query]) return;
    fetch(`${ROUTE}?format=json&${query}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: DispatchSummary) => setCache((c) => ({ ...c, [query]: d })))
      .catch(() => setCache((c) => ({ ...c, [query]: "error" })));
  }, [query, cache]);

  const headBtn = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-semibold text-white transition-colors hover:bg-white/25";
  const monthInput =
    "h-8 rounded-lg border border-card-border bg-surface px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Month-wise dispatch summary"
      data-plain-head
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[94vh] w-full max-w-[100rem] flex-col overflow-hidden rounded-t-2xl bg-background shadow-2xl ring-1 ring-black/5 sm:rounded-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#1F3864] to-[#2F5496] px-5 py-3.5 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <BarChart3 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold">Month-wise dispatch summary</h2>
              <p className="text-xs text-white/75">
                Pump &amp; Spare · {monthLabel(period.from)} – {monthLabel(period.to)} · by Dispatch Date
                {valued ? "" : " · quantities"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a href={`${ROUTE}?${query}`} target="_blank" rel="noopener" className={headBtn}>
              <ExternalLink className="h-4 w-4" />
              Open PDF
            </a>
            <a href={`${ROUTE}?${query}&download=1`} className={headBtn}>
              <FileDown className="h-4 w-4" />
              Download PDF
            </a>
            <button type="button" onClick={onClose} aria-label="Close" className="ml-1 rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-card-border bg-surface px-5 py-2.5">
          {periods.map((p) => {
            const on = p.from === period.from && p.to === period.to;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => setPick({ from: p.from, to: p.to })}
                className={`h-8 rounded-full px-3 text-sm font-medium transition-colors ${
                  on ? "bg-primary text-white" : "border border-card-border text-foreground hover:bg-foreground/5"
                }`}
              >
                {p.label}
              </button>
            );
          })}
          <span className="mx-1 hidden h-5 w-px bg-card-border sm:block" />
          <label className="flex items-center gap-1.5 text-xs text-muted">
            From
            <input type="month" value={pick.from} max={current} onChange={(e) => setPick((p) => ({ ...p, from: e.target.value }))} className={monthInput} />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            To
            <input type="month" value={pick.to} max={current} onChange={(e) => setPick((p) => ({ ...p, to: e.target.value }))} className={monthInput} />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {loaded === "error" ? (
            <Empty>Could not load the summary. Close and try again.</Empty>
          ) : !data ? (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : (
            <DispatchSummaryView data={data} />
          )}
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-card-border bg-surface p-4 pl-5 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold tabular-nums text-foreground">{value}</div>
      <div className="mt-0.5 truncate text-xs text-muted">{note}</div>
    </div>
  );
}

/** The pop-up's body: figures, charts and tables for one period. */
export function DispatchSummaryView({ data }: { data: DispatchSummary }) {
  const [rankKind, setRankKind] = useState<DispatchKind>("pump");
  const { pump, spare } = data.totals;
  const all = addFigures(pump, spare);
  const valued = data.valued;
  const months = data.months.map((m) => m.month);
  const series = (pick: (f: KindFigures) => number, kinds: DispatchKind[] = DISPATCH_KINDS) =>
    kinds.map((k) => ({ key: k, label: KIND_LABEL[k], color: KIND_COLOR[k], values: data.months.map((m) => pick(m[k])) }));

  return (
    <div className="audit-viz space-y-4">
      <style>{VIZ_TOKENS}</style>
      {!all.dispatches ? (
        <Empty>Nothing dispatched in this period.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Tile label="Pumps dispatched" value={fmtNum(pump.qty)} note={`${fmtNum(pump.sos)} pump SOs`} />
            {valued ? (
              <>
                <Tile label="Pump value" value={inrShort(pump.value)} note={`${fmtNum(pump.dispatches)} dispatches`} />
                <Tile label="Spare value" value={inrShort(spare.value)} note={`${fmtNum(spare.qty)} items · ${fmtNum(spare.sos)} SOs`} />
                <Tile
                  label="Total value"
                  value={inrShort(all.value)}
                  note={all.challans ? `+ ${inrShort(all.challanValue)} on ${fmtNum(all.challans)} challans` : "Invoice value"}
                />
              </>
            ) : (
              <Tile label="Spare quantity" value={fmtNum(spare.qty)} note={`${fmtNum(spare.sos)} spare SOs`} />
            )}
            <Tile label="Dispatches" value={fmtNum(all.dispatches)} note={`Pump ${fmtNum(pump.dispatches)} · Spare ${fmtNum(spare.dispatches)}`} />
            {!valued && <Tile label="SOs dispatched" value={fmtNum(all.sos)} note={`Pump ${fmtNum(pump.sos)} · Spare ${fmtNum(spare.sos)}`} />}
            <Tile label="SOs fully dispatched" value={fmtNum(all.fullyDispatched)} note={`Pump ${fmtNum(pump.fullyDispatched)} · Spare ${fmtNum(spare.fullyDispatched)}`} />
            <Tile label="On time" value={pctText(all)} note={`Pump ${pctText(pump)} · Spare ${pctText(spare)}`} />
            {!valued && <Tile label="Avg SO to dispatch" value={daysText(all)} note={`Pump ${daysText(pump)} · Spare ${daysText(spare)}`} />}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {valued ? (
              <Card title="Invoice value by month" subtitle="Pump and Spare, by Dispatch Date" className="lg:col-span-2">
                <MonthBars months={months} series={series((f) => f.value)} fmt={inrFull} axis={(n) => inrAxis(n)} />
              </Card>
            ) : (
              <Card title="Dispatches by month" subtitle="Invoices and challans with a Dispatch Date" className="lg:col-span-2">
                <MonthBars months={months} series={series((f) => f.dispatches)} fmt={fmtNum} axis={fmtNum} />
              </Card>
            )}
            <Card title="Pumps dispatched by month" subtitle="Quantity on Pump SOs' invoices">
              <MonthBars months={months} series={series((f) => f.qty, ["pump"])} fmt={fmtNum} axis={fmtNum} />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {valued ? (
              <Card title="Dispatches by month" subtitle="Invoices and challans with a Dispatch Date" className="lg:col-span-2">
                <MonthBars months={months} series={series((f) => f.dispatches)} fmt={fmtNum} axis={fmtNum} />
              </Card>
            ) : (
              <Card title="Spare quantity by month" subtitle="Quantity on Spare SOs' invoices" className="lg:col-span-2">
                <MonthBars months={months} series={series((f) => f.qty, ["spare"])} fmt={fmtNum} axis={fmtNum} />
              </Card>
            )}
            <Card title="Pump and Spare over the period">
              <KindCompare pump={pump} spare={spare} valued={valued} />
            </Card>
          </div>

          <Card title="Month by month" subtitle={valued ? "Value is the invoice value as entered; challans shown apart" : "Dispatches, SOs and quantity"}>
            <MonthTable data={data} />
          </Card>

          <div className={`grid gap-4 ${valued ? "lg:grid-cols-2" : ""}`}>
            {valued && (
              <Card title="Top clients" subtitle="By invoice value" action={<KindToggle value={rankKind} onChange={setRankKind} />}>
                <RankBars rows={data.clients[rankKind]} kind={rankKind} valued limit={10} noun="clients" />
              </Card>
            )}
            <Card title="By zone" subtitle={valued ? "By invoice value" : "By quantity"} action={<KindToggle value={rankKind} onChange={setRankKind} />}>
              <RankBars rows={data.zones[rankKind]} kind={rankKind} valued={valued} noun="zones" />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function KindToggle({ value, onChange }: { value: DispatchKind; onChange: (k: DispatchKind) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-card-border p-0.5">
      {DISPATCH_KINDS.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(k)}
          className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${value === k ? "bg-primary text-white" : "text-muted hover:text-foreground"}`}
        >
          {KIND_LABEL[k]}
        </button>
      ))}
    </div>
  );
}

/** The plot's height, in pixels: bars and gridlines are placed by it. */
const PLOT_H = 220;

/**
 * Bars by month on one baseline — a bar per series, side by side with a 2px
 * gap — the axis on the left. Hovering a month (its whole column) shows its
 * figures. The column's padding is in pixels: a percentage would be of the
 * whole chart's width and leave the bars none.
 */
function MonthBars({
  months,
  series,
  fmt,
  axis,
}: {
  months: string[];
  series: { key: string; label: string; color: string; values: number[] }[];
  fmt: (n: number) => string;
  axis: (n: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const { top, step } = niceAxis(max);
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  const px = (v: number) => Math.round((Math.max(0, v) / top) * PLOT_H);

  return (
    <div>
      {series.length > 1 && (
        <div className="mb-2 flex justify-end gap-4 text-xs text-muted">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div className="flex" style={{ height: PLOT_H }}>
        <div className="relative w-16 shrink-0">
          {ticks.map((v) => (
            <span key={v} className="absolute right-2 translate-y-1/2 text-[10px] tabular-nums text-muted" style={{ bottom: px(v) }}>
              {axis(v)}
            </span>
          ))}
        </div>
        <div className="relative flex-1" style={{ height: PLOT_H }}>
          {ticks.map((v) => (
            <div
              key={v}
              className={`absolute inset-x-0 border-t ${v === 0 ? "border-[var(--viz-axis)]" : "border-[var(--viz-grid)]"}`}
              style={{ bottom: px(v) }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {months.map((m, i) => (
              <div
                key={m}
                className="relative flex min-w-0 flex-1 items-end justify-center gap-[2px] px-1.5"
                style={{ height: PLOT_H }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                {hover === i && <div className="absolute inset-0 rounded bg-foreground/[0.05]" />}
                {series.map((s) => {
                  const v = s.values[i] ?? 0;
                  return (
                    <div
                      key={s.key}
                      className="relative min-w-0 flex-1 rounded-t-[4px]"
                      style={{ height: v > 0 ? Math.max(2, px(v)) : 0, maxWidth: 24, backgroundColor: s.color }}
                    />
                  );
                })}
                {hover === i && (
                  <div
                    className={`pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-lg border border-card-border bg-surface px-3 py-2 text-xs shadow-lg ${
                      i < months.length / 2 ? "left-1/2" : "right-1/2"
                    }`}
                  >
                    <div className="mb-1 font-semibold text-foreground">{monthLabel(m)}</div>
                    {series.map((s) => (
                      <div key={s.key} className="flex items-center gap-2 text-muted">
                        <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
                        {s.label}
                        <span className="ml-auto pl-3 font-medium tabular-nums text-foreground">{fmt(s.values[i] ?? 0)}</span>
                      </div>
                    ))}
                    {series.length > 1 && (
                      <div className="mt-1 flex border-t border-card-border pt-1 text-muted">
                        Total
                        <span className="ml-auto pl-3 font-medium tabular-nums text-foreground">{fmt(series.reduce((t, s) => t + (s.values[i] ?? 0), 0))}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-16 mt-1.5 flex">
        {/* Month over year, so a narrow chart still has room for each. */}
        {months.map((m) => (
          <span key={m} className="min-w-0 flex-1 text-center text-[10px] leading-tight text-muted">
            {monthLabel(m).slice(0, 3)}
            <br />
            {m.slice(2, 4)}
          </span>
        ))}
      </div>
    </div>
  );
}

function KindCompare({ pump, spare, valued }: { pump: KindFigures; spare: KindFigures; valued: boolean }) {
  const all = addFigures(pump, spare);
  const rows: [string, (f: KindFigures) => string, boolean?][] = [
    ["Dispatches", (f) => fmtNum(f.dispatches)],
    ["SOs", (f) => fmtNum(f.sos)],
    ["Quantity", (f) => fmtNum(f.qty), true],
    ...(valued
      ? ([
          ["Invoice value", (f) => inrShort(f.value)],
          ["Challans", (f) => (f.challans ? `${fmtNum(f.challans)} · ${inrShort(f.challanValue)}` : "—")],
        ] as [string, (f: KindFigures) => string][])
      : ([["Challans", (f) => (f.challans ? fmtNum(f.challans) : "—")]] as [string, (f: KindFigures) => string][])),
    ["Fully dispatched", (f) => fmtNum(f.fullyDispatched)],
    ["On time", pctText],
    ["Avg SO to dispatch", daysText],
  ];
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-muted">
          <th className="pb-2 text-left font-medium" />
          {DISPATCH_KINDS.map((k) => (
            <th key={k} className="pb-2 pl-2 text-right font-medium">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: KIND_COLOR[k] }} />
                {KIND_LABEL[k]}
              </span>
            </th>
          ))}
          <th className="pb-2 pl-2 text-right font-medium">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, show, noTotal]) => (
          <tr key={label} className="border-t border-card-border">
            <td className="py-1.5 text-muted">{label}</td>
            <td className="py-1.5 pl-2 text-right tabular-nums text-foreground">{show(pump)}</td>
            <td className="py-1.5 pl-2 text-right tabular-nums text-foreground">{show(spare)}</td>
            <td className="py-1.5 pl-2 text-right font-medium tabular-nums text-foreground">{noTotal ? "—" : show(all)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MonthTable({ data }: { data: DispatchSummary }) {
  const valued = data.valued;
  const th = "px-3 py-2 text-right font-medium";
  const td = "px-3 py-2 text-right tabular-nums";
  const sep = "border-r border-card-border";
  const cells = (p: KindFigures, s: KindFigures) => {
    const t = addFigures(p, s);
    return (
      <>
        <td className={td}>{fmtNum(p.dispatches)}</td>
        <td className={td}>{fmtNum(p.sos)}</td>
        <td className={`${td} ${valued ? "" : sep}`}>{fmtNum(p.qty)}</td>
        {valued && <td className={`${td} ${sep}`}>{inrShort(p.value)}</td>}
        <td className={td}>{fmtNum(s.dispatches)}</td>
        <td className={td}>{fmtNum(s.sos)}</td>
        <td className={`${td} ${valued ? "" : sep}`}>{fmtNum(s.qty)}</td>
        {valued && <td className={`${td} ${sep}`}>{inrShort(s.value)}</td>}
        {valued ? <td className={`${td} font-medium`}>{inrShort(t.value)}</td> : <td className={`${td} font-medium`}>{fmtNum(t.dispatches)}</td>}
        <td className={td}>{t.challans ? (valued ? `${fmtNum(t.challans)} · ${inrShort(t.challanValue)}` : fmtNum(t.challans)) : "—"}</td>
        <td className={td}>{fmtNum(t.fullyDispatched)}</td>
        <td className={td}>{pctText(t)}</td>
      </>
    );
  };
  const span = valued ? 4 : 3;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem] text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th />
            <th colSpan={span} className={`${sep} px-3 pb-1 text-center font-semibold text-foreground`}>
              Pump
            </th>
            <th colSpan={span} className={`${sep} px-3 pb-1 text-center font-semibold text-foreground`}>
              Spare
            </th>
            <th colSpan={4} className="px-3 pb-1 text-center font-semibold text-foreground">
              Total
            </th>
          </tr>
          <tr className="border-b border-card-border">
            <th className="px-3 py-2 text-left font-medium">Month</th>
            <th className={th}>Dispatches</th>
            <th className={th}>SOs</th>
            <th className={`${th} ${valued ? "" : sep}`}>Pumps</th>
            {valued && <th className={`${th} ${sep}`}>Value</th>}
            <th className={th}>Dispatches</th>
            <th className={th}>SOs</th>
            <th className={`${th} ${valued ? "" : sep}`}>Qty</th>
            {valued && <th className={`${th} ${sep}`}>Value</th>}
            <th className={th}>{valued ? "Value" : "Dispatches"}</th>
            <th className={th}>Challans</th>
            <th className={th}>Fully dispatched</th>
            <th className={th}>On time</th>
          </tr>
        </thead>
        <tbody className="text-foreground">
          {data.months.map((m) => {
            const none = !m.pump.dispatches && !m.spare.dispatches;
            return (
              <tr key={m.month} className={`border-b border-card-border ${none ? "text-muted" : ""}`}>
                <td className="px-3 py-2 font-medium">{monthLabel(m.month)}</td>
                {cells(m.pump, m.spare)}
              </tr>
            );
          })}
          <tr className="bg-foreground/[0.03] font-semibold">
            <td className="px-3 py-2">Total</td>
            {cells(data.totals.pump, data.totals.spare)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function RankBars({ rows, kind, valued, limit, noun }: { rows: RankRow[]; kind: DispatchKind; valued: boolean; limit?: number; noun: string }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  const measure = (r: RankRow) => (valued ? r.value : r.qty);
  const max = Math.max(1, ...shown.map(measure));
  const unit = kind === "pump" ? "pumps" : "qty";
  if (!shown.length) return <Empty>No {KIND_LABEL[kind].toLowerCase()} dispatch in this period.</Empty>;
  return (
    <div>
      <ul className="space-y-2.5">
        {shown.map((r) => (
          <li key={r.label} className="grid grid-cols-[minmax(0,14rem)_1fr_5.5rem] items-center gap-3 text-xs">
            <span className="min-w-0">
              <span className="block truncate text-foreground" title={r.label}>
                {r.label}
              </span>
              <span className="text-muted">
                {fmtNum(r.sos)} SOs{valued ? ` · ${fmtNum(r.qty)} ${unit}` : ""}
              </span>
            </span>
            <span className="block h-2 overflow-hidden rounded-full bg-[var(--viz-grid)]">
              <span className="block h-full rounded-full" style={{ width: `${(measure(r) / max) * 100}%`, backgroundColor: KIND_COLOR[kind] }} />
            </span>
            <span className="text-right font-medium tabular-nums text-foreground">{valued ? inrShort(r.value) : `${fmtNum(r.qty)} ${unit}`}</span>
          </li>
        ))}
      </ul>
      {limit && rows.length > limit && (
        <p className="mt-3 text-xs text-muted">
          Top {limit} of {fmtNum(rows.length)} {noun}.
        </p>
      )}
    </div>
  );
}
