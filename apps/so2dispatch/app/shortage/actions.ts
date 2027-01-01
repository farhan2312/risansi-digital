"use server";

import ExcelJS from "exceljs";
import { query, withTransaction } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { canEditShortage, canSeeShortage } from "@/lib/shortage/access";
import { key, parseBom, parseStock, type Cell, type ParsedBom, type ParsedStock } from "@/lib/shortage/engine";
import { readSheets } from "@/lib/shortage/excel";
import { bomPage, bomParts, closestBoms, currentUploads, partPage, partUsesPage, searchParts } from "@/lib/shortage/data";

// Shortage planning (temporary module): every write goes to the module's own
// schema (shortage.*). SO2Dispatch's tables are never written.

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE = 30 * 1024 * 1024;
const CHUNK = 3 * 1024 * 1024;
/** Upload rows kept as history, and of them the newest whose lines are kept. */
const KEEP_HISTORY = 30;
const KEEP_LINES = 2;

async function editor() {
  const user = await getCurrentUser();
  if (!user || !canEditShortage(user.role)) return null;
  return user;
}

async function viewer() {
  const user = await getCurrentUser();
  if (!user || !canSeeShortage(user.role)) return null;
  return user;
}

// ── BOM and stock upload: start, send the file in chunks, then read it ───────

export async function startUploadAction(input: {
  kind: "bom" | "stock";
  fileName: string;
  size: number;
  chunks: number;
}): Promise<{ ok: true; id: string; chunkSize: number } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can upload the files.");
  const { kind, fileName, size, chunks } = input;
  if (kind !== "bom" && kind !== "stock") return fail("Unknown file.");
  const name = String(fileName ?? "").trim().slice(0, 200);
  if (!/\.(xlsx|xlsm)$/i.test(name)) return fail("Choose the Excel file (.xlsx) from ERP.");
  if (!Number.isInteger(size) || size <= 0) return fail("The file is empty.");
  if (size > MAX_FILE) return fail("The file is over 30 MB.");
  if (chunks !== Math.ceil(size / CHUNK)) return fail("The file was split wrongly. Try again.");
  // Uploads that never finished, from before today.
  await query(`DELETE FROM shortage.uploads WHERE status = 'receiving' AND started_at < now() - interval '1 day'`);
  const { rows } = await query<{ id: string }>(
    `INSERT INTO shortage.uploads (kind, file_name, file_size, chunk_count, uploaded_by, uploaded_by_name)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text`,
    [kind, name, size, chunks, user.id, user.full_name]
  );
  return { ok: true, id: rows[0].id, chunkSize: CHUNK };
}

export async function uploadChunkAction(id: string, n: number, form: FormData): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can upload the files.");
  if (!UUID.test(String(id)) || !Number.isInteger(n) || n < 0) return fail("Unknown upload.");
  const part = form.get("chunk");
  if (!(part instanceof Blob) || part.size === 0 || part.size > CHUNK) return fail("A piece of the file did not arrive. Try again.");
  const bytes = Buffer.from(await part.arrayBuffer());
  const { rowCount } = await query(
    `INSERT INTO shortage.upload_chunks (upload_id, n, data)
     SELECT u.id, $2, $3 FROM shortage.uploads u
      WHERE u.id = $1 AND u.status = 'receiving' AND $2 < u.chunk_count AND u.uploaded_by = $4
     ON CONFLICT (upload_id, n) DO UPDATE SET data = EXCLUDED.data`,
    [id, n, bytes, user.id]
  );
  return rowCount ? { ok: true } : fail("This upload is no longer open. Choose the file again.");
}

export async function cancelUploadAction(id: string): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Not allowed.");
  if (!UUID.test(String(id))) return fail("Unknown upload.");
  await query(`DELETE FROM shortage.uploads WHERE id = $1 AND status = 'receiving'`, [id]);
  return { ok: true };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const sane = (y: number, m: number, d: number) =>
  y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null;

