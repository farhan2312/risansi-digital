"use client";

import type { ReactNode } from "react";
import { Activity, CircleAlert, CircleCheck, CirclePause, Clock, FileText, FolderOpen } from "lucide-react";

import { KPI_FILTER_KEYS, type EnquiryFilters, type EnquiryKpis } from "../../lib/enquiry-filters";
import { Card } from "@/components/shadcn/card";
import { cn } from "@/lib/utils";

// Enquiries page KPI cards (user, 2026-12-03): enquiries only, no tags. A pump by its
// Technical and Commercial status, a spare by its one status; the order-type filter
// decides which show. Counted with the page's filters, scope and dates (but not the
// status ones), so picking a figure filters the list and the cards keep theirs;
// picking it again takes the filter off.

type Tone = "warning" | "info" | "success" | "danger" | "primary" | "hold";

const TONE_CHIP: Record<Tone, string> = {
  warning: "bg-warning/10 text-warning",
  info: "bg-info/10 text-info",
  success: "bg-success/10 text-success",
  danger: "bg-destructive/10 text-destructive",
  primary: "bg-primary/8 text-primary",
  hold: "bg-(--chart-hold)/10 text-(--chart-hold)",
};

type Cell = { label: string; value: number; sub?: string; filter?: EnquiryFilters; hint?: string };

const fmt = (n: number) => n.toLocaleString("en-IN");
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

/** The status / operation part of the filters, as the cards compare it. */
const kpiPart = (f: EnquiryFilters) => JSON.stringify(KPI_FILTER_KEYS.map((k) => f[k] ?? null));
const withoutKpi = (f: EnquiryFilters): EnquiryFilters => {
  const out = { ...f };
  for (const k of KPI_FILTER_KEYS) delete out[k];
  return out;
};

