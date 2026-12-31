import "server-only";
// The EC import: ECs for SOs already in the portal, from the ERP's EC export
// (R_MKT_EC_PUMP_EXCEL), read as it comes. The header row is found by name
// (a Unit Code line above it is passed over), each row read and checked,
// rows sharing an EC No. made one EC — everything but the quantity the same or
// the EC is an error; a Pump's quantity taken once (its rows must agree), a
// Spare's rows' quantities added — and each EC checked against its SO. An EC
// already in the portal is compared with it: what the sheet changes is listed
// (Quantity: 22 → 2), to be made on import; the same, it is skipped.
// An EC No. not in the portal as written may be on its SO written another way
// (EC/26/1564/40259 for EC/26/1/1564/40259: the same last number): that EC is
// updated, its EC No. corrected, not added again. A Fully dispatched SO takes
// no new EC (a real one missing is added by hand), and a new EC with the model
// and quantity of one its SO has already is flagged a possible duplicate.
// A pump's packing accessories come one a row (Item Code, Item Description,
// Qty, Remarks, right of the EC's own columns): an EC's rows give its list.
// Nothing is written here; the action creates (or updates) the ECs the preview passed.

import ExcelJS from "exceljs";
import { query } from "@/lib/db";
import { CLOSED_ORDER_STATUSES, orderStatusSql } from "@/lib/dept-view";
import { ORDER_SECTIONS, PUMP_LIKE, PUMP_TYPE_OPTIONS } from "@/lib/order-schema";
import type { NewItemInput } from "@/lib/orders";
import { cleanPackingRows, packingItemsOf, type PackingItem } from "@/lib/order-validation";

type Field = keyof NewItemInput | "so_no";

/** Header (letters and digits only, lower case) -> field. The ERP's own spellings first. */
const HEADERS: Record<string, Field> = {
  sonumber: "so_no",
  sono: "so_no",
  salesorderno: "so_no",
  ecno: "ec_no",
  ecnumber: "ec_no",
  ecdate: "ec_date",
  ordertypepumpspare: "item_type",
  ordertype: "item_type",
  type: "item_type",
  pumptype: "pump_type",
  modelnumaberaspernameplate: "model_no",
  modelnumberaspernameplate: "model_no",
  modelno: "model_no",
  modelnumber: "model_no",
  internalmode: "internal_model",
  internalmodel: "internal_model",
  quantity: "quantity",
  qty: "quantity",
  suction: "suction",
  delivery: "delivery",
  liquid: "liquid",
  capacity: "capacity",
  head: "head",
  drivemotorrating: "drive_motor_rating",
  drivemotorspeed: "drive_motor_speed",
  pumpspeed: "pump_speed",
  pumpserialno: "pump_sno",
  application: "application",
  seriesversion: "version",
  version: "version",
  tagno: "tag_no",
  baseplate: "base_plate",
  boi: "boi",
  ecattachmentlink: "ec_link",
  ecattachment: "ec_link",
};

/**
 * A packing accessory's columns. Read from the Item Code column rightwards, so
 * the accessory's "Qty" there is not the EC's Quantity.
 */
