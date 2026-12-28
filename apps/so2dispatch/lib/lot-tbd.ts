/**
 * The To Be Dispatch Date as every department shows it: lot by lot (Central
 * Visibility's, on the Dispatch Plan — the lot's own, else its SO's), from
 * the rows' lot_tbd (lib/orders lotTbdJsonSql); an SO without lots, its own.
 */

/** One of the SO's lots: its number, its date, and whether it has gone out. */
export type LotTbd = { n: number; d: string | null; gone: boolean };

/** A line of the column: the lot ("L2"; none for the SO's own or one date for all), its date, gone out. */
export type TbdLine = { label: string | null; d: string | null; gone: boolean };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function iso(v: unknown): string | null {
  const s = typeof v === "string" ? v.slice(0, 10) : "";
  return ISO.test(s) ? s : null;
}

export function lotTbdOf(v: unknown): LotTbd[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x: Record<string, unknown> | null) => ({ n: Number(x?.n) || 0, d: iso(x?.d), gone: x?.gone === true }))
    .filter((l) => l.n > 0);
}

/**
 * The lines: a lot a line (one gone out marked); one date when every lot is
 * still to go on the same day; an SO without lots, its own date.
 */
export function tbdLines(lots: unknown, soDate: unknown): TbdLine[] {
  const all = lotTbdOf(lots);
  if (all.length === 0) return [{ label: null, d: iso(soDate), gone: false }];
  if (all.every((l) => !l.gone) && new Set(all.map((l) => l.d ?? "")).size === 1) return [{ label: null, d: all[0].d, gone: false }];
  return all.map((l) => ({ label: `L${l.n}`, d: l.d, gone: l.gone }));
}

/** Past its date and not gone out. */
export function tbdLineLate(l: TbdLine, today: string): boolean {
  return !l.gone && !!l.d && l.d < today;
}

/** Today in India. */
export function tbdToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** "05 Jan 2027". */
export function tbdDay(d: string | null): string {
  if (!d) return "";
  const [y, m, dd] = d.split("-");
  return `${dd} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** For the reports: "L1 05 Jan 2027 (dispatched)\nL2 09 Jan 2027"; "—" lines with no date. Late: any line past its date. */
export function tbdReportCell(lots: unknown, soDate: unknown, today: string): { text: string; late: boolean } {
  const lines = tbdLines(lots, soDate);
  const text = lines
    .filter((l) => l.d || l.label)
    .map((l) => [l.label, tbdDay(l.d) || "—", l.gone ? "(dispatched)" : ""].filter(Boolean).join(" "))
    .join("\n");
  return { text, late: lines.some((l) => tbdLineLate(l, today)) };
}
