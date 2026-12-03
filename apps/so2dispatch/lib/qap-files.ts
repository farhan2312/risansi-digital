import "server-only";
// A QAP SO's files (lib/qap): kept on the SO, each with its kind.

import { query } from "@/lib/db";
import type { QapKind } from "@/lib/qap";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QapFileMeta = {
  id: string;
  kind: QapKind;
  file_name: string;
  file_size: number | null;
  uploaded_at: string;
  uploaded_by: string | null;
};

/** The SO's QAP files, newest first (no bytes). */
export async function listQapFiles(orderId: string): Promise<QapFileMeta[]> {
  if (!UUID_RE.test(orderId)) return [];
  const r = await query<QapFileMeta>(
    `SELECT f.id, f.kind, f.file_name, f.file_size,
            to_char(f.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS uploaded_at,
            u.full_name AS uploaded_by
       FROM order_qap_files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.order_id = $1
      ORDER BY f.uploaded_at DESC`,
    [orderId]
  );
  return r.rows;
}

/** The kinds of file each SO has, by SO id. */
export async function qapKindsByOrder(orderIds: string[]): Promise<Record<string, string[]>> {
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  if (!ids.length) return {};
  const r = await query<{ order_id: string; kinds: string[] }>(
    `SELECT order_id, array_agg(DISTINCT kind) AS kinds FROM order_qap_files WHERE order_id = ANY($1::uuid[]) GROUP BY order_id`,
    [ids]
  );
  return Object.fromEntries(r.rows.map((x) => [x.order_id, x.kinds]));
}

export async function insertQapFile(
  orderId: string,
  kind: QapKind,
  file: { name: string; mimeType: string | null; size: number; data: Buffer },
  userId: string
): Promise<void> {
  await query(
    `INSERT INTO order_qap_files (order_id, kind, file_name, mime_type, file_size, file_data, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [orderId, kind, file.name, file.mimeType, file.size, file.data, userId]
  );
}

/** Remove one; its SO and what it was, for the audit. */
export async function deleteQapFile(id: string): Promise<{ order_id: string; kind: string; file_name: string } | null> {
  if (!UUID_RE.test(id)) return null;
  const r = await query<{ order_id: string; kind: string; file_name: string }>(
    `DELETE FROM order_qap_files WHERE id = $1 RETURNING order_id, kind, file_name`,
    [id]
  );
  return r.rows[0] ?? null;
}

export async function getQapFile(id: string): Promise<{ file_name: string; mime_type: string | null; file_data: Buffer } | null> {
  if (!UUID_RE.test(id)) return null;
  const r = await query<{ file_name: string; mime_type: string | null; file_data: Buffer }>(
    `SELECT file_name, mime_type, file_data FROM order_qap_files WHERE id = $1`,
    [id]
  );
  return r.rows[0] ?? null;
}
