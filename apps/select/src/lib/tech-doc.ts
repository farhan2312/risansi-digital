/**
 * The enquiry's Technical Data Sheet — the Risansi quotation format, one
 * column per confirmed tag:
 *
 *   letterhead · "Risansi Industries Limited - Technical Data Sheet"
 *   Client Name · Enquiry No. & Date | Quotation No. & Date
 *   Liquid Parameters · Material of Construction · Sealing Type ·
 *   Pump Details · Drive Systems
 *
 * The rows are FIXED (the format); extra parameters can be ticked per enquiry
 * (projects.tech_doc_extras) and slot into their section. Values are read from
 * the tags' CURRENT wizard data (see /api/enquiry-document), not the snapshot
 * saved at confirmation, so later edits show.
 *
 * Client-safe (no DB / DOM) — the modal, the print view and the Excel export
 * all build from here, so they can never disagree.
 */
import { finalPumpRpm, fmtRecheckNum, GEARED_DRIVE, rpmAtHz, VBELT_DRIVE } from "./recheck-calc";
import { phDisplay, rangeText, solidSizeDisplay, temperatureDisplay } from "./fluid-inputs";
import { ratingPlateNumber } from "./rating-plate";
import { DRIVE_GROUP_LABEL, driveGroupOf, groupsIn, versionText, type DriveGroup } from "./commercial";
import { docLayoutCss, normalizeDocLayout, tagSets, type DocLayout } from "./doc-layout";
import { HIGHLIGHT_CSS, richHtml } from "./rich-text";
import { pumpTypeLabel } from "./pump-type";

// --- Letterhead (from the Risansi quotation sheet) ---------------------------

export const LETTERHEAD = {
  company: "Risansi Industries Limited",
  gst: "09AAACR6923J1Z4",
  cin: "U29150UP1996PLC020359",
  email: "headoffice@risansi.com",
  website: "www.risansi.com",
  phone: "+91 95651 26222",
  address: "123/374, Fazalganj, Kanpur-208012",
};

// --- Data the API hands over ------------------------------------------------

/** One tag's merged wizard fields (camelCase column names, as in formData). */
export type TechDocForm = Record<string, string | number | boolean | null | undefined>;

export interface TechDocPump {
  stage: number | null;
  /** Theoretical capacity per 100 rpm (the VFD row works out the output from it). */
  qth?: string | null;
  voleMin: string | null;
  voleMax: string | null;
  mechEff: string | null;
}

export interface TechDocTag {
  tagId: string;
  tagName: string;
  form: TechDocForm;
  /** The confirmed model's row at the selected head (null if not found). */
  pump: TechDocPump | null;
}

export interface TechDocHeader {
  clientName: string;
  /** "RIL/EN/26-27/1780, Dt. 24.09.2026" — already formatted. */
  enquiry: string;
  /** "RIL/QT/SV/26-27/PCP/····, Dt. 24.09.2026", or "" without a quotation. */
  quotation: string;
  /** "RIL/QT/SV/26-27/PCP/1234" — the quotation's ERP number, when entered
   *  (Commercial Offer only); shown under the quotation number. */
  erp?: string;
  /** Techno-Commercial Offer only (user, 2026-12-17): the Technical Data Sheet's quotation
   *  line when it differs from the Commercial Offer's (each side has its own version) -
   *  then both are printed, Technical first. */
  technical?: string;
  /** "V2": the enquiry version, in its own Version block beside the client name (user,
   *  2026-12-18 - the quotation no. no longer carries it). Sheets saved before have none. */
  version?: string;
  /** Header lines removed from the sheet (HEADER_KEYS). */
  hidden?: string[];
}

/** The sheet header's lines that can be removed. */
export const HEADER_KEYS = ["client", "enquiry", "quotation", "erp", "version"] as const;
export type HeaderKey = (typeof HEADER_KEYS)[number];
export const headerHiddenList = (v: unknown): HeaderKey[] =>
  [...new Set((Array.isArray(v) ? v : []).map(String))].filter((k): k is HeaderKey =>
    (HEADER_KEYS as readonly string[]).includes(k),
  );

/** The two header rows' cell texts after removals: client cell, version cell, enquiry
 *  cell, quotation cell (quotation / ERP lines). null = not shown. */
export function headerCells(h: TechDocHeader): { client: string | null; version: string | null; enquiry: string | null; quote: string[] } {
  const hid = new Set(h.hidden ?? []);
  return {
    client: hid.has("client") ? null : `Client Name: ${h.clientName}`,
    version: hid.has("version") || !h.version ? null : `Version: ${h.version}`,
    enquiry: hid.has("enquiry") ? null : `Enquiry No. & Date: ${h.enquiry}`,
    // One line: the quotation no. as entered in ERP (the sheet's
    // `quotation`). Sheets frozen before 2026-10-12 also carry the portal
    // number there, with the ERP one in `erp` — that one is shown.
    quote: hid.has("quotation")
      ? []
      : h.technical
        ? [`Technical Quotation No. & Date: ${h.technical}`, `Commercial Quotation No. & Date: ${h.erp || h.quotation || "-"}`]
        : [`Quotation No. & Date: ${h.erp || h.quotation || "-"}`],
  };
}

/** ONE printable sheet: one drive group's tags, its quotation, its edits. */
export interface TechDocSheet {
  projectCode: string;
  header: TechDocHeader;
  tags: TechDocTag[];
  config: TechDocConfig;
  /** Drive group code, for the file name when the enquiry mixes drives. */
  group?: string;
  /** Scope of supply / Out of scope lines (from the Quotation step), printed
   *  at the foot; absent or blank = not printed. */
  scope?: ScopeLines;
}

/** "A, B & C" / "A + B" — the two lines as the sheets print them. */
export type ScopeLines = { scope: string; out: string };

/** Sheet key: a drive group, or "NONE" for confirmed tags with no drive. */
export type TechDocGroup = DriveGroup | "NONE";

/** Everything the API sends: the enquiry's confirmed tags and, per drive
 *  group, its quotation line and sheet edits. Split into sheets with
 *  techDocSheet(). */
