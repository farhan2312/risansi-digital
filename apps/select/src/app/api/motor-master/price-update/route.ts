import { inArray, sql } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { db } from "@/lib/db";
import { motorMaster } from "@/lib/db/schema";
import { historyUser, recordMotorPrices } from "@/lib/motor-price-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 5000;

/** A price as sent: a positive number (2 decimals), or null = keep the current one. */
function price(v: unknown): string | null | undefined {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return (Math.round(n * 100) / 100).toFixed(2);
}

const dd = (iso: string) => iso.split("-").reverse().join(".");

/**
 * New prices for many motors at once (Motor Master → Update prices, typed, by
 * % or from the uploaded Excel): body { effectiveDate, items: [{ id, lpPrice,
 * finalPrice }] }. A blank price keeps the motor's current one. motor_master
 * gets the new prices + date (what selection reads from now on) and the price
 * history gets the new list; the old prices stay in the history.
 */
export async function POST(req: Request) {
  let claims;
  try {
    claims = await requireMasterAccess(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }

  const effectiveDate = String(body.effectiveDate ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || Number.isNaN(Date.parse(`${effectiveDate}T00:00:00Z`))) {
    return error("Enter the price list's effective date.", 400);
  }
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) return error("No new prices to save.", 400);
  if (rawItems.length > MAX_ITEMS) return error(`At most ${MAX_ITEMS} motors at a time.`, 400);

  const items = new Map<string, { lp: string | null; final: string | null }>();
  for (const raw of rawItems) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = String(r.id ?? "");
    if (!UUID_RE.test(id)) return error("A row has no valid motor id.", 400);
    const lp = price(r.lpPrice);
    const final = price(r.finalPrice);
    if (lp === undefined || final === undefined) return error("Prices must be numbers above 0.", 400);
    if (lp === null && final === null) continue;
    items.set(id, { lp, final });
  }
  if (items.size === 0) return error("No new prices to save.", 400);

  const current = await db.select().from(motorMaster).where(inArray(motorMaster.id, [...items.keys()]));
  const byId = new Map(current.map((m) => [m.id, m]));
  const missing = [...items.keys()].filter((id) => !byId.has(id));
  if (missing.length) return error(`${missing.length} motor(s) are no longer in the Motor Master — download the Excel again.`, 400);

  const label = (m: (typeof current)[number]) =>
    [m.brand, m.motorKw && `${Number(m.motorKw)} kW`, m.motorRpm && `${m.motorRpm} RPM`, m.motorType, m.frameSize].filter(Boolean).join(" ");
  const problems: string[] = [];
  const changes: { id: string; lp: string | null; final: string | null; oldFinal: string | null }[] = [];
  for (const [id, it] of items) {
    const m = byId.get(id)!;
    const lp = it.lp ?? m.lpPrice;
    const final = it.final ?? m.finalPrice;
    if (m.effectiveDate && effectiveDate < m.effectiveDate) {
      problems.push(`${label(m)}: its current price list is dated ${dd(m.effectiveDate)}, after ${dd(effectiveDate)}`);
      continue;
    }
    if (lp !== null && final !== null && Number(final) > Number(lp)) {
      problems.push(`${label(m)}: final price ${final} is above LP ${lp}`);
      continue;
    }
    const same =
      Number(lp) === Number(m.lpPrice ?? NaN) && Number(final) === Number(m.finalPrice ?? NaN) && m.effectiveDate === effectiveDate;
    if (!same) changes.push({ id, lp, final, oldFinal: m.finalPrice });
  }
  if (problems.length) {
    return error(
      `Nothing saved — fix ${problems.length} row(s): ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; +${problems.length - 5} more` : ""}.`,
      400,
    );
  }
  if (changes.length === 0) return error("These prices are already the current ones — nothing to save.", 400);

  const user = historyUser(claims.sub);
  const updated = await db.transaction(async (tx) => {
    // One statement for every motor (hundreds of rows), not one per row.
    const values = sql.join(
      changes.map((c) => sql`(${c.id}::uuid, ${c.lp}::numeric, ${c.final}::numeric)`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE motor_master AS m
         SET lp_price = v.lp, final_price = v.fp, effective_date = ${effectiveDate}::date
        FROM (VALUES ${values}) AS v(id, lp, fp)
       WHERE m.id = v.id`);
    const rows = await tx.select().from(motorMaster).where(inArray(motorMaster.id, changes.map((c) => c.id)));
    await recordMotorPrices(tx, rows, "price-update", user);
    return rows;
  });

  // "ABB, CGL · 213 motors · final price avg +4.8%"
  const brands = [...new Set(updated.map((m) => m.brand).filter(Boolean))].sort();
  const pcts = changes
    .map((c) => (Number(c.oldFinal) > 0 && c.final !== null ? (Number(c.final) / Number(c.oldFinal) - 1) * 100 : NaN))
    .filter(Number.isFinite);
  const avg = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  await logAudit(req, {
    action: "master.update",
    entity: "motor_master",
    detail: `Motor Master · new price list ${dd(effectiveDate)}: ${brands.join(", ")} · ${changes.length} motor(s)${
      avg === null ? "" : ` · final price avg ${avg >= 0 ? "+" : ""}${avg.toFixed(1)}%`
    }`,
  });

  return json({ updated: updated.length, rows: updated });
}
