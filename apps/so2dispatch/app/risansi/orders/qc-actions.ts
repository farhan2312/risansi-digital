"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { subjectForItem } from "@/lib/audit-subject";
import { emitNotification } from "@/lib/notifications";
import { getOrderLabel } from "@/lib/orders";
import { canEditQcDocuments } from "@/lib/roles";
import { QC_DOC_TYPES, QC_SUBMITTED, cleanLink, requiredQcDocs, linksFromRows, type QcLink } from "@/lib/qc-docs";
import { ecQcStatusSql, lotReadySql, lotSubmittedSql } from "@/lib/qc-filter";

export type QcResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Quality's documents on one EC: each needed document's SharePoint links, the
 * day it was submitted and remarks — lot by lot on a pump EC with readiness
 * lots, else once for the whole EC. Once it is Fully submitted, the EC's
 * Actual Date of Doc. Submission is the last of those days (what the
 * reminders, escalations and status filters read); until then, none.
 */
export async function saveQcLinksAction(itemId: string, sent: QcLink[]): Promise<QcResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditQcDocuments(user.role)) return { ok: false, error: "Only Quality can give the QC documents." };
  if (!UUID_RE.test(itemId)) return { ok: false, error: "EC not found." };

  const ec = await query<Record<string, unknown> & { lot_ids: string[] | null; ready_lot_ids: string[] | null }>(
    `SELECT it.order_id, it.ec_no, o.qc_required, o.qc_documents,
            (SELECT array_agg(rl.id::text) FROM order_ready_lots rl
              WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0 AND it.item_type IN ('Pump', 'ROLB')) AS lot_ids,
            (SELECT array_agg(rl.id::text) FROM order_ready_lots rl
              WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0 AND it.item_type IN ('Pump', 'ROLB')
                AND ${lotReadySql("rl")} IS NOT NULL) AS ready_lot_ids
       FROM order_items it JOIN orders o ON o.id = it.order_id WHERE it.id = $1`,
    [itemId]
  );
  const row = ec.rows[0];
  if (!row) return { ok: false, error: "EC not found." };
  const required = requiredQcDocs(row);
  // Lot by lot where the EC has lots — only a lot aligned (or assembled,
  // needing no alignment): its pumps are the ones inspected; else the whole EC ("").
  const lotIds = row.lot_ids ?? [];
  const readyIds = row.ready_lot_ids ?? [];
  const scopeOk = (lot: string) => (lotIds.length ? readyIds.includes(lot) : lot === "");

  const links = linksFromRows(sent).filter((l) => (QC_DOC_TYPES as readonly string[]).includes(l.doc_type) && scopeOk(l.lot_id ?? ""));
  for (const l of links) {
    if (l.link.trim() && !cleanLink(l.link)) return { ok: false, error: `${l.doc_type}: each link must start with https://` };
    if (l.submitted_date && !ISO.test(l.submitted_date)) return { ok: false, error: `${l.doc_type}: enter a valid date.` };
  }

  const statusOf = async () =>
    (
      await query<{ status: string; lots_in: number; lots: number }>(
        `SELECT ${ecQcStatusSql("it", "o")} AS status,
                (SELECT count(*)::int FROM order_ready_lots rl WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0
                    AND it.item_type IN ('Pump', 'ROLB') AND ${lotSubmittedSql("rl", "it", "o")}) AS lots_in,
                (SELECT count(*)::int FROM order_ready_lots rl WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0
                    AND it.item_type IN ('Pump', 'ROLB')) AS lots
           FROM order_items it JOIN orders o ON o.id = it.order_id WHERE it.id = $1`,
        [itemId]
      )
    ).rows[0];

  try {
    const was = await statusOf();
    for (const l of links) {
      const link = cleanLink(l.link);
      await query(
        `INSERT INTO order_qc_doc_links (item_id, lot_id, doc_type, link, submitted_date, remarks, updated_by)
         VALUES ($1, NULLIF($2, '')::uuid, $3, NULLIF($4, ''), $5::date, NULLIF($6, ''), $7)
         ON CONFLICT (item_id, lot_id, doc_type) DO UPDATE
            SET link = EXCLUDED.link, submitted_date = EXCLUDED.submitted_date,
                remarks = EXCLUDED.remarks, updated_by = EXCLUDED.updated_by`,
        [itemId, l.lot_id ?? "", l.doc_type, link, l.submitted_date || null, l.remarks.trim().slice(0, 1000), user.id]
      );
    }
    const now = await statusOf();
    // The EC's submission date follows its documents: the last day any needed one went in.
    let last: string | null = null;
    if (now.status === QC_SUBMITTED) {
      const after = linksFromRows(
        (
          await query(
            `SELECT doc_type, link, submitted_date::text AS submitted_date, remarks, lot_id FROM order_qc_doc_links
              WHERE item_id = $1 AND ${lotIds.length ? "lot_id IS NOT NULL" : "lot_id IS NULL"}`,
            [itemId]
          )
        ).rows
      );
      last =
        after
          .filter((l) => (required as string[]).includes(l.doc_type))
          .map((l) => l.submitted_date || new Date().toISOString().slice(0, 10))
          .sort()
          .pop() ?? null;
    }
    await query(
      `INSERT INTO order_qc (item_id, qc_doc_actual_date) VALUES ($1, $2::date)
       ON CONFLICT (item_id) DO UPDATE SET qc_doc_actual_date = EXCLUDED.qc_doc_actual_date`,
      [itemId, last]
    );
    const progress = now.lots ? ` (${now.lots_in}/${now.lots} lots)` : "";
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "QC documents",
      details: `QC documents: ${now.status}${progress}`,
      subject: await subjectForItem(itemId),
    });
    // Central Visibility: the EC's status whenever its documents move.
    if (user.role !== "central_visibility" && (now.status !== was.status || now.lots_in !== was.lots_in)) {
      const orderId = String(row.order_id);
      const so = (await getOrderLabel(orderId)) ?? orderId;
      await emitNotification({
        roles: ["central_visibility"],
        orderId,
        itemId,
        type: "dept_update",
        message: `Quality — ${so} · EC ${String(row.ec_no ?? "—")}: ${now.status}${progress}`,
      });
    }
    revalidatePath("/risansi/departments/qc");
    return { ok: true };
  } catch (error) {
    console.error("saveQcLinks failed:", error);
    return { ok: false, error: "Could not save the QC documents." };
  }
}

/** Quality marks whether the SO has a TPI (third-party inspection): Yes, No, or blank. */
export async function saveQcTpiAction(orderId: string, value: string): Promise<QcResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditQcDocuments(user.role)) return { ok: false, error: "Only Quality can mark TPI." };
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const next = value === "Yes" || value === "No" ? value : null;
  const r = await query<{ before: string | null }>(
    `UPDATE orders o SET qc_tpi = $2 FROM orders old
      WHERE o.id = $1 AND old.id = o.id RETURNING old.qc_tpi AS before`,
    [orderId, next]
  );
  if (!r.rowCount) return { ok: false, error: "SO not found." };
  const before = r.rows[0].before;
  if ((before ?? null) !== next) {
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Quality",
      details: `TPI: ${before ?? "—"} → ${next ?? "—"}`,
      subject: { orderId, soNo: (await getOrderLabel(orderId)) ?? orderId },
    });
  }
  revalidatePath("/risansi/departments/qc");
  return { ok: true };
}