export interface TechDocData {
  projectCode: string;
  /** The enquiry's Technical version, which "Save Version Vn" saves. */
  versionNo: number;
  clientName: string;
  /** "RIL/EN/26-27/1780, Dt. 24.09.2026" */
  enquiry: string;
  tags: TechDocTag[];
  /** The enquiry's tags span more than one drive group. */
  mixed: boolean;
  /** Drive group → "RIL/QT/…/PCP/····/GM, Dt. …" (only groups with a quotation). */
  quotations: Record<string, string>;
  /** Drive group → the quotation's ERP number (only when an ERP serial is entered). */
  erpNumbers?: Record<string, string>;
  /** Drive group → that sheet's edits. */
  configs: Record<string, TechDocConfig>;
  /** Drive group → its Scope of supply / Out of scope lines (shared with the
   *  Commercial Offer; set on the Quotation step). */
  scopes?: Record<string, ScopeLines>;
  /** Drive group → the same lines for editing: as typed on a document ("" =
   *  not typed) and as the scope pickers make them. */
  scopeEdit?: Record<string, { typed: ScopeLines; picked: ScopeLines }>;
  /** Sent to operation and not reopened: Save Version is blocked (lib/saved-docs SENT_TO_OPERATION_BLOCK). */
  sentToOperation?: boolean;
}

export const techDocGroupOf = (t: TechDocTag): TechDocGroup =>
  driveGroupOf(t.form.driveSystem, t.form.gearedConfigType) ?? "NONE";

/** The sheets to show, in drive-group order ("NONE" last). */
export function techDocGroups(data: TechDocData): TechDocGroup[] {
  const present = data.tags.map(techDocGroupOf);
  const groups: TechDocGroup[] = groupsIn(present.map((g) => (g === "NONE" ? null : g)));
  return present.includes("NONE") ? [...groups, "NONE"] : groups;
}

export const techDocGroupLabel = (g: TechDocGroup): string => (g === "NONE" ? "No drive selected" : DRIVE_GROUP_LABEL[g]);

/** One drive group's printable sheet. */
export function techDocSheet(data: TechDocData, group: TechDocGroup): TechDocSheet {
  const cfg = data.configs[group];
  return {
    projectCode: data.projectCode,
    header: {
      clientName: data.clientName,
      // Typed on the sheet's header wins over the automatic line.
      enquiry: cfg?.enquiryText || data.enquiry,
      // The ERP quotation no. (the portal's own number is not on the sheet).
      quotation: cfg?.erpText || data.erpNumbers?.[group] || "",
      // The version in its own block (user, 2026-12-18).
      version: versionText(data.versionNo),
      hidden: cfg?.headerHidden ?? [],
    },
    // Tags deselected on this sheet are left off.
    tags: visibleTags(
      data.tags.filter((t) => techDocGroupOf(t) === group),
      cfg,
    ),
    config: data.configs[group] ?? EMPTY_TECH_DOC_CONFIG,
    group: data.mixed && group !== "NONE" ? group : undefined,
    scope: data.scopes?.[group],
  };
}

// --- Field catalogue --------------------------------------------------------

export const TECH_DOC_SECTIONS = [
  "Liquid Parameters",
  "Material of Construction",
  "Sealing Type",
  "Pump Details",
  "Drive Systems",
] as const;
export type TechDocSection = (typeof TECH_DOC_SECTIONS)[number];

type DriveKind = "geared" | "vbelt" | "direct" | "none";

interface Ctx {
  f: TechDocForm;
  pump: TechDocPump | null;
  tagName: string;
}

export interface TechDocField {
  key: string;
  label: string;
  section: TechDocSection;
  /** Optional row — only when ticked for the enquiry. */
  extra?: boolean;
  /** Row only exists when a tag uses one of these drives (blank for the
   *  other tags). Absent = every drive. */
  drives?: DriveKind[];
  /** Row only exists when a tag runs on a VFD (blank for the other tags). */
  vfdOnly?: boolean;
  /** Row shows by itself when some tag has a value for it (user, 2026-12-29); empty for
   *  every tag, it is an optional row in Add parameters instead (user, 2026-12-30). */
  whenFilled?: boolean;
  value: (c: Ctx) => string;
}

const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());
const withUnit = (v: unknown, unit: unknown): string => (s(v) ? `${s(v)}${s(unit) ? ` ${s(unit)}` : ""}` : "");
const joinNonEmpty = (parts: string[], sep: string) => parts.filter(Boolean).join(sep);
const onVfd = (f: TechDocForm) => s(f.vfdRequired) === "Yes";

/** VFD Operation Frequency/Output/RPM Range (user, 2026-12-04): at the min, mid and max
 *  of the VFD range, as the Drive step's Recheck works and rounds them (capacity to 2
 *  decimals, RPM whole), the output at VE max only - "40 Hz / 96.00m3Hr / 227 RPM", one per line. */
function vfdOperationText(c: Ctx): string {
  if (!onVfd(c.f)) return "";
  const num = (v: unknown) => Number.parseFloat(s(v));
  const [std, min, max] = [num(c.f.vfdStdHz), num(c.f.vfdMinHz), num(c.f.vfdMaxHz)];
  const rpm = num(finalPumpRpm(c.f as never).raw);
  const qth = num(c.pump?.qth);
  const veMax = num(c.pump?.voleMax);
  if (![std, min, max, rpm].every((v) => Number.isFinite(v) && v > 0)) return "";
  const hzText = (hz: number) => (Number.isInteger(hz) ? String(hz) : hz.toFixed(1));
  return [min, (min + max) / 2, max]
    .map((hz) => {
      const at = rpmAtHz(rpm, hz, std);
      const cap = Number.isFinite(qth) && Number.isFinite(veMax) ? `${fmtRecheckNum((qth * (veMax / 100) * at) / 100)}m3Hr` : "";
      return joinNonEmpty([`${hzText(hz)} Hz`, cap, `${Math.round(at)} RPM`], " / ");
    })
    .join("\n");
}

export function driveKind(f: TechDocForm): DriveKind {
  const d = s(f.driveSystem);
  if (d === GEARED_DRIVE) return "geared";
  if (d === VBELT_DRIVE) return "vbelt";
  if (d === "Direct Drive") return "direct";
  return "none";
}

const STAGE_WORDS: Record<number, string> = { 1: "Single", 2: "Two", 4: "Four", 8: "Eight" };

/** "Flange Mount B5" → "FLANGE MOUNTED"; unknown text is kept (upper-cased). */
function mountingWords(v: unknown): string {
  const t = s(v).toLowerCase();
  if (!t) return "";
  if (t.includes("foot") && t.includes("flange")) return "FOOT CUM FLANGE MOUNTED";
  if (t.includes("flange")) return "FLANGE MOUNTED";
  if (t.includes("foot")) return "FOOT MOUNTED";
  return s(v).toUpperCase();
}

const SHAFT_WORDS: Record<string, string> = {
  HISO: "HOLLOW INPUT SOLID OUTPUT",
  SISO: "SOLID INPUT SOLID OUTPUT",
};