/** The date a cell holds: an Excel date, its day number, or text such as 07/12/2026 or 07-Dec-2026. */
function cellDate(v: Cell): string | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : sane(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 864e5));
    return sane(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return sane(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/.exec(s);
  if (m) return sane(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s\-/]?([A-Za-z]{3})[a-z]*[\s\-/]?(\d{2,4})/.exec(s);
  if (m && MONTHS.includes(m[2].toLowerCase())) return sane(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}

/** The date in the file's name (BOM_20_Nov_26.xlsx), else the day it was uploaded (India). */
function fileDate(name: string): string {
  const m = /(\d{1,2})[_\- ]?([A-Za-z]{3})[a-z]*[_\- ]?(\d{2,4})/.exec(name);
  const i = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  const got = m && i >= 0 ? sane(m[3].length === 2 ? 2000 + +m[3] : +m[3], i + 1, +m[1]) : null;
  return got ?? new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

type FinishOk = {
  ok: true;
  kind: "bom" | "stock";
  id: string;
  fileName: string;
  /** BOM: models that now use their own BOM in place of the selected one. */
  own: number;
  /** BOM: selected BOMs not in the new master. */
  gone: number;
};
type FinishWarn = { ok: false; warn: string; id: string };

/**
 * Reads the uploaded file and, if it is the right file, makes it the one in
 * use. A file much smaller than the one in use waits for `force`.
 */
export async function finishUploadAction(id: string, force = false): Promise<FinishOk | FinishWarn | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can upload the files.");
  if (!UUID.test(String(id))) return fail("Unknown upload.");
  const up = await query<{ kind: "bom" | "stock"; file_name: string; file_size: number; chunk_count: number }>(
    `SELECT kind, file_name, file_size, chunk_count FROM shortage.uploads WHERE id = $1 AND status = 'receiving'`,
    [id]
  );
  const u = up.rows[0];
  if (!u) return fail("This upload is no longer open. Choose the file again.");
  const chunks = await query<{ n: number; data: Buffer }>(`SELECT n, data FROM shortage.upload_chunks WHERE upload_id = $1 ORDER BY n`, [id]);
  const bytes = Buffer.concat(chunks.rows.map((c) => c.data));
  if (chunks.rows.length !== u.chunk_count || bytes.length !== u.file_size) return fail("Part of the file did not arrive. Choose it again.");

  const drop = async (error: string) => {
    await query(`DELETE FROM shortage.uploads WHERE id = $1`, [id]);
    return fail(error);
  };
  let bom: ParsedBom | null = null;
  let stock: ParsedStock | null = null;
  try {
    if (u.kind === "bom") bom = await readSheets(bytes, (rows) => parseBom(rows));
    else stock = await readSheets(bytes, (rows) => parseStock(rows));
  } catch {
    return drop(`${u.file_name} could not be opened as an Excel file. Nothing was changed.`);
  }
  const size = bom ? Object.keys(bom.boms).length : stock ? Object.keys(stock.items).length : 0;
  if (!size) {
    return drop(
      u.kind === "bom"
        ? "This does not look like the BOM master. It needs the columns PRODUCT_CODE, PART CODE, DESCRIPTION and NO_OFF. Nothing was changed."
        : "This does not look like the stock file. It needs the columns Item Code, Item Description, Process, UOM and Current Stock. Nothing was changed."
    );
  }

  const current = (await currentUploads())[u.kind];
  const now = Number(current?.facts?.[u.kind === "bom" ? "models" : "items"] ?? 0);
  if (!force && now && size < now * 0.8) {
    return {
      ok: false,
      id,
      warn: `This file has only ${size.toLocaleString("en-IN")} ${u.kind === "bom" ? "models" : "item codes"}. The current one has ${now.toLocaleString("en-IN")}. It may be incomplete.`,
    };
  }

  const asOn = (stock && cellDate(stock.asOn)) || fileDate(u.file_name);
  const facts = bom
    ? { models: size, lines: bom.lines, parts: Object.keys(bom.parts).length, bad: bom.bad.length, badRows: bom.bad.slice(0, 20), twins: bom.twins.slice(0, 20) }
    : { items: size, rows: stock!.rows, repeats: stock!.repeats, bad: stock!.bad.length, badRows: stock!.bad.slice(0, 20) };

  let own = 0;
  let gone = 0;
  await withTransaction(async (c) => {
    await c.query(`SET LOCAL lock_timeout = '10s'`);
    if (bom) {
      const rows = Object.entries(bom.boms).flatMap(([pk, b]) =>
        Object.entries(b.lines).map(([k, q]) => ({ product_key: pk, product_code: b.code, part_key: k, part_code: bom!.parts[k][0], part_desc: bom!.parts[k][1], qty: q }))
      );
      for (let i = 0; i < rows.length; i += 15000) {
        await c.query(
          `INSERT INTO shortage.bom_lines (upload_id, product_key, product_code, part_key, part_code, part_desc, qty)
           SELECT $1, x.product_key, x.product_code, x.part_key, x.part_code, x.part_desc, x.qty
             FROM jsonb_to_recordset($2::jsonb) AS x(product_key text, product_code text, part_key text, part_code text, part_desc text, qty numeric)`,
          [id, JSON.stringify(rows.slice(i, i + 15000))]
        );
      }
      // A model whose own BOM has come stops using the one selected, or the edited copy, for it.
      const links = await c.query<{ model_key: string; bom_code: string }>(`SELECT model_key, bom_code FROM shortage.bom_links`);
      const mine = links.rows.filter((l) => bom!.boms[l.model_key]).map((l) => l.model_key);
      const eds = await c.query<{ model_key: string }>(`SELECT model_key FROM shortage.edited_boms`);
      const mineEd = eds.rows.filter((l) => bom!.boms[l.model_key]).map((l) => l.model_key);
      if (mineEd.length) await c.query(`DELETE FROM shortage.edited_boms WHERE model_key = ANY($1::text[])`, [mineEd]);
      own = mine.length + mineEd.length;
      gone = links.rows.filter((l) => !bom!.boms[l.model_key] && !bom!.boms[key(l.bom_code)]).length;
      if (mine.length) await c.query(`DELETE FROM shortage.bom_links WHERE model_key = ANY($1::text[])`, [mine]);
    } else {
      const rows = Object.entries(stock!.items).map(([k, s]) => ({ item_key: k, item_code: s.code, item_desc: s.desc, uom: s.uom, in_store: s.fin, wip: s.wip }));
      for (let i = 0; i < rows.length; i += 15000) {
        await c.query(
          `INSERT INTO shortage.stock_items (upload_id, item_key, item_code, item_desc, uom, in_store, wip)
           SELECT $1, x.item_key, x.item_code, x.item_desc, x.uom, x.in_store, COALESCE(x.wip, '{}'::jsonb)
             FROM jsonb_to_recordset($2::jsonb) AS x(item_key text, item_code text, item_desc text, uom text, in_store numeric, wip jsonb)`,
          [id, JSON.stringify(rows.slice(i, i + 15000))]
        );
      }
    }
    await c.query(
      `UPDATE shortage.uploads SET status = 'ready', ready_at = now(), as_on = $2, facts = $3 WHERE id = $1`,
      [id, asOn, JSON.stringify(facts)]
    );
    await c.query(`DELETE FROM shortage.upload_chunks WHERE upload_id = $1`, [id]);
    // Older files: their lines go after the newest few, their history row after more.
    const old = `SELECT id FROM shortage.uploads WHERE kind = $1 AND status = 'ready' ORDER BY ready_at DESC OFFSET $2`;
    await c.query(`DELETE FROM shortage.${u.kind === "bom" ? "bom_lines" : "stock_items"} WHERE upload_id IN (${old})`, [u.kind, KEEP_LINES]);
    await c.query(`DELETE FROM shortage.uploads WHERE id IN (${old})`, [u.kind, KEEP_HISTORY]);
  });
  return { ok: true, kind: u.kind, id, fileName: u.file_name, own, gone };
}

// ── Allocations: a quantity the planner fixed for an EC ─────────────

type AllocMap = Record<string, number>;

function cleanMap(map: unknown): AllocMap | null {
  if (map == null) return {};
  if (typeof map !== "object") return null;
  const out: AllocMap = {};
  for (const [ec, q] of Object.entries(map as Record<string, unknown>)) {
    const v = Number(q);
    if (!UUID.test(ec) || !Number.isFinite(v) || v < 0 || v > 1e9) return null;
    out[ec] = Math.round(v * 1000) / 1000;
  }
  return out;
}

const okItemKey = (k: unknown): k is string => typeof k === "string" && k.length > 0 && k.length <= 200;

async function writeAllocations(c: { query: (t: string, p?: unknown[]) => Promise<unknown> }, itemKey: string, map: AllocMap, by: string) {
  const ecs = Object.keys(map);
  if (!ecs.length) return;
  await c.query(
    `INSERT INTO shortage.allocations (item_key, ec_id, qty, set_by_name)
     SELECT $1, x.ec::uuid, x.q, $4 FROM unnest($2::text[], $3::numeric[]) AS x(ec, q)`,
    [itemKey, ecs, ecs.map((e) => map[e]), by]
  );
}

/** An item's fixed quantities, all of them at once (none: back to FIFO). */
export async function setItemAllocationsAction(itemKey: string, map: AllocMap | null): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can change allocations.");
  const clean = cleanMap(map);
  if (!okItemKey(itemKey) || !clean) return fail("That allocation could not be read.");
  await withTransaction(async (c) => {
    await c.query(`DELETE FROM shortage.allocations WHERE item_key = $1`, [itemKey]);
    await writeAllocations(c, itemKey, clean, user.full_name);
  });
  return { ok: true };
}

/** Every item's fixed quantities: {} puts everything back to FIFO; the old ones undo it. */
export async function replaceAllAllocationsAction(all: Record<string, AllocMap>): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can change allocations.");
  if (!all || typeof all !== "object") return fail("Those allocations could not be read.");
  const entries: [string, AllocMap][] = [];
  let n = 0;
  for (const [k, m] of Object.entries(all)) {
    const clean = cleanMap(m);
    if (!okItemKey(k) || !clean) return fail("Those allocations could not be read.");
    n += Object.keys(clean).length;
    entries.push([k, clean]);
  }
  if (n > 50000) return fail("Too many allocations at once.");
  await withTransaction(async (c) => {
    await c.query(`DELETE FROM shortage.allocations`);
    for (const [k, m] of entries) await writeAllocations(c, k, m, user.full_name);
  });
  return { ok: true };
}

