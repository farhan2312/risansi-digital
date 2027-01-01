import "server-only";
import { query } from "@/lib/db";
import { key, type Bom, type EditedBom, type Order, type StockItem } from "@/lib/shortage/engine";
import { loadOpenOrders } from "@/lib/shortage/orders";

// Shortage planning (temporary module): what the page needs, from the
// module's own schema (shortage.*) and the open SOs (lib/shortage/orders).
// Only the BOMs and stock of the models and items the open ECs use go to the
// browser; the rest of the BOM master is fetched when the planner asks.

export type Upload = {
  id: string;
  kind: "bom" | "stock";
  file_name: string;
  as_on: string | null;
  facts: Record<string, unknown>;
  uploaded_by_name: string | null;
  ready_at: string;
};

export type ShortageData = {
  orders: Order[];
  boms: Record<string, Bom>;
  parts: Record<string, [string, string]>;
  stock: Record<string, StockItem>;
  alloc: Record<string, Record<string, number>>;
  link: Record<string, string>;
  /** Copies of an existing BOM the planner changed, by model key. */
  edited: Record<string, EditedBom>;
  /** Every BOM in the master: its code and how many parts. */
  bomIndex: [string, number][];
  current: { bom: Upload | null; stock: Upload | null };
  history: Upload[];
  loadedAt: string;
};

const UPLOAD_COLS = `id::text, kind, file_name, to_char(as_on, 'YYYY-MM-DD') AS as_on, facts, uploaded_by_name, ready_at::text`;

export async function currentUploads(): Promise<{ bom: Upload | null; stock: Upload | null }> {
  const { rows } = await query<Upload>(
    `SELECT DISTINCT ON (kind) ${UPLOAD_COLS} FROM shortage.uploads WHERE status = 'ready' ORDER BY kind, ready_at DESC`
  );
  return { bom: rows.find((r) => r.kind === "bom") ?? null, stock: rows.find((r) => r.kind === "stock") ?? null };
}

export async function loadShortageData(): Promise<ShortageData> {
  const [orders, current, links, allocs, history, editedRows] = await Promise.all([
    loadOpenOrders(),
    currentUploads(),
    query<{ model_key: string; bom_code: string }>(`SELECT model_key, bom_code FROM shortage.bom_links`),
    query<{ item_key: string; ec_id: string; qty: string }>(`SELECT item_key, ec_id::text, qty::text FROM shortage.allocations`),
    query<Upload>(`SELECT ${UPLOAD_COLS} FROM shortage.uploads WHERE status = 'ready' ORDER BY ready_at DESC LIMIT 12`),
    query<{ model_key: string; from_code: string; part_key: string; part_code: string; part_desc: string; qty: string }>(
      `SELECT b.model_key, b.from_code, l.part_key, l.part_code, l.part_desc, l.qty::text
         FROM shortage.edited_boms b JOIN shortage.edited_bom_lines l USING (model_key)`
    ),
  ]);
  const link: Record<string, string> = {};
  for (const l of links.rows) link[l.model_key] = l.bom_code;
  const alloc: Record<string, Record<string, number>> = {};
  for (const a of allocs.rows) (alloc[a.item_key] ||= {})[a.ec_id] = Number(a.qty);

  // The BOMs the open pump ECs use: their own, or the one selected for them.
  const models = new Set<string>();
  const itemKeys = new Set<string>();
  for (const o of orders) {
    for (const e of o.ecs) {
      if (e.item_type === "Spare") for (const p of e.part_items) itemKeys.add(key(p.item_code));
      else if (e.internal_model) {
        const mk = key(e.internal_model);
        models.add(mk);
        if (link[mk]) models.add(key(link[mk]));
      }
    }
  }
  const boms: Record<string, Bom> = {};
  const parts: Record<string, [string, string]> = {};
  const edited: Record<string, EditedBom> = {};
  for (const r of editedRows.rows) {
    (edited[r.model_key] ||= { from: r.from_code, lines: {} }).lines[r.part_key] = Number(r.qty);
    parts[r.part_key] ||= [r.part_code, r.part_desc];
    itemKeys.add(r.part_key);
  }
  let bomIndex: [string, number][] = [];
  if (current.bom) {
    const [lines, index] = await Promise.all([
      query<{ product_key: string; product_code: string; part_key: string; part_code: string; part_desc: string; qty: string }>(
        `SELECT product_key, product_code, part_key, part_code, part_desc, qty::text
           FROM shortage.bom_lines WHERE upload_id = $1 AND product_key = ANY($2::text[])`,
        [current.bom.id, [...models]]
      ),
      query<{ product_code: string; n: number }>(
        `SELECT min(product_code) AS product_code, count(*)::int AS n
           FROM shortage.bom_lines WHERE upload_id = $1 GROUP BY product_key ORDER BY 1`,
        [current.bom.id]
      ),
    ]);
    for (const l of lines.rows) {
      const b = (boms[l.product_key] ||= { code: l.product_code, lines: {} });
      b.lines[l.part_key] = Number(l.qty);
      parts[l.part_key] ||= [l.part_code, l.part_desc];
      itemKeys.add(l.part_key);
    }
    bomIndex = index.rows.map((r) => [r.product_code, r.n]);
  }
  const stock: Record<string, StockItem> = {};
  if (current.stock && itemKeys.size) {
    const { rows } = await query<{ item_key: string; item_code: string; item_desc: string; uom: string; in_store: string; wip: Record<string, number> }>(
      `SELECT item_key, item_code, item_desc, uom, in_store::text, wip
         FROM shortage.stock_items WHERE upload_id = $1 AND item_key = ANY($2::text[])`,
      [current.stock.id, [...itemKeys]]
    );
    for (const s of rows) stock[s.item_key] = { code: s.item_code, desc: s.item_desc, uom: s.uom, fin: Number(s.in_store), wip: s.wip ?? {} };
  }
  return { orders, boms, parts, stock, alloc, link, edited, bomIndex, current, history: history.rows, loadedAt: new Date().toISOString() };
}