/** Sealing in one row: gland packing + its type, or mechanical seal + type, MOC, face. */
function sealingText(f: TechDocForm): string {
  const type = s(f.sealingType);
  if (/gland/i.test(type)) return joinNonEmpty([type, s(f.glandPackingType)], " – ");
  if (/mechanical/i.test(type)) {
    const detail = joinNonEmpty(
      [s(f.sealingSubType), s(f.mechSealMoc) && `MOC: ${s(f.mechSealMoc)}`, s(f.mechSealFace) && `Face: ${s(f.mechSealFace)}`],
      ", ",
    );
    return joinNonEmpty([type, detail], " – ");
  }
  return type;
}

/** `6" IS6392 Table 17`; in mm when the Fluid step says so (user, 2026-12-31): inch × 25,
 *  `150 mm IS6392 Table 17`. */
const sizeText = (size: unknown, std: unknown, unit?: unknown): string => {
  if (!s(size)) return "";
  const inch = Number.parseFloat(s(size));
  const text = s(unit) === "mm" && Number.isFinite(inch) ? `${+(inch * 25).toFixed(2)} mm` : `${s(size)}"`;
  return joinNonEmpty([text, s(std)], " ");
};

/** Geared sheet: "415V/3PH/50HZ"; V-Belt sheet: "415V / 3Ph. / 50 Hz"
 *  (each as on its Risansi format). */
function powerSupplyText(f: TechDocForm): string {
  const v = ratingPlateNumber(s(f.driveMotorVoltage));
  const hz = ratingPlateNumber(s(f.driveMotorFrequency));
  const supply = s(f.drivePowerSupply);
  const n = /three/i.test(supply) ? "3" : /single/i.test(supply) ? "1" : "";
  if (driveKind(f) === "vbelt") {
    return joinNonEmpty([v && `${v}V`, n ? `${n}Ph.` : supply, hz && `${hz} Hz`], " / ");
  }
  return joinNonEmpty([v && `${v}V`, n ? `${n}PH` : supply.toUpperCase(), hz && `${hz}HZ`], "/");
}

function driveSystemText(f: TechDocForm): string {
  switch (driveKind(f)) {
    case "geared":
      return s(f.gearedConfigType) || "Geared Motor Drive";
    case "vbelt":
      return "V-Belts";
    case "direct":
      return "Direct Drive";
    default:
      return s(f.driveSystem);
  }
}

