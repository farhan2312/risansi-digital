"use client";

import Link from "next/link";
import { AlertTriangle, CalendarClock, Gauge, IndianRupee, PackageOpen, PauseCircle } from "lucide-react";
import type { DeptRow, PumpDashboard, PumpRepStage, PumpStage, PumpTypeRow } from "@/lib/pump-dashboard";
import { ChartCard, Donut, DonutTiles, HBars, DeptStatusPies, StackBar, VizStyles, type Datum } from "./charts";
import { FlowSankey, MoneyLanes, ParallelLanes, PUMP_FLOW } from "./flow-sankey";
import { IntakeCard, Metric, RepCard, WatchHoldCards, ZoneClientCards, dispatchData, money, type RepGroup } from "./shared";

/** The pipeline as one blue ramp, earliest lightest; a hold in orange, lot out in violet. */
const STAGE_COLOR: Record<PumpStage, string> = {
  "Only Billing": "var(--viz-gray)",
  "No EC yet": "var(--viz-gray)",
  "Date awaited": "var(--viz-seq-1)",
  "In plan": "var(--viz-seq-2)",
  "Partial ready": "var(--viz-seq-3)",
  "Fully ready, not assembled": "var(--viz-seq-4)",
  "Partial assembled": "var(--viz-seq-5)",
  "Assembled, not packed": "var(--viz-seq-6)",
  "Partially packed": "var(--viz-seq-7)",
  "Fully packed": "var(--viz-seq-7)",
  "Planning hold": "var(--viz-yellow)",
  "On hold": "var(--viz-red)",
  "Pending": "var(--viz-seq-8)",
  "Dispatch hold": "var(--viz-orange)",
  "LOT dispatch": "var(--viz-violet)",
  "LOT dispatch - Pending": "var(--viz-blue)",
  "Fully dispatch": "var(--viz-aqua)",
  "Cancelled / Diverted": "var(--viz-gray)",
};

/** By Rep's colours: the stages', and its Assembly and Packing pending columns. */
const REP_COLOR: Record<PumpRepStage, string> = { ...STAGE_COLOR, "Assembly pending": "var(--viz-seq-4)", "Packing pending": "var(--viz-seq-6)" };

/** The By Rep table's columns: Planning, Assembly, Packing, then Dispatch — each department's own cards. */
const REP_GROUPS: RepGroup<PumpRepStage>[] = [
  {
    title: "Planning",
    cols: [
      { stage: "Date awaited", label: "Date awaited" },
      { stage: "In plan", label: "In plan" },
      { stage: "Partial ready", label: "Partial ready" },
      { stage: "Fully ready, not assembled", label: "Fully ready, not assembled" },
      { stage: "Planning hold", label: "Planning hold", tone: "rose" },
    ],
  },
  {
    title: "Assembly",
    cols: [
      { stage: "Assembly pending", label: "Assembly pending" },
      { stage: "Partial assembled", label: "Partial assembled" },
      { stage: "Assembled, not packed", label: "Fully assembled" },
    ],
  },
  {
    title: "Packing",
    cols: [
      { stage: "Packing pending", label: "Packing pending" },
      { stage: "Partially packed", label: "Partially packed" },
      { stage: "Fully packed", label: "Fully packed" },
    ],
    noSlip: true,
  },
  {
    title: "Dispatch",
    cols: [
      { stage: "Pending", label: "Pending" },
      { stage: "Dispatch hold", label: "Dispatch hold", tone: "orange" },
      { stage: "LOT dispatch", label: "LOT dispatch" },
      { stage: "LOT dispatch - Pending", label: "LOT dispatch - Pending" },
      { stage: "Fully dispatch", label: "Fully dispatch", tone: "aqua" },
      { stage: "Cancelled / Diverted", label: "Cancelled", tone: "rose" },
    ],
  },
];

/** A department's standing, in the order work moves: done, under way, not started, not needed. */
const STANDING = [
  { key: "done", label: "Done", color: "var(--viz-aqua)" },
  { key: "progress", label: "In progress", color: "var(--viz-blue)" },
  { key: "pending", label: "Not started", color: "var(--viz-yellow)" },
  { key: "hold", label: "Hold", color: "var(--viz-red)" },
  { key: "na", label: "Not needed", color: "var(--viz-gray)" },
] as const;

