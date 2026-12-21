// The small summary cards under a department queue's filter bar: how many
// SOs of the queue — as filtered, but before its own status filter — stand at
// each status. A card applies its status when clicked (clears it when already
// on). Shared by the browser and the server.

export type KpiTone = "neutral" | "pending" | "part" | "done" | "danger";

/** A card as the page asks for it: what it counts (SQL over orders `o`) and the URL it sets. */
export type KpiCardDef = {
  key: string;
  label: string;
  /** Null for the queue's total. */
  sql: string | null;
  /** The URL params the card sets; the same keys set to null clear it. */
  params: Record<string, string | null>;
  tone?: KpiTone;
  /** A sum over the SOs instead of a count of them (e.g. their ECs), shown but not clickable. */
  measure?: string;
  /** The measure is rupees: summed whole, shown as ₹ (lakh / crore). */
  money?: boolean;
  /** A heading the card sits under (the Orders page groups its cards by department). */
  group?: string;
  /** A second figure over the card's SOs, beside the count (Planning's Pump view: the pumps they hold). */
  also?: { label: string; measure: string; under?: boolean; money?: boolean };
  /** A third figure beside the second (Quality's Pending / Overdue: the ECs, then the pumps). */
  also2?: { label: string; measure: string; money?: boolean };
  /** Its SOs' pumps split in two, in a line under the count (Partial assembled: assembled and pending). */
  split?: { done: { label: string; measure: string }; pending: { label: string; measure: string } };
  /** The card's rule in a line, shown small under its label. */
  note?: string;
  /** SQL over o: how many of the card's SOs are on Central Visibility's hold, shown small under its count. */
  held?: string;
  /** SQL over o: how many of the card's ECs / pumps are overdue (a sum), shown in red under its count. */
  late?: string;
};

/** The URL param holding what the card clicked set (as a query string). */
export const KPI_PICKED = "kc";

/** What a card sets, as KPI_PICKED carries it: its non-empty params. */
export function pickedValue(params: Record<string, string | null>): string | null {
  const set = Object.entries(params).filter((e): e is [string, string] => e[1] !== null);
  return set.length ? new URLSearchParams(set).toString() : null;
}

/**
 * The URL as the cards count it: the filter bar as set, less what the card
 * clicked (KPI_PICKED) set — so clicking a card narrows the list but leaves
 * the cards as they were, while a filter chosen in the bar narrows both. A
 * card the URL no longer matches (its filter since changed in the bar) is no
 * longer the pick, and everything set counts.
 */
/** The card clicked (the URL's kc), while every filter it set still stands; else null. */
export function pickedCard(get: (key: string) => string | undefined): string | null {
  const raw = get(KPI_PICKED);
  if (!raw) return null;
  const set = [...new URLSearchParams(raw)];
  return set.length && set.every(([k, v]) => get(k) === v) ? raw : null;
}

export function cardBaseGet(get: (key: string) => string | undefined): (key: string) => string | undefined {
  const raw = get(KPI_PICKED);
  if (!raw) return get;
  const picked = [...new URLSearchParams(raw)];
  if (!picked.length || !picked.every(([k, v]) => get(k) === v)) return get;
  const own = new Set(picked.map(([k]) => k));
  return (key) => (own.has(key) || key === KPI_PICKED ? undefined : get(key));
}

/** A card as shown: its count (and its second figure, when it has one). */
export type KpiCard = Omit<KpiCardDef, "sql" | "also" | "also2" | "split" | "held" | "late"> & {
  count: number;
  also?: { label: string; count: number; under?: boolean; money?: boolean };
  also2?: { label: string; count: number; money?: boolean };
  split?: { done: { label: string; count: number }; pending: { label: string; count: number } };
  heldCount?: number;
  lateCount?: number;
};

/** What counts the cards: the queue's own condition, and the cards. */
export type KpiRequest = { restrict: string; cards: KpiCardDef[] };

/** A tone for a status word, so the cards read at a glance. */
export function toneFor(status: string): KpiTone {
  const s = status.toLowerCase();
  if (/^(ec not assembled|awaiting alignment)$/.test(s)) return "neutral";
  if (/(fully|closed|approved|issued to planning|received|packed$|^packed|complete|dispatched|assembled$|^assembled|submitted|paid|clear)/.test(s)) return "done";
  if (/(partial|partly|in plan|sent|lot|progress|resubmit|order placed)/.test(s)) return "part";
  if (/(overdue|hold|late|short)/.test(s)) return "danger";
  return "pending";
}
