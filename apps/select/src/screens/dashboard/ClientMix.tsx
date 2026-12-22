"use client";

import { useState, type ReactNode } from "react";
import { Globe, Grid3x3, MapPin, Users } from "lucide-react";
import { DonutChart, fmtNum } from "../../components/charts/charts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import type { DashboardData } from "../../services/dashboardService";

// Dashboard "Client mix": who the enquiries in scope are for - order type,
// market type and zone as donuts, primary reps with their enquiries' status,
// and a rep x zone heatmap. Follows the Dashboard's filters, period and scope.

// Status colours: the validated chart tokens (src/index.css --chart-*), as the badges mean them.
const STATUS = [
  { key: "pending", label: "Pending", color: "var(--chart-pending)" },
  { key: "inProgress", label: "In progress", color: "var(--chart-progress)" },
  { key: "hold", label: "On hold", color: "var(--chart-hold)" },
  { key: "completed", label: "Completed", color: "var(--chart-done)" },
  { key: "sentToClient", label: "Sent to client", color: "var(--chart-sent)" },
  { key: "notQuoted", label: "Not quoted", color: "var(--chart-none)" },
  { key: "regret", label: "Regret", color: "var(--chart-regret)" },
] as const;

const NOT_SET = "Not set";

/** A dashboard section: a Card with its title, subtitle and icon in the header. */
function Section({ icon, title, subtitle, className, children }: { icon: ReactNode; title: string; subtitle?: string; className?: string; children: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5">{icon}</span>
          <div className="min-w-0">
            <CardTitle>{title}</CardTitle>
            {subtitle && <CardDescription className="truncate">{subtitle}</CardDescription>}
          </div>
        </div>
      </CardHeader>
      <CardContent className="py-4">{children}</CardContent>
    </Card>
  );
}

function Empty() {
  return <p className="py-8 text-center text-[12.5px] text-muted-foreground">Nothing in this period</p>;
}

// The two rep cards line up row for row (user, 2026-12-04): the same header, rep and
// total rows, then each card's legend.
const ROW = "h-9";
const HEAD_ROW = "h-7";
const head = "text-[11px] font-medium tracking-wide text-muted-foreground uppercase";

/** A stacked status bar; length = total / max. */
function StatusBar({ counts, total, max }: { counts: Record<(typeof STATUS)[number]["key"], number>; total: number; max: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-muted">
      <div className="flex h-full gap-[2px] transition-[width] duration-500" style={{ width: `${(total / max) * 100}%` }}>
        {STATUS.map((s) =>
          counts[s.key] > 0 ? (
            <span key={s.key} title={`${s.label}: ${counts[s.key]}`} style={{ width: `${(counts[s.key] / total) * 100}%`, background: s.color }} className="h-full first:rounded-l-full last:rounded-r-[4px]" />
          ) : null,
        )}
      </div>
    </div>
  );
}