// Fixed rows, in the sheet's order; extras slot in after the fixed rows of
// their section.
export const TECH_DOC_FIELDS: TechDocField[] = [
  // Liquid Parameters
  { key: "tagNo", label: "Tag No.", section: "Liquid Parameters", value: (c) => c.tagName },
  { key: "liquid", label: "Liquid / Application", section: "Liquid Parameters", value: (c) => s(c.f.media) },
  { key: "pumpType", label: "Type of Pump", section: "Liquid Parameters", value: (c) => pumpTypeLabel(s(c.f.pumpType)) },
  { key: "capacity", label: "Capacity", section: "Liquid Parameters", value: (c) => withUnit(c.f.capacity, c.f.capacityUnit) },
  { key: "head", label: "Head / Discharge Pressure", section: "Liquid Parameters", value: (c) => withUnit(c.f.head, c.f.headUnit) },
  {
    key: "viscosity",
    label: "Viscosity (cP)",
    section: "Liquid Parameters",
    // Canonical cP (entered cSt is converted with SG), so the label holds.
    value: (c) => rangeText(s(c.f.viscosityCp), s(c.f.viscosityCpMax), s(c.f.viscosityMode)),
  },
  { key: "sg", label: "Sp. Gravity", section: "Liquid Parameters", value: (c) => s(c.f.sg) },
  { key: "pumpModel", label: "Pump Model", section: "Liquid Parameters", value: (c) => s(c.f.productCode) || s(c.f.selectedModel) },
  { key: "x_model", label: "Pump Model (Technical)", section: "Liquid Parameters", extra: true, value: (c) => s(c.f.selectedModel) },
  // pH to Particle Size: shown when filled for some tag, no tick needed (user, 2026-12-29).
  { key: "x_ph", label: "pH", section: "Liquid Parameters", whenFilled: true, value: (c) => phDisplay(c.f as never) },
  { key: "x_temperature", label: "Temperature", section: "Liquid Parameters", whenFilled: true, value: (c) => temperatureDisplay(c.f as never) },
  { key: "x_viscosityRange", label: "Viscosity Range", section: "Liquid Parameters", whenFilled: true, value: (c) => withUnit(c.f.viscosityRange, s(c.f.viscosityRange) ? "cP" : "") },
  { key: "x_solids", label: "Solids (%)", section: "Liquid Parameters", whenFilled: true, value: (c) => s(c.f.solidPercentage) },
  {
    key: "x_particle",
    label: "Particle Size",
    section: "Liquid Parameters",
    whenFilled: true,
    value: (c) => (solidSizeDisplay(c.f as never) ? `${solidSizeDisplay(c.f as never)} mm${s(c.f.solidType) ? ` (${s(c.f.solidType)})` : ""}` : ""),
  },
  { key: "x_agBk", label: "AG / BK", section: "Liquid Parameters", extra: true, value: (c) => s(c.f.agBk) },
  { key: "x_suctionConn", label: "Suction Connection", section: "Liquid Parameters", extra: true, value: (c) => s(c.f.suctionConnection) },
  { key: "x_endConn", label: "End Connection (Discharge)", section: "Liquid Parameters", extra: true, value: (c) => s(c.f.endConnection) },
  {
    key: "x_negSuction",
    label: "Negative Suction",
    section: "Liquid Parameters",
    extra: true,
    value: (c) =>
      s(c.f.negativeSuction) === "Yes"
        ? `Yes${s(c.f.negativeSuctionSize) ? ` – ${s(c.f.negativeSuctionSize)} ${s(c.f.negativeSuctionUnit) || "mt"}` : ""}`
        : s(c.f.negativeSuction),
  },
  // Head Calculator results (General Information pop-up), stored only once that
  // tab is saved for the tag - blank for a tag whose tab isn't saved.
  { key: "x_dischargeHead", label: "Total Discharge Head", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.dischargeTotalHead, "MWC") },
  { key: "x_staticHead", label: "Static Head (Discharge)", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.dischargeStaticHead, "MWC") },
  { key: "x_frictionLoss", label: "Friction Loss (Discharge)", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.dischargeFrictionLoss, "MWC") },
  { key: "x_npsha", label: "NPSHA", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.suctionNpsha, "MWC") },
  { key: "x_npshr", label: "NPSHR", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.suctionNpshr, "MWC") },
  { key: "x_suctionHeadLoss", label: "Total Head Loss (Suction)", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.suctionTotalLoss, "MWC") },
  { key: "x_npshMargin", label: "NPSH Margin (NPSHA – NPSHR)", section: "Liquid Parameters", extra: true, value: (c) => withUnit(c.f.suctionMargin, "MWC") },

  // Material of Construction (names as stored)
  { key: "bearingHousing", label: "Bearing Housing", section: "Material of Construction", value: (c) => s(c.f.mocAiBearingHousing) },
  { key: "pumpHousing", label: "Pump Housing", section: "Material of Construction", value: (c) => s(c.f.mocAiPumpHousing) },
  { key: "shaft", label: "Shaft", section: "Material of Construction", value: (c) => s(c.f.mocAiShaft) },
  { key: "rotor", label: "Rotor", section: "Material of Construction", value: (c) => s(c.f.mocAiRotor) },
  { key: "stator", label: "Stator", section: "Material of Construction", value: (c) => s(c.f.mocAiStatorRubber) },
  { key: "statorSleeve", label: "Stator Sleeve", section: "Material of Construction", value: (c) => s(c.f.mocAiStatorSleeve) },
  { key: "basePlate", label: "Base-Plate", section: "Material of Construction", value: (c) => s(c.f.mocAiBasePlate) },
  { key: "x_mountingPlate", label: "Mounting Plate", section: "Material of Construction", extra: true, value: (c) => s(c.f.mocAiMountingPlate) },
  { key: "x_tieRod", label: "Tie Rod", section: "Material of Construction", extra: true, value: (c) => s(c.f.mocAiTieRod) },
  { key: "x_nutBolt", label: "Nut & Bolt", section: "Material of Construction", extra: true, value: (c) => s(c.f.mocAiNutBolt) },

  // Sealing Type — one row with everything
  { key: "sealing", label: "Sealing Type", section: "Sealing Type", value: (c) => sealingText(c.f) },
  // Seal Make: always on the sheet (user, 2026-12-29); a gland packing tag shows its packing make.
  { key: "x_sealMake", label: "Seal Make", section: "Sealing Type", value: (c) => s(c.f.mechSealMake) || s(c.f.glandPackingMake) },

  // Pump Details
  { key: "suctionSize", label: "Suction Size", section: "Pump Details", value: (c) => sizeText(c.f.suctionSize, c.f.suctionFlangeStd, c.f.docSizeUnit) },
  { key: "deliverySize", label: "Delivery Size", section: "Pump Details", value: (c) => sizeText(c.f.dischargeSize, c.f.dischargeFlangeStd, c.f.docSizeUnit) },
  {
    key: "pumpSpeed",
    label: "Pump Speed",
    section: "Pump Details",
    value: (c) => withUnit(finalPumpRpm(c.f as never).raw, "RPM"),
  },
  {
    key: "pumpStage",
    label: "Pump Stage",
    section: "Pump Details",
    value: (c) => (c.pump?.stage ? STAGE_WORDS[c.pump.stage] ?? String(c.pump.stage) : ""),
  },
  { key: "x_pumpSupport", label: "Pump Support & Drive Arrangement", section: "Pump Details", extra: true, value: (c) => s(c.f.bearingHousing) },
  { key: "x_suctionHousing", label: "Suction Housing", section: "Pump Details", extra: true, value: (c) => s(c.f.suctionHousing) },
  { key: "x_jointType", label: "Joint Type", section: "Pump Details", extra: true, value: (c) => s(c.f.jointType) },
  {
    key: "x_vole",
    label: "VOLE (Min–Max)",
    section: "Pump Details",
    extra: true,
    value: (c) => (c.pump?.voleMin && c.pump?.voleMax ? `${Number(c.pump.voleMin)}–${Number(c.pump.voleMax)}%` : ""),
  },
  { key: "x_mechEff", label: "Mechanical Efficiency", section: "Pump Details", extra: true, value: (c) => (c.pump?.mechEff ? `${Number(c.pump.mechEff)}%` : "") },
  { key: "x_sizeRemarks", label: "Suction / Discharge Size Remarks", section: "Pump Details", extra: true, value: (c) => s(c.f.sizeRemarks) },

  // Drive Systems — geared rows and V-belt rows only exist when a tag uses them
  { key: "driveSystem", label: "Drive Systems", section: "Drive Systems", value: (c) => driveSystemText(c.f) },
  { key: "motorRating", label: "Drive Motor Rating", section: "Drive Systems", value: (c) => withUnit(c.f.driveMotorKw, "kW") },
  { key: "motorSpeed", label: "Drive Motor Speed", section: "Drive Systems", value: (c) => withUnit(s(c.f.motorRPM) || s(c.f.driveMotorSpeed), "RPM") },
  // V-Belt format: Drive Motor Make straight after the speed.
  { key: "motorMakeVb", label: "Drive Motor Make", section: "Drive Systems", drives: ["vbelt"], value: (c) => s(c.f.driveMotorMake) },
  { key: "gbType", label: "Gear Box Type", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.gbConstructionType) },
  { key: "gbMake", label: "Gear Box Make", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.gearboxSource) },
  { key: "motorMake", label: "Motor Make", section: "Drive Systems", drives: ["geared", "direct", "none"], value: (c) => s(c.f.driveMotorMake) },
  { key: "gbModel", label: "Gear Box Model", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.gearboxModel) },
  { key: "asf", label: "ASF", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.gearboxServiceFactor) },
  { key: "couplingType", label: "Coupling Type", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.couplingType) },
  { key: "couplingMake", label: "Coupling Make", section: "Drive Systems", drives: ["geared"], value: (c) => s(c.f.couplingMake) },
  {
    key: "gbMounting",
    label: "Gear Box Mounting",
    section: "Drive Systems",
    drives: ["geared"],
    value: (c) => joinNonEmpty([mountingWords(c.f.gearBoxMounting), SHAFT_WORDS[s(c.f.gearBoxType)] ?? s(c.f.gearBoxType)], " "),
  },
  {
    key: "motorMounting",
    label: "Motor Mounting",
    section: "Drive Systems",
    value: (c) => {
      // Geared sheet writes it in capitals, the V-Belt sheet as "Foot Mounted".
      const w = mountingWords(c.f.driveMotorMounting);
      return driveKind(c.f) === "vbelt" ? w.toLowerCase().split(" ").map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" ") : w;
    },
  },
  {
    key: "motorType",
    label: "Motor Type",
    section: "Drive Systems",
    value: (c) =>
      joinNonEmpty([s(c.f.driveMotorEfficiency), s(c.f.driveMotorProtection)], driveKind(c.f) === "vbelt" ? " / " : "/"),
  },
  { key: "starterType", label: "Starter Type", section: "Drive Systems", value: (c) => s(c.f.driveStarterType) },
  { key: "powerSupply", label: "Power supply", section: "Drive Systems", value: (c) => powerSupplyText(c.f) },
  { key: "vfdOperation", label: "VFD Operation Frequency/Output/RPM Range", section: "Drive Systems", vfdOnly: true, value: vfdOperationText },
  // V-Belt pulley details — not on the V-Belt format, so optional.
  { key: "x_pumpPulley", label: "Pump Pulley", section: "Drive Systems", extra: true, drives: ["vbelt"], value: (c) => s(c.f.drivePumpPulley) },
  { key: "x_motorPulley", label: "Motor Pulley", section: "Drive Systems", extra: true, drives: ["vbelt"], value: (c) => s(c.f.driveMotorPulley) },
  { key: "x_vbeltGroove", label: "V-Belt Groove", section: "Drive Systems", extra: true, drives: ["vbelt"], value: (c) => s(c.f.driveVbeltGroove) },
  { key: "x_vbeltNo", label: "V-Belt No.", section: "Drive Systems", extra: true, drives: ["vbelt"], value: (c) => s(c.f.driveVbeltNo) },
  { key: "x_centreDistance", label: "Centre Distance", section: "Drive Systems", extra: true, drives: ["vbelt"], value: (c) => s(c.f.driveCenterDistance) },
  { key: "x_gbShaft", label: "Gear Box Shaft Type", section: "Drive Systems", extra: true, drives: ["geared"], value: (c) => s(c.f.gearBoxType) },
  { key: "x_gbOutputRpm", label: "Gearbox Output RPM", section: "Drive Systems", extra: true, drives: ["geared"], value: (c) => withUnit(c.f.gearboxOutputRpm, "RPM") },
  { key: "x_motorFrame", label: "Motor Frame Size", section: "Drive Systems", extra: true, value: (c) => s(c.f.driveMotorFrameSize) },
  { key: "x_stdNonStd", label: "Std / Non-Std Motor", section: "Drive Systems", extra: true, value: (c) => s(c.f.driveStdNonStd) },
  {
    key: "x_vfd",
    label: "VFD",
    section: "Drive Systems",
    extra: true,
    value: (c) =>
      s(c.f.vfdRequired) === "Yes" && s(c.f.vfdMinHz) && s(c.f.vfdMaxHz)
        ? `Yes (${s(c.f.vfdMinHz)}–${s(c.f.vfdMaxHz)} Hz)`
        : s(c.f.vfdRequired),
  },
];

