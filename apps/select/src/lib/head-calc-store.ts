/**
 * The Head Calculator inputs saved against an enquiry tag
 * (general_info_input.head_calc): the suction (NPSH) and discharge
 * calculators, as typed. Each tab is saved on its own, so a side is null
 * until its tab has been saved. The tab's results are stored too (their own
 * columns, HEAD_CALC_RESULT_FIELDS), always recalculated from the saved
 * inputs. Client-safe (no DB).
 */
import { DEFAULT_HEAD_CALC_INPUT, calculateHead, type HeadCalcInput } from "./head-calculator";
import { DEFAULT_DISCHARGE_INPUT, calculateDischarge, type DischargeCalcInput } from "./discharge-calculator";

export interface SavedHeadCalc {
  suction: HeadCalcInput;
  discharge: DischargeCalcInput;
}

/** As stored: a side the user never saved is null. */
export interface StoredHeadCalc {
  suction: HeadCalcInput | null;
  discharge: DischargeCalcInput | null;
}

export type HeadCalcSide = "suction" | "discharge";

/** The result columns of general_info_input, per tab (+ its saved time). */
export const HEAD_CALC_RESULT_FIELDS = {
  discharge: ["dischargeTotalHead", "dischargeStaticHead", "dischargeFrictionLoss", "dischargeSavedAt"],
  suction: ["suctionNpsha", "suctionNpshr", "suctionTotalLoss", "suctionMargin", "suctionSavedAt"],
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Only the calculator's own keys, as short strings; missing keys take the default. */
function pick<T extends object>(raw: unknown, defaults: T): T {
  const r = isObj(raw) ? raw : {};
  const out = { ...defaults } as Record<string, string>;
  for (const k of Object.keys(defaults)) if (k in r) out[k] = String(r[k] ?? "").slice(0, 100);
  return out as T;
}

/** One tab's inputs as sent → only that calculator's keys. */
export const pickSuction = (raw: unknown): HeadCalcInput => pick(raw, DEFAULT_HEAD_CALC_INPUT);
export const pickDischarge = (raw: unknown): DischargeCalcInput => pick(raw, DEFAULT_DISCHARGE_INPUT);

/** Whatever is stored / sent → a valid saved calculation, or null when there is none.
 *  A side that was never saved stays null. */
export function normalizeHeadCalc(raw: unknown): StoredHeadCalc | null {
  if (!isObj(raw)) return null;
  const suction = isObj(raw.suction) ? pickSuction(raw.suction) : null;
  const discharge = isObj(raw.discharge) ? pickDischarge(raw.discharge) : null;
  return suction || discharge ? { suction, discharge } : null;
}

/** Rounded to 2 decimals as the numeric(10,2) columns store it; null when not a number. */
const dec = (v: number): string | null => (Number.isFinite(v) ? v.toFixed(2) : null);

/** A tab's results, keyed by their general_info_input column. */
export function headCalcResults(side: "discharge", input: DischargeCalcInput): Record<string, string | null>;
export function headCalcResults(side: "suction", input: HeadCalcInput): Record<string, string | null>;
export function headCalcResults(side: HeadCalcSide, input: HeadCalcInput | DischargeCalcInput): Record<string, string | null> {
  if (side === "discharge") {
    const r = calculateDischarge(input as DischargeCalcInput);
    return {
      dischargeTotalHead: dec(r.totalHead),
      dischargeStaticHead: dec(r.pressureFromHeight),
      dischargeFrictionLoss: dec(r.frictionLossLine + r.frictionLossBends + r.frictionLossValves + r.frictionLossNRV),
    };
  }
  const r = calculateHead(input as HeadCalcInput);
  return {
    suctionNpsha: dec(r.npsha),
    suctionNpshr: dec(r.npshr),
    suctionTotalLoss: dec(r.totalLoss),
    suctionMargin: dec(r.margin),
  };
}

/** A new calculation seeded from the General Information step (application,
 *  SG and capacity when it is in TPH or m³/hr). */
export function seedHeadCalc(f: { media?: string; sg?: string; capacity?: string; capacityUnit?: string }): SavedHeadCalc {
  const seed: Partial<HeadCalcInput & DischargeCalcInput> = {};
  if (f.media) seed.application = f.media;
  if (f.sg && Number(f.sg) > 0) seed.specificGravity = f.sg;
  // MT/Hr is tonnes per hour too: the calculator takes it as TPH.
  const tonnes = f.capacityUnit === "TPH" || f.capacityUnit === "MT/Hr";
  if (f.capacity && Number(f.capacity) > 0 && (tonnes || f.capacityUnit === "M3/hr")) {
    seed.capacity = f.capacity;
    seed.capacityUnit = tonnes ? "TPH" : "M3";
  }
  return {
    suction: { ...DEFAULT_HEAD_CALC_INPUT, ...seed } as HeadCalcInput,
    discharge: { ...DEFAULT_DISCHARGE_INPUT, ...seed } as DischargeCalcInput,
  };
}