// ── A BOM selected for a model that has none ───────────────────────

export async function bomPartsAction(code: string) {
  if (!(await viewer())) return null;
  if (typeof code !== "string" || !code.trim() || code.length > 200) return null;
  return bomParts(code);
}

export async function setBomLinkAction(model: string, bomCode: string): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can select a BOM.");
  const m = String(model ?? "").trim(), mk = key(m);
  if (!mk || mk.length > 200 || typeof bomCode !== "string" || bomCode.length > 200) return fail("Unknown model.");
  const current = await currentUploads();
  if (!current.bom) return fail("Upload the BOM master first.");
  const { rows } = await query<{ product_key: string; product_code: string }>(
    `SELECT DISTINCT product_key, product_code FROM shortage.bom_lines WHERE upload_id = $1 AND product_key = ANY($2::text[])`,
    [current.bom.id, [mk, key(bomCode)]]
  );
  if (rows.some((r) => r.product_key === mk)) return fail(`${m} has its own BOM now. Nothing to select.`);
  const chosen = rows.find((r) => r.product_key === key(bomCode));
  if (!chosen) return fail(`${bomCode} is not in the BOM master.`);
  await withTransaction(async (c) => {
    await c.query(`SET LOCAL lock_timeout = '5s'`);
    await c.query(`DELETE FROM shortage.edited_boms WHERE model_key = $1`, [mk]);
    await c.query(
      `INSERT INTO shortage.bom_links (model_key, model, bom_code, set_by_name) VALUES ($1, $2, $3, $4)
       ON CONFLICT (model_key) DO UPDATE SET model = EXCLUDED.model, bom_code = EXCLUDED.bom_code, set_by_name = EXCLUDED.set_by_name, set_at = now()`,
      [mk, m, chosen.product_code, user.full_name]
    );
  });
  return { ok: true };
}

