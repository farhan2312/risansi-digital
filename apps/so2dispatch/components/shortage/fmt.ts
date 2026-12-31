// Shortage planning (temporary module): how numbers and dates read on screen.

export const n0 = (v: number | string) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "5 Dec 2026" from "2026-12-05"; "–" without a date. */
export const day = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso || "");
  return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : "–";
};

/** "5 Dec 2026, 14:05" (India) from a timestamp. */
export const when = (ts: string | null | undefined) => {
  if (!ts) return "–";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "–";
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  return `${ist.getUTCDate()} ${MON[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
};

export const plural = (n: number, one: string, many?: string) => `${n0(n)} ${n === 1 ? one : many || one + "s"}`;
