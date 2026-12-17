import "server-only";

import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { EC_TABLES, readSnapshot, SO_TABLES, type VersionSnapshot } from "@/lib/order-versions";
import { reopenSettledRequests } from "@/lib/amendments";
import { amendmentLabel } from "@/lib/amendments-shared";

// Deleting an SO's current version: the SO goes back to the version before it,
// exactly as that version was saved — the SO, its ECs and every department's
// rows. The version deleted is kept in order_version_deletions as it stood.

type Row = Record<string, unknown>;

/** Parents before children: rows are put back in this order, and removed in the reverse. */
const RESTORE_ORDER = [
  "order_items",
  "order_payment_terms",
  "order_billing",
  "order_billing_docs",
  "order_accounts",
  "order_dispatch",
  "order_alignment_lots",
  "order_lot_base_plate_history",
  "order_ready_lots",
  "order_packing_slips",
  "order_invoices",
  "order_invoice_slips",
  "order_picture_links",
  "order_wooden_boxes",
  "order_target_revisions",
  "order_assembly_plans",
  "order_dept_completions",
  "order_drawing_readiness_history",
  "order_followups",
  "order_om_status_history",
  "order_pendency",
  "order_drawing",
  "order_drawing_revisions",
  "order_drawing_documents",
  "order_part_drawings",
  "order_purchase",
  "order_boi_items",
  "order_boi_expected_history",
  "order_qc",
  "order_qc_doc_links",
  "order_qc_documents",
  "order_qc_requirement_documents",
  "order_planning",
  "order_part_shortages",
  "order_ready_lot_history",
  "order_lots",
  "order_assembly_dispatch",
  "order_lot_assembly",
  "order_packing_plan_history",
];

/** Files kept in the database are left out of a version; these rows cannot come back without theirs. */
const FILE_COLUMNS: Record<string, string> = {
  order_items: "order_copy_file_data",
  order_invoices: "lr_file_data",
  order_qc_documents: "file_data",
  order_qc_requirement_documents: "file_data",
};
/** Their file is required: a row deleted since cannot be put back at all. */
const FILE_REQUIRED = new Set(["order_qc_documents", "order_qc_requirement_documents"]);

/**
 * Columns a trigger stamps on insert (an EC's link times): written again after
 * the rows are back, in an UPDATE the trigger does not watch.
 */
const STAMPED: Record<string, string[]> = { order_items: ["ec_links", "ec_link_at"] };

const ITEMS = `(SELECT id FROM order_items WHERE order_id = $1)`;