function RepBars({ reps }: { reps: DashboardData["mix"]["reps"] }) {
  if (reps.length === 0) return <Empty />;
  const max = Math.max(1, ...reps.map((r) => r.total));
  const all = Object.fromEntries(STATUS.map((s) => [s.key, reps.reduce((t, r) => t + r[s.key], 0)])) as Record<(typeof STATUS)[number]["key"], number>;
  const allTotal = reps.reduce((t, r) => t + r.total, 0);
  return (
    <div>
      <div className={`flex items-center justify-between ${HEAD_ROW} ${head}`}>
        <span>Rep</span>
        <span>Enquiries</span>
      </div>
      <ul>
        {reps.map((r) => (
          <li key={r.label} className={`flex ${ROW} flex-col justify-center gap-1`}>
            <div className="flex items-baseline justify-between gap-3 text-[12.5px] leading-none">
              <span className={`min-w-0 truncate ${r.label === NOT_SET ? "text-muted-foreground italic" : "font-medium text-foreground"}`}>{r.label}</span>
              <span className="shrink-0 font-mono font-semibold text-foreground tabular-nums">{fmtNum(r.total)}</span>
            </div>
            {/* Bar length = share of the busiest rep; segments = status, 2px surface gap between them. */}
            <StatusBar counts={r} total={r.total} max={max} />
          </li>
        ))}
      </ul>
      <div className={`flex ${ROW} flex-col justify-center gap-1 border-t border-border`}>
        <div className="flex items-baseline justify-between gap-3 text-[12.5px] leading-none">
          <span className={head}>Total</span>
          <span className="shrink-0 font-mono font-semibold text-foreground tabular-nums">{fmtNum(allTotal)}</span>
        </div>
        <StatusBar counts={all} total={Math.max(1, allTotal)} max={Math.max(1, allTotal)} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-3 text-[11px] text-muted-foreground">
        {STATUS.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="size-2 rounded-[2px]" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Heat on a square-root scale, so a 1 next to a 47 still shows. */
const heat = (n: number, max: number) => (n > 0 ? Math.sqrt(n / max) : 0);
const tile = (ratio: number) => `color-mix(in srgb, var(--chart-1) ${Math.round(12 + ratio * 88)}%, var(--sc-card))`;

function RepZoneHeatmap({ mix }: { mix: DashboardData["mix"] }) {
  const [hover, setHover] = useState<{ rep: string; zone: string } | null>(null);
  const reps = mix.reps.map((r) => r.label);
  const zones = mix.zones.map((z) => z.label);
  if (reps.length === 0 || zones.length === 0) return <Empty />;
  const at = new Map(mix.repZone.map((c) => [`${c.rep}|${c.zone}`, c.count]));
  const max = Math.max(1, ...mix.repZone.map((c) => c.count));
  const zoneTotal = (z: string) => reps.reduce((t, r) => t + (at.get(`${r}|${z}`) ?? 0), 0);
  const allTotal = mix.reps.reduce((t, r) => t + r.total, 0);
  const lit = (rep?: string, zone?: string) => hover !== null && (rep === undefined || hover.rep === rep) && (zone === undefined || hover.zone === zone);
  return (
    <div className="overflow-x-auto" onMouseLeave={() => setHover(null)}>
      <table className="w-full border-separate border-spacing-0 text-[12px]">
        <thead>
          <tr className={HEAD_ROW}>
            <th className={`w-[1%] pr-3 text-left whitespace-nowrap ${head}`}>Rep \ Zone</th>
            {zones.map((z) => (
              <th
                key={z}
                className={`min-w-[60px] px-1 text-center text-[11px] font-medium whitespace-nowrap transition-colors ${
                  lit(undefined, z) ? "text-primary" : z === NOT_SET ? "text-muted-foreground italic" : "text-foreground"
                }`}
              >
                {z}
              </th>
            ))}
            <th className={`w-[64px] text-center ${head}`}>Total</th>
          </tr>
        </thead>
        <tbody>
          {mix.reps.map((r) => (
            <tr key={r.label} className={ROW}>
              <td
                className={`max-w-[170px] truncate pr-3 whitespace-nowrap transition-colors ${
                  lit(r.label) ? "text-primary" : r.label === NOT_SET ? "text-muted-foreground italic" : "font-medium text-foreground"
                }`}
                title={r.label}
              >
                {r.label}
              </td>
              {zones.map((z) => {
                const n = at.get(`${r.label}|${z}`) ?? 0;
                const ratio = heat(n, max);
                const share = r.total > 0 ? Math.round((n / r.total) * 100) : 0;
                return (
                  <td key={z} className="p-[2px]" onMouseEnter={() => setHover({ rep: r.label, zone: z })}>
                    <div
                      title={`${r.label} · ${z}: ${n} enquir${n === 1 ? "y" : "ies"}${n ? ` (${share}% of the rep's)` : ""}`}
                      className={`relative flex h-8 items-center justify-center rounded-md font-mono text-[12px] font-semibold tabular-nums transition-[box-shadow,transform] duration-150 ${
                        n === 0 ? "bg-muted/50 text-muted-foreground/50" : ratio > 0.6 ? "text-white shadow-sm" : "text-foreground"
                      } ${hover?.rep === r.label && hover?.zone === z ? "z-10 scale-[1.06] ring-2 ring-primary/60" : lit(r.label) || lit(undefined, z) ? "ring-1 ring-primary/25" : ""}`}
                      style={n > 0 ? { background: tile(ratio) } : undefined}
                    >
                      {n || "–"}
                    </div>
                  </td>
                );
              })}
              <td className="p-[2px]">
                <div className={`flex h-8 items-center justify-center rounded-md font-mono font-semibold tabular-nums transition-colors ${lit(r.label) ? "bg-primary/10 text-primary" : "bg-muted/70 text-foreground"}`}>
                  {fmtNum(r.total)}
                </div>
              </td>
            </tr>
          ))}
          <tr className={ROW}>
            <td className={`border-t border-border pr-3 ${head}`}>Total</td>
            {zones.map((z) => (
              <td key={z} className="border-t border-border p-[2px]">
                <div className={`flex h-8 items-center justify-center rounded-md font-mono font-semibold tabular-nums transition-colors ${lit(undefined, z) ? "bg-primary/10 text-primary" : "bg-muted/70 text-foreground"}`}>
                  {fmtNum(zoneTotal(z))}
                </div>
              </td>
            ))}
            <td className="border-t border-border p-[2px]">
              <div className="flex h-8 items-center justify-center rounded-md bg-primary/10 font-mono font-semibold text-primary tabular-nums">{fmtNum(allTotal)}</div>
            </td>
          </tr>
        </tbody>
      </table>
      {/* The scale, where the rep bars keep their status legend. */}
      <div className="mt-2 flex items-center justify-end gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
        <span>Fewer</span>
        {[0.1, 0.3, 0.5, 0.7, 0.9, 1].map((r) => (
          <span key={r} className="h-2.5 w-5 rounded-[3px]" style={{ background: tile(r) }} />
        ))}
        <span>More · busiest cell {fmtNum(max)}</span>
      </div>
    </div>
  );
}

export default function ClientMix({ mix }: { mix: DashboardData["mix"] }) {
  const donut = (items: { label: string; count: number }[], center: string, colors?: Record<string, string>) =>
    items.length === 0 ? <Empty /> : <DonutChart items={items} centerLabel={center} size={136} colors={{ [NOT_SET]: "var(--chart-none)", ...colors }} />;

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Section icon={<Globe />} title="Market type" subtitle="Domestic vs export clients">
          {/* Two series: categorical slots 1 and 2 in fixed order. */}
          {donut(mix.markets, "enquiries", { Domestic: "var(--chart-1)", Export: "var(--chart-2)" })}
        </Section>
        <Section icon={<MapPin />} title="Zone" subtitle="Where the clients are">
          {donut(mix.zones, "enquiries")}
        </Section>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Section icon={<Users />} title="Primary reps" subtitle="Enquiries per client rep, by status">
          <RepBars reps={mix.reps} />
        </Section>
        <Section className="xl:col-span-2" icon={<Grid3x3 />} title="Reps × zone" subtitle="How many enquiries each rep has in each zone">
          <RepZoneHeatmap mix={mix} />
        </Section>
      </div>
    </div>
  );
}
