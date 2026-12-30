/**
 * P&A (Pump & Accessories) price suggestion from the L1–L4 price lists
 * ("l1-l4.xlsx", user 2026-10-03; tables pa_price_level / pa_price_list /
 * pa_rubber_addon). For a tag: find its pump model's row, take the MOC
 * column, apply the sheet's notes, and offer one price per list (L1–L4) to
 * use. Never applied on its own.
 *
 * The sheet's notes, as adjustments (each can be switched on/off; the ones
 * the data already decides start on):
 *   With bucket & auger (BAG)   ABBN +15 % · BBBN +20 % · CCCN +25 %
 *   Only auger, no bucket (AG)  ABBN +10 % · BBBN +12 % · CCCN +15 %
 *   EPDM                        × 1.1
 *   Food grade (FGN / FGE)      P+A + 5 %   (FGM, FGN's old code, too); FGE then × 1.1 as EPDM
 *   Viton / HNBR                + fixed amount per family ("added to P&A")
 *   Base plate SS304            + 5 %          (27-10-2025)
 *   Suction / delivery size     +3 % larger / −3 % smaller than standard (27-03-2026)
 *   CI casing, SS304 internals  BBBN price − 10 % (22-01-2026; off by default)
 *   MOC chart (22-07-2026)      AABN price = ABBN; AAAN price = ABBN (user, 2026-11-07)
 *   AB1B1N                      BBBN price − 10 % (user, 2026-10-15)
 *   SS316 = CCCN; SS316L = C1C1C1 = CCCN (user, 2026-11-25)
 *   SD2507 = 3 × CCCN · ALLOY 825 = 2 × SD2507 · Hastelloy = 1.5 × ALLOY 825,
 *                               from the L4 list only (user, 2026-12-30)
 *   Vertical (VM), by negative depth:  × 1.2 (H15–H60) / × 1.3 (H70–H120);
 *                               5 m depth × 1.5 · 7 m depth × 1.6
 *   Other rubber (X), or Viton / HNBR with no amount listed for the model:
 *                               + an amount typed by hand in the P&A panel (0 if none);
 *                               the Use buttons wait for it (user, 2026-12-31)
 * Percentages multiply; the Viton/HNBR amount is added last.
 *
 * Client-safe (no DB).
 */
import { DEFAULT_MARKUP_PCT, netPrice, type CommercialTag } from "./commercial";
import { rubberCodeFor } from "./pump-code";

export type PaLevelKey = "L1" | "L2" | "L3" | "L4";
export type PaMocCol = "abbn" | "bbbn" | "accn" | "cccn";

export interface PaLevel {
  level: PaLevelKey;
  title: string;
  dateText: string | null;
  listDate: string | null;
}

export interface PaPriceRow {
  srNo: number | null;
  pumpModelNo: string;
  /** "l1_abbn" … "l4_cccn" → price (null when the list has no such column). */
  prices: Record<string, number | null>;
}

export interface PaAddon {
  pumpModel: string;
  amount: number;
}

export interface PaPriceData {
  levels: PaLevel[];
  rows: PaPriceRow[];
  addons: PaAddon[];
}

/** What the tag gives the suggestion, and where each piece came from. */
export interface PaInputs {
  /** e.g. "2H48", "H40L6". */
  model: string | null;
  /** Code-builder MOC, e.g. "ABB". */
  moc: string | null;
  /** Code-builder rubber code: N / E / V / H / FGN (Food Grade Nitrile, was FGM) / FGE (Food Grade EPDM) /
   *  X (an other rubber: no rubber adjustment). */
  rubber: string | null;
  /** "AG" | "BAG" | null. */
  subCategory: string | null;
  basePlate: string | null;
  recommendedSize: string | null;
  suctionSize: string | null;
  dischargeSize: string | null;
  /** Vertical pump (Operating Conditions pump type). */
  vertical: boolean;
  /** Negative suction depth in metres (null when none / not entered). */
  negativeDepthM: number | null;
  /** Sealing = Mechanical Seal, ACME, type MSA - the standard seal, priced inside
   *  P&A rather than as a BOI line. `price` = its BOI Master price with the
   *  default markup (what the BOI line would have charged); null when the
   *  BOI Master has no matching seal. Absent / null = not the standard seal. */
  standardSeal?: { price: number | null; label: string | null } | null;
  /** The MOC step's stator rubber name, shown for an other rubber (X), e.g. "Silicone". */
  otherRubberName?: string | null;
  /** "product code" (built or parsed) or "pump selection". */
  source: Partial<Record<"model" | "moc" | "rubber" | "subCategory", string>>;
}