/** The optional rows, grouped for the picker (with the shown-when-filled rows, which
 *  are optional while empty). */
export const TECH_DOC_EXTRAS = TECH_DOC_FIELDS.filter((f) => f.extra || f.whenFilled);

/** The optional rows that apply to a sheet with these tags (pulley rows only
 *  on a V-Belt sheet, gearbox rows only on a geared one; a shown-when-filled row
 *  only while no tag has a value for it). */
export const techDocExtrasFor = (tags: TechDocTag[]): TechDocField[] => {
  const kinds = tags.map((t) => driveKind(t.form));
  return TECH_DOC_EXTRAS.filter(
    (f) =>
      (!f.drives || kinds.some((k) => f.drives!.includes(k))) &&
      (!f.whenFilled || techDocFieldFill(tags, f).filled === 0),
  );
};
export const TECH_DOC_EXTRA_KEYS = new Set(TECH_DOC_EXTRAS.map((f) => f.key));

/** Add parameters (user, 2026-12-30): how many of the sheet's tags have a value for an
 *  optional row in the wizard, out of the tags it applies to (a drive's rows: its tags). */
export function techDocFieldFill(tags: TechDocTag[], field: TechDocField): { filled: number; of: number } {
  let filled = 0;
  let of = 0;
  for (const t of tags) {
    if (field.drives && !field.drives.includes(driveKind(t.form))) continue;
    of += 1;
    if (field.value({ f: t.form, pump: t.pump, tagName: t.tagName }).trim()) filled += 1;
  }
  return { filled, of };
}

// --- Per-enquiry customisation ----------------------------------------------

/** A row added by hand: its own name and a value per tag. */
export interface TechDocCustomRow {
  id: string;
  section: TechDocSection;
  label: string;
  /** tagId → value */
  values: Record<string, string>;
}

/** Saved per enquiry (projects.tech_doc_config). Row keys are field keys for
 *  catalogue rows and "c_<id>" for custom rows. */
export interface TechDocConfig {
  /** Optional catalogue rows added. */
  extras: string[];
  /** Rows removed from the sheet (any kind). */
  hidden: string[];
  /** Row key → renamed label. */
  labels: Record<string, string>;
  /** Row key → tagId → edited value (replaces the automatic value). */
  values: Record<string, Record<string, string>>;
  /** Rows added by hand, in order. */
  custom: TechDocCustomRow[];
  /** Header lines typed in for this sheet ("" / absent = automatic). */
  enquiryText?: string;
  quotationText?: string;
  erpText?: string;
  /** Header lines removed from this sheet. */
  headerHidden?: HeaderKey[];
  /** Tags left off this sheet (tagIds). */
  hiddenTags?: string[];
  /** Column widths, alignment, header split, text size (user, 2026-12-22; lib/doc-layout). */
  layout?: DocLayout;
}

export const EMPTY_TECH_DOC_CONFIG: TechDocConfig = { extras: [], hidden: [], labels: {}, values: {}, custom: [] };

const MAX_TEXT = 300;
const MAX_CUSTOM = 50;
const text = (v: unknown): string => String(v ?? "").trim().slice(0, MAX_TEXT);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const customKey = (id: string) => `c_${id}`;

/** A saved list of tag ids left off a sheet (TechDocConfig / OfferConfig). */
export const hiddenTagList = (v: unknown): string[] =>
  [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).slice(0, 60)).filter(Boolean))].slice(0, 500);

/** The tags a sheet prints: all but the ones deselected on it. */
export const visibleTags = <T extends { tagId: string }>(tags: T[], config: { hiddenTags?: string[] } | undefined): T[] => {
  const off = new Set(config?.hiddenTags ?? []);
  return off.size ? tags.filter((t) => !off.has(t.tagId)) : tags;
};

/** Cleans whatever is stored / sent into a valid config: unknown keys,
 *  sections and over-long text are dropped. Used by the API and the screen. */
