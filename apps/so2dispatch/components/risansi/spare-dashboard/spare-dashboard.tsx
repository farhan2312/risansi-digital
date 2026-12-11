"use client";

import { AlertTriangle, CalendarClock, Gauge, IndianRupee, PackageOpen, PauseCircle } from "lucide-react";
import type { RepStage, SpareDashboard, Stage } from "@/lib/spare-dashboard";
import { ChartCard, DonutTiles, DeptStatusPies, VizStyles } from "./charts";
import { FlowSankey, MoneyLanes, SPARE_FLOW } from "./flow-sankey";
import { IntakeCard, Metric, RepCard, WatchHoldCards, ZoneClientCards, dispatchData, money, type RepGroup } from "./shared";

/** Each open stage's colour: the pipeline as one blue ramp, earliest lightest; a hold in orange. */
const STAGE_COLOR: Record<Stage, string> = {
  "Only Billing": "var(--viz-gray)",
  "No EC yet": "var(--viz-gray)",
  "Date awaited": "var(--viz-seq-1)",
  "In plan": "var(--viz-seq-2)",
  "Partial ready": "var(--viz-seq-3)",
  "Fully ready, not packed": "var(--viz-seq-4)",
  "Fully packed": "var(--viz-seq-5)",
  "Planning hold": "var(--viz-yellow)",
  "On hold": "var(--viz-red)",
  "Pending": "var(--viz-seq-6)",
  "Dispatch hold": "var(--viz-orange)",
  "LOT dispatch": "var(--viz-seq-6)",
  "LOT dispatch - Pending": "var(--viz-blue)",
  "Fully dispatch": "var(--viz-aqua)",
  "Cancelled / Diverted": "var(--viz-gray)",
};

/** The By Rep table's columns: Planning, then Packing, then Dispatch. */
/** By Rep's colours: the stages', and its Packing pending / Partially packed columns. */
const REP_COLOR: Record<RepStage, string> = { ...STAGE_COLOR, "Packing pending": "var(--viz-seq-5)", "Partially packed": "var(--viz-seq-6)" };

const REP_GROUPS: RepGroup<RepStage>[] = [
  {
    title: "Planning",
    cols: [
      { stage: "Date awaited", label: "Date awaited" },
      { stage: "In plan", label: "In plan" },
      { stage: "Partial ready", label: "Partial ready" },
      { stage: "Fully ready, not packed", label: "Fully ready, not packed" },
      { stage: "Planning hold", label: "Planning hold", tone: "rose" },
    ],
  },
  {
    title: "Packing",
    cols: [
      { stage: "Packing pending", label: "Pending" },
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

export function SpareDashboardView({ data }: { data: SpareDashboard }) {
  const m = data.metrics;

  return (
    <div className="viz space-y-5">
      <VizStyles />

      {/* Performance at a glance. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Metric
          icon={<PackageOpen className="h-5 w-5" />}
          label="SOs"
          value={String(m.sos)}
          sub={`${m.open} not fully dispatched · ${m.closed} cancelled / diverted`}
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
      <ChartCard
        title="How the SOs flow"
        sub="Every Spare SO in view, from all of them through Planning, Packing and Dispatch to where each one is now (a Spare has no Drawing, Purchase, Quality or Assembly)"
      >
        <FlowSankey stages={data.stages} ecStages={data.ecStages} spec={SPARE_FLOW} colors={STAGE_COLOR} kind="spare" />
        <MoneyLanes lanes={data.money} total={m.sos} />
      </ChartCard>

      {/* Where the open SOs stand, and how dispatch has gone. */}
      <div className="grid gap-5 lg:grid-cols-2">
        <DeptStatusPies planning={data.deptCards.planning} assembly={data.deptCards.assembly} kind="spare" />
        <ChartCard title="Dispatch status" sub="All SOs in view" className="">
          <DonutTiles data={dispatchData(data.dispatchMix)} centerLabel="SOs" />
        </ChartCard>
      </div>

      <IntakeCard intake={data.intake} kind="Spare" />
      <RepCard reps={data.reps} groups={REP_GROUPS} colors={REP_COLOR} />
      <ZoneClientCards zones={data.zones} clients={data.clients} />
      <WatchHoldCards watch={data.watch} holds={data.holds} colors={STAGE_COLOR} />
    </div>
  );
}