export interface PaAdjustment {
  key: string;
  label: string;
  /** Short form for the saved basis, e.g. "BAG +15%". */
  short: string;
  pct?: number;
  add?: number;
  /** Starts ticked (the data says it applies). */
  defaultOn: boolean;
  /** Price from the BBBN column instead of the MOC's (CI casing rule). */
  fromBbbn?: boolean;
  /** Only one of a group can be on (size up / size down). */
  group?: string;
  note?: string;
  /** The amount (`add`) can be typed over in the P&A panel (ACME MSA seal). */
  editable?: boolean;
  /** Name in the saved basis before the amount ("MSA seal +4500"); "MSA seal" when absent. */
  basisName?: string;
  /** Always on, and an amount must be typed (0 allowed) before a price can be used:
   *  a rubber with no price rule (other rubber X; Viton / HNBR with no amount listed). */
  required?: boolean;
}

/** Typed-over amounts of editable adjustments, by key. */
export type PaAmounts = Record<string, number>;

const amountOf = (a: PaAdjustment, amounts?: PaAmounts): number => amounts?.[a.key] ?? a.add ?? 0;

/** "MSA seal +4500" in a saved basis; "(manual)" when the amount was typed.
 *  A by-hand rubber amount: "Other rubber Silicone +8000", "Viton (by hand) +6000". */
const shortOf = (a: PaAdjustment, amounts?: PaAmounts): string => {
  if (!a.editable) return a.short;
  const v = amountOf(a, amounts);
  const name = a.basisName ?? "MSA seal";
  if (a.required) return `${name} +${v}`;
  return `${name} +${v}${v !== (a.add ?? 0) || !a.add ? " (manual)" : ""}`;
};

/** The typed amount found in a saved basis ("<name> +4500"), else null. */
export const amountFromBasis = (basis: string | null | undefined, name: string): number | null => {
  const text = basis ?? "";
  const at = text.indexOf(`${name} +`);
  if (at < 0) return null;
  const m = /^\d+/.exec(text.slice(at + name.length + 2));
  return m ? Number(m[0]) : null;
};

/** The typed seal amount found in a saved basis ("MSA seal +4500"), else null. */
export const sealAmountFromBasis = (basis: string | null | undefined): number | null => amountFromBasis(basis, "MSA seal");

// --- Model matching ---------------------------------------------------------------

const norm = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");

/** "H-48/50/52" → H48, H50, H52; "2H-50/2H-48/2H-52" → 2H50, 2H48, 2H52;
 *  "H60L-3" → H60L3. A part without its own prefix takes the first part's. */
export function modelAliases(name: string): string[] {
  const parts = name.split("/").map((p) => norm(p)).filter(Boolean);
  if (!parts.length) return [];
  const prefix = parts[0].match(/^(\d*H)/)?.[1] ?? "H";
  return parts.map((p) => (/^\d/.test(p) && !/^\d+H/.test(p) ? prefix + p : p));
}

/** The price row for a model. "H40L6" falls back to a plain "H-40L" row (the
 *  list writes the L6 pumps of 20/30/40/50 as "…L"). */
export function findPriceRow(rows: PaPriceRow[], model: string | null): { row: PaPriceRow; note?: string } | null {
  if (!model) return null;
  const m = norm(model);
  const exact = rows.find((r) => modelAliases(r.pumpModelNo).includes(m));
  if (exact) return { row: exact };
  if (/L6$/.test(m)) {
    const plain = rows.find((r) => modelAliases(r.pumpModelNo).includes(m.slice(0, -1)));
    if (plain) return { row: plain, note: `${model} taken as "${plain.pumpModelNo}"` };
  }
  return null;
}

/** Viton / HNBR amount: an exact family row starts ticked; otherwise the
 *  nearest single-stage family (2H48 → H-48/52, H40L6 → H-40, H50 via its
 *  price-list group) is offered unticked. */
