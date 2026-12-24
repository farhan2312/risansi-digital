// The ERP API's fields: what the Order details pop-up holds for an SO, its
// payment terms and its ECs — no department's own data. Read off the order
// schema, so a field added to the pop-up reaches the API (and its docs) by
// itself. Plain module: the API serves it and the Admin docs page lists it.

import { BOI_ITEM_FIELDS, CV_TAT_COLUMNS, ORDER_SECTIONS, PAYMENT_TERM_FIELDS, type OrderField } from "@/lib/order-schema";

export const ERP_API_VERSION = "v1";

/** How a value comes out: text, a date (YYYY-MM-DD), a number, one choice, or a list of choices. */
export type ErpFieldType = "text" | "date" | "timestamp" | "integer" | "number" | "choice" | "choices";

export type ErpField = {
  /** The key in the JSON. */
  name: string;
  /** What the portal calls it. */
  label: string;
  type: ErpFieldType;
  /** A choice's allowed values. */
  options?: string[];
  /** The pop-up's heading it sits under. */
  group?: string;
  note?: string;
};

function typeOf(f: OrderField): ErpFieldType {
  if (f.type === "int") return "integer";
  if (f.type === "select") return "choice";
  if (f.type === "multiselect") return "choices";
  return f.type;
}

function fromSchema(fields: OrderField[]): ErpField[] {
  return fields.map((f) => ({
    name: f.column,
    label: f.label,
    type: typeOf(f),
    ...(f.options?.length ? { options: f.options.map((o) => o.value) } : {}),
    ...(f.group ? { group: f.group } : {}),
    ...(f.computed ? { note: "Worked out by the portal" } : {}),
  }));
}

const sectionFields = (key: string) => ORDER_SECTIONS.find((s) => s.key === key)?.fields ?? [];

/** The SO's own fields, as the Order details pop-up has them (not Order Making's internal ones). */
export const ERP_SO_FIELDS: ErpField[] = [
  { name: "id", label: "Portal SO id", type: "text", note: "Never changes, even if the SO No. does" },
  { name: "sl_no", label: "Sl. No.", type: "integer" },
  { name: "version_no", label: "SO amendment no.", type: "integer", note: "0 for the original SO; 1 for Amd 1, 2 for Amd 2… (goes up with each amendment)" },
  { name: "created_at", label: "SO made in the portal", type: "timestamp", note: "ISO 8601, UTC" },
  { name: "updated_at", label: "SO last changed", type: "timestamp", note: "ISO 8601, UTC" },
  // Not Order Making's internal fields, nor Central's TAT reason.
  ...fromSchema(sectionFields("core").filter((f) => !f.orderMakingOnly && !CV_TAT_COLUMNS.includes(f.column))),
];

/** One payment term line. */
export const ERP_TERM_FIELDS: ErpField[] = [{ name: "seq", label: "Line no. on the SO", type: "integer", note: "1, 2, 3…" }, ...fromSchema(PAYMENT_TERM_FIELDS)];

/** One EC, as the pop-up's EC order section has it. */
export const ERP_EC_FIELDS: ErpField[] = [
  { name: "id", label: "Portal EC id", type: "text", note: "Never changes, even if the EC No. does" },
  { name: "seq", label: "EC line no. on the SO", type: "integer", note: "1, 2, 3…" },
  ...fromSchema(sectionFields("item")),
];

/**
 * One BOI item on an EC, as the order has it: the item, its make, qty and
 * description — not Purchase's stock or vendor order (department data).
 */
export const ERP_BOI_FIELDS: ErpField[] = [
  { name: "id", label: "Portal BOI item id", type: "text", note: "Never changes" },
  { name: "seq", label: "BOI line no. on the EC", type: "integer", note: "1, 2, 3…" },
  ...fromSchema(BOI_ITEM_FIELDS.filter((f) => f.group === "Item")),
];

/** A value as the API gives it: blanks as null, numbers as numbers, a choices field as a list. */
export function erpValue(field: ErpField, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  switch (field.type) {
    case "integer":
    case "number": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
      return Number.isFinite(n) ? n : null;
    }
    case "date":
      return String(raw).slice(0, 10);
    case "timestamp":
      return new Date(String(raw)).toISOString();
    case "choices":
      return [...new Set(String(raw).split(",").map((v) => v.trim()).filter(Boolean))];
    default:
      return String(raw);
  }
}

/** A row's fields, every one present (null when blank), in the documented order. */
export function erpPick(fields: ErpField[], row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f.name, erpValue(f, row[f.name])]));
}
