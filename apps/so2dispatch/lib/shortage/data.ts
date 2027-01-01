import "server-only";
import { query } from "@/lib/db";
import { SEARCH_MIN, SHORTAGE_PAGE, key, loose, type Bom, type EditedBom, type Order, type StockItem, closest } from "@/lib/shortage/engine";
import { loadOpenOrders } from "@/lib/shortage/orders";

// Shortage planning (temporary module): what the page needs, from the
// module's own schema (shortage.*) and the open SOs (lib/shortage/orders).
// Only the BOMs and stock of the models and items the open ECs use go to the
// browser; the rest of the BOM master is read a page at a time when the
// planner asks (BOM master, Part master, selecting a BOM).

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
  if (current.bom) {
    const lines = await query<{ product_key: string; product_code: string; part_key: string; part_code: string; part_desc: string; qty: string }>(
      `SELECT product_key, product_code, part_key, part_code, part_desc, qty::text
         FROM shortage.bom_lines WHERE upload_id = $1 AND product_key = ANY($2::text[])`,
      [current.bom.id, [...models]]
    );
    for (const l of lines.rows) {
      const b = (boms[l.product_key] ||= { code: l.product_code, lines: {} });
      b.lines[l.part_key] = Number(l.qty);
      parts[l.part_key] ||= [l.part_code, l.part_desc];
      itemKeys.add(l.part_key);
    }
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
  return { orders, boms, parts, stock, alloc, link, edited, current, history: history.rows, loadedAt: new Date().toISOString() };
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
  if (q.trim().length < SEARCH_MIN || !k || (!current.bom && !current.stock)) return [];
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

/** A page of rows, and how many rows there are in all. */
export type Paged<T> = { rows: T[]; total: number };
/** Part master row: key, code, description, BOMs it is in, in store (null: no stock file). */
export type PartRow = [string, string, string, number, number | null];

const esc = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);
const offset = (page: number) => (Math.max(1, Math.floor(page) || 1) - 1) * SHORTAGE_PAGE;
/** The search as sent: 2 letters or more, else none. */
const wanted = (q: string) => (q.trim().length >= SEARCH_MIN ? q.trim() : "");

/**
 * A page of the BOMs of the current master, by code: those whose code has
 * the search in it (spaces and signs ignored), and only those given (by key)
 * when only is set.
 */
export async function bomPage(q: string, only: string[] | null, page: number): Promise<Paged<[string, number]>> {
  const current = await currentUploads();
  if (!current.bom) return { rows: [], total: 0 };
  const lq = loose(wanted(q));
  const { rows } = await query<{ total: number; rows: [string, number][] | null }>(
    `WITH b AS (
       SELECT min(product_code) AS code, count(*)::int AS n
         FROM shortage.bom_lines
        WHERE upload_id = $1
          AND ($2 = '' OR regexp_replace(product_key, '[^A-Z0-9]', '', 'g') LIKE '%' || $2 || '%')
          AND ($3::text[] IS NULL OR product_key = ANY($3::text[]))
        GROUP BY product_key)
     SELECT (SELECT count(*) FROM b)::int AS total,
            (SELECT json_agg(json_build_array(code, n) ORDER BY code) FROM (SELECT code, n FROM b ORDER BY code LIMIT $4 OFFSET $5) x) AS rows`,
    [current.bom.id, lq, only, SHORTAGE_PAGE, offset(page)]
  );
  return { rows: rows[0]?.rows ?? [], total: rows[0]?.total ?? 0 };
}

/** The BOM codes closest to a model that has none, with their parts: for selecting one. */
export async function closestBoms(model: string): Promise<[string, number][]> {
  const current = await currentUploads();
  if (!current.bom) return [];
  const { rows } = await query<{ code: string; n: number }>(
    `SELECT min(product_code) AS code, count(*)::int AS n FROM shortage.bom_lines WHERE upload_id = $1 GROUP BY product_key`,
    [current.bom.id]
  );
  const n = new Map(rows.map((r) => [r.code, r.n]));
  return closest(model, rows.map((r) => r.code), 10).map((c) => [c, n.get(c) ?? 0]);
}

/**
 * A page of the parts of the current BOM master, by code: those whose code
 * or description has the search in it, and only those given (by key) when
 * only is set; with how many BOMs have each, and what is in store.
 */
export async function partPage(q: string, only: string[] | null, page: number, all = false): Promise<Paged<PartRow>> {
  const current = await currentUploads();
  if (!current.bom) return { rows: [], total: 0 };
  const w = wanted(q), lq = loose(w), d = w ? `%${esc(w.replace(/\s+/g, " "))}%` : "";
  const { rows } = await query<{ total: number; rows: [string, string, string, number, string | null][] | null }>(
    `WITH p AS (
       SELECT part_key AS k, min(part_code) AS code, min(part_desc) AS descr, count(DISTINCT product_key)::int AS boms
         FROM shortage.bom_lines
        WHERE upload_id = $1
          AND ($3 = '' OR ($2 <> '' AND regexp_replace(part_key, '[^A-Z0-9]', '', 'g') LIKE '%' || $2 || '%') OR part_desc ILIKE $3)
          AND ($4::text[] IS NULL OR part_key = ANY($4::text[]))
        GROUP BY part_key)
     SELECT (SELECT count(*) FROM p)::int AS total,
            (SELECT json_agg(json_build_array(x.k, x.code, x.descr, x.boms, s.in_store) ORDER BY x.code)
               FROM (SELECT * FROM p ORDER BY code LIMIT $6 OFFSET $7) x
               LEFT JOIN shortage.stock_items s ON s.upload_id = $5 AND s.item_key = x.k) AS rows`,
    [current.bom.id, lq, d, only, current.stock?.id ?? null, all ? 100000 : SHORTAGE_PAGE, all ? 0 : offset(page)]
  );
  const list = rows[0]?.rows ?? [];
  return {
    rows: list.map(([k, code, descr, boms, fin]) => [k, code, descr, boms, current.stock ? Number(fin ?? 0) : null]),
    total: rows[0]?.total ?? 0,
  };
}

/** A page of the BOMs of the current master that have a part, and how many of it per pump. */
export async function partUsesPage(code: string, page: number): Promise<Paged<[string, number]>> {
  const current = await currentUploads();
  if (!current.bom) return { rows: [], total: 0 };
  const { rows } = await query<{ total: number; rows: [string, number][] | null }>(
    `WITH u AS (SELECT product_code, qty FROM shortage.bom_lines WHERE upload_id = $1 AND part_key = $2)
     SELECT (SELECT count(*) FROM u)::int AS total,
            (SELECT json_agg(json_build_array(product_code, qty) ORDER BY product_code)
               FROM (SELECT * FROM u ORDER BY product_code LIMIT $3 OFFSET $4) x) AS rows`,
    [current.bom.id, key(code), SHORTAGE_PAGE, offset(page)]
  );
  return { rows: (rows[0]?.rows ?? []).map(([c, q]) => [c, Number(q)]), total: rows[0]?.total ?? 0 };
}
