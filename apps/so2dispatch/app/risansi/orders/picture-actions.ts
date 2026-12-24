"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { getOrderLabel } from "@/lib/orders";
import { canEditChild } from "@/lib/roles";
import { normaliseDocLink } from "@/lib/drawing-docs";

export type PictureResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refresh(orderId?: string) {
  revalidatePath("/risansi/departments/assembly");
  revalidatePath("/risansi/departments/packing");
  revalidatePath("/risansi/departments/dispatch");
  revalidatePath("/risansi/orders");
  if (orderId) revalidatePath(`/risansi/orders/${orderId}`);
}

/**
 * Add the order's pictures to a packing slip: SharePoint links, one or several
 * at once (each on its own line). Whoever may edit packing slips may. A link the
 * slip already has is not added twice.
 */
export async function addSlipPicturesAction(slipId: string, text: string): Promise<PictureResult> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_packing_slips", id: slipId });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_packing_slips")) return { ok: false, error: "Only Assembly & Packing can add the order's pictures." };
  if (!UUID_RE.test(slipId)) return { ok: false, error: "Packing slip not found." };
  const typed = String(text ?? "").split(/\s+/).filter(Boolean);
  if (typed.length === 0) return { ok: false, error: "Paste the SharePoint link." };
  const links: string[] = [];
  for (const raw of typed) {
    const link = normaliseDocLink(raw);
    if (!link) return { ok: false, error: `Not a web link: ${raw.slice(0, 60)}` };
    links.push(link);
  }
  let orderId: string | undefined;
  try {
    orderId = (await query<{ order_id: string }>(`SELECT order_id FROM order_packing_slips WHERE id = $1`, [slipId])).rows[0]?.order_id;
    if (!orderId) return { ok: false, error: "Packing slip not found." };
    await query(
      `INSERT INTO order_picture_links (packing_slip_id, link, added_by)
       SELECT $1, l, $3 FROM unnest($2::text[]) AS l
       ON CONFLICT (packing_slip_id, link) DO NOTHING`,
      [slipId, links, user.id]
    );
  } catch (error) {
    console.error("addSlipPicturesAction failed:", error);
    return { ok: false, error: "Could not save the links." };
  }
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: (await getOrderLabel(orderId)) ?? orderId,
    details: `Added ${links.length} order picture link${links.length === 1 ? "" : "s"}`,
    subject: await subjectForOrder(orderId),
  });
  refresh(orderId);
  return { ok: true };
}

/** Take one of a packing slip's picture links off — not its last: a packing slip needs a picture. */
export async function removeSlipPictureAction(id: string): Promise<PictureResult> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_picture_links", id });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_packing_slips")) return { ok: false, error: "Only Assembly & Packing can remove the order's pictures." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Link not found." };
  let orderId: string | undefined;
  let link: string | undefined;
  try {
    const left = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM order_picture_links o
         JOIN order_picture_links pl ON pl.packing_slip_id = o.packing_slip_id
        WHERE pl.id = $1`,
      [id]
    );
    if ((left.rows[0]?.n ?? 0) === 1)
      return { ok: false, error: "A packing slip needs at least one picture: add the new link before removing this one." };
    const gone = await query<{ order_id: string; link: string }>(
      `DELETE FROM order_picture_links pl USING order_packing_slips ps
        WHERE pl.id = $1 AND ps.id = pl.packing_slip_id
        RETURNING ps.order_id, pl.link`,
      [id]
    );
    orderId = gone.rows[0]?.order_id;
    link = gone.rows[0]?.link;
  } catch (error) {
    console.error("removeSlipPictureAction failed:", error);
    return { ok: false, error: "Could not remove the link." };
  }
  if (orderId) {
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: (await getOrderLabel(orderId)) ?? orderId,
      details: `Removed an order picture link: ${link}`,
      subject: await subjectForOrder(orderId),
    });
  }
  refresh(orderId);
  return { ok: true };
}
