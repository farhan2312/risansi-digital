import { eq, inArray } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { BOI_PRICE_DB, recordBoiPrices } from "@/lib/boi-price-history";
import { BOI_PRICE_ITEMS, isBoiPriceItem, type BoiPriceItem } from "@/lib/boi-prices";
import { forgetBoiMasters } from "@/lib/commercial-server";
import { db } from "@/lib/db";
import { historyUser } from "@/lib/motor-price-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 2000;

const dd = (iso: string) => iso.split("-").reverse().join(".");

type Row = Record<string, unknown> & { id: string };

/**
 * New prices for many BOI Master rows at once (BOI Master → Update prices):
 * body { effectiveDate, items: [{ item, id, prices: { <field>: value } }] }.
 * item = vfd | drp-probe | drp-panel | mech-seal; a field left out keeps its
 * current value. The BOI tables get the new prices + date (what the Commercial
 * Summary suggests from now on) and the price history gets the new list; the
 * old prices stay in the history.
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
  if (rawItems.length > MAX_ITEMS) return error(`At most ${MAX_ITEMS} rows at a time.`, 400);

  // New prices per row, grouped by item.
  const byItem = new Map<BoiPriceItem, Map<string, Record<string, string>>>();
  for (const raw of rawItems) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const item = String(r.item ?? "");
    const id = String(r.id ?? "");
    if (!isBoiPriceItem(item) || !UUID_RE.test(id)) return error("A row has no valid BOI item / id.", 400);
    const def = BOI_PRICE_ITEMS[item];
    const given = (r.prices ?? {}) as Record<string, unknown>;
    const prices: Record<string, string> = {};
    for (const f of def.fields) {
      const v = given[f.key];
      if (v === null || v === undefined || String(v).trim() === "") continue;
      const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
      if (!Number.isFinite(n)) return error(`${def.title}: ${f.label} must be a number.`, 400);
      if (f.kind === "money" && n <= 0) return error(`${def.title}: ${f.label} must be above 0.`, 400);
      if (f.kind === "pct" && (n < 0 || n >= 100)) return error(`${def.title}: ${f.label} must be 0 or more and below 100.`, 400);
      if (f.kind === "extra" && n < 0) return error(`${def.title}: ${f.label} can't be below 0.`, 400);
      prices[f.key] = (Math.round(n * 100) / 100).toFixed(2);
    }
    if (Object.keys(prices).length === 0) continue;
    if (!byItem.has(item)) byItem.set(item, new Map());
    byItem.get(item)!.set(id, prices);
  }
  if (byItem.size === 0) return error("No new prices to save.", 400);

  // Check every row against what is stored now.
  const problems: string[] = [];
  const changes = new Map<BoiPriceItem, { id: string; prices: Record<string, string>; before: Row }[]>();
  for (const [item, rows] of byItem) {
    const def = BOI_PRICE_ITEMS[item];
    const t = BOI_PRICE_DB[item];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const current = (await db.select().from(t as any).where(inArray(t.id, [...rows.keys()]))) as Row[];
    const byId = new Map(current.map((r) => [r.id, r]));
    const missing = [...rows.keys()].filter((id) => !byId.has(id));
    if (missing.length) return error(`${missing.length} ${def.title} row(s) are no longer in the BOI Master — download the Excel again.`, 400);
    const list: { id: string; prices: Record<string, string>; before: Row }[] = [];
    for (const [id, prices] of rows) {
      const row = byId.get(id)!;
      const date = (row[def.dateField] as string | null) ?? null;
      if (date && effectiveDate < date) {
        problems.push(`${def.label(row)}: its current price list is dated ${dd(date)}, after ${dd(effectiveDate)}`);
        continue;
      }
      const same = date === effectiveDate && Object.entries(prices).every(([k, v]) => row[k] != null && Number(row[k]) === Number(v));
      if (!same) list.push({ id, prices, before: row });
    }
    if (list.length) changes.set(item, list);
  }
  if (problems.length) {
    return error(
      `Nothing saved — fix ${problems.length} row(s): ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; +${problems.length - 5} more` : ""}.`,
      400,
    );
  }
  const total = [...changes.values()].reduce((n, l) => n + l.length, 0);
  if (total === 0) return error("These prices are already the current ones — nothing to save.", 400);

  const user = historyUser(claims.sub);
  const saved = await db.transaction(async (tx) => {
    const out: { item: BoiPriceItem; rows: Row[] }[] = [];
    for (const [item, list] of changes) {
      const def = BOI_PRICE_ITEMS[item];
      const t = BOI_PRICE_DB[item];
      const rows: Row[] = [];
      // The BOI tables are small (at most a few dozen rows a list).
      for (const c of list) {
        const [u] = (await tx
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .update(t as any)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .set({ ...c.prices, [def.dateField]: effectiveDate, updatedAt: new Date() } as any)
          .where(eq(t.id, c.id))
          .returning()) as Row[];
        rows.push(u);
      }
      await recordBoiPrices(tx, item, rows, "price-update", user);
      out.push({ item, rows });
    }
    return out;
  });
  forgetBoiMasters();

  // "VFD 24 row(s) · avg +4.8%, RTD Probe 4 row(s) …" (the % of each item's main value)
  const parts = saved.map(({ item, rows }) => {
    const def = BOI_PRICE_ITEMS[item];
    const main = def.series[0].value;
    const befores = new Map(changes.get(item)!.map((c) => [c.id, c.before]));
    const pcts = rows
      .map((r) => {
        const a = main(r);
        const b = main(befores.get(r.id) ?? {});
        return a !== null && b !== null && b > 0 ? (a / b - 1) * 100 : NaN;
      })
      .filter(Number.isFinite);
    const avg = pcts.length ? pcts.reduce((x, y) => x + y, 0) / pcts.length : null;
    return `${def.title} ${rows.length} row(s)${avg === null ? "" : ` · ${def.series[0].label.toLowerCase()} avg ${avg >= 0 ? "+" : ""}${avg.toFixed(1)}%`}`;
  });
  await logAudit(req, {
    action: "master.update",
    entity: "boi_master",
    detail: `BOI Master · new price list ${dd(effectiveDate)}: ${parts.join(", ")}`,
  });

  return json({ updated: total });
}