function findAddon(data: PaPriceData, model: string): { addon: PaAddon; exact: boolean } | null {
  const m = norm(model);
  const exact = data.addons.find((a) => modelAliases(a.pumpModel).includes(m));
  if (exact) return { addon: exact, exact: true };
  const base = m.replace(/^\d+(?=H)/, "").replace(/L\d*$/, "");
  const group = data.rows.find((r) => modelAliases(r.pumpModelNo).includes(base));
  const family = new Set([base, ...(group ? modelAliases(group.pumpModelNo) : [])]);
  const near = data.addons.find((a) => modelAliases(a.pumpModel).some((x) => family.has(x)));
  return near ? { addon: near, exact: false } : null;
}

/** MOC code → the list's column. AAB and AAA are priced as ABBN (MOC chart; AAA user 2026-11-07); AB1B1
 *  from BBBN, less 10 % (the "ab1b1" adjustment). SS316 takes CCCN, and SS316L takes the
 *  C1C1C1 price, which is the CCC one (user, 2026-11-25). */
export const MOC_COLUMN: Record<string, PaMocCol> = {
  ABB: "abbn",
  AAB: "abbn",
  AAA: "abbn",
  BBB: "bbbn",
  CCC: "cccn",
  ACC: "accn",
  AB1B1: "bbbn",
  SS316: "cccn",
  SS316L: "cccn",
  C1C1C1: "cccn",
  SD2507: "cccn",
  ALLOY825: "cccn",
  HASTELLOY: "cccn",
};

/** Special alloys (user, 2026-12-30): a multiple of the CCCN price, from the L4 list
 *  only; the other notes apply on top, as for every MOC. */
const MOC_MULTIPLE: Record<string, { times: number; label: string }> = {
  SD2507: { times: 3, label: "SD2507 = 3 × CCCN" },
  ALLOY825: { times: 6, label: "ALLOY 825 = 2 × SD2507 = 6 × CCCN" },
  HASTELLOY: { times: 9, label: "Hastelloy = 1.5 × ALLOY 825 = 9 × CCCN" },
};
const MULTIPLE_LEVEL: PaLevelKey = "L4";

const SUBCAT_PCT: Record<string, Partial<Record<PaMocCol, number>>> = {
  BAG: { abbn: 15, bbbn: 20, cccn: 25 },
  AG: { abbn: 10, bbbn: 12, cccn: 15 },
};

/** Larger / smaller suction or delivery size than the model's standard. */
function sizeChange(i: PaInputs): "up" | "down" | null {
  const rec = parseFloat(i.recommendedSize ?? "");
  if (!Number.isFinite(rec)) return null;
  const sizes = [i.suctionSize, i.dischargeSize].map((v) => parseFloat(v ?? "")).filter(Number.isFinite);
  if (sizes.some((s) => s > rec)) return "up";
  if (sizes.some((s) => s < rec)) return "down";
  return null;
}

/** The model's size number: "2H48" → 48, "H40L6" → 40. */
const modelSize = (model: string): number | null => {
  const m = norm(model).match(/H(\d+)/);
  return m ? Number(m[1]) : null;
};

/** Vertical (VM) multiplier — only the one the negative depth calls for:
 *  under 5 m the standard × 1.2 (H15–H60) / × 1.3 (H70–H120), 5 to under
 *  7 m × 1.5, 7 m and over × 1.6. */
function verticalAdjustments(i: PaInputs, notes: string[]): PaAdjustment[] {
  if (!i.vertical || !i.model) return [];
  const d = i.negativeDepthM;
  const depth = d === null ? "no negative depth entered" : `negative depth ${+d.toFixed(2)} m`;
  if (d !== null && d >= 7)
    return [{ key: "vm_7", label: `Vertical (VM), ${depth} × 1.6`, short: "VM 7m ×1.6", pct: 60, defaultOn: true }];
  if (d !== null && d >= 5)
    return [{ key: "vm_5", label: `Vertical (VM), ${depth} × 1.5`, short: "VM 5m ×1.5", pct: 50, defaultOn: true }];
  const size = modelSize(i.model);
  const std = size === null ? null : size >= 15 && size <= 60 ? 1.2 : size >= 70 && size <= 120 ? 1.3 : null;
  if (std === null) {
    notes.push(`Vertical (VM): no factor listed for ${i.model} (H15–H60 × 1.2, H70–H120 × 1.3) — add by hand`);
    return [];
  }
  return [{ key: "vm_std", label: `Vertical (VM), ${depth} × ${std}`, short: `VM ×${std}`, pct: Math.round((std - 1) * 100), defaultOn: true }];
}