const PACKING_HEADERS: Record<string, keyof PackingItem> = {
  itemcode: "item_code",
  itemdescription: "description",
  description: "description",
  qty: "qty",
  quantity: "qty",
  remarks: "remarks",
  remark: "remarks",
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v && v.result != null) return v.result instanceof Date ? v.result.toISOString().slice(0, 10) : String(v.result);
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if ("text" in v && typeof v.text === "string") return v.text;
    return "";
  }
  return String(v).trim();
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** A date as YYYY-MM-DD: an Excel date, ISO, dd-mm-yyyy, dd/mm/yyyy or dd-Mon-yyyy. */
function toDate(v: ExcelJS.CellValue): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = cellText(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]*(\d{2,4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
  return null;
}

// A value with its unit in the same cell: the number, and the unit as the portal lists it.
const CAPACITY_UNITS: Record<string, string> = {
  m3hr: "M³/hr", m3h: "M³/hr", "m³hr": "M³/hr", "m³h": "M³/hr", cumhr: "M³/hr", cmh: "M³/hr", m3perhr: "M³/hr",
  lph: "LPH", lpm: "LPM", gpm: "GPM", klpd: "KLPD", tph: "TPH",
};
const HEAD_UNITS: Record<string, string> = {
  mwc: "MWC", m: "MWC", mtr: "MWC", mtrs: "MWC", meter: "MWC", meters: "MWC", metre: "MWC", mlc: "MLC",
  bar: "Bar", kgcm2: "Kg/cm²", "kgcm²": "Kg/cm²",
};
const MOTOR_UNITS: Record<string, string> = { kw: "KW", hp: "HP" };

function withUnit(raw: string, units: Record<string, string>): { value?: string; unit?: string; problem?: string } {
  const s = raw.trim();
  if (!s) return {};
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!m) return { problem: `"${s}" is not a number` };
  const unitText = m[2].toLowerCase().replace(/[\s.]/g, "").replace(/\//g, "").replace("per", "");
  if (!unitText) return { value: m[1] };
  const unit = units[unitText] ?? units[unitText.replace("³", "3")];
  return unit ? { value: m[1], unit } : { value: m[1], problem: `unit "${m[2].trim()}" not known` };
}

function speed(raw: string): { value?: string; problem?: string } {
  const s = raw.trim();
  if (!s) return {};
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(rpm)?$/i);
  return m ? { value: m[1] } : { problem: `"${s}" is not a speed` };
}

function yesNo(raw: string): string | undefined {
  const s = raw.trim().toLowerCase();
  return s === "yes" || s === "y" ? "Yes" : s === "no" || s === "n" ? "No" : undefined;
}

/** One field an import changes on an EC already in the portal: as it is, and as the sheet has it. */
export type EcChange = { field: keyof NewItemInput; label: string; from: string; to: string };

/** One EC as the import will create (or update) it: the rows it came from, its fields, and what the check found. */
export type ImportEc = {
  /** Sheet rows (1-based) that make it. */
  rows: number[];
  soNo: string;
  ecNo: string;
  input: NewItemInput;
  /** The SO it goes on, once found. */
  orderId: string | null;
  /** ok / warn: a new EC; update: one in the portal the sheet changes; skip: in the portal, nothing to change. */
  status: "ok" | "warn" | "update" | "skip" | "error";
  errors: string[];
  warnings: string[];
  /** update: the EC in the portal, and what the sheet changes on it. */
  itemId?: string;
  changes?: EcChange[];
  /** A pump's packing accessories, from its rows (none on a Spare). */
  packing: PackingItem[];
  /** A new EC its SO may have already (same model and quantity): that EC's No. Left unticked. */
  duplicateOf?: string;
};

/** An EC No.'s last part (40259 of EC/26/1/1564/40259), when it carries a number. */
const serialOf = (ecNo: string) => {
  const s = String(ecNo ?? "").trim().split("/").pop()?.trim().toUpperCase() ?? "";
  return /\d/.test(s) ? s : "";
};
/** A model as compared: letters and digits only, upper case. */
const modelKey = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** An EC's fields as the EC form names them. */
const EC_LABEL = new Map((ORDER_SECTIONS.find((s) => s.key === "item")?.fields ?? []).map((f) => [f.column, f.label]));

/** Two values the same: blanks alike, numbers by value (2 = 2.00). */
function sameValue(a: unknown, b: unknown): boolean {
  const x = a == null ? "" : String(a).trim();
  const y = b == null ? "" : String(b).trim();
  if (x === y) return true;
  return x !== "" && y !== "" && Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && Number(x) === Number(y);
}

/** A Spare carries no pump details. */
const PUMP_ONLY_FIELDS = ["pump_type", "suction", "delivery", "pump_sno", "application", "liquid", "capacity", "capacity_unit", "head", "head_unit",
  "drive_motor_rating", "drive_motor_rating_unit", "drive_motor_speed", "pump_speed", "tag_no", "base_plate", "boi", "ec_link"] as const;

export type EcImportPreview = {
  ecs: ImportEc[];
  /** The headers read, and those the import does not use. */
  headers: string[];
  unmapped: string[];
  error?: string;
};

