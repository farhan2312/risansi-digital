/**
 * Admin > Settings (user, 2026-12-31): read, add to, edit and hide / restore the
 * dropdown lists of lib/settings-lists.ts. Server only. Every change is audited by the
 * API route; saved enquiries are never touched.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";

import { isUniqueViolation } from "./api";
import { db } from "./db";
import {
  clearanceReason,
  driveOptionMaster,
  flangeStandardMaster,
  mediaList,
  productPump,
  pumpCodeOption,
  sparePartListItems,
  users,
} from "./db/schema";
import { OTHER_RUBBER_CODE, OTHER_RUBBER_SEGMENT } from "./pump-code";
import type { SettingsListDef, SettingsRow } from "./settings-lists";
import { OTHER_PART_SECTION } from "./spare-parts";

/** A refusal shown to the admin (400 / 409). */
export class SettingsError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const byName = (name: string | null, email: string | null) => name || email || null;
const UUID = /^[0-9a-f-]{36}$/i;
const PRODUCT_CODE_RE = /^[A-Z0-9][A-Z0-9.\-/]{2,99}$/;

/** The typed values of a list's fields: trimmed, within their length, upper-cased codes. */
function valuesOf(def: SettingsListDef, input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of def.fields) {
    let v = typeof input[f.key] === "string" ? (input[f.key] as string).trim().replace(/\s+/g, " ") : "";
    if (f.upper) v = v.toUpperCase().replace(/\s+/g, "");
    if (v.length > f.max) throw new SettingsError(`${f.label}: ${f.max} characters at most.`);
    if (f.choices && v && !f.choices.includes(v)) throw new SettingsError(`${f.label}: pick one of ${f.choices.join(", ")}.`);
    out[f.key] = v;
  }
  return out;
}

const clash = (e: unknown, what = "That option"): never => {
  if (isUniqueViolation(e)) throw new SettingsError(`${what} is already in the list.`, 409);
  throw e;
};

type Kind =
  | { t: "pc"; segment: string }
  | { t: "product" }
  | { t: "media" }
  | { t: "drive"; kind: string }
  | { t: "flange" }
  | { t: "clearance" }
  | { t: "spare"; list: string };

function kindOf(def: SettingsListDef): Kind {
  const k = def.key;
  if (k.startsWith("pc_")) return { t: "pc", segment: k.slice(3) };
  if (k === "product_pump") return { t: "product" };
  if (k === "media") return { t: "media" };
  if (k.startsWith("drive_")) return { t: "drive", kind: k.slice(6) };
  if (k === "flange") return { t: "flange" };
  if (k === "clearance") return { t: "clearance" };
  return { t: "spare", list: k.slice(6) };
}

// --- Read --------------------------------------------------------------------------