export interface PaSuggestion {
  /** Why there is no suggestion (model / MOC not in the list), else null. */
  problem: string | null;
  /** Priced from this list only (SD2507 / ALLOY 825 / Hastelloy: L4). */
  onlyLevel?: PaLevelKey;
  row: PaPriceRow | null;
  col: PaMocCol | null;
  notes: string[];
  adjustments: PaAdjustment[];
}

/** The matched row + MOC column and the adjustments that apply. */
export function paSuggestion(data: PaPriceData, i: PaInputs): PaSuggestion {
  const notes: string[] = [];
  const found = findPriceRow(data.rows, i.model);
  if (!i.model) return { problem: "No pump model selected for this tag.", row: null, col: null, notes, adjustments: [] };
  if (!found) return { problem: `${i.model} is not in the L1–L4 price list.`, row: null, col: null, notes, adjustments: [] };
  if (found.note) notes.push(found.note);
  if (!i.moc) {
    return {
      problem: "No MOC yet — build the product code on the Pump & Qty step (it carries the MOC).",
      row: found.row,
      col: null,
      notes,
      adjustments: [],
    };
  }
  const col = MOC_COLUMN[i.moc] ?? null;
  if (!col) {
    return {
      problem: `MOC ${i.moc} is not priced in the L1–L4 list (ABBN, BBBN, ACCN, CCCN; AABN = AAAN = ABBN; AB1B1N = BBBN −10%; SS316 = SS316L = C1C1C1 = CCCN; SD2507 = 3 × CCCN, ALLOY 825 = 6 × CCCN, Hastelloy = 9 × CCCN, L4 only).`,
      row: found.row,
      col: null,
      notes,
      adjustments: [],
    };
  }
  if (i.moc === "AAB") notes.push("AABN priced as ABBN (MOC chart 22-07-2026)");
  if (i.moc === "AAA") notes.push("AAAN priced as ABBN (user, 2026-11-07)");
  if (i.moc === "SS316") notes.push("SS316 priced as CCCN");
  if (i.moc === "SS316L") notes.push("SS316L priced as C1C1C1 = CCCN");
  if (i.moc === "C1C1C1") notes.push("C1C1C1 priced as CCCN");

  const adj: PaAdjustment[] = [];
  // SD2507 / ALLOY 825 / Hastelloy: the multiple first, as the base the other notes build on.
  const multiple = MOC_MULTIPLE[i.moc];
  if (multiple) {
    notes.push(`${multiple.label}, from the ${MULTIPLE_LEVEL} list only`);
    adj.push({
      key: "moc_multiple",
      label: `${multiple.label} (×${multiple.times})`,
      short: `${i.moc} ×${multiple.times} CCCN`,
      pct: (multiple.times - 1) * 100,
      defaultOn: true,
    });
  }
  // AB1B1N: the BBBN price less 10 % (user, 2026-10-15). First, so it reads
  // as the base the other notes build on.
  if (i.moc === "AB1B1")
    adj.push({ key: "ab1b1", label: "AB1B1N: BBBN price −10%", short: "AB1B1N = BBBN −10%", pct: -10, defaultOn: true });
  if (i.subCategory === "BAG" || i.subCategory === "AG") {
    const pct = SUBCAT_PCT[i.subCategory][col];
    const label = i.subCategory === "BAG" ? "With bucket & auger (BAG)" : "Auger only, no bucket (AG)";
    if (pct !== undefined) adj.push({ key: "subcat", label: `${label} +${pct}%`, short: `${i.subCategory} +${pct}%`, pct, defaultOn: true });
    else notes.push(`${label}: no % listed for ${col.toUpperCase()} — add by hand`);
  }
  if (i.rubber === "FGN" || i.rubber === "FGM" || i.rubber === "FGE")
    adj.push({ key: "food", label: "Food grade +5%", short: "Food grade +5%", pct: 5, defaultOn: true });
  // Food Grade EPDM: +5% and then × 1.1, as EPDM (user, 2026-12-31).
  if (i.rubber === "E" || i.rubber === "FGE")
    adj.push({ key: "epdm", label: "EPDM × 1.1 (+10%)", short: "EPDM +10%", pct: 10, defaultOn: true });
  if (i.rubber === "V" || i.rubber === "H") {
    const name = i.rubber === "V" ? "Viton" : "HNBR";
    const a = findAddon(data, i.model);
    if (a)
      adj.push({
        key: "addon",
        label: `${name}: + ₹${a.addon.amount.toLocaleString("en-IN")} (${a.addon.pumpModel})`,
        short: `${name} +${a.addon.amount}`,
        add: a.addon.amount,
        defaultOn: a.exact,
        note: a.exact ? undefined : `listed for ${a.addon.pumpModel}, not ${i.model} — tick if it applies`,
      });
    // No amount listed: typed by hand, required before a price is used (user, 2026-12-31).
    else
      adj.push({
        key: "rubber_hand",
        label: `${name} (no amount listed for ${i.model}): + ₹`,
        short: `${name} (by hand)`,
        basisName: `${name} (by hand)`,
        add: 0,
        defaultOn: true,
        editable: true,
        required: true,
        note: "type the extra price; 0 if none",
      });
  }
  // An other rubber (X): no price rule, so its extra price is typed by hand,
  // required before a price is used (user, 2026-12-31).
  if (i.rubber === "X") {
    const raw = (i.otherRubberName ?? "").trim().slice(0, 40);
    const rubberName = raw && !/^others?$/i.test(raw) ? raw : "";
    adj.push({
      key: "rubber_hand",
      label: `Other rubber${rubberName ? ` (${rubberName})` : ""}: + ₹`,
      short: `Other rubber${rubberName ? ` ${rubberName}` : ""}`,
      basisName: `Other rubber${rubberName ? ` ${rubberName}` : ""}`,
      add: 0,
      defaultOn: true,
      editable: true,
      required: true,
      note: "no price rule - type the extra price; 0 if none",
    });
  }
  adj.push({
    key: "baseplate",
    label: "Base plate SS304 +5%",
    short: "SS304 base plate +5%",
    pct: 5,
    defaultOn: /304/.test(i.basePlate ?? ""),
  });
  const size = sizeChange(i);
  adj.push(
    { key: "size_up", label: "Suction/delivery larger than standard +3%", short: "Size up +3%", pct: 3, defaultOn: size === "up", group: "size" },
    { key: "size_down", label: "Suction/delivery smaller than standard −3%", short: "Size down −3%", pct: -3, defaultOn: size === "down", group: "size" },
  );
  if (col === "abbn")
    adj.push({
      key: "ci_casing",
      label: "CI casing, SS304 internals: BBBN price −10%",
      short: "BBBN −10% (CI casing)",
      pct: -10,
      fromBbbn: true,
      defaultOn: false,
    });
  adj.push(...verticalAdjustments(i, notes));
  // ACME MSA = the standard mechanical seal: it goes in the P&A price, not as
  // a separate BOI line (user, 2026-10-13; ACME only, 2026-10-31). Added
  // last, as an amount.
  // The amount can be typed over in the P&A panel (user, 2026-10-31); with no
  // BOI Master price it starts unticked at 0 for the seal price to be typed.
  if (i.standardSeal) {
    const price = i.standardSeal.price;
    adj.push({
      key: "msa_seal",
      label: "Standard mechanical seal (ACME MSA) + ₹",
      short: `MSA seal +${price ?? 0}`,
      add: price ?? 0,
      defaultOn: price !== null,
      editable: true,
      note:
        price !== null
          ? `${i.standardSeal.label ?? "BOI Master"} + ${DEFAULT_MARKUP_PCT}%`
          : "no BOI Master price - type the seal price",
    });
  }
  return { problem: null, row: found.row, col, notes, adjustments: adj, onlyLevel: multiple ? MULTIPLE_LEVEL : undefined };
}