export async function removeBomLinkAction(modelKey: string): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can change this.");
  if (typeof modelKey !== "string" || !modelKey || modelKey.length > 200) return fail("Unknown model.");
  await query(`DELETE FROM shortage.bom_links WHERE model_key = $1`, [modelKey]);
  await query(`DELETE FROM shortage.edited_boms WHERE model_key = $1`, [modelKey]);
  return { ok: true };
}

// ── BOM master and Part master ─────────────────────────────────────

const okPage = (p: unknown) => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= 100000;
const okQ = (q: unknown) => typeof q === "string" && q.length <= 80;
/** Keys to keep to (the BOMs or parts of the open ECs), or null for all. */
const okOnly = (o: unknown) => o === null || (Array.isArray(o) && o.length <= 20000 && o.every((k) => typeof k === "string" && k.length <= 200));

export async function bomPageAction(input: { q: string; only: string[] | null; page: number }) {
  if (!(await viewer())) return null;
  const { q, only, page } = input ?? {};
  if (!okQ(q) || !okOnly(only) || !okPage(page)) return null;
  return bomPage(q, only, page);
}

export async function closestBomsAction(model: string) {
  if (!(await viewer())) return null;
  if (typeof model !== "string" || model.length > 200) return null;
  return closestBoms(model);
}

/** A page of Part master; all: every row at once, for its Excel. */
export async function partPageAction(input: { q: string; only: string[] | null; page: number; all?: boolean }) {
  if (!(await viewer())) return null;
  const { q, only, page, all } = input ?? {};
  if (!okQ(q) || !okOnly(only) || !okPage(page)) return null;
  return partPage(q, only, page, all === true);
}

export async function partUsesAction(code: string, page: number) {
  if (!(await viewer())) return null;
  if (typeof code !== "string" || !code.trim() || code.length > 200 || !okPage(page)) return null;
  return partUsesPage(code, page);
}