function KpiCard({
  label,
  icon,
  tone,
  cells,
  filters,
  onFilter,
}: {
  label: string;
  icon: ReactNode;
  tone: Tone;
  cells: Cell[];
  filters: EnquiryFilters;
  onFilter: (next: EnquiryFilters) => void;
}) {
  return (
    <Card className="flex h-full flex-col gap-1.5 p-2.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</div>
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5", TONE_CHIP[tone])}>{icon}</span>
      </div>
      <div className={cn("grid flex-1 gap-1.5", cells.length > 2 ? "grid-cols-3" : cells.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
        {cells.map((c) => {
          const active = c.filter !== undefined && kpiPart(filters) === kpiPart({ ...withoutKpi(filters), ...c.filter });
          const inner = (
            <>
              <span className="block truncate text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">{c.label}</span>
              <span className="mt-1 block font-mono text-[20px] leading-none font-semibold text-foreground tabular-nums">{fmt(c.value)}</span>
              {c.sub && <span className="mt-1 block truncate text-[11px] leading-snug text-muted-foreground">{c.sub}</span>}
            </>
          );
          return c.filter ? (
            <button
              key={c.label}
              type="button"
              aria-pressed={active}
              title={active ? "Take this filter off" : c.hint}
              onClick={() => onFilter(active ? withoutKpi(filters) : { ...withoutKpi(filters), ...c.filter })}
              className={cn(
                "min-w-0 rounded-md px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30",
                active ? "bg-primary/10 ring-1 ring-primary/40" : "bg-muted/60 hover:bg-primary/8",
              )}
            >
              {inner}
            </button>
          ) : (
            <div key={c.label} className="min-w-0 rounded-md px-2 py-1.5">
              {inner}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export default function EnquiryKpiCards({
  kpis,
  filters,
  onFilter,
}: {
  /** Undefined while the first page loads. */
  kpis: EnquiryKpis | undefined;
  filters: EnquiryFilters;
  onFilter: (next: EnquiryFilters) => void;
}) {
  const types = (filters.orderType ?? []).map((t) => t.toLowerCase());
  const showPump = types.length === 0 || types.includes("pump");
  const showSpare = types.length === 0 || types.includes("spare");
  const both = showPump && showSpare;
  // Seven cards with On hold (user, 2026-12-22): four a row once there is room.
  const grid = cn("mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2", both ? "lg:grid-cols-3 xl:grid-cols-4" : "lg:grid-cols-4 2xl:grid-cols-7");

  if (!kpis) {
    return (
      <div className={grid} aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="h-[92px] animate-pulse rounded-lg border border-border bg-card" />
        ))}
      </div>
    );
  }

  const { pumps, spares } = kpis;
  const total = (showPump ? pumps : 0) + (showSpare ? spares : 0);
  const n = (m: Record<string, number>, s: string) => m[s] ?? 0;

  // Pending / In progress / Completed: Technical and Commercial for pumps, the one status for spares.
  const statusCells = (status: string, label: string): Cell[] => [
    ...(showPump
      ? [
          {
            label: both ? "Pump · Tech." : "Technical",
            value: n(kpis.technical, status),
            sub: `${pct(n(kpis.technical, status), pumps)}% of pumps`,
            filter: { status: [status] },
            hint: `Show the pumps whose Technical status is ${label.toLowerCase()}`,
          },
          {
            label: both ? "Pump · Comm." : "Commercial",
            value: n(kpis.commercial, status),
            sub: `${pct(n(kpis.commercial, status), pumps)}% of pumps`,
            filter: { commercialStatus: [status] },
            hint: `Show the pumps whose Commercial status is ${label.toLowerCase()}`,
          },
        ]
      : []),
    ...(showSpare
      ? [
          {
            label: both ? "Spare" : "Enquiries",
            value: n(kpis.spare, status),
            sub: `${pct(n(kpis.spare, status), spares)}% of spares`,
            filter: { spareStatus: [status] },
            hint: `Show the ${label.toLowerCase()} spares`,
          },
        ]
      : []),
  ];

  // Not quoted / Regret: a pump's Technical status (as the Dashboard counts it), a spare's one status.
  const closedCell = (status: string, label: string): Cell => {
    const pump = showPump ? n(kpis.technical, status) : 0;
    const spare = showSpare ? n(kpis.spare, status) : 0;
    const value = pump + spare;
    return {
      label,
      value,
      // Pumps and spares both shown: the split, as Sent for mail (user, 2026-12-31).
      sub: both ? `${fmt(pump)} pumps · ${fmt(spare)} spares` : `${pct(value, total)}% of enquiries`,
      filter: { ...(showPump ? { status: [status] } : {}), ...(showSpare ? { spareStatus: [status] } : {}) },
      hint: `Show the ${label.toLowerCase()} enquiries`,
    };
  };

  const sentOp = (showPump ? kpis.sentToOperation.pump : 0) + (showSpare ? kpis.sentToOperation.spare : 0);
  const card = { filters, onFilter };

  return (
    <div className={grid}>
      <KpiCard
        {...card}
        label="Enquiries"
        icon={<FolderOpen />}
        tone="primary"
        cells={[
          { label: both ? "All" : "Enquiries", value: total, sub: "as filtered", filter: {}, hint: "Show every enquiry (no status filter)" },
          ...(both
            ? [
                { label: "Pumps", value: pumps, sub: `${pct(pumps, total)}%` },
                { label: "Spares", value: spares, sub: `${pct(spares, total)}%` },
              ]
            : []),
        ]}
      />
      <KpiCard {...card} label="Pending" icon={<Clock />} tone="warning" cells={statusCells("Pending", "Pending")} />
      <KpiCard {...card} label="In progress" icon={<Activity />} tone="info" cells={statusCells("In Progress", "In progress")} />
      {/* On Hold (user, 2026-12-22): Hold in place of Pending / In Progress / Completed while on Hold. */}
      <KpiCard {...card} label="On hold" icon={<CirclePause />} tone="hold" cells={statusCells("Hold", "On hold")} />
      <KpiCard {...card} label="Completed" icon={<CircleCheck />} tone="success" cells={statusCells("Completed", "Completed")} />
      <KpiCard
        {...card}
        label="Sent for mail"
        icon={<FileText />}
        tone="primary"
        cells={[
          {
            label: "Enquiries",
            value: sentOp,
            sub: both ? `${fmt(kpis.sentToOperation.pump)} pumps · ${fmt(kpis.sentToOperation.spare)} spares` : `${pct(sentOp, total)}% of enquiries`,
            filter: { operation: ["Sent for mail"] },
            hint: "Show the enquiries sent for mail",
          },
        ]}
      />
      <KpiCard {...card} label="Not quoted / Regret" icon={<CircleAlert />} tone="danger" cells={[closedCell("Not Quoted", "Not quoted"), closedCell("Regret", "Regret")]} />
    </div>
  );
}
