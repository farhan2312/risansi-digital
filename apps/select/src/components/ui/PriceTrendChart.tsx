/**
 * Shared bits of the master price-history pop-ups (Motor Master, Gearbox
 * Master → History): the trend chart, the % change badge and the formatters.
 */

/** "2026-05-22" -> "22.05.2026" (from the parts, so no time-zone shift). */
export const dotDate = (v: string | null | undefined, empty = "—"): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : empty;
};

export const money = (v: string | number | null | undefined): string => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—";
};

/** % change from `before` to `now`, or null when either is missing. */
export const pctChange = (now: string | number | null | undefined, before: string | number | null | undefined): number | null => {
  const a = Number(now);
  const b = Number(before);
  return before != null && now != null && a > 0 && b > 0 ? (a / b - 1) * 100 : null;
};

/** "+4.8%" — a rise in amber, a fall in green. */
export function PricePct({ v }: { v: number | null }) {
  if (v === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={`font-mono ${v > 0 ? "text-amber-700" : v < 0 ? "text-emerald-700" : "text-muted-foreground"}`}>
      {v > 0 ? "+" : ""}
      {v.toFixed(1)}%
    </span>
  );
}

export interface TrendPoint {
  id: string;
  /** Effective date, "YYYY-MM-DD"; null = the price on record before lists were dated. */
  date: string | null;
  /** One value per series (null = none). */
  values: (number | null)[];
}

/** Price per list, oldest to newest: the first series solid with dots, the others dashed. */
export default function PriceTrendChart({ points, nullDateLabel = "On record" }: { points: TrendPoint[]; nullDateLabel?: string }) {
  const W = 640;
  const H = 180;
  const pad = { l: 64, r: 16, t: 14, b: 30 };
  const vals = points.flatMap((p) => p.values).filter((n): n is number => n !== null && n > 0);
  if (vals.length === 0) return null;
  const lo = Math.min(...vals) * 0.95;
  const hi = Math.max(...vals) * 1.05;
  const x = (i: number) => pad.l + (points.length === 1 ? 0 : (i * (W - pad.l - pad.r)) / (points.length - 1));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const seriesCount = Math.max(...points.map((p) => p.values.length));
  const line = (s: number) =>
    points
      .map((p, i) => [i, p.values[s]] as const)
      .filter(([, v]) => v !== null && v !== undefined && v > 0)
      .map(([i, v]) => `${x(i)},${y(v as number)}`)
      .join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Price trend">
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
          <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">
            {money(Math.round(v))}
          </text>
        </g>
      ))}
      {Array.from({ length: seriesCount }, (_, s) => s)
        .reverse()
        .map((s) => (
          <polyline
            key={s}
            points={line(s)}
            fill="none"
            className={s === 0 ? "stroke-primary" : "stroke-muted-foreground"}
            strokeWidth={s === 0 ? 2 : 1.5}
            strokeDasharray={s === 0 ? undefined : "4 3"}
          />
        ))}
      {points.map((p, i) =>
        p.values[0] !== null && p.values[0] > 0 ? <circle key={p.id} cx={x(i)} cy={y(p.values[0])} r={3.5} className="fill-primary" /> : null,
      )}
      {points.map((p, i) => (
        <text key={`d${p.id}`} x={x(i)} y={H - 10} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          {dotDate(p.date, nullDateLabel)}
        </text>
      ))}
    </svg>
  );
}
