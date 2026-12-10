// Server-only: the Gearbox Master rate history (gearbox_price_history). The three
// gearbox tables keep the CURRENT rate; every rate a row gets is also written
// here, one row per gearbox row per price-list date. Saving a rate again with
// the SAME effective date is a correction of that list, so it replaces that
// list's row (the audit log keeps the value it replaced). Same idea as
// lib/motor-price-history.ts.
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { gearboxPriceHistory, pblGearbox, ptlGearbox, topGearGearbox } from "@/lib/db/schema";

export const GEARBOX_TABLES = {
  pbl: pblGearbox,
  ptl: ptlGearbox,
  "top-gear": topGearGearbox,
} as const;
export type GearboxTableKey = keyof typeof GEARBOX_TABLES;
export const GEARBOX_NAMES: Record<GearboxTableKey, string> = { pbl: "PBL", ptl: "PTL", "top-gear": "Top Gear" };

export const isGearboxTable = (key: string): key is GearboxTableKey =>
  Object.prototype.hasOwnProperty.call(GEARBOX_TABLES, key);

type Runner = Pick<typeof db, "insert" | "delete">;
type GearboxRow = typeof pblGearbox.$inferSelect;
export type GearboxPriceSource = "initial" | "price-update" | "edit" | "new-gearbox";

/** Writes these rows' current rates into the history (after the master was updated). */
export async function recordGearboxPrices(
  runner: Runner,
  table: GearboxTableKey,
  rows: GearboxRow[],
  source: GearboxPriceSource,
  createdBy: string | null,
): Promise<void> {
  if (rows.length === 0) return;
  // The same price list saved again replaces that list's row (only rows whose
  // gearbox row AND date match; its other lists stay).
  const pairs = rows.map((r) => `${r.id}|${r.effectiveDate ?? ""}`);
  await runner
    .delete(gearboxPriceHistory)
    .where(
      and(
        eq(gearboxPriceHistory.gearboxTable, table),
        inArray(gearboxPriceHistory.gearboxId, rows.map((r) => r.id)),
        inArray(sql`(${gearboxPriceHistory.gearboxId}::text || '|' || coalesce(${gearboxPriceHistory.effectiveDate}::text, ''))`, pairs),
      ),
    );
  await runner.insert(gearboxPriceHistory).values(
    rows.map((r) => ({
      gearboxTable: table,
      gearboxId: r.id,
      powerRatingKw: r.powerRatingKw,
      outputRpm: r.outputRpm,
      model: r.model,
      gearBoxType: r.gearBoxType,
      serviceFactor: r.serviceFactor,
      ratePerNos: r.ratePerNos,
      effectiveDate: r.effectiveDate,
      source,
      createdBy,
    })),
  );
}

/** A gearbox row's price lists, oldest first. */
export async function loadGearboxPriceHistory(table: GearboxTableKey, id: string) {
  return db
    .select({
      id: gearboxPriceHistory.id,
      ratePerNos: gearboxPriceHistory.ratePerNos,
      effectiveDate: gearboxPriceHistory.effectiveDate,
      source: gearboxPriceHistory.source,
      createdAt: gearboxPriceHistory.createdAt,
    })
    .from(gearboxPriceHistory)
    .where(and(eq(gearboxPriceHistory.gearboxTable, table), eq(gearboxPriceHistory.gearboxId, id)))
    .orderBy(sql`${gearboxPriceHistory.effectiveDate} asc nulls first`, gearboxPriceHistory.createdAt);
}
