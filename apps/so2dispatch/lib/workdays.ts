// Working days: Monday to Saturday — a Sunday is not counted. The rules that
// count in working days: Drawing's first target, Order Making's 48h TAT,
// Planning's Pump "No date > 3 days" and "Over 3 / 6 weeks", Planning's Spare
// "Date awaited > 24h" and 5-day readiness, and Quality's documents due the
// working day after a lot is ready.
//
// Each day has a working-day number W: the Mondays-to-Saturdays since a
// Sunday long ago (a Sunday shares its Saturday's). Working days from a to b
// are W(b) − W(a); the same sum in SQL, so the browser and the database agree.
// Plain module: the browser and the server share it.

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
/** 4 Jan 1970, a Sunday: day numbers count from it. */
const EPOCH = Date.UTC(1970, 0, 4) / 86_400_000;
const EPOCH_SQL = "DATE '1970-01-04'";

const dayNo = (v: unknown): number | null => {
  const m = ISO.exec(String(v ?? "").trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000 - EPOCH : null;
};

/** The day's working-day number (a Sunday: its Saturday's), or null for no date. */
export function workdayNo(v: unknown): number | null {
  const d = dayNo(v);
  return d === null ? null : d - Math.floor(d / 7);
}

/** Working days from a to b (b − a, Sundays not counted), or null when either is missing. */
export function workdaysBetween(a: unknown, b: unknown): number | null {
  const x = workdayNo(a);
  const y = workdayNo(b);
  return x === null || y === null ? null : y - x;
}

/** The date n working days after a date (YYYY-MM-DD), never a Sunday; null for no date. */
export function addWorkdays(v: unknown, n: number): string | null {
  const w = workdayNo(v);
  if (w === null) return null;
  const k = w + n;
  return new Date((EPOCH + k + Math.floor((k - 1) / 6)) * 86_400_000).toISOString().slice(0, 10);
}

/** W in SQL, of a DATE expression. */
export const workdaySql = (d: string) => `((${d}) - ${EPOCH_SQL} - ((${d}) - ${EPOCH_SQL}) / 7)`;

/** Working days from a to b in SQL (DATE expressions). */
export const workdaysBetweenSql = (a: string, b: string) => `(${workdaySql(b)} - ${workdaySql(a)})`;

/** The date n working days after a DATE expression, in SQL. */
export function addWorkdaysSql(d: string, n: number): string {
  const k = `(${workdaySql(d)} + ${n})`;
  return `(${EPOCH_SQL} + ${k} + (${k} - 1) / 6)`;
}