export function normalizeTechDocConfig(raw: unknown): TechDocConfig {
  const r = isObj(raw) ? raw : {};
  const custom: TechDocCustomRow[] = (Array.isArray(r.custom) ? r.custom : [])
    .filter(isObj)
    .map((c) => ({
      id: text(c.id).replace(/[^a-z0-9-]/gi, "").slice(0, 40),
      section: (TECH_DOC_SECTIONS as readonly string[]).includes(String(c.section))
        ? (c.section as TechDocSection)
        : "Liquid Parameters",
      label: text(c.label),
      values: Object.fromEntries(
        Object.entries(isObj(c.values) ? c.values : {}).map(([k, v]) => [k.slice(0, 40), text(v)]),
      ),
    }))
    .filter((c) => c.id && c.label)
    .slice(0, MAX_CUSTOM);
  const validKeys = new Set([...TECH_DOC_FIELDS.map((f) => f.key), ...custom.map((c) => customKey(c.id))]);
  const keyList = (v: unknown) =>
    [...new Set((Array.isArray(v) ? v : []).map(String).filter((k) => validKeys.has(k)))];
  const labels: Record<string, string> = {};
  for (const [k, v] of Object.entries(isObj(r.labels) ? r.labels : {})) if (validKeys.has(k) && text(v)) labels[k] = text(v);
  const values: Record<string, Record<string, string>> = {};
  for (const [k, perTag] of Object.entries(isObj(r.values) ? r.values : {})) {
    if (!validKeys.has(k) || !isObj(perTag)) continue;
    const m: Record<string, string> = {};
    for (const [tagId, v] of Object.entries(perTag)) m[tagId.slice(0, 40)] = text(v);
    if (Object.keys(m).length) values[k] = m;
  }
  return {
    extras: keyList(r.extras).filter((k) => TECH_DOC_EXTRA_KEYS.has(k)),
    hidden: keyList(r.hidden),
    labels,
    values,
    custom,
    enquiryText: text(r.enquiryText),
    quotationText: text(r.quotationText),
    // The quotation no. is not typed on the docs (user, 2026-12-31): a typed one is ignored.
    erpText: undefined,
    headerHidden: headerHiddenList(r.headerHidden),
    hiddenTags: hiddenTagList(r.hiddenTags),
    ...((l) => (l ? { layout: l } : {}))(normalizeDocLayout(r.layout)),
  };
}

/** Stored tech_doc_config → one config per sheet. Stored as
 *  {groups: {GM: {...}, VB: {...}}}; an older flat config applies to every
 *  sheet until that sheet is edited. */
export function normalizeTechDocConfigs(raw: unknown, groups: string[]): Record<string, TechDocConfig> {
  const r = isObj(raw) ? raw : {};
  const stored = isObj(r.groups) ? r.groups : null;
  const out: Record<string, TechDocConfig> = {};
  for (const g of groups) out[g] = normalizeTechDocConfig(stored ? stored[g] : r);
  return out;
}

// --- Build ------------------------------------------------------------------

export interface TechDocRow {
  key: string;
  kind: "fixed" | "extra" | "custom";
  label: string;
  /** The label before any rename (custom rows: their own name). */
  autoLabel: string;
  values: string[];
  /** The value from the wizard, before any edit ("" for custom rows). */
  autoValues: string[];
  /** Per tag: the value was edited for this document. */
  edited: boolean[];
  hidden: boolean;
  /** The value is the wizard's only: not editable in the document (user, 2026-12-30). */
  locked?: boolean;
  /** One value across all tag columns (values/edited have one entry, keyed
   *  "all" in config.values) — used by the Commercial Offer's total row. */
  span?: boolean;
}
export interface TechDocBlock {
  title: TechDocSection;
  rows: TechDocRow[];
}

/** Rows whose values come from the wizard only and cannot be edited in a document
 *  (user, 2026-12-30); a hand edit saved before is ignored. Rename / Remove stay. */
export const LOCKED_ROW_KEYS = new Set(["pumpModel", "bearingHousing", "stator", "rotor", "shaft", "motorRating", "gbModel"]);

/** The sheet's sections and rows for these tags, with the enquiry's
 *  customisation applied. Fixed rows always show ("-" when empty) unless
 *  removed; drive-specific rows only when a tag uses that drive; extras only
 *  when picked; custom rows at the end of their section. Removed rows are
 *  left out unless `includeHidden` (the editor lists them to restore). */
export function buildTechDoc(
  tags: TechDocTag[],
  config: TechDocConfig,
  opts: { includeHidden?: boolean } = {},
): TechDocBlock[] {
  const picked = new Set(config.extras);
  const hidden = new Set(config.hidden);
  const kinds = tags.map((t) => driveKind(t.form));
  const finish = (key: string, kind: TechDocRow["kind"], autoLabel: string, autoValues: string[]): TechDocRow => {
    const locked = LOCKED_ROW_KEYS.has(key);
    const edits = locked ? {} : (config.values[key] ?? {});
    const edited = tags.map((t) => Object.prototype.hasOwnProperty.call(edits, t.tagId));
    return {
      key,
      kind,
      label: config.labels[key] || autoLabel,
      autoLabel,
      values: tags.map((t, i) => (edited[i] ? edits[t.tagId] : autoValues[i])),
      autoValues,
      edited,
      hidden: hidden.has(key),
      locked,
    };
  };
  return TECH_DOC_SECTIONS.map((title) => {
    const rows: TechDocRow[] = [];
    const fields = [
      ...TECH_DOC_FIELDS.filter((f) => f.section === title && !f.extra),
      ...TECH_DOC_FIELDS.filter((f) => f.section === title && f.extra && picked.has(f.key)),
    ];
    for (const field of fields) {
      if (field.drives && !kinds.some((k) => field.drives!.includes(k))) continue;
      if (field.vfdOnly && !tags.some((t) => onVfd(t.form))) continue;
      // The VFD Operation row says it all (user, 2026-12-04): no "VFD: Yes (30–60 Hz)" beside it.
      if (field.key === "x_vfd" && tags.some((t) => onVfd(t.form))) continue;
      const auto = tags.map((t, i) =>
        field.drives && !field.drives.includes(kinds[i]) ? "" : field.value({ f: t.form, pump: t.pump, tagName: t.tagName }),
      );
      const row = finish(field.key, field.extra ? "extra" : "fixed", field.label, auto);
      // Shown when filled (an edit typed on the document counts too), or when ticked in Add parameters.
      if (field.whenFilled && !picked.has(field.key) && row.values.every((v) => !String(v ?? "").trim())) continue;
      rows.push(row);
    }
    for (const c of config.custom.filter((c) => c.section === title)) {
      const key = customKey(c.id);
      // A custom row's own values are its "automatic" ones; edits go the same way.
      const row = finish(key, "custom", c.label, tags.map((t) => c.values[t.tagId] ?? ""));
      rows.push(row);
    }
    // Pump Model always the last row of Liquid Parameters, after any extra or added row (user, 2026-12-29).
    const pm = rows.findIndex((r) => r.key === "pumpModel");
    if (pm >= 0) rows.push(...rows.splice(pm, 1));
    return { title, rows: opts.includeHidden ? rows : rows.filter((r) => !r.hidden) };
  });
}

