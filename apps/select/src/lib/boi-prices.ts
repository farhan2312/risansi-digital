// BOI Master price items (user, 2026-12-11): which BOI tables have prices, their
// price fields and list-date field, how a row is named and sorted, and the
// values the history chart draws. Shared by the price-history API, the Update
// prices pop-up and the History pop-up. Client-safe (no DB import).
import { vfdNetPrice } from "./commercial";

export type BoiPriceItem = "vfd" | "drp-probe" | "drp-panel" | "mech-seal";

export type BoiPriceField = {
  key: string;
  label: string;
  /** Money (must be above 0) or a % / extra that may be 0. */
  kind: "money" | "pct" | "extra";
  /** "Change by %" moves this field (list prices yes, the discount no). */
  byPct: boolean;
};

type Row = Record<string, unknown>;
const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

export type BoiPriceItemDef = {
  item: BoiPriceItem;
  title: string;
  /** The BOI Master tab it is on. */
  tab: "vfd" | "drp" | "mechseal";
  dateField: "priceListDate" | "wefDate";
  fields: BoiPriceField[];
  /** Names a row ("ABB ACS560-01-12A6-4"). */
  label: (r: Row) => string;
  /** A few details beside the name (frame / kW, shaft size …). */
  details: (r: Row) => string;
  /** Sort within the item. */
  sort: (a: Row, b: Row) => number;
  /** The values the history chart draws (first = the main one, also the % change). */
  series: { label: string; value: (p: Row) => number | null }[];
};

const byNum = (k: string) => (a: Row, b: Row) => (n(a[k]) ?? Infinity) - (n(b[k]) ?? Infinity);

export const BOI_PRICE_ITEMS: Record<BoiPriceItem, BoiPriceItemDef> = {
  vfd: {
    item: "vfd",
    title: "VFD",
    tab: "vfd",
    dateField: "priceListDate",
    fields: [
      { key: "listPrice", label: "List Price", kind: "money", byPct: true },
      { key: "discountPct", label: "Discount %", kind: "pct", byPct: false },
      { key: "bopExtra", label: "BOP Extra", kind: "extra", byPct: false },
    ],
    label: (r) => [r.make, r.driveDescription].filter(Boolean).join(" ") || "VFD",
    details: (r) => [r.frame, n(r.pnKw) !== null && `${n(r.pnKw)} kW`].filter(Boolean).join(" · "),
    sort: (a, b) => byNum("pnKw")(a, b) || byNum("listPrice")(a, b),
    series: [
      { label: "Net price", value: (p) => vfdNetPrice(n(p.listPrice), n(p.discountPct), n(p.bopExtra)) },
      { label: "List price", value: (p) => n(p.listPrice) },
    ],
  },
  "drp-probe": {
    item: "drp-probe",
    title: "RTD Probe",
    tab: "drp",
    dateField: "wefDate",
    fields: [{ key: "ratePerNos", label: "Rate per Nos", kind: "money", byPct: true }],
    label: (r) => `RTD probe ${n(r.sizeMm)} mm`,
    details: (r) => String(r.description ?? ""),
    sort: byNum("sizeMm"),
    series: [{ label: "Rate per Nos", value: (p) => n(p.ratePerNos) }],
  },
  "drp-panel": {
    item: "drp-panel",
    title: "RTD Panel",
    tab: "drp",
    dateField: "wefDate",
    fields: [{ key: "ratePerNos", label: "Rate per Nos", kind: "money", byPct: true }],
    label: (r) => String(r.description ?? "RTD panel"),
    details: (r) => String(r.appliesTo ?? ""),
    sort: byNum("srNo"),
    series: [{ label: "Rate per Nos", value: (p) => n(p.ratePerNos) }],
  },
  "mech-seal": {
    item: "mech-seal",
    title: "Mechanical Seal",
    tab: "mechseal",
    dateField: "priceListDate",
    fields: [
      { key: "price304", label: "Price /304", kind: "money", byPct: true },
      { key: "price316", label: "Price /316", kind: "money", byPct: true },
    ],
    label: (r) => [r.make, r.drawingNo].filter(Boolean).join(" ") || "seal",
    details: (r) => [n(r.shaftSizeMm) !== null && `${n(r.shaftSizeMm)} mm shaft`, r.type].filter(Boolean).join(" · "),
    sort: byNum("shaftSizeMm"),
    series: [
      { label: "Price /304", value: (p) => n(p.price304) },
      { label: "Price /316", value: (p) => n(p.price316) },
    ],
  },
};

export const isBoiPriceItem = (v: string): v is BoiPriceItem => Object.prototype.hasOwnProperty.call(BOI_PRICE_ITEMS, v);

/** The BOI price items on a BOI Master tab. */
export const boiPriceItemsOnTab = (tab: string): BoiPriceItem[] =>
  (Object.keys(BOI_PRICE_ITEMS) as BoiPriceItem[]).filter((k) => BOI_PRICE_ITEMS[k].tab === tab);

/** A row's price fields as stored (NUMERIC strings), for the history. */
export const pickBoiPrices = (item: BoiPriceItem, r: Row): Record<string, string | null> =>
  Object.fromEntries(BOI_PRICE_ITEMS[item].fields.map((f) => [f.key, r[f.key] == null ? null : String(r[f.key])]));

/** Whether a row's prices or price-list date differ between two versions. */
export const boiPricesChanged = (item: BoiPriceItem, before: Row, after: Row): boolean => {
  const def = BOI_PRICE_ITEMS[item];
  if ((before[def.dateField] ?? "") !== (after[def.dateField] ?? "")) return true;
  return def.fields.some((f) => n(before[f.key]) !== n(after[f.key]));
};