// ── A copy of an existing BOM, changed for a model that has none ────

export async function searchPartsAction(q: string) {
  if (!(await viewer())) return null;
  if (typeof q !== "string" || !q.trim() || q.length > 80) return [];
  return searchParts(q);
}

export async function saveEditedBomAction(model: string, fromCode: string, lines: { code: string; qty: number }[]): Promise<{ ok: true } | Fail> {
  const user = await editor();
  if (!user) return fail("Only Planning or Admin can change a BOM.");
  const m = String(model ?? "").trim(), mk = key(m);
  if (!mk || mk.length > 200 || typeof fromCode !== "string" || !fromCode.trim() || fromCode.length > 200) return fail("Unknown model.");
  if (!Array.isArray(lines) || !lines.length) return fail("The BOM needs at least one part.");
  if (lines.length > 1000) return fail("Too many parts.");
  const want = new Map<string, number>();
  for (const l of lines) {
    const k = key(l?.code), q = Number(l?.qty);
    if (!k || k.length > 200 || !Number.isFinite(q) || q <= 0 || q > 1e6) return fail(`Check the quantity of ${String(l?.code ?? "a part")}: a number above 0.`);
    want.set(k, Math.round(((want.get(k) ?? 0) + q) * 1000) / 1000);
  }
  const current = await currentUploads();
  if (!current.bom) return fail("Upload the BOM master first.");
  const own = await query(`SELECT 1 FROM shortage.bom_lines WHERE upload_id = $1 AND product_key = $2 LIMIT 1`, [current.bom.id, mk]);
  if (own.rows.length) return fail(`${m} has its own BOM now. Nothing to change.`);
  const keys = [...want.keys()];
  const known = await query<{ k: string; code: string; descr: string }>(
    `SELECT DISTINCT ON (k) k, code, descr FROM (
       SELECT part_key AS k, part_code AS code, part_desc AS descr FROM shortage.bom_lines WHERE upload_id = $1 AND part_key = ANY($3::text[])
       UNION ALL
       SELECT item_key, item_code, item_desc FROM shortage.stock_items WHERE upload_id = $2 AND item_key = ANY($3::text[])
     ) a ORDER BY k`,
    [current.bom.id, current.stock?.id ?? null, keys]
  );
  const byKey = new Map(known.rows.map((r) => [r.k, r]));
  const unknown = keys.filter((k) => !byKey.has(k));
  if (unknown.length) return fail(`Not in the BOM master or stock file: ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ""}.`);
  await withTransaction(async (c) => {
    await c.query(`SET LOCAL lock_timeout = '5s'`);
    await c.query(`DELETE FROM shortage.bom_links WHERE model_key = $1`, [mk]);
    await c.query(`DELETE FROM shortage.edited_boms WHERE model_key = $1`, [mk]);
    await c.query(`INSERT INTO shortage.edited_boms (model_key, model, from_code, set_by_name) VALUES ($1, $2, $3, $4)`, [mk, m, fromCode.trim(), user.full_name]);
    await c.query(
      `INSERT INTO shortage.edited_bom_lines (model_key, part_key, part_code, part_desc, qty)
       SELECT $1, x.k, x.code, x.descr, x.q FROM unnest($2::text[], $3::text[], $4::text[], $5::numeric[]) AS x(k, code, descr, q)`,
      [mk, keys, keys.map((k) => byKey.get(k)!.code), keys.map((k) => byKey.get(k)!.descr ?? ""), keys.map((k) => want.get(k)!)]
    );
  });
  return { ok: true };
}

// ── Excel download of what is on screen ────────────────────────────

export async function shortageXlsxAction(input: {
  name: string;
  heads: string[];
  rows: (string | number | null)[][];
  widths: number[];
}): Promise<{ ok: true; fileName: string; base64: string } | Fail> {
  if (!(await viewer())) return fail("Not allowed.");
  const { name, heads, rows, widths } = input;
  if (!/^[A-Za-z_]{1,40}$/.test(String(name)) || !Array.isArray(heads) || !Array.isArray(rows) || rows.length > 100000) return fail("Nothing to download.");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Risansi shortage planning";
  const ws = wb.addWorksheet("List");
  ws.addRow(heads.map(String));
  for (const r of rows) ws.addRow(r.map((v) => (typeof v === "number" || v == null ? v : String(v))));
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c, i) => (c.width = Number(widths[i]) || 14));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: heads.length } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const day = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return { ok: true, fileName: `${name}_${day}.xlsx`, base64: buf.toString("base64") };
}