const round = (n: number) => Math.round(n);

/** One list's suggested price with the ticked adjustments (null when that
 *  list has no price for the column). */
export function paPrice(
  s: PaSuggestion,
  level: PaLevelKey,
  on: Set<string>,
  amounts?: PaAmounts,
): { base: number | null; price: number | null } {
  if (!s.row || !s.col) return { base: null, price: null };
  if (s.onlyLevel && level !== s.onlyLevel) return { base: null, price: null };
  const ticked = s.adjustments.filter((a) => on.has(a.key));
  const col = ticked.some((a) => a.fromBbbn) ? "bbbn" : s.col;
  const base = s.row.prices[`${level.toLowerCase()}_${col}`] ?? null;
  if (base === null) return { base: null, price: null };
  const factor = ticked.reduce((f, a) => f * (1 + (a.pct ?? 0) / 100), 1);
  const add = ticked.reduce((t, a) => t + amountOf(a, amounts), 0);
  return { base, price: round(base * factor) + add };
}

/** Saved with the price: "L3 · H-48/50/52 · ABBN · BAG +15% · EPDM +10%". */
export function paBasisText(s: PaSuggestion, level: PaLevelKey, on: Set<string>, amounts?: PaAmounts): string {
  const ticked = s.adjustments.filter((a) => on.has(a.key));
  const col = ticked.some((a) => a.fromBbbn) ? "bbbn" : s.col;
  return [level, s.row?.pumpModelNo, col?.toUpperCase(), ...ticked.map((a) => shortOf(a, amounts))]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 300);
}

