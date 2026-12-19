"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { kickWebhooks, resendWebhookOrder, retryWebhookEvent, setWebhookSettings } from "@/lib/webhook";
import { WEBHOOK_SCOPE_LABELS, type WebhookScope } from "@/lib/webhook-fields";

type Result = { ok: true; message?: string } | { ok: false; error: string };

type Admin = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

async function adminOrError(): Promise<{ user: Admin; error?: undefined } | { user?: undefined; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "You are not signed in." };
  if (user.role !== "admin") return { error: "Only Admin can change the webhook." };
  return { user };
}

/** Switch the webhook on or off, and/or set which SOs it sends. Admin only. */
export async function setWebhookSettingsAction(patch: { enabled?: boolean; scope?: WebhookScope }): Promise<Result> {
  const a = await adminOrError();
  if (!a.user) return { ok: false, error: a.error };
  if (patch.scope !== undefined && patch.scope !== "test" && patch.scope !== "all") return { ok: false, error: "Unknown scope." };
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") return { ok: false, error: "Bad switch value." };
  try {
    await setWebhookSettings(patch, a.user.full_name || a.user.email);
    const said = [
      patch.enabled !== undefined ? `switched ${patch.enabled ? "on" : "off"}` : null,
      patch.scope ? `scope: ${WEBHOOK_SCOPE_LABELS[patch.scope]}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    await logAudit({
      actor: { id: a.user.id, email: a.user.email, role: a.user.role },
      action: "settings.update",
      category: "activity",
      target: "Order webhook",
      details: `Order webhook ${said}`,
    });
    if (patch.enabled) kickWebhooks();
    revalidatePath("/risansi/webhooks");
    return { ok: true };
  } catch (e) {
    console.error("setWebhookSettingsAction", e);
    return { ok: false, error: "Could not save the setting." };
  }
}

/** Send a failed event again. Admin only. */
export async function retryWebhookEventAction(eventId: string): Promise<Result> {
  const a = await adminOrError();
  if (!a.user) return { ok: false, error: a.error };
  if (!/^evt_[0-9a-f-]{36}$/i.test(String(eventId))) return { ok: false, error: "Event not found." };
  try {
    const done = await retryWebhookEvent(eventId);
    if (!done) return { ok: false, error: "Only a failed event can be retried." };
    kickWebhooks();
    revalidatePath("/risansi/webhooks");
    return { ok: true, message: "Queued again." };
  } catch (e) {
    console.error("retryWebhookEventAction", e);
    return { ok: false, error: "Could not queue it again." };
  }
}

/** Send an SO's current snapshot as a new event. Admin only. */
export async function resendWebhookOrderAction(soNo: string): Promise<Result> {
  const a = await adminOrError();
  if (!a.user) return { ok: false, error: a.error };
  const wanted = String(soNo ?? "").trim().slice(0, 100);
  try {
    const r = await resendWebhookOrder(wanted, a.user.full_name || a.user.email);
    if (!r.ok) return r;
    await logAudit({
      actor: { id: a.user.id, email: a.user.email, role: a.user.role },
      action: "settings.update",
      category: "activity",
      target: "Order webhook",
      details: `Order webhook: ${r.soNo} resent (${r.type})`,
    });
    kickWebhooks();
    revalidatePath("/risansi/webhooks");
    return { ok: true, message: `${r.soNo} queued as ${r.type}.` };
  } catch (e) {
    console.error("resendWebhookOrderAction", e);
    return { ok: false, error: "Could not queue the SO." };
  }
}