/** The SO's rows in a table, as the version reads them ($1 the SO). */
function scopeOf(t: string): string {
  if (t === "order_items" || t in SO_TABLES) return `t.order_id = $1`;
  if (t in EC_TABLES) return `t.item_id IN ${ITEMS}`;
  if (t === "order_invoice_slips") return `t.invoice_id IN (SELECT id FROM order_invoices WHERE order_id = $1)`;
  if (t === "order_picture_links")
    return `(t.invoice_id IN (SELECT id FROM order_invoices WHERE order_id = $1)
             OR t.packing_slip_id IN (SELECT id FROM order_packing_slips WHERE order_id = $1))`;
  if (t === "order_boi_expected_history") return `t.boi_item_id IN (SELECT id FROM order_boi_items WHERE item_id IN ${ITEMS})`;
  throw new Error(`No scope for ${t}`);
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

type TableMeta = { columns: Set<string>; skip: Set<string>; identity: Set<string>; pk: string[] };

/** Each table's columns, the generated ones (never written), identity ones and primary key. */
async function readMeta(client: PoolClient): Promise<Record<string, TableMeta>> {
  const tables = ["orders", ...RESTORE_ORDER];
  const [cols, pks] = await Promise.all([
    client.query<{ t: string; c: string; generated: boolean; identity: boolean }>(
      `SELECT table_name AS t, column_name AS c, is_generated = 'ALWAYS' AS generated, is_identity = 'YES' AS identity
         FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [tables]
    ),
    client.query<{ t: string; cols: string[] }>(
      `SELECT tc.table_name AS t, array_agg(k.column_name::text ORDER BY k.ordinal_position) AS cols
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage k USING (constraint_schema, constraint_name)
        WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public' AND tc.table_name = ANY($1)
        GROUP BY tc.table_name`,
      [tables]
    ),
  ]);
  const meta: Record<string, TableMeta> = {};
  for (const t of tables) meta[t] = { columns: new Set(), skip: new Set(), identity: new Set(), pk: [] };
  for (const r of cols.rows) {
    meta[r.t].columns.add(r.c);
    if (r.generated) meta[r.t].skip.add(r.c);
    if (r.identity) meta[r.t].identity.add(r.c);
  }
  for (const r of pks.rows) meta[r.t].pk = r.cols;
  for (const t of tables) if (meta[t].pk.length === 0) throw new Error(`${t} has no primary key.`);
  return meta;
}

/** What deleting the current version would do to files: those deleted with it, and QC documents that cannot come back. */
export type VersionDeleteFiles = { filesLost: number; docsNotBack: number };

export async function versionDeleteFiles(orderId: string, previous: VersionSnapshot): Promise<VersionDeleteFiles> {
  let filesLost = 0;
  let docsNotBack = 0;
  for (const [t, col] of Object.entries(FILE_COLUMNS)) {
    const prevRows = t === "order_items" ? previous.items : (previous.tables[t] ?? []);
    const keep = prevRows.map((r) => String(r.id));
    const now = await query<{ id: string; has_file: boolean }>(
      `SELECT t.id::text AS id, t.${q(col)} IS NOT NULL AS has_file FROM ${q(t)} t WHERE ${scopeOf(t)}`,
      [orderId]
    );
    const nowIds = new Set(now.rows.map((r) => r.id));
    filesLost += now.rows.filter((r) => r.has_file && !keep.includes(r.id)).length;
    if (FILE_REQUIRED.has(t)) docsNotBack += keep.filter((id) => !nowIds.has(id)).length;
  }
  return { filesLost, docsNotBack };
}

/**
 * Delete the SO's current version and put it back as the version before.
 * One transaction, the SO locked: `expected` is the version the person saw,
 * so a version made or deleted meanwhile is not deleted by mistake.
 */
export async function deleteCurrentVersion(
  client: PoolClient,
  input: { orderId: string; expected: number; reason: string; userId: string; userName: string }
): Promise<{ deleted: number; current: number; docsNotBack: number }> {
  const { orderId } = input;
  const lock = await client.query<{ version_no: number }>(`SELECT version_no FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
  if (lock.rows.length === 0) throw new VersionDeleteError("Order not found.");
  const n = Number(lock.rows[0].version_no) || 0;
  if (n !== input.expected) throw new VersionDeleteError(`The SO is now ${amendmentLabel(n)}. Close this and open it again.`);
  if (n < 1) throw new VersionDeleteError("This SO has no earlier amendment to go back to.");
  const prevNo = n - 1;
  const prevRow = await client.query<{ snapshot: VersionSnapshot }>(
    `SELECT snapshot FROM order_versions WHERE order_id = $1 AND version_no = $2`,
    [orderId, prevNo]
  );
  const prev = prevRow.rows[0]?.snapshot;
  if (!prev) throw new VersionDeleteError(`${amendmentLabel(prevNo)} is not saved, so the SO cannot go back to it.`);

  // The version deleted, kept as it stood.
  const cur = await readSnapshot(orderId, client);
  if (!cur) throw new VersionDeleteError("Order not found.");
  await client.query(
    `INSERT INTO order_version_deletions (order_id, version_no, restored_to, reason, snapshot, deleted_by, deleted_by_name)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [orderId, n, prevNo, input.reason, JSON.stringify(cur), input.userId, input.userName]
  );

  const meta = await readMeta(client);
  const rowsOf = (t: string): Row[] => (t === "order_items" ? prev.items : (prev.tables[t] ?? []));

  // The rows the version before had, to put back. A row whose required file is
  // gone cannot be.
  const restore: Record<string, Row[]> = {};
  let docsNotBack = 0;
  for (const t of RESTORE_ORDER) {
    let rows = rowsOf(t);
    if (FILE_REQUIRED.has(t)) {
      const now = await client.query<{ id: string }>(`SELECT t.id::text AS id FROM ${q(t)} t WHERE ${scopeOf(t)}`, [orderId]);
      const ids = new Set(now.rows.map((r) => r.id));
      const before = rows.length;
      rows = rows.filter((r) => ids.has(String(r.id)));
      docsNotBack += before - rows.length;
    }
    restore[t] = rows;
  }

  // 1. Remove what the version before did not have: children first.
  for (const t of [...RESTORE_ORDER].reverse()) {
    const { pk } = meta[t];
    const keep = restore[t].map((r) => Object.fromEntries(pk.map((c) => [c, r[c]])));
    await client.query(
      `DELETE FROM ${q(t)} t WHERE ${scopeOf(t)}
          AND NOT EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::${q(t)}, $2::jsonb) p
                           WHERE ${pk.map((c) => `p.${q(c)} = t.${q(c)}`).join(" AND ")})`,
      [orderId, JSON.stringify(keep)]
    );
  }

  // 2. The SO's own fields as they were; its number back one.
  {
    const m = meta.orders;
    const cols = Object.keys(prev.order).filter(
      (c) => m.columns.has(c) && !m.skip.has(c) && !["id", "sl_no", "version_no", "created_at", "updated_at"].includes(c)
    );
    const list = cols.map(q).join(", ");
    await client.query(
      `UPDATE orders o SET (${list}) = (SELECT ${list} FROM jsonb_populate_record(NULL::orders, $2::jsonb)), version_no = $3
        WHERE o.id = $1`,
      [orderId, JSON.stringify(prev.order), prevNo]
    );
  }

  // 3. Every row as it was: parents first. A file still kept stays (it is not in the version).
  for (const t of RESTORE_ORDER) {
    const rows = restore[t];
    if (rows.length === 0) continue;
    const m = meta[t];
    const cols = Object.keys(rows[0]).filter((c) => m.columns.has(c) && !m.skip.has(c));
    const list = cols.map(q).join(", ");
    const set = cols.filter((c) => !m.pk.includes(c) && !m.identity.has(c));
    const onConflict = set.length
      ? `DO UPDATE SET ${set.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(", ")}`
      : "DO NOTHING";
    await client.query(
      `INSERT INTO ${q(t)} (${list})
       SELECT ${list} FROM jsonb_populate_recordset(NULL::${q(t)}, $1::jsonb)
       ON CONFLICT (${m.pk.map(q).join(", ")}) ${onConflict}`,
      [JSON.stringify(rows)]
    );
    const stamped = (STAMPED[t] ?? []).filter((c) => cols.includes(c));
    if (stamped.length) {
      await client.query(
        `UPDATE ${q(t)} t SET ${stamped.map((c) => `${q(c)} = p.${q(c)}`).join(", ")}
           FROM jsonb_populate_recordset(NULL::${q(t)}, $1::jsonb) p
          WHERE ${m.pk.map((c) => `t.${q(c)} = p.${q(c)}`).join(" AND ")}`,
        [JSON.stringify(rows)]
      );
    }
  }

  // 4. What belonged to the version deleted: its department choices, acknowledgements,
  // checklist and EC cancellations (those ECs are back). The version before is current again.
  await client.query(`DELETE FROM order_version_dept_choices WHERE order_id = $1 AND version_no = $2`, [orderId, n]);
  await client.query(`DELETE FROM order_ec_version_acks WHERE order_id = $1 AND version_no = $2`, [orderId, n]);
  await client.query(`DELETE FROM order_so_checklist WHERE order_id = $1 AND version_no = $2`, [orderId, n]);
  await client.query(`DELETE FROM order_item_cancellations WHERE order_id = $1 AND version_no = $2`, [orderId, n]);
  // The requests this amendment settled are Open again.
  await reopenSettledRequests(client, orderId, n);
  await client.query(`DELETE FROM order_versions WHERE order_id = $1 AND version_no = $2`, [orderId, prevNo]);

  return { deleted: n, current: prevNo, docsNotBack };
}

/** A reason the delete was refused, safe to show. */
export class VersionDeleteError extends Error {}