export async function listRows(def: SettingsListDef): Promise<SettingsRow[]> {
  const k = kindOf(def);
  switch (k.t) {
    case "pc": {
      const rows = await db
        .select({ id: pumpCodeOption.id, code: pumpCodeOption.code, label: pumpCodeOption.label, active: pumpCodeOption.active, at: pumpCodeOption.createdAt, name: users.name, email: users.email })
        .from(pumpCodeOption)
        .leftJoin(users, eq(users.id, pumpCodeOption.createdBy))
        .where(eq(pumpCodeOption.segment, k.segment))
        .orderBy(asc(pumpCodeOption.sortOrder), asc(pumpCodeOption.code));
      return rows.map((r) => ({
        id: r.id,
        values: { code: r.code, label: r.label },
        addedBy: byName(r.name, r.email),
        addedAt: iso(r.at),
        active: r.active,
        locked: k.segment === "rubber" && r.code === OTHER_RUBBER_CODE ? "Used for every other rubber (X): cannot be changed." : undefined,
      }));
    }
    case "product": {
      const rows = await db
        .select({ id: productPump.id, code: productPump.productCode, type: productPump.pumpType, active: productPump.active, at: productPump.createdAt, name: users.name, email: users.email })
        .from(productPump)
        .leftJoin(users, eq(users.id, productPump.createdBy))
        .orderBy(asc(productPump.productCode));
      return rows.map((r) => ({ id: r.id, values: { code: r.code }, extra: r.type || "-", addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
    case "media": {
      const rows = await db
        .select({ id: mediaList.id, media: mediaList.media, industry: mediaList.industry, active: mediaList.active, at: mediaList.createdAt, name: users.name, email: users.email })
        .from(mediaList)
        .leftJoin(users, eq(users.id, mediaList.createdBy))
        .orderBy(asc(sql`lower(${mediaList.media})`));
      return rows.map((r) => ({ id: r.id, values: { label: r.media, industry: r.industry }, addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
    case "drive": {
      const rows = await db
        .select({ id: driveOptionMaster.id, value: driveOptionMaster.value, active: driveOptionMaster.active, at: driveOptionMaster.createdAt, name: users.name, email: users.email })
        .from(driveOptionMaster)
        .leftJoin(users, eq(users.id, driveOptionMaster.createdBy))
        .where(eq(driveOptionMaster.kind, k.kind))
        .orderBy(asc(driveOptionMaster.sortOrder), asc(driveOptionMaster.value));
      return rows.map((r) => ({ id: r.id, values: { label: r.value }, addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
    case "flange": {
      const rows = await db
        .select({ id: flangeStandardMaster.id, value: flangeStandardMaster.value, active: flangeStandardMaster.active, at: flangeStandardMaster.createdAt, name: users.name, email: users.email })
        .from(flangeStandardMaster)
        .leftJoin(users, eq(users.id, flangeStandardMaster.createdBy))
        .orderBy(asc(flangeStandardMaster.sortOrder), asc(flangeStandardMaster.value));
      return rows.map((r) => ({ id: r.id, values: { label: r.value }, addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
    case "clearance": {
      const rows = await db
        .select({ id: clearanceReason.id, label: clearanceReason.label, active: clearanceReason.active, at: clearanceReason.createdAt, name: users.name, email: users.email })
        .from(clearanceReason)
        .leftJoin(users, eq(users.id, clearanceReason.createdBy))
        .orderBy(asc(sql`lower(${clearanceReason.label})`));
      return rows.map((r) => ({ id: r.id, values: { label: r.label }, addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
    case "spare": {
      const rows = await db
        .select({ id: sparePartListItems.id, partNo: sparePartListItems.partNo, partName: sparePartListItems.partName, section: sparePartListItems.section, active: sparePartListItems.active, at: sparePartListItems.updatedAt, name: users.name, email: users.email })
        .from(sparePartListItems)
        .leftJoin(users, eq(users.id, sparePartListItems.updatedBy))
        .where(eq(sparePartListItems.list, k.list))
        .orderBy(asc(sparePartListItems.seq), asc(sql`lower(${sparePartListItems.partName})`));
      return rows.map((r) => ({ id: r.id, values: { partNo: r.partNo, partName: r.partName }, extra: r.section, addedBy: byName(r.name, r.email), addedAt: iso(r.at), active: r.active }));
    }
  }
}

// --- Add ---------------------------------------------------------------------------

/** Adds an option; one already there (hidden) is restored instead. Returns a summary. */
export async function addRow(def: SettingsListDef, input: Record<string, unknown>, userId: string | null): Promise<string> {
  const v = valuesOf(def, input);
  const by = userId && UUID.test(userId) ? userId : null;
  const k = kindOf(def);
  switch (k.t) {
    case "pc": {
      let code: string;
      let label: string;
      if (k.segment === OTHER_RUBBER_SEGMENT) {
        label = v.label;
        if (!label || label.toLowerCase() === "others") throw new SettingsError("Type the rubber's name.");
        code = label.toUpperCase().replace(/[^A-Z0-9.]/g, "").slice(0, 30) || "OTHER";
      } else {
        code = k.segment === "model" ? v.code.replace(/^H/, "") : v.code;
        if (!/^[A-Z0-9.]{1,30}$/.test(code)) throw new SettingsError("Code: letters, digits or '.' only (max 30).");
        label = v.label || (k.segment === "model" ? `H${code}` : k.segment === "size" ? `${code}"` : code);
      }
      const [had] = await db.select({ id: pumpCodeOption.id, active: pumpCodeOption.active }).from(pumpCodeOption).where(and(eq(pumpCodeOption.segment, k.segment), eq(pumpCodeOption.code, code))).limit(1);
      if (had) return restoreOr(had, () => db.update(pumpCodeOption).set({ active: true }).where(eq(pumpCodeOption.id, had.id)), code);
      const [{ next }] = await db
        .select({ next: sql<number>`coalesce(max(${pumpCodeOption.sortOrder}), 0) + 1` })
        .from(pumpCodeOption)
        .where(and(eq(pumpCodeOption.segment, k.segment), ne(pumpCodeOption.code, OTHER_RUBBER_CODE)));
      await db.insert(pumpCodeOption).values({ segment: k.segment, code, label, sortOrder: Number(next), createdBy: by }).catch((e) => clash(e));
      return `${code}${label !== code ? ` (${label})` : ""}`;
    }
    case "product": {
      if (!PRODUCT_CODE_RE.test(v.code)) throw new SettingsError("Product code: letters, digits, - . / only; 3 to 100 characters.");
      const [had] = await db.select({ id: productPump.id, active: productPump.active }).from(productPump).where(sql`upper(${productPump.productCode}) = ${v.code}`).limit(1);
      if (had) return restoreOr(had, () => db.update(productPump).set({ active: true }).where(eq(productPump.id, had.id)), v.code);
      await db.insert(productPump).values({ productCode: v.code, pumpType: "PCP", createdBy: by }).catch((e) => clash(e));
      return v.code;
    }
    case "media": {
      if (!v.label) throw new SettingsError("Type the media.");
      const [had] = await db.select({ id: mediaList.id, active: mediaList.active }).from(mediaList).where(sql`lower(${mediaList.media}) = lower(${v.label})`).limit(1);
      if (had) return restoreOr(had, () => db.update(mediaList).set({ active: true }).where(eq(mediaList.id, had.id)), v.label);
      await db.insert(mediaList).values({ media: v.label, industry: v.industry || "Non-Sugar", createdBy: by, createdAt: new Date() }).catch((e) => clash(e));
      return v.label;
    }
    case "drive": {
      if (!v.label) throw new SettingsError("Type the value.");
      const [had] = await db
        .select({ id: driveOptionMaster.id, active: driveOptionMaster.active })
        .from(driveOptionMaster)
        .where(sql`${driveOptionMaster.kind} = ${k.kind} and lower(${driveOptionMaster.value}) = lower(${v.label})`)
        .limit(1);
      if (had) return restoreOr(had, () => db.update(driveOptionMaster).set({ active: true }).where(eq(driveOptionMaster.id, had.id)), v.label);
      await db.insert(driveOptionMaster).values({ kind: k.kind, value: v.label, createdBy: by }).catch((e) => clash(e));
      return v.label;
    }
    case "flange": {
      if (!v.label) throw new SettingsError("Type the standard.");
      const [had] = await db.select({ id: flangeStandardMaster.id, active: flangeStandardMaster.active }).from(flangeStandardMaster).where(sql`lower(${flangeStandardMaster.value}) = lower(${v.label})`).limit(1);
      if (had) return restoreOr(had, () => db.update(flangeStandardMaster).set({ active: true }).where(eq(flangeStandardMaster.id, had.id)), v.label);
      await db.insert(flangeStandardMaster).values({ value: v.label, createdBy: by }).catch((e) => clash(e));
      return v.label;
    }
    case "clearance": {
      if (!v.label) throw new SettingsError("Type the reason.");
      const [had] = await db.select({ id: clearanceReason.id, active: clearanceReason.active }).from(clearanceReason).where(sql`lower(${clearanceReason.label}) = lower(${v.label})`).limit(1);
      if (had) return restoreOr(had, () => db.update(clearanceReason).set({ active: true }).where(eq(clearanceReason.id, had.id)), v.label);
      await db.insert(clearanceReason).values({ label: v.label, createdBy: by }).catch((e) => clash(e));
      return v.label;
    }
    case "spare": {
      if (!v.partName) throw new SettingsError("Give the part a name.");
      const [had] = await db
        .select({ id: sparePartListItems.id, active: sparePartListItems.active })
        .from(sparePartListItems)
        .where(
          and(
            eq(sparePartListItems.list, k.list),
            sql`lower(btrim(${sparePartListItems.partName})) = lower(${v.partName})`,
            sql`lower(btrim(${sparePartListItems.partNo})) = lower(${v.partNo})`,
          ),
        )
        .limit(1);
      const what = [v.partNo, v.partName].filter(Boolean).join(" ");
      if (had) return restoreOr(had, () => db.update(sparePartListItems).set({ active: true }).where(eq(sparePartListItems.id, had.id)), what);
      const [{ next }] = await db
        .select({ next: sql<number>`coalesce(max(${sparePartListItems.seq}), -1)::int + 1` })
        .from(sparePartListItems)
        .where(eq(sparePartListItems.list, k.list));
      await db.insert(sparePartListItems).values({ list: k.list, section: OTHER_PART_SECTION, partNo: v.partNo, partName: v.partName, seq: next, updatedBy: by });
      return what;
    }
  }
}

/** An option already in the list: restored when hidden, else refused. */
async function restoreOr(had: { active: boolean }, restore: () => Promise<unknown>, what: string): Promise<string> {
  if (had.active) throw new SettingsError(`${what} is already in the list.`, 409);
  await restore();
  return `${what} (restored)`;
}

// --- Edit / hide / restore ---------------------------------------------------------

/** Changes an option's text and / or hides or restores it. Returns "old -> new" for the audit. */
export async function updateRow(
  def: SettingsListDef,
  id: string,
  input: Record<string, unknown>,
  userId: string | null,
): Promise<string> {
  if (!UUID.test(id)) throw new SettingsError("Option not found.", 404);
  const hasValues = def.fields.some((f) => typeof input[f.key] === "string");
  const v = hasValues ? valuesOf(def, input) : null;
  const active = typeof input.active === "boolean" ? input.active : undefined;
  const k = kindOf(def);
  const notFound = () => new SettingsError("Option not found.", 404);
  const state = active === undefined ? "" : active ? " (restored)" : " (hidden)";
  switch (k.t) {
    case "pc": {
      const [cur] = await db.select().from(pumpCodeOption).where(and(eq(pumpCodeOption.id, id), eq(pumpCodeOption.segment, k.segment))).limit(1);
      if (!cur) throw notFound();
      if (k.segment === "rubber" && cur.code === OTHER_RUBBER_CODE) throw new SettingsError("The rubber Others (X) is used for every other rubber: it cannot be changed.");
      let code = cur.code;
      let label = cur.label;
      if (v) {
        if (k.segment === OTHER_RUBBER_SEGMENT) {
          if (!v.label || v.label.toLowerCase() === "others") throw new SettingsError("Type the rubber's name.");
          label = v.label;
        } else {
          code = k.segment === "model" ? v.code.replace(/^H/, "") : v.code;
          if (!/^[A-Z0-9.]{1,30}$/.test(code)) throw new SettingsError("Code: letters, digits or '.' only (max 30).");
          if (code === OTHER_RUBBER_CODE && k.segment === "rubber") throw new SettingsError("X is kept for the other rubbers.");
          label = v.label || code;
        }
      }
      await db
        .update(pumpCodeOption)
        .set({ code, label, ...(active === undefined ? {} : { active }) })
        .where(eq(pumpCodeOption.id, id))
        .catch((e) => clash(e, `Code ${code}`));
      return `${cur.code} ${cur.label} -> ${code} ${label}${state}`;
    }
    case "product": {
      const [cur] = await db.select().from(productPump).where(eq(productPump.id, id)).limit(1);
      if (!cur) throw notFound();
      const code = v ? v.code : cur.productCode;
      if (v && !PRODUCT_CODE_RE.test(code)) throw new SettingsError("Product code: letters, digits, - . / only; 3 to 100 characters.");
      if (code.toUpperCase() !== cur.productCode.toUpperCase()) {
        const [dup] = await db.select({ id: productPump.id }).from(productPump).where(and(ne(productPump.id, id), sql`upper(${productPump.productCode}) = ${code.toUpperCase()}`)).limit(1);
        if (dup) throw new SettingsError(`${code} is already in the list.`, 409);
      }
      await db
        .update(productPump)
        .set({ productCode: code, ...(active === undefined ? {} : { active }) })
        .where(eq(productPump.id, id))
        .catch((e) => clash(e, code));
      return `${cur.productCode} -> ${code}${state}`;
    }
    case "media": {
      const [cur] = await db.select().from(mediaList).where(eq(mediaList.id, id)).limit(1);
      if (!cur) throw notFound();
      const media = v ? v.label : cur.media;
      const industry = v ? v.industry || cur.industry : cur.industry;
      if (!media) throw new SettingsError("Type the media.");
      if (media.toLowerCase() !== cur.media.toLowerCase()) {
        const [dup] = await db.select({ id: mediaList.id }).from(mediaList).where(and(ne(mediaList.id, id), sql`lower(${mediaList.media}) = lower(${media})`)).limit(1);
        if (dup) throw new SettingsError(`${media} is already in the list.`, 409);
      }
      await db
        .update(mediaList)
        .set({ media, industry, ...(active === undefined ? {} : { active }) })
        .where(eq(mediaList.id, id))
        .catch((e) => clash(e, media));
      return `${cur.media} (${cur.industry}) -> ${media} (${industry})${state}`;
    }
    case "drive": {
      const [cur] = await db.select().from(driveOptionMaster).where(and(eq(driveOptionMaster.id, id), eq(driveOptionMaster.kind, k.kind))).limit(1);
      if (!cur) throw notFound();
      const value = v ? v.label : cur.value;
      if (!value) throw new SettingsError("Type the value.");
      const [dup] = await db
        .select({ id: driveOptionMaster.id })
        .from(driveOptionMaster)
        .where(and(ne(driveOptionMaster.id, id), eq(driveOptionMaster.kind, k.kind), sql`lower(${driveOptionMaster.value}) = lower(${value})`))
        .limit(1);
      if (dup) throw new SettingsError(`${value} is already in the list.`, 409);
      await db
        .update(driveOptionMaster)
        .set({ value, ...(active === undefined ? {} : { active }) })
        .where(eq(driveOptionMaster.id, id))
        .catch((e) => clash(e, value));
      return `${cur.value} -> ${value}${state}`;
    }
    case "flange": {
      const [cur] = await db.select().from(flangeStandardMaster).where(eq(flangeStandardMaster.id, id)).limit(1);
      if (!cur) throw notFound();
      const value = v ? v.label : cur.value;
      if (!value) throw new SettingsError("Type the standard.");
      const [dup] = await db
        .select({ id: flangeStandardMaster.id })
        .from(flangeStandardMaster)
        .where(and(ne(flangeStandardMaster.id, id), sql`lower(${flangeStandardMaster.value}) = lower(${value})`))
        .limit(1);
      if (dup) throw new SettingsError(`${value} is already in the list.`, 409);
      await db
        .update(flangeStandardMaster)
        .set({ value, ...(active === undefined ? {} : { active }) })
        .where(eq(flangeStandardMaster.id, id))
        .catch((e) => clash(e, value));
      return `${cur.value} -> ${value}${state}`;
    }
    case "clearance": {
      const [cur] = await db.select().from(clearanceReason).where(eq(clearanceReason.id, id)).limit(1);
      if (!cur) throw notFound();
      const label = v ? v.label : cur.label;
      if (!label) throw new SettingsError("Type the reason.");
      const [dup] = await db
        .select({ id: clearanceReason.id })
        .from(clearanceReason)
        .where(and(ne(clearanceReason.id, id), sql`lower(${clearanceReason.label}) = lower(${label})`))
        .limit(1);
      if (dup) throw new SettingsError(`${label} is already in the list.`, 409);
      await db
        .update(clearanceReason)
        .set({ label, ...(active === undefined ? {} : { active }) })
        .where(eq(clearanceReason.id, id))
        .catch((e) => clash(e, label));
      return `${cur.label} -> ${label}${state}`;
    }
    case "spare": {
      const [cur] = await db.select().from(sparePartListItems).where(and(eq(sparePartListItems.id, id), eq(sparePartListItems.list, k.list))).limit(1);
      if (!cur) throw notFound();
      const partNo = v ? v.partNo : cur.partNo;
      const partName = v ? v.partName : cur.partName;
      if (!partName) throw new SettingsError("Give the part a name.");
      const [dup] = await db
        .select({ id: sparePartListItems.id })
        .from(sparePartListItems)
        .where(
          and(
            eq(sparePartListItems.list, k.list),
            ne(sparePartListItems.id, id),
            sql`lower(btrim(${sparePartListItems.partName})) = lower(${partName})`,
            sql`lower(btrim(${sparePartListItems.partNo})) = lower(${partNo})`,
          ),
        )
        .limit(1);
      if (dup) throw new SettingsError("That part is already in the list.", 409);
      await db
        .update(sparePartListItems)
        .set({
          partNo,
          partName,
          ...(active === undefined ? {} : { active }),
          updatedBy: userId && UUID.test(userId) ? userId : null,
          updatedAt: new Date(),
        })
        .where(eq(sparePartListItems.id, id));
      const was = [cur.partNo, cur.partName].filter(Boolean).join(" ");
      const now = [partNo, partName].filter(Boolean).join(" ");
      return `${was} -> ${now}${state}`;
    }
  }
}