// --- Inputs from a tag ----------------------------------------------------------------

const MOC_RE = /(SD2507|ALLOY825|HASTELLOY|AB1B1|AC1C1|AAA|AAB|ABB|BBB|CCC|ACC|SSS)(FGN|FGM|FGE|N|E|V|H|X)?/g;

/** MOC, rubber and sub-category read from a product code picked from the
 *  list (e.g. RTOHAGV6OF4152BBBN → AG, BBB, N). */
export function partsFromProductCode(code: string | null): { moc?: string; rubber?: string; subCategory?: string } {
  const head = (code ?? "").toUpperCase().split("-")[0].split(" ")[0];
  if (!head) return {};
  const matches = [...head.matchAll(MOC_RE)];
  const last = matches[matches.length - 1];
  const sub = head.match(/^[A-Z]+?(BAG|AG)(?=[V\d])/)?.[1];
  return { moc: last?.[1], rubber: last?.[2], subCategory: sub };
}

/** "6" mt → 6; "20" feet → 6.1; blank / not a number → null. */
function depthMetres(size: string | null | undefined, unit: string | null | undefined): number | null {
  const n = parseFloat(size ?? "");
  if (!Number.isFinite(n) || n <= 0) return null;
  return /f/i.test(unit ?? "") ? n * 0.3048 : n;
}

/** A Commercial Summary tag's inputs: the built product code's parts first,
 *  then what a picked code spells out, then the pump selection. */
export function paInputsFor(t: CommercialTag): PaInputs {
  const source: PaInputs["source"] = {};
  const fromCode = partsFromProductCode(t.productCode);
  const parts = t.codeParts;
  let model: string | null = null;
  if (parts?.model) {
    model = `${parts.stage && parts.stage !== "1" ? parts.stage : ""}H${parts.model}`;
    source.model = "product code";
  } else if (t.model) {
    model = t.model;
    source.model = "pump selection";
  }
  const pick = (key: "moc" | "rubber" | "subCategory", built: string | undefined, parsed: string | undefined, wizard?: string | null) => {
    if (built) {
      source[key] = "product code";
      return built;
    }
    if (parsed) {
      source[key] = "product code";
      return parsed;
    }
    if (wizard) {
      source[key] = "pump selection";
      return wizard;
    }
    return null;
  };
  return {
    model,
    moc: pick("moc", parts?.moc, fromCode.moc),
    rubber: pick("rubber", parts?.rubber, fromCode.rubber, rubberCodeFor(t.codeHints.statorRubber)),
    // A built code without a sub-category means none; only a picked code is parsed.
    subCategory: parts ? parts.subCategory || null : (fromCode.subCategory ?? null),
    basePlate: t.paHints.basePlate,
    recommendedSize: t.paHints.recommendedSize,
    suctionSize: t.codeHints.suctionSize,
    dischargeSize: t.paHints.dischargeSize,
    vertical: /vertical/i.test(t.paHints.pumpType ?? ""),
    negativeDepthM: depthMetres(t.paHints.negativeDepth, t.paHints.negativeDepthUnit),
    standardSeal: isStandardMechSeal(t)
      ? {
          price: t.mechSealOption ? netPrice(t.mechSealOption.price, 0, DEFAULT_MARKUP_PCT) : null,
          label: t.mechSealOption?.label ?? null,
        }
      : null,
    otherRubberName: t.codeHints.statorRubber,
    source,
  };
}

/** Mechanical Seal, make ACME, type MSA - the standard seal, priced in P&A
 *  (not a BOI line). Any other make of MSA is an ordinary BOI seal line. */
export const isStandardMechSeal = (t: Pick<CommercialTag, "codeHints">): boolean =>
  t.codeHints.sealingType === "Mechanical Seal" &&
  t.codeHints.sealingSubType === "MSA" &&
  (t.codeHints.mechSealMake ?? "").trim().toUpperCase() === "ACME";