/** Each department on every SO but the cancelled and diverted: a bar of where they stand, and the counts. */
function DeptProgress({ depts, total, noEc }: { depts: DeptRow[]; total: number; noEc: number }) {
  const th = "px-2 py-2 text-right text-[11px] font-semibold uppercase tracking-wide text-muted";
  return (
    <div className="overflow-x-auto">
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {STANDING.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-card-border">
            <th className={`${th} text-left`}>Department</th>
            <th className={`${th} w-[38%] text-left`}>SOs</th>
            {STANDING.map((s) => (
              <th key={s.key} className={th}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {depts.map((d) => (
            <tr key={d.key} className="border-b border-card-border/60 hover:bg-background/60">
              <td className="whitespace-nowrap px-2 py-2.5 font-medium text-foreground">
                {d.href ? (
                  <Link href={d.href} className="hover:text-primary hover:underline">
                    {d.label}
                  </Link>
                ) : (
                  d.label
                )}
              </td>
              <td className="px-2 py-2.5">
                <StackBar title={d.label} parts={STANDING.map((s) => ({ label: s.label, count: d[s.key], color: s.color }))} />
              </td>
              {STANDING.map((s) => (
                <td key={s.key} className={`px-2 py-2.5 text-right tabular-nums ${d[s.key] ? "text-foreground" : "text-muted-foreground"}`}>
                  {d[s.key] || "·"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted">
        All {total} SOs, fully dispatched included (cancelled and diverted left out), each department read as on its own page
        {noEc > 0 ? `; the ${noEc} with no EC yet are at no department and counted in none` : ""}. Purchase and Quality have no work on an SO
        without BOI or Quality.
      </p>
    </div>
  );
}

const nfIn = new Intl.NumberFormat("en-IN");

/** Each Pump Type: its SOs, open SOs, ECs and pumps, a bar of its share of the ECs. */
function PumpTypes({ rows }: { rows: PumpTypeRow[] }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">No pump EC on these SOs.</p>;
  const ecs = Math.max(1, rows.reduce((a, r) => a + r.ecs, 0));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
            <th className="py-1.5 pr-3 font-semibold">Pump type</th>
            <th className="px-3 py-1.5 text-right font-semibold">SOs</th>
            <th className="px-3 py-1.5 text-right font-semibold">Open SOs</th>
            <th className="px-3 py-1.5 text-right font-semibold">ECs</th>
            <th className="px-3 py-1.5 text-right font-semibold">Pumps</th>
            <th className="w-1/3 py-1.5 pl-3 font-semibold">Share of ECs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-card-border">
              <td className={`py-2 pr-3 font-semibold ${r.label === "Not set" ? "text-muted" : "text-foreground"}`}>{r.label}</td>
              <td className="px-3 py-2 text-right tabular-nums">{nfIn.format(r.sos)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{nfIn.format(r.open)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{nfIn.format(r.ecs)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{nfIn.format(r.pumps)}</td>
              <td className="py-2 pl-3">
                <div className="flex items-center gap-2">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--viz-grid)]">
                    <span className="block h-full rounded-full" style={{ width: `${(r.ecs / ecs) * 100}%`, background: r.label === "Not set" ? "var(--viz-gray)" : "var(--viz-blue)" }} />
                  </div>
                  <span className="w-10 text-right text-xs tabular-nums text-muted">{Math.round((r.ecs / ecs) * 100)}%</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted">An SO with ECs of more than one pump type counts under each. Cancelled and diverted SOs left out; open: not fully dispatched.</p>
    </div>
  );
}

export function PumpDashboardView({ data }: { data: PumpDashboard }) {
  const m = data.metrics;
  // Each GAD stage keeps its colour, whichever stages are present.
  const GAD_COLORS: Record<string, string> = {
    Pending: "var(--viz-yellow)",
    Resubmit: "var(--viz-red)",
    "Sent to client – approval pending": "var(--viz-orange)",
    "Approved by client": "var(--viz-blue)",
    "Issued to planning": "var(--viz-violet)",
    "Closed by Drawing": "var(--viz-aqua)",
  };
  const gad: Datum[] = data.gad.map((g) => ({ ...g, color: GAD_COLORS[g.label] ?? "var(--viz-gray)" }));
  const boi: Datum[] = [
    { label: "Received", count: data.boi.received, color: "var(--viz-aqua)" },
    { label: "To come", count: data.boi.pending, color: "var(--viz-yellow)" },
  ];
  const qc: Datum[] = [
    { label: "Submitted", count: data.qc.submitted, color: "var(--viz-aqua)" },
    { label: "Pending", count: data.qc.pending, color: "var(--viz-yellow)" },
  ];

  return (
    <div className="viz space-y-5">
      <VizStyles />

      {/* Performance at a glance. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Metric
          icon={<PackageOpen className="h-5 w-5" />}
          label="SOs"
          value={String(m.sos)}
          sub={`${m.ecs} pump ECs · ${m.pumps} pumps · ${m.open} not fully dispatched · ${m.closed} cancelled / diverted`}
        />
        <Metric
          icon={<Gauge className="h-5 w-5" />}
          label="On-time dispatch"
          value={m.onTimeRate === null ? "—" : `${Math.round(m.onTimeRate * 100)}%`}
          sub={`of ${m.onTimeMeasured} dispatched SOs, vs delivery date`}
          tone={m.onTimeRate === null ? "default" : m.onTimeRate >= 0.7 ? "good" : m.onTimeRate >= 0.4 ? "warn" : "bad"}
        />
        <Metric icon={<AlertTriangle className="h-5 w-5" />} label="Late vs delivery date" value={String(m.late)} sub="dispatched late, or past it and not out" tone={m.late ? "bad" : "good"} />
        <Metric icon={<CalendarClock className="h-5 w-5" />} label="Due in 7 days" value={String(m.dueThisWeek)} sub="delivery date this week" tone={m.dueThisWeek ? "warn" : "default"} />
        <Metric icon={<PauseCircle className="h-5 w-5" />} label="On hold" value={String(m.holds)} sub="Order Making, CV, Accounts or Dispatch" tone={m.holds ? "warn" : "good"} />
        <Metric icon={<IndianRupee className="h-5 w-5" />} label="Order value" value={money(m.value)} sub="all SOs, cancelled included, in INR" />
        <Metric icon={<IndianRupee className="h-5 w-5" />} label="Gross order value" value={money(m.gross)} sub="with GST, all SOs, in INR" />
      </div>

      {/* How the SOs travel: through each department to where each is now. */}
      <ChartCard title="How the SOs flow" sub="Every pump SO in view, from all of them through Planning, Assembly, Packing and Dispatch to where each one is now">
        <FlowSankey stages={data.stages} ecStages={data.ecStages} spec={PUMP_FLOW} colors={STAGE_COLOR} kind="pump" />
        <ParallelLanes depts={data.depts} noEc={data.noEc} />
        <MoneyLanes lanes={data.money} total={m.sos} />
      </ChartCard>

      {/* Every department on all SOs but the cancelled and diverted. */}
      <ChartCard title="Department progress" sub="Where each department stands on all pump SOs">
        <DeptProgress depts={data.depts} total={m.sos - m.closed} noEc={data.noEc} />
      </ChartCard>

      <ChartCard title="Pump types" sub="SOs, ECs and pumps by each EC's Pump Type">
        <PumpTypes rows={data.pumpTypes} />
      </ChartCard>

      {/* Where the SOs stand, and how dispatch has gone. */}
      <div className="grid gap-5 lg:grid-cols-2">
        <DeptStatusPies planning={data.deptCards.planning} assembly={data.deptCards.assembly} kind="pump" />
        <ChartCard title="Dispatch status" sub="All SOs in view" className="lg:col-span-2">
          <DonutTiles data={dispatchData(data.dispatchMix)} centerLabel="SOs" />
        </ChartCard>
      </div>

      {/* Before Planning: drawings, bought-out items and Quality's documents. */}
      <div className="grid gap-5 lg:grid-cols-3">
        <ChartCard title="Drawing" sub="All SOs: closed by Drawing, or the GAD stage holding them back">
          {gad.length === 0 ? <p className="py-6 text-center text-sm text-muted">No SO has a pump EC yet.</p> : <HBars data={gad} />}
        </ChartCard>
        <ChartCard title="Purchase · BOI items" sub="Bought-out items on all SOs with BOI">
          <Donut data={boi} centerLabel="items" />
        </ChartCard>
        <ChartCard title="Quality · documents" sub="Pump ECs assembled (part or full) on SOs with Quality Required = Yes, as on Quality's page">
          <Donut data={qc} centerLabel="ECs" />
        </ChartCard>
      </div>

      <IntakeCard intake={data.intake} kind="Pump" />
      <RepCard reps={data.reps} groups={REP_GROUPS} colors={REP_COLOR} />
      <ZoneClientCards zones={data.zones} clients={data.clients} />
      <WatchHoldCards watch={data.watch} holds={data.holds} colors={STAGE_COLOR} />
    </div>
  );
}