// --- HTML (on-screen view + print) ------------------------------------------

/** "2026-09-24" → "24.09.2026" (the sheets' date style). */
export const dotDate = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}.${m}.${y}` : "";
};

export const esc = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
/** A sheet cell: escaped, "-" when empty, a value of several lines (the VFD row) one per line. */
export const cellHtml = (v: string): string => esc(v || "-").replace(/\r?\n/g, "<br>");

/** The whole sheet as a standalone HTML document (light, print-ready). Paper
 *  size / orientation stay the user's choice in the print dialog. */
export function buildTechDocHtml(data: TechDocSheet, logoUrl = "/logo.png"): string {
  const blocks = buildTechDoc(data.tags, data.config).filter((b) => b.rows.length > 0);
  // Tags per set (layout): each set its own table; the scope lines after the last one.
  const ranges = tagSets(data.tags.length, data.config.layout);
  const sets = ranges.map(([a, b], i) => {
    const cols = Math.max(b - a, 1) + 1;
    const body = blocks
      .map(
        (blk) =>
          `<tr class="band"><td colspan="${cols}">${esc(blk.title)}</td></tr>` +
          blk.rows
            .map(
              (r) => `<tr><th scope="row">${esc(r.label)}</th>${r.values.slice(a, b).map((v) => `<td>${cellHtml(v)}</td>`).join("")}</tr>`,
            )
            .join(""),
      )
      .join("");
    return { tagCount: b - a, body: body + (i === ranges.length - 1 ? scopeRowsHtml(data.scope, cols) : "") };
  });
  return sheetHtml({
    projectCode: data.projectCode,
    title: "Technical Data Sheet",
    header: data.header,
    tagCount: data.tags.length,
    body: sets[0]?.body ?? "",
    sets,
    logoUrl,
    css: SCOPE_CSS,
    layout: data.config.layout,
  });
}

/** The sheets' Scope of supply / Out of scope rows (Technical Data Sheet and
 *  Commercial Offer print them the same way). */
export const SCOPE_CSS = `
  tr.scope td { color: #c00000; font-weight: bold; font-style: italic; text-align: center; font-size: 9.5pt; padding: 6px; }
  tr.oos td { font-style: italic; text-align: center; font-size: 9pt; padding: 6px; }`;
export function scopeRowsHtml(lines: ScopeLines | undefined, cols: number): string {
  if (!lines) return "";
  return (
    (lines.scope ? `<tr class="scope"><td colspan="${cols}">Scope of supply :- ${esc(lines.scope)}</td></tr>` : "") +
    (lines.out ? `<tr class="oos"><td colspan="${cols}">Out Of Scope :- ${esc(lines.out)}</td></tr>` : "")
  );
}

/** Letterhead icons — inline SVG so they print without any font or network. */
const LH_ICON = {
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  phone:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
};

/** The shared printable shell of the Risansi sheets (Technical Data Sheet,
 *  Commercial Offer): letterhead, "<company> - <title>" band, client /
 *  enquiry / quotation rows, then `body` (table rows, label column + one
 *  column per tag). */
export function sheetHtml(opts: {
  projectCode: string;
  title: string;
  header: TechDocHeader;
  tagCount: number;
  /** <tr> rows for the table body. */
  body: string;
  /** The tags in sets (layout.tagsPerSet, user 2026-12-29): one table each, its own page,
   *  with the letterhead and header again; given, tagCount / body are not used. */
  sets?: { tagCount: number; body: string }[];
  logoUrl?: string;
  /** Extra CSS for the sheet's own row kinds. */
  css?: string;
  /** Columns the Enquiry No. & Date cell spans; default the label column + half the rest. */
  enquirySpan?: number;
  /** Set by hand on the document (lib/doc-layout); its CSS comes after the sheet's own. */
  layout?: DocLayout;
}): string {
  const L = LETTERHEAD;
  const logoUrl = opts.logoUrl ?? "/logo.png";
  const data = { projectCode: opts.projectCode, header: opts.header };
  const sets = opts.sets?.length ? opts.sets : [{ tagCount: opts.tagCount, body: opts.body }];
  // One set's letterhead and table.
  const setHtml = (set: { tagCount: number; body: string }, i: number) => {
    const n = Math.max(set.tagCount, 1);
    const cols = n + 1;
    // Enquiry takes the label column + half the tag columns; quotation the rest.
    const leftSpan = Math.min(opts.enquirySpan ?? 1 + Math.floor(n / 2), cols - 1);
    const rightSpan = cols - leftSpan;
    const colgroup = `<colgroup><col class="lbl">${Array.from({ length: n }, () => "<col>").join("")}</colgroup>`;
    const of = sets.length > 1 ? ` (Set ${i + 1} of ${sets.length})` : "";
    // **bold** / ==highlight== marks in any text print as bold / highlighted (lib/rich-text.ts).
    return `<div class="sheet">
  ${letterheadHtml(logoUrl)}
  <table>${colgroup}<tbody>
    <tr class="title"><td colspan="${cols}">${esc(L.company)} - ${esc(opts.title)}${of}</td></tr>
    ${richHtml(headerRowsHtml(data.header, cols, leftSpan, rightSpan, opts.layout?.headerPct))}
    ${richHtml(set.body)}
  </tbody></table>
</div>`;
  };

  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>${esc(data.projectCode)} - ${esc(opts.title)}</title>
<style>
  @page { margin: 10mm; }
  * { box-sizing: border-box; }
  html { color-scheme: light; }
  body { margin: 0; padding: 12px; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media print { body { padding: 0; } }
  .sheet { max-width: 1100px; margin: 0 auto; }
  /* Each set of tags on a page of its own. */
  .sheet + .sheet { margin-top: 28px; break-before: page; page-break-before: always; }
  @media print { .sheet + .sheet { margin-top: 0; } }
  ${LETTERHEAD_CSS}
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.5pt; }
  col.lbl { width: 22%; }
  th, td { border: 1px solid #9fb3c8; padding: 3px 6px; vertical-align: middle; word-wrap: break-word; }
  th[scope="row"] { text-align: left; font-weight: bold; background: #f4f8fd; }
  td { text-align: center; }
  tr.title td { background: #06408c; color: #fff; font-weight: bold; text-align: center; font-size: 9.5pt; padding: 5px; }
  tr.meta td { text-align: left; font-size: 9pt; padding: 5px 6px; }
  tr.band td { background: #dcebfb; color: #0b3d7e; font-weight: bold; text-align: center; padding: 4px; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  ${HIGHLIGHT_CSS}
  ${opts.css ?? ""}
  ${docLayoutCss(opts.layout)}
</style></head>
<body>${sets.map(setHtml).join("\n")}</body></html>`;
}

