import { getTableName, inArray, sql } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  GEARBOX_NAMES,
  GEARBOX_TABLES,
  isGearboxTable,
  recordGearboxPrices,
  type GearboxTableKey,
} from "@/lib/gearbox-price-history";
import { historyUser } from "@/lib/motor-price-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 5000;

const dd = (iso: string) => iso.split("-").reverse().join(".");

/**
 * New rates for many gearbox rows at once (Gearbox Master → Update prices; one
 * item per row that got a new rate): body { effectiveDate,
 * items: [{ table, id, ratePerNos }] }. The tables get the new rate + date
 * (what selection reads from now on) and the rate history gets the new list;
 * the old rates stay in the history.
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
  if (rawItems.length === 0) return error("No new rates to save.", 400);
  if (rawItems.length > MAX_ITEMS) return error(`At most ${MAX_ITEMS} rows at a time.`, 400);

  // New rate per row, grouped by table.
  const byTable = new Map<GearboxTableKey, Map<string, string>>();
  for (const raw of rawItems) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const table = String(r.table ?? "");
    const id = String(r.id ?? "");
    if (!isGearboxTable(table) || !UUID_RE.test(id)) return error("A row has no valid gearbox table / id.", 400);
    const n = typeof r.ratePerNos === "number" ? r.ratePerNos : parseFloat(String(r.ratePerNos ?? "").replace(/,/g, ""));
    if (!Number.isFinite(n) || n <= 0) return error("Rates must be numbers above 0.", 400);
    if (!byTable.has(table)) byTable.set(table, new Map());
    byTable.get(table)!.set(id, (Math.round(n * 100) / 100).toFixed(2));
  }

  // Check every row against what is stored now.
  const problems: string[] = [];
  const changes = new Map<GearboxTableKey, { id: string; rate: string; oldRate: string | null }[]>();
  for (const [table, rates] of byTable) {
    const t = GEARBOX_TABLES[table];
    const current = await db.select().from(t).where(inArray(t.id, [...rates.keys()]));
    const byId = new Map(current.map((r) => [r.id, r]));
    const missing = [...rates.keys()].filter((id) => !byId.has(id));
    if (missing.length) return error(`${missing.length} ${GEARBOX_NAMES[table]} row(s) are no longer in the Gearbox Master — download the Excel again.`, 400);
    const list: { id: string; rate: string; oldRate: string | null }[] = [];
    for (const [id, rate] of rates) {
      const row = byId.get(id)!;
      if (row.effectiveDate && effectiveDate < row.effectiveDate) {
        problems.push(`${GEARBOX_NAMES[table]} ${row.model}: its current price list is dated ${dd(row.effectiveDate)}, after ${dd(effectiveDate)}`);
        continue;
      }
      const same = row.ratePerNos !== null && Number(row.ratePerNos) === Number(rate) && row.effectiveDate === effectiveDate;
      if (!same) list.push({ id, rate, oldRate: row.ratePerNos });
    }
    if (list.length) changes.set(table, list);
  }
  if (problems.length) {
    const unique = [...new Set(problems)];
    return error(
      `Nothing saved — fix ${unique.length} row(s): ${unique.slice(0, 5).join("; ")}${unique.length > 5 ? `; +${unique.length - 5} more` : ""}.`,
      400,
    );
  }
  const total = [...changes.values()].reduce((n, l) => n + l.length, 0);
  if (total === 0) return error("These rates are already the current ones — nothing to save.", 400);

  const user = historyUser(claims.sub);
  const updated = await db.transaction(async (tx) => {
    const out: { table: GearboxTableKey; rows: (typeof GEARBOX_TABLES)["pbl"]["$inferSelect"][] }[] = [];
    for (const [table, list] of changes) {
      const t = GEARBOX_TABLES[table];
      // One statement per table, not one per row.
      const values = sql.join(
        list.map((c) => sql`(${c.id}::uuid, ${c.rate}::numeric)`),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${sql.identifier(getTableName(t))} AS g
           SET rate_per_nos = v.rate, effective_date = ${effectiveDate}::date
          FROM (VALUES ${values}) AS v(id, rate)
         WHERE g.id = v.id`);
      const rows = await tx.select().from(t).where(inArray(t.id, list.map((c) => c.id)));
      await recordGearboxPrices(tx, table, rows, "price-update", user);
      out.push({ table, rows });
    }
    return out;
  });

  // "PBL 18 rows (5 models), Top Gear 40 rows (8 models) · avg +4.8%"
  const parts = updated.map(
    ({ table, rows }) => `${GEARBOX_NAMES[table]} ${rows.length} row(s) (${new Set(rows.map((r) => r.model)).size} model(s))`,
  );
  const pcts = [...changes.values()]
    .flat()
    .map((c) => (Number(c.oldRate) > 0 ? (Number(c.rate) / Number(c.oldRate) - 1) * 100 : NaN))
    .filter(Number.isFinite);
  const avg = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  await logAudit(req, {
    action: "master.update",
    entity: "gearbox_master",
    detail: `Gearbox Master · new price list ${dd(effectiveDate)}: ${parts.join(", ")}${
      avg === null ? "" : ` · rate avg ${avg >= 0 ? "+" : ""}${avg.toFixed(1)}%`
    }`,
  });

  return json({ updated: total, tables: updated });
}
