import "server-only";
// A QAP SO's documents (lib/qap): a SharePoint link (or more, one on each
// line) for each kind, kept on the SO.

import { query } from "@/lib/db";
import { QAP_KINDS, type QapKind } from "@/lib/qap";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QapLink = { kind: QapKind; link: string; updated_at: string | null; updated_by: string | null };

/** The SO's two documents, each with its links ("" when not given). */
export async function listQapLinks(orderId: string): Promise<QapLink[]> {
  if (!UUID_RE.test(orderId)) return [];
  const r = await query<QapLink>(
    `SELECT l.kind, l.link,
            to_char(l.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
            u.full_name AS updated_by
       FROM order_qap_links l LEFT JOIN users u ON u.id = l.updated_by
      WHERE l.order_id = $1`,
    [orderId]
  );
  return QAP_KINDS.map((kind) => r.rows.find((x) => x.kind === kind) ?? { kind, link: "", updated_at: null, updated_by: null });
}

/** The kinds each SO has a link for, by SO id. */
export async function qapKindsByOrder(orderIds: string[]): Promise<Record<string, string[]>> {
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  if (!ids.length) return {};
  const r = await query<{ order_id: string; kinds: string[] }>(
    `SELECT order_id, array_agg(kind) AS kinds FROM order_qap_links
      WHERE order_id = ANY($1::uuid[]) AND btrim(link) <> '' GROUP BY order_id`,
    [ids]
  );
  return Object.fromEntries(r.rows.map((x) => [x.order_id, x.kinds]));
}

/** Set one kind's links; blank clears it. */
export async function saveQapLink(orderId: string, kind: QapKind, link: string, userId: string): Promise<void> {
  if (!link.trim()) {
    await query(`DELETE FROM order_qap_links WHERE order_id = $1 AND kind = $2`, [orderId, kind]);
    return;
  }
  await query(
    `INSERT INTO order_qap_links (order_id, kind, link, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (order_id, kind) DO UPDATE SET link = EXCLUDED.link, updated_by = EXCLUDED.updated_by, updated_at = now()
     WHERE order_qap_links.link IS DISTINCT FROM EXCLUDED.link`,
    [orderId, kind, link, userId]
  );
}
