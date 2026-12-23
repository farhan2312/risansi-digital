"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { canEditQapFiles, canSeeQapFiles } from "@/lib/roles";
import { QAP_KINDS, QAP_KIND_LABEL, QAP_NONE, isQapKind, qapNotNeeded, qapRequiredKinds } from "@/lib/qap";
import { query } from "@/lib/db";
import { cleanLink } from "@/lib/qc-docs";
import { listQapLinks, saveQapLink, type QapLink } from "@/lib/qap-links";

export type QapResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A QAP SO's two documents, for its pop-up. */
export async function listQapLinksAction(orderId: string): Promise<QapLink[]> {
  const user = await getCurrentUser();
  if (!user || !canSeeQapFiles(user.role)) return [];
  return listQapLinks(orderId);
}

/**
 * Central picks which documents a QAP SO needs (the client-approved QAP, the
 * technical datasheet, or both) and gives them as SharePoint links.
 */
export async function saveQapLinksAction(orderId: string, links: Record<string, string>, required: string[]): Promise<QapResult> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditQapFiles(user.role)) return { ok: false, error: "Only Central Visibility gives the QAP documents." };
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const needed = QAP_KINDS.filter((k) => (Array.isArray(required) ? required : []).filter(isQapKind).includes(k));
  for (const kind of QAP_KINDS) {
    const raw = String(links[kind] ?? "");
    if (raw.trim() && !cleanLink(raw)) return { ok: false, error: `${QAP_KIND_LABEL[kind]}: each link must start with https://` };
  }
  try {
    const before = await listQapLinks(orderId);
    const changed: string[] = [];
    const cur = await query<{ qap_required_kinds: string | null }>(`SELECT qap_required_kinds FROM orders WHERE id = $1`, [orderId]);
    if (!cur.rows.length) return { ok: false, error: "SO not found." };
    // Neither ticked: the SO needs no QAP.
    const raw = cur.rows[0].qap_required_kinds;
    const was = qapRequiredKinds(raw);
    const next = needed.length ? needed.join(",") : QAP_NONE;
    if (raw == null || (qapNotNeeded(raw) ? QAP_NONE : was.join(",")) !== next) {
      await query(`UPDATE orders SET qap_required_kinds = $2 WHERE id = $1`, [orderId, next]);
      if (was.join(",") !== needed.join(",")) {
        changed.push(needed.length ? `Needed: ${needed.map((k) => QAP_KIND_LABEL[k]).join(", ")}` : "QAP not needed");
      }
    }
    for (const kind of QAP_KINDS) {
      const next = cleanLink(String(links[kind] ?? ""));
      if (next === (before.find((b) => b.kind === kind)?.link ?? "")) continue;
      await saveQapLink(orderId, kind, next, user.id);
      changed.push(`${QAP_KIND_LABEL[kind]}: ${next ? "link given" : "link removed"}`);
    }
    if (changed.length) {
      await logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: "QAP documents",
        details: changed.join("; "),
        subject: await subjectForOrder(orderId),
      });
    }
  } catch (e) {
    console.error("saveQapLinksAction", e);
    return { ok: false, error: "Could not save the links." };
  }
  revalidatePath("/risansi/orders");
  revalidatePath("/risansi/departments/qc");
  return { ok: true };
}
