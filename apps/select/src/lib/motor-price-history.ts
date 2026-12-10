// Server-only: the Motor Master price history (motor_price_history). motor_master
// keeps the CURRENT price; every price a motor gets is also written here, one row
// per motor per price-list date. Saving a price again with the SAME effective
// date is a correction of that list, so it replaces that list's row instead of
// adding another (the audit log keeps the value it replaced).
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { motorMaster, motorPriceHistory } from "@/lib/db/schema";

type Runner = Pick<typeof db, "insert" | "delete">;
type MotorRow = typeof motorMaster.$inferSelect;
export type MotorPriceSource = "initial" | "price-update" | "edit" | "new-motor";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signed-in user's id for created_by, when it is one. */
export const historyUser = (sub: string | null | undefined): string | null => (sub && UUID.test(sub) ? sub : null);

/** Writes these motors' current prices into the history (after motor_master was updated). */
export async function recordMotorPrices(
  runner: Runner,
  motors: MotorRow[],
  source: MotorPriceSource,
  createdBy: string | null,
): Promise<void> {
  if (motors.length === 0) return;
  const ids = motors.map((m) => m.id);
  // The same price list saved again replaces that list's row: only rows whose
  // motor AND date match go (a motor's other lists stay).
  const pairs = motors.map((m) => `${m.id}|${m.effectiveDate ?? ""}`);
  await runner
    .delete(motorPriceHistory)
    .where(
      and(
        inArray(motorPriceHistory.motorId, ids),
        inArray(sql`(${motorPriceHistory.motorId}::text || '|' || coalesce(${motorPriceHistory.effectiveDate}::text, ''))`, pairs),
      ),
    );
  await runner.insert(motorPriceHistory).values(
    motors.map((m) => ({
      motorId: m.id,
      brand: m.brand,
      motorKw: m.motorKw,
      motorRpm: m.motorRpm,
      motorType: m.motorType,
      mounting: m.mounting,
      frameSize: m.frameSize,
      lpPrice: m.lpPrice,
      finalPrice: m.finalPrice,
      effectiveDate: m.effectiveDate,
      source,
      createdBy,
    })),
  );
}

/** A motor's price lists, oldest first. */
export async function loadMotorPriceHistory(motorId: string) {
  return db
    .select({
      id: motorPriceHistory.id,
      lpPrice: motorPriceHistory.lpPrice,
      finalPrice: motorPriceHistory.finalPrice,
      effectiveDate: motorPriceHistory.effectiveDate,
      source: motorPriceHistory.source,
      createdAt: motorPriceHistory.createdAt,
    })
    .from(motorPriceHistory)
    .where(eq(motorPriceHistory.motorId, motorId))
    .orderBy(sql`${motorPriceHistory.effectiveDate} asc nulls first`, motorPriceHistory.createdAt);
}