/** A BOM of the current master, part by part, with what is in store: for choosing it for a model. */
export async function bomParts(code: string): Promise<{ code: string; lines: [string, string, number, number][] } | null> {
  const current = await currentUploads();
  if (!current.bom) return null;
  const { rows } = await query<{ product_code: string; part_code: string; part_desc: string; qty: string; in_store: string | null }>(
    `SELECT b.product_code, b.part_code, b.part_desc, b.qty::text, s.in_store::text
       FROM shortage.bom_lines b
       LEFT JOIN shortage.stock_items s ON s.upload_id = $3 AND s.item_key = b.part_key
      WHERE b.upload_id = $1 AND b.product_key = $2
      ORDER BY b.part_code`,
    [current.bom.id, key(code), current.stock?.id ?? null]
  );
  if (!rows.length) return null;
  return { code: rows[0].product_code, lines: rows.map((r) => [r.part_code, r.part_desc, Number(r.qty), Number(r.in_store ?? 0)]) };
}

/** Part codes of the current BOM master and stock file that match: for changing a copied BOM. */
export async function searchParts(q: string): Promise<[string, string, string, number][]> {
  const current = await currentUploads();
  const esc = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);
  const k = esc(key(q)), d = esc(q.trim().replace(/\s+/g, " "));
  if (!k || (!current.bom && !current.stock)) return [];
  const { rows } = await query<{ k: string; code: string; descr: string; in_store: string | null }>(
    `SELECT x.k, x.code, x.descr, s.in_store::text
       FROM (SELECT DISTINCT ON (k) k, code, descr FROM (
               SELECT part_key AS k, part_code AS code, part_desc AS descr FROM shortage.bom_lines
                WHERE upload_id = $1 AND (part_key LIKE $3 OR part_desc ILIKE $5)
               UNION ALL
               SELECT item_key, item_code, item_desc FROM shortage.stock_items
                WHERE upload_id = $2 AND (item_key LIKE $3 OR item_desc ILIKE $5)
             ) a ORDER BY k) x
       LEFT JOIN shortage.stock_items s ON s.upload_id = $2 AND s.item_key = x.k
      ORDER BY (x.k LIKE $4) DESC, x.k
      LIMIT 30`,
    [current.bom?.id ?? null, current.stock?.id ?? null, `%${k}%`, `${k}%`, `%${d}%`]
  );
  return rows.map((r) => [r.k, r.code, r.descr, Number(r.in_store ?? 0)]);
}

/** Every part of the current BOM master: key, code, description, how many BOMs have it, in store (null: no stock file). */
export async function partIndex(): Promise<[string, string, string, number, number | null][]> {
  const current = await currentUploads();
  if (!current.bom) return [];
  const { rows } = await query<{ k: string; code: string; descr: string; boms: number; in_store: string | null }>(
    `SELECT p.k, p.code, p.descr, p.boms, s.in_store::text
       FROM (SELECT part_key AS k, min(part_code) AS code, min(part_desc) AS descr, count(DISTINCT product_key)::int AS boms
               FROM shortage.bom_lines WHERE upload_id = $1 GROUP BY part_key) p
       LEFT JOIN shortage.stock_items s ON s.upload_id = $2 AND s.item_key = p.k
      ORDER BY p.code`,
    [current.bom.id, current.stock?.id ?? null]
  );
  return rows.map((r) => [r.k, r.code, r.descr, r.boms, current.stock ? Number(r.in_store ?? 0) : null]);
}

/** The BOMs of the current master that have a part, and how many of it per pump. */
export async function partUses(code: string): Promise<[string, number][]> {
  const current = await currentUploads();
  if (!current.bom) return [];
  const { rows } = await query<{ product_code: string; qty: string }>(
    `SELECT product_code, qty::text FROM shortage.bom_lines WHERE upload_id = $1 AND part_key = $2 ORDER BY product_code`,
    [current.bom.id, key(code)]
  );
  return rows.map((r) => [r.product_code, Number(r.qty)]);
}
