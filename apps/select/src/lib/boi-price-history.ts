// Server-only: the BOI Master price history (boi_price_history). The BOI tables
// keep the CURRENT price; every price a row gets is also written here, one row
// per BOI row per price-list date. Saving again with the SAME date is a
// correction of that list, so it replaces that list's row (the audit log keeps
// the value it replaced). Same idea as lib/motor-price-history.ts.
import { and, eq, inArray, sql } from "drizzle-orm";

import { BOI_PRICE_ITEMS, pickBoiPrices, type BoiPriceItem } from "@/lib/boi-prices";
import { db } from "@/lib/db";
import { boiDrpPanel, boiDrpProbe, boiMechSeal, boiPriceHistory, boiVfd } from "@/lib/db/schema";

export const BOI_PRICE_DB = {
  vfd: boiVfd,
  "drp-probe": boiDrpProbe,
  "drp-panel": boiDrpPanel,
  "mech-seal": boiMechSeal,
} as const;

type Runner = Pick<typeof db, "insert" | "delete">;
type Row = Record<string, unknown> & { id: string };
export type BoiPriceSource = "initial" | "price-update" | "edit" | "new-row";

/** Writes these rows' current prices into the history (after the BOI table was updated). */
export async function recordBoiPrices(
  runner: Runner,
  item: BoiPriceItem,
  rows: Row[],
  source: BoiPriceSource,
  createdBy: string | null,
): Promise<void> {
  if (rows.length === 0) return;
  const def = BOI_PRICE_ITEMS[item];
  const dateOf = (r: Row) => (r[def.dateField] as string | null | undefined) ?? null;
  // The same price list saved again replaces that list's row (only rows whose
  // BOI row AND date match; its other lists stay).
  const pairs = rows.map((r) => `${r.id}|${dateOf(r) ?? ""}`);
  await runner
    .delete(boiPriceHistory)
    .where(
      and(
        eq(boiPriceHistory.item, item),
        inArray(boiPriceHistory.rowId, rows.map((r) => r.id)),
        inArray(sql`(${boiPriceHistory.rowId}::text || '|' || coalesce(${boiPriceHistory.effectiveDate}::text, ''))`, pairs),
      ),
    );
  await runner.insert(boiPriceHistory).values(
    rows.map((r) => ({
      item,
      rowId: r.id,
      rowLabel: def.label(r).slice(0, 200),
      prices: pickBoiPrices(item, r),
      effectiveDate: dateOf(r),
      source,
      createdBy,
    })),
  );
}

/** A BOI row's price lists, oldest first. */
export async function loadBoiPriceHistory(item: BoiPriceItem, id: string) {
  return db
    .select({
      id: boiPriceHistory.id,
      prices: boiPriceHistory.prices,
      effectiveDate: boiPriceHistory.effectiveDate,
      source: boiPriceHistory.source,
      createdAt: boiPriceHistory.createdAt,
    })
    .from(boiPriceHistory)
    .where(and(eq(boiPriceHistory.item, item), eq(boiPriceHistory.rowId, id)))
    .orderBy(sql`${boiPriceHistory.effectiveDate} asc nulls first`, boiPriceHistory.createdAt);
}