/** The Add-On's pump fields the ERP export does not carry: listed as to fill later. */
const PUMP_LATER: [keyof NewItemInput, string][] = [
  ["pump_type", "Pump Type"],
  ["internal_model", "Internal Model"],
  ["suction", "Suction"],
  ["delivery", "Delivery"],
  ["pump_sno", "Pump Serial No."],
  ["version", "Series"],
  ["liquid", "Liquid"],
  ["capacity", "Capacity"],
  ["head", "Head"],
  ["drive_motor_rating", "Drive Motor Rating"],
  ["drive_motor_speed", "Drive Motor Speed"],
  ["pump_speed", "Pump Speed"],
  ["tag_no", "Tag No."],
  ["ec_link", "EC Attachment"],
];

/** Read the workbook and check every EC against the portal. Writes nothing. */
export async function previewEcImport(buffer: ArrayBuffer): Promise<EcImportPreview> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as never);
  } catch {
    return { ecs: [], headers: [], unmapped: [], error: "That file could not be read as an Excel (.xlsx) workbook." };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { ecs: [], headers: [], unmapped: [], error: "The workbook has no sheet." };

  // The header row: the first of the top rows naming both the SO and the EC No.
  let headRow = 0;
  const cols = new Map<number, Field>();
  const headers: string[] = [];
  const unmapped: string[] = [];
  const packCols = new Map<number, keyof PackingItem>();
  for (let r = 1; r <= Math.min(10, ws.rowCount) && !headRow; r++) {
    // The packing accessory's columns: Item Code and those right of it.
    const pack = new Map<number, keyof PackingItem>();
    let codeCol = 0;
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
      if (!codeCol && PACKING_HEADERS[norm(cellText(cell.value))] === "item_code") codeCol = c;
    });
    if (codeCol) {
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
        const k = PACKING_HEADERS[norm(cellText(cell.value))];
        if (c >= codeCol && k && ![...pack.values()].includes(k)) pack.set(c, k);
      });
    }
    const found = new Map<number, Field>();
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
      const f = HEADERS[norm(cellText(cell.value))];
      if (f && !pack.has(c) && ![...found.values()].includes(f)) found.set(c, f);
    });
    if ([...found.values()].includes("so_no") && [...found.values()].includes("ec_no")) {
      headRow = r;
      found.forEach((f, c) => cols.set(c, f));
      pack.forEach((k, c) => packCols.set(c, k));
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
        const h = cellText(cell.value).trim();
        headers.push(h);
        if (!cols.has(c) && !packCols.has(c)) unmapped.push(h);
      });
    }
  }
  if (!headRow) {
    return { ecs: [], headers: [], unmapped: [], error: "No header row with the SO Number and EC No. was found in the first rows." };
  }

  // Each row: its fields, read and checked.
  // given: the fields the sheet itself fills (not a default), the only ones an EC already in the portal is changed in.
  // packing: the row's packing accessory, and what is wrong with it (counted only on a pump).
  type Read = { row: number; soNo: string; ecNo: string; input: NewItemInput; given: (keyof NewItemInput)[]; errors: string[]; warnings: string[]; packing: PackingItem | null; packingError: string | null; packingGiven: boolean };
  const read: Read[] = [];
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw: Partial<Record<Field, ExcelJS.CellValue>> = {};
    cols.forEach((f, c) => (raw[f] = row.getCell(c).value));
    const text = (f: Field) => cellText(raw[f] ?? null).trim();
    const packRaw: Partial<Record<keyof PackingItem, string>> = {};
    packCols.forEach((k, c) => (packRaw[k] = cellText(row.getCell(c).value).trim()));
    const packingGiven = Object.values(packRaw).some((v) => v);
    if (![...cols.values()].some((f) => text(f)) && !packingGiven) continue;
    const errors: string[] = [];
    const warnings: string[] = [];
    const input: NewItemInput = {};
    const soNo = text("so_no");
    const ecNo = text("ec_no");
    if (!soNo) errors.push("SO Number is blank");
    if (!ecNo) errors.push("EC No. is blank");
    input.ec_no = ecNo;
    const date = raw.ec_date != null && text("ec_date") ? toDate(raw.ec_date) : null;
    if (!text("ec_date")) errors.push("EC Date is blank");
    else if (!date) errors.push(`EC Date "${text("ec_date")}" is not a date`);
    else input.ec_date = date;
    const t = text("item_type").toLowerCase();
    input.item_type = t === "pump" ? "Pump" : t === "spare" ? "Spare" : t === "rolb" ? "ROLB" : undefined;
    if (!t) errors.push("Order type is blank");
    else if (!input.item_type) errors.push(`Order type "${text("item_type")}" is not Pump or Spare`);
    const qty = Number(text("quantity"));
    if (!text("quantity")) errors.push("Quantity is blank");
    else if (!Number.isInteger(qty) || qty < 1) errors.push(`Quantity "${text("quantity")}" is not a whole number of 1 or more`);
    else input.quantity = String(qty);
    input.model_no = text("model_no") || undefined;
    if (!input.model_no) errors.push("Model No. is blank");
    input.internal_model = text("internal_model") || undefined;
    for (const f of ["suction", "delivery", "liquid", "pump_sno", "version", "tag_no", "ec_link"] as const) input[f] = text(f) || undefined;
    // Application is the liquid, unless the sheet has its own.
    input.application = text("application") || input.liquid;
    const pt = text("pump_type").toUpperCase();
    if (pt) {
      if (PUMP_TYPE_OPTIONS.some((o) => o.value === pt)) input.pump_type = pt;
      else warnings.push(`Pump Type "${text("pump_type")}" is not PCP, MMP, RBL or OLB: left blank`);
    }
    const unitField = (f: "capacity" | "head" | "drive_motor_rating", label: string, units: Record<string, string>) => {
      const p = withUnit(text(f), units);
      if (p.value) input[f] = p.value;
      if (p.unit) input[`${f}_unit` as "capacity_unit"] = p.unit;
      if (p.problem) warnings.push(`${label}: ${p.problem}${p.value ? " (the number is kept)" : ""}`);
      else if (p.value && !p.unit) warnings.push(`${label}: no unit given`);
    };
    unitField("capacity", "Capacity", CAPACITY_UNITS);
    unitField("head", "Head", HEAD_UNITS);
    unitField("drive_motor_rating", "Drive Motor Rating", MOTOR_UNITS);
    for (const [f, label] of [["drive_motor_speed", "Drive Motor Speed"], ["pump_speed", "Pump Speed"]] as const) {
      const p = speed(text(f));
      if (p.value) input[f] = p.value;
      if (p.problem) warnings.push(`${label}: ${p.problem}`);
    }
    input.base_plate = yesNo(text("base_plate")) ?? "No";
    input.boi = yesNo(text("boi")) ?? "No";
    const defaulted = new Set<string>(["ec_no", "item_type"]);
    if (!yesNo(text("base_plate"))) defaulted.add("base_plate");
    if (!yesNo(text("boi"))) defaulted.add("boi");
    if (!text("application")) defaulted.add("application");
    const given = (Object.keys(input) as (keyof NewItemInput)[]).filter((k) => !defaulted.has(k) && String(input[k] ?? "").trim() !== "");
    // The row's packing accessory: its code, description and qty, remarks optional.
    const packed = packingGiven ? cleanPackingRows([packRaw]) : null;
    const packing = packed?.ok ? (packed.rows[0] ?? null) : null;
    const packingError = packed && !packed.ok ? packed.error : null;
    read.push({ row: r, soNo, ecNo, input, given, errors, warnings, packing, packingError, packingGiven });
  }

  // Rows sharing an EC No.: one EC; anything but the quantity that differs is an error.
  // Its quantity (Pump: once; Spare: added) is settled once its SO gives its type, below.
  const byEc = new Map<string, Read[]>();
  for (const x of read) {
    const key = x.ecNo ? x.ecNo.toUpperCase() : `row:${x.row}`;
    byEc.set(key, [...(byEc.get(key) ?? []), x]);
  }
  const ecs: ImportEc[] = [];
  const rowQtys = new Map<ImportEc, number[]>();
  const givenOf = new Map<ImportEc, (keyof NewItemInput)[]>();
  const packingErrorsOf = new Map<ImportEc, string[]>();
  const packingGivenOf = new Map<ImportEc, boolean>();
  for (const group of byEc.values()) {
    const first = group[0];
    const errors = [...new Set(group.flatMap((g) => g.errors.map((e) => (group.length > 1 ? `Row ${g.row}: ${e}` : e))))];
    const warnings = [...new Set(group.flatMap((g) => g.warnings))];
    const sig = (g: Read) => JSON.stringify({ so: g.soNo.toUpperCase(), ...g.input, quantity: undefined });
    if (group.length > 1 && group.some((g) => sig(g) !== sig(first))) {
      const differ = (Object.keys({ so_no: 1, ...first.input }) as Field[]).filter(
        (k) => k !== "quantity" && group.some((g) => (k === "so_no" ? g.soNo.toUpperCase() !== first.soNo.toUpperCase() : g.input[k as keyof NewItemInput] !== first.input[k as keyof NewItemInput]))
      );
      errors.push(`Rows ${group.map((g) => g.row).join(", ")} share this EC No. but differ in: ${differ.join(", ")}`);
    }
    const ec: ImportEc = {
      rows: group.map((g) => g.row),
      soNo: first.soNo,
      ecNo: first.ecNo,
      input: { ...first.input },
      orderId: null,
      status: "ok",
      errors,
      warnings,
      // Its packing accessories, a row each, in the sheet's order.
      packing: group.flatMap((g) => (g.packing ? [g.packing] : [])),
    };
    ecs.push(ec);
    packingErrorsOf.set(ec, group.flatMap((g) => (g.packingError ? [group.length > 1 ? `Row ${g.row}: ${g.packingError}` : g.packingError] : [])));
    packingGivenOf.set(ec, group.some((g) => g.packingGiven));
    rowQtys.set(ec, group.map((g) => Number(g.input.quantity) || 0));
    givenOf.set(ec, first.given);
  }

  // Against the portal: the SO (open, not Only Billing, its type), and an EC No. already there.
  const soNos = [...new Set(ecs.map((e) => e.soNo.toUpperCase()).filter(Boolean))];
  const ecNos = [...new Set(ecs.map((e) => e.ecNo.toUpperCase()).filter(Boolean))];
  const [sos, have] = await Promise.all([
    soNos.length
      ? query<{ id: string; so_no: string; order_type: string | null; only_billing: boolean; closed: boolean; fully: boolean }>(
          `SELECT o.id::text, o.so_no, o.order_type,
                  (COALESCE(o.only_billing, '') = 'Yes' OR o.bill_mode = 'Only Billing') AS only_billing,
                  ${orderStatusSql("o")} = ANY($2::text[]) AS closed,
                  lower(${orderStatusSql("o")}) = 'fully dispatch' AS fully
             FROM orders o WHERE upper(btrim(o.so_no)) = ANY($1::text[])`,
          [soNos, [...CLOSED_ORDER_STATUSES]]
        )
      : Promise.resolve({ rows: [] }),
    ecNos.length
      ? query<{ ec: string; id: string; order_id: string; so_no: string | null; item: Record<string, unknown>; lots_qty: number | null }>(
          `SELECT upper(btrim(i.ec_no)) AS ec, i.id::text AS id, i.order_id::text AS order_id, o.so_no, to_jsonb(i) AS item,
                  (SELECT sum(l.qty) FROM order_ready_lots l WHERE l.item_id = i.id)::int AS lots_qty
             FROM order_items i JOIN orders o ON o.id = i.order_id
            WHERE upper(btrim(i.ec_no)) = ANY($1::text[])`,
          [ecNos]
        )
      : Promise.resolve({ rows: [] }),
  ]);
  const soBy = new Map<string, (typeof sos.rows)[number][]>();
  for (const s of sos.rows) soBy.set(s.so_no.trim().toUpperCase(), [...(soBy.get(s.so_no.trim().toUpperCase()) ?? []), s]);
  const haveBy = new Map<string, (typeof have.rows)[number][]>();
  for (const h of have.rows) haveBy.set(h.ec, [...(haveBy.get(h.ec) ?? []), h]);
  // Each SO's ECs already in the portal: for an EC No. written another way, and a possible duplicate.
  type OnSo = { id: string; order_id: string; ec_no: string; model_no: string | null; internal_model: string | null; quantity: number | null; so_no: string | null; item: Record<string, unknown>; lots_qty: number | null };
  const soIds = [...new Set(sos.rows.map((s) => s.id))];
  const onSo = new Map<string, OnSo[]>();
  if (soIds.length) {
    const r = await query<OnSo>(
      `SELECT i.id::text AS id, i.order_id::text AS order_id, i.ec_no, i.model_no, i.internal_model, i.quantity, o.so_no, to_jsonb(i) AS item,
              (SELECT sum(l.qty) FROM order_ready_lots l WHERE l.item_id = i.id)::int AS lots_qty
         FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE i.order_id = ANY($1::uuid[]) ORDER BY i.seq`,
      [soIds]
    );
    for (const x of r.rows) onSo.set(x.order_id, [...(onSo.get(x.order_id) ?? []), x]);
  }
  // The ECs in the portal an EC of the sheet already is: by its EC No. as written…
  const claimed = new Set(have.rows.map((h) => h.id));
  // …else on its SO, by the same last number written another way — one EC of the portal for one of the sheet.
  const twinOf = new Map<ImportEc, OnSo>();
  for (const e of ecs) {
    const serial = serialOf(e.ecNo);
    const so = soBy.get(e.soNo.toUpperCase()) ?? [];
    if (!serial || haveBy.has(e.ecNo.toUpperCase()) || so.length !== 1) continue;
    const t = (onSo.get(so[0].id) ?? []).find((x) => !claimed.has(x.id) && serialOf(x.ec_no) === serial);
    if (t) {
      claimed.add(t.id);
      twinOf.set(e, t);
    }
  }
  for (const e of ecs) {
    const found = soBy.get(e.soNo.toUpperCase()) ?? [];
    if (e.soNo && found.length === 0) e.errors.push(`SO ${e.soNo} is not in the portal`);
    else if (found.length > 1) e.errors.push(`SO ${e.soNo} matches more than one SO`);
    else if (found[0]) {
      const so = found[0];
      if (so.only_billing) e.errors.push("An Only Billing SO has no ECs");
      else if (so.closed) e.errors.push("The SO is cancelled or diverted");
      const soPump = PUMP_LIKE.includes(String(so.order_type ?? ""));
      const ecPump = PUMP_LIKE.includes(String(e.input.item_type ?? ""));
      if (e.input.item_type && so.order_type && soPump !== ecPump) e.errors.push(`The SO is a ${so.order_type} SO, this EC a ${e.input.item_type}`);
      // The EC takes its SO's Order Type, as on the Add-On.
      if (so.order_type) e.input.item_type = so.order_type;
      e.orderId = so.id;
    }
    // Over several rows: a Pump EC's quantity once (the rows must agree), a Spare EC's added up.
    const qtys = rowQtys.get(e) ?? [];
    if (qtys.length > 1) {
      if (PUMP_LIKE.includes(String(e.input.item_type ?? ""))) {
        if (new Set(qtys).size > 1) e.errors.push(`Rows ${e.rows.join(", ")} share this Pump EC No. but give different quantities (${qtys.join(", ")})`);
      } else {
        const sum = qtys.reduce((a, q) => a + q, 0);
        if (sum) e.input.quantity = String(sum);
      }
    }
    const isPump = PUMP_LIKE.includes(String(e.input.item_type ?? ""));
    // A Spare carries no pump details.
    if (!isPump) for (const f of PUMP_ONLY_FIELDS) delete e.input[f];
    // A pump's packing accessories: each row filled in, and no more than an EC holds.
    // A Spare has none: whatever its rows give is left out.
    const packingErrors = isPump ? (packingErrorsOf.get(e) ?? []) : [];
    if (isPump) {
      e.errors.push(...packingErrors);
      const all = cleanPackingRows(e.packing);
      if (!all.ok) e.errors.push(all.error);
    } else {
      if (packingGivenOf.get(e)) e.warnings.push("Spare EC: packing accessories left out");
      e.packing = [];
    }
    // Already in the portal: what the sheet changes on it (only the fields the sheet fills), else skipped.
    // On its SO under an EC No. written another way: the same, and the EC No. corrected.
    const inPortal = e.ecNo ? (haveBy.get(e.ecNo.toUpperCase()) ?? []) : [];
    const twin = inPortal.length ? undefined : twinOf.get(e);
    if (inPortal.length || twin) {
      e.status = "skip";
      const cur = inPortal[0] ?? twin!;
      if (inPortal.length > 1) {
        e.warnings = [`In the portal more than once (${inPortal.map((h) => h.so_no ?? "?").join(", ")}): not changed`];
        continue;
      }
      if (e.orderId && cur.order_id !== e.orderId) {
        e.warnings = [`Already in the portal on ${cur.so_no ?? "another SO"}, not ${e.soNo}: not changed`];
        continue;
      }
      const changes: EcChange[] = (givenOf.get(e) ?? [])
        .filter((f) => f in e.input && !sameValue(cur.item[f], e.input[f]))
        .map((f) => ({ field: f, label: EC_LABEL.get(f) ?? f, from: cur.item[f] == null ? "" : String(cur.item[f]), to: String(e.input[f] ?? "") }));
      if (twin) {
        changes.unshift({ field: "ec_no", label: EC_LABEL.get("ec_no") ?? "EC No.", from: twin.ec_no, to: e.ecNo });
        e.warnings.push(`Already on ${e.soNo} as ${twin.ec_no}: that EC is updated and its EC No. corrected, not added again`);
      }
      // Its packing accessories, when the sheet lists some: the whole list replaced.
      // None listed leaves the saved ones as they are.
      const saved = packingItemsOf(cur.item.packing_items);
      if (isPump && e.packing.length && JSON.stringify(saved) !== JSON.stringify(e.packing)) {
        const n = (k: number) => `${k} item${k === 1 ? "" : "s"}`;
        changes.push({
          field: "packing_items",
          label: "Packing accessories",
          from: saved.length ? n(saved.length) : "",
          to: saved.length === e.packing.length ? `${n(e.packing.length)} (changed)` : n(e.packing.length),
        });
      }
      if (!changes.length && packingErrors.length) {
        e.status = "error";
        continue;
      }
      if (!changes.length) {
        e.warnings = [`Already in the portal${cur.so_no ? ` (on ${cur.so_no})` : ""}: no change`];
        continue;
      }
      e.itemId = cur.id;
      e.changes = changes;
      const qty = Number(e.input.quantity);
      if (changes.some((c) => c.field === "quantity") && cur.lots_qty && qty < cur.lots_qty) {
        e.errors.push(`Planning's lots hold ${cur.lots_qty} of this EC, more than the new quantity ${qty}: change the lots first`);
      }
      e.status = e.errors.length ? "error" : "update";
      continue;
    }
    // A new EC. A Fully dispatched SO takes none from the import: one really missing is added by hand.
    if (found.length === 1 && found[0].fully) e.errors.push("The SO is Fully dispatched: not added. Add the EC by hand if it is a real one");
    // Its SO has an EC of the same model and quantity already (one no EC of the sheet is): a possible duplicate, left unticked.
    if (e.orderId && !e.errors.length) {
      const models = [e.input.model_no, e.input.internal_model].map(modelKey).filter(Boolean);
      const qty = Number(e.input.quantity);
      const same = (onSo.get(e.orderId) ?? []).find(
        (x) => !claimed.has(x.id) && Number(x.quantity) === qty && [x.model_no, x.internal_model].map(modelKey).some((m) => m && models.includes(m))
      );
      if (same) {
        e.duplicateOf = same.ec_no;
        e.warnings.push(`Possible duplicate of ${same.ec_no} (same model and quantity): left unticked, tick it only if it is a separate EC`);
      }
    }
    if (e.errors.length) {
      e.status = "error";
      continue;
    }
    // A pump's Add-On fields the sheet leaves blank: to fill on the EC later.
    if (isPump) {
      const later = PUMP_LATER.filter(([f]) => !e.input[f]).map(([, l]) => l);
      if (later.length) e.warnings.push(`To fill later: ${later.join(", ")}`);
    }
    e.status = e.warnings.length ? "warn" : "ok";
  }
  return { ecs, headers, unmapped };
}
