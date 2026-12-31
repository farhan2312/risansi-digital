/**
 * Two test reports of one pump side by side: Head, Capacity, Power, RPM, VE and ME, worked out the same
 * way on the Compare Reports page and on the server (POST /api/performance-reviews saves the figures it
 * works out itself, never the ones a browser sends).
 *
 * Two ways to read a report's points:
 *  - "best": the highest value each parameter reached across the report's points -- the same "best point"
 *    the VE & ME Performance page and the rated-requirement check use.
 *  - "at_head": every parameter at one head, read off the line between the two points either side of it,
 *    so both reports are judged at the same working condition.
 *
 * Client-safe: no database import.
 */
import { ME_SUSPECT_ABOVE, VE_SUSPECT_ABOVE } from "@/lib/veMeAcceptance";

export const COMPARISON_BASES = ["best", "at_head"] as const;
export type ComparisonBasis = (typeof COMPARISON_BASES)[number];

export const COMPARISON_BASIS_LABEL: Record<ComparisonBasis, string> = {
  best: "Highest recorded",
  at_head: "At the same head",
};

export type CompareParamKey = "head" | "capacity" | "power_kw" | "rpm" | "ve" | "me";

/** Which way is better for each parameter: more head, capacity, VE and ME; less power for the same duty;
 * RPM is the speed the point was run at, neither better nor worse. */
export const COMPARE_PARAMS: readonly { key: CompareParamKey; label: string; unit: string; better: "higher" | "lower" | "none" }[] = [
  { key: "head", label: "Head", unit: "kg/cm²", better: "higher" },
  { key: "capacity", label: "Capacity", unit: "m³/hr", better: "higher" },
  { key: "power_kw", label: "Power", unit: "kW", better: "lower" },
  { key: "rpm", label: "RPM", unit: "rpm", better: "none" },
  { key: "ve", label: "VE", unit: "%", better: "higher" },
  { key: "me", label: "ME", unit: "%", better: "higher" },
];

export type CompareFigures = Record<CompareParamKey, number | null>;

/** What a saved review keeps: how the two reports were read, and the figures that gave. */
export interface ComparisonSnapshot {
  basis: ComparisonBasis;
  /** The head both reports were read at (at_head only). */
  head: number | null;
  old: CompareFigures;
  new: CompareFigures;
  /** at_head only: the head is outside the range a report was tested over, so it has no figures there. */
  old_out_of_range: boolean;
  new_out_of_range: boolean;
}

/** The point fields a comparison reads. Values may arrive as numeric strings (Postgres numeric). */
export interface ComparablePoint {
  rpm: unknown;
  head_kgcm2: unknown;
  capacity_calculated_m3hr: unknown;
  power_calculated_kw: unknown;
  volumetric_efficiency: unknown;
  mechanical_efficiency: unknown;
}

const EMPTY: CompareFigures = { head: null, capacity: null, power_kw: null, rpm: null, ve: null, me: null };

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const round = (v: number | null, places: number) => (v === null ? null : Math.round(v * 10 ** places) / 10 ** places);

/** One point as plain numbers; a VE or ME too high to be real (see veMeAcceptance.ts) counts as missing. */
const clean = (p: ComparablePoint): CompareFigures => {
  const ve = num(p.volumetric_efficiency);
  const me = num(p.mechanical_efficiency);
  return {
    head: num(p.head_kgcm2),
    capacity: num(p.capacity_calculated_m3hr),
    power_kw: num(p.power_calculated_kw),
    rpm: num(p.rpm),
    ve: ve !== null && ve <= VE_SUSPECT_ABOVE ? ve : null,
    me: me !== null && me <= ME_SUSPECT_ABOVE ? me : null,
  };
};

const tidy = (f: CompareFigures): CompareFigures => ({
  head: round(f.head, 2),
  capacity: round(f.capacity, 3),
  power_kw: round(f.power_kw, 3),
  rpm: round(f.rpm, 0),
  ve: round(f.ve, 1),
  me: round(f.me, 1),
});

const maxOf = (values: (number | null)[]): number | null => {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length ? Math.max(...nums) : null;
};

/** The highest value each parameter reached across the report's points. */
export const bestFigures = (points: ComparablePoint[]): CompareFigures => {
  const rows = points.map(clean);
  const figures = { ...EMPTY };
  for (const p of COMPARE_PARAMS) figures[p.key] = maxOf(rows.map((r) => r[p.key]));
  return tidy(figures);
};

const mean = (values: (number | null)[]): number | null => {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
};

/** Every parameter at `head`, read off the straight line between the points either side of it. Points run
 * at the same head are averaged first. A head outside the tested range gives no figures (outOfRange). */