const LETTERHEAD_CSS = `
  /* Letterhead: the original logo on white, a light-blue swoosh, then the
     deep-blue bar with the company details (user's design, 2026-10-07). */
  .lh { display: flex; align-items: stretch; height: 84px; border: 1.5px solid #1e6fd0; overflow: hidden;
        background: linear-gradient(180deg, #0b4ea2 0%, #06408c 55%, #032d66 100%); color: #fff; }
  .lh-logo { background: #fff; display: flex; align-items: center; padding: 0 0 0 18px; flex-shrink: 0; }
  .lh-logo img { height: 56px; display: block; }
  .lh-swoosh { width: 70px; height: 100%; flex-shrink: 0; display: block; }
  .lh-info { flex: 1; display: grid; grid-template-columns: auto auto auto; justify-content: end; align-content: center;
             column-gap: 12px; row-gap: 4px; padding: 0 16px 0 8px; font-size: 8.8pt; white-space: nowrap; }
  .lh-info .it { display: flex; align-items: center; gap: 6px; }
  .lh-info .sep { color: #9fc8f2; }
  .lh-info svg { width: 13px; height: 13px; flex-shrink: 0; color: #8fd0ff; }
  .lh-info b { font-weight: 700; }
`;

function letterheadHtml(logoUrl: string): string {
  const L = LETTERHEAD;
  return `
  <div class="lh">
    <div class="lh-logo"><img src="${esc(logoUrl)}" alt="Risansi Industries Ltd" onerror="this.replaceWith(document.createTextNode('Risansi Industries Ltd'))"></div>
    <svg class="lh-swoosh" viewBox="0 0 70 100" preserveAspectRatio="none" aria-hidden="true">
      <rect width="70" height="100" fill="none"/>
      <path d="M0,0 H58 C48,38 36,72 8,100 H0 Z" fill="#bfe3fb"/>
      <path d="M0,0 H47 C38,38 26,72 0,100 Z" fill="#ffffff"/>
      <path d="M58,0 C48,38 36,72 8,100" fill="none" stroke="#2a8be6" stroke-width="3"/>
    </svg>
    <div class="lh-info">
      <span class="it">${LH_ICON.doc}<span><b>GST:</b> ${esc(L.gst)}</span></span><span class="sep">|</span>
      <span class="it">${LH_ICON.doc}<span><b>CIN:</b> ${esc(L.cin)}</span></span>
      <span class="it">${LH_ICON.mail}<span>${esc(L.email)}</span></span><span class="sep">|</span>
      <span class="it">${LH_ICON.globe}<span>${esc(L.website)}</span></span>
      <span class="it">${LH_ICON.phone}<span>${esc(L.phone)}</span></span><span class="sep">|</span>
      <span class="it">${LH_ICON.pin}<span>${esc(L.address)}</span></span>
    </div>
  </div>
`;
}

/** Client / version row + enquiry / quotation row, minus removed lines; a lone cell
 *  spans the full width. The Version block sits above the quotation (user, 2026-12-18). */
function headerRowsHtml(h: TechDocHeader, cols: number, leftSpan: number, rightSpan: number, splitPct?: number): string {
  const c = headerCells(h);
  const quote = c.quote.map(esc).join("<br>");
  const rows: string[] = [];
  // Two blocks side by side: split at the columns, or at the share set by hand (lib/doc-layout).
  const pair = (left: string, right: string) =>
    splitPct === undefined
      ? `<tr class="meta"><td colspan="${leftSpan}">${left}</td><td colspan="${rightSpan}">${right}</td></tr>`
      : `<tr class="meta"><td colspan="${cols}" class="split"><div class="hs"><div style="width:${splitPct}%">${left}</div><div>${right}</div></div></td></tr>`;
  if (c.client !== null && c.version !== null) rows.push(pair(esc(c.client), esc(c.version)));
  else if (c.client !== null || c.version !== null) rows.push(`<tr class="meta"><td colspan="${cols}">${esc(c.client ?? c.version ?? "")}</td></tr>`);
  if (c.enquiry !== null && quote) rows.push(pair(esc(c.enquiry), quote));
  else if (c.enquiry !== null || quote)
    rows.push(`<tr class="meta"><td colspan="${cols}">${c.enquiry !== null ? esc(c.enquiry) : quote}</td></tr>`);
  return rows.join("\n    ");
}

/** Suggested file name stem: Technical-Data-Sheet_<client>_<enquiry>_<date>. */
export function techDocFileStem(data: TechDocSheet): string {
  return sheetFileStem("Technical-Data-Sheet", data);
}

/** "<Title>_<client>_<enquiry>[_<group>]_<date>" for a sheet's downloads. */
export function sheetFileStem(
  title: string,
  data: { projectCode: string; header: TechDocHeader; group?: string },
  suffix?: string,
): string {
  const slug = (v: string) => v.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return [title, slug(data.header.clientName), slug(data.projectCode), data.group ?? "", suffix ? slug(suffix) : "", new Date().toISOString().slice(0, 10)]
    .filter(Boolean)
    .join("_");
}

// --- Sent to operation ----------------------------------------------------------

/** Key order and JSON round trips (the stored copy is jsonb) don't count as changes. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, canonical(x)]),
        )
      : v;
const canonicalText = (sheet: unknown) => JSON.stringify(canonical(JSON.parse(JSON.stringify(sheet))));

/** Is this sheet the same as one sent earlier? */
export const sameTechDocSheet = (a: unknown, b: unknown): boolean => canonicalText(a) === canonicalText(b);

/** A saved Technical Data Sheet against the sheet now. A sheet saved before the Client Name
 *  box carried the city and country (2026-11-12) still counts as the same when only those
 *  were added ("X" then "X, Chennai, India"). */
export const sameSavedTechDocSheet = (saved: unknown, now: TechDocSheet): boolean => {
  const was = (saved as TechDocSheet | null)?.header?.clientName;
  if (typeof was === "string" && was && now.header.clientName.startsWith(`${was}, `))
    return sameTechDocSheet(saved, { ...now, header: { ...now.header, clientName: was } });
  return sameTechDocSheet(saved, now);
};

/** One send of a drive group's sheet to operation (tech_doc_version). */
export interface TechDocVersion {
  id: string;
  group: TechDocGroup;
  version: number;
  note: string | null;
  createdAt: string | null;
  createdByName: string | null;
  /** The sheet exactly as it was sent. */
  sheet: TechDocSheet;
}