export const figuresAtHead = (points: ComparablePoint[], head: number): { figures: CompareFigures; outOfRange: boolean } => {
  const byHead = new Map<number, CompareFigures[]>();
  for (const row of points.map(clean)) {
    if (row.head === null) continue;
    const key = Math.round(row.head * 100) / 100;
    byHead.set(key, [...(byHead.get(key) ?? []), row]);
  }
  const line = [...byHead.entries()]
    .map(([h, rows]) => ({
      head: h,
      capacity: mean(rows.map((r) => r.capacity)),
      power_kw: mean(rows.map((r) => r.power_kw)),
      rpm: mean(rows.map((r) => r.rpm)),
      ve: mean(rows.map((r) => r.ve)),
      me: mean(rows.map((r) => r.me)),
    }))
    .sort((a, b) => a.head - b.head);

  if (line.length === 0 || head < line[0].head || head > line[line.length - 1].head) {
    return { figures: { ...EMPTY, head: round(head, 2) }, outOfRange: true };
  }
  const exact = line.find((p) => Math.abs(p.head - head) < 0.005);
  if (exact) return { figures: tidy({ ...exact, head }), outOfRange: false };

  const upper = line.findIndex((p) => p.head > head);
  const a = line[upper - 1];
  const b = line[upper];
  const t = (head - a.head) / (b.head - a.head);
  const lerp = (x: number | null, y: number | null) => (x === null || y === null ? null : x + (y - x) * t);
  return {
    figures: tidy({
      head,
      capacity: lerp(a.capacity, b.capacity),
      power_kw: lerp(a.power_kw, b.power_kw),
      rpm: lerp(a.rpm, b.rpm),
      ve: lerp(a.ve, b.ve),
      me: lerp(a.me, b.me),
    }),
    outOfRange: false,
  };
};

/** The head to compare at when nobody has typed one: the newer report's rated head, else the older one's,
 * else the highest head both reports reached. */
export const defaultCompareHead = (
  older: { rated_head: unknown; points: ComparablePoint[] },
  newer: { rated_head: unknown; points: ComparablePoint[] }
): number | null => {
  const rated = num(newer.rated_head) ?? num(older.rated_head);
  if (rated !== null && rated > 0) return rated;
  const topOld = bestFigures(older.points).head;
  const topNew = bestFigures(newer.points).head;
  return topOld === null || topNew === null ? null : Math.min(topOld, topNew);
};

/** Both reports read the same way. */
export const compareReports = (
  older: ComparablePoint[],
  newer: ComparablePoint[],
  basis: ComparisonBasis,
  head: number | null
): ComparisonSnapshot => {
  if (basis === "best" || head === null) {
    return { basis: "best", head: null, old: bestFigures(older), new: bestFigures(newer), old_out_of_range: false, new_out_of_range: false };
  }
  const o = figuresAtHead(older, head);
  const n = figuresAtHead(newer, head);
  return { basis, head: round(head, 2), old: o.figures, new: n.figures, old_out_of_range: o.outOfRange, new_out_of_range: n.outOfRange };
};

/** Newer minus older, and which way that went for this parameter. */
export const changeOf = (
  param: (typeof COMPARE_PARAMS)[number],
  older: number | null,
  newer: number | null
): { diff: number | null; percent: number | null; tone: "better" | "worse" | "same" | "neutral" } => {
  if (older === null || newer === null) return { diff: null, percent: null, tone: "neutral" };
  const diff = newer - older;
  const percent = older !== 0 ? (diff / Math.abs(older)) * 100 : null;
  // Below these a change is reading noise, not a real difference.
  const noise = param.key === "ve" || param.key === "me" ? 0.5 : Math.max(Math.abs(older) * 0.01, 0.005);
  if (param.better === "none") return { diff, percent, tone: Math.abs(diff) < noise ? "same" : "neutral" };
  if (Math.abs(diff) < noise) return { diff, percent, tone: "same" };
  const up = diff > 0;
  return { diff, percent, tone: (param.better === "higher") === up ? "better" : "worse" };
};

/** A first guess at the review's result from the VE and ME change: both up (or one up, one unchanged) is
 * Improved, the reverse Deteriorated, neither moved No change; a mix, or no VE / ME, gives no guess. */
export const suggestedOutcome = (snapshot: ComparisonSnapshot): "Improved" | "Deteriorated" | "No change" | null => {
  const tones = COMPARE_PARAMS.filter((p) => p.key === "ve" || p.key === "me")
    .map((p) => changeOf(p, snapshot.old[p.key], snapshot.new[p.key]).tone)
    .filter((t) => t !== "neutral");
  if (tones.length === 0) return null;
  const better = tones.includes("better");
  const worse = tones.includes("worse");
  if (better && !worse) return "Improved";
  if (worse && !better) return "Deteriorated";
  if (!better && !worse) return "No change";
  return null;
};
