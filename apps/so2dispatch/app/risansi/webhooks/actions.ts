"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { kickWebhooks, resendWebhookOrder, retryWebhookEvent, setWebhookSwitch } from "@/lib/webhook";
import { WEBHOOK_TARGET_LABELS, type WebhookTarget } from "@/lib/webhook-fields";

type Result = { ok: true; message?: string } | { ok: false; error: string };

type Admin = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

async function adminOrError(): Promise<{ user: Admin; error?: undefined } | { user?: undefined; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "You are not signed in." };
  if (user.role !== "admin") return { error: "Only Admin can change the webhook." };
  return { user };
}

/** Switch one receiver (Test or Live) on or off. Admin only. */
export async function setWebhookSwitchAction(target: WebhookTarget, on: boolean): Promise<Result> {
  const a = await adminOrError();
  if (!a.user) return { ok: false, error: a.error };
  if (target !== "test" && target !== "live") return { ok: false, error: "Unknown receiver." };
  if (typeof on !== "boolean") return { ok: false, error: "Bad switch value." };
  try {
    await setWebhookSwitch(target, on, a.user.full_name || a.user.email);
    await logAudit({
      actor: { id: a.user.id, email: a.user.email, role: a.user.role },
      action: "settings.update",
      category: "activity",
      target: "Order webhook",
      details: `Order webhook: ${WEBHOOK_TARGET_LABELS[target]} switched ${on ? "on" : "off"}`,
    });
    if (on) kickWebhooks();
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
      details: `Order webhook: ${r.soNo} resent (${r.type}) to the ${WEBHOOK_TARGET_LABELS[r.target]}`,
    });
    kickWebhooks();
    revalidatePath("/risansi/webhooks");
    return { ok: true, message: `${r.soNo} queued as ${r.type} for the ${WEBHOOK_TARGET_LABELS[r.target]}.` };
  } catch (e) {
    console.error("resendWebhookOrderAction", e);
    return { ok: false, error: "Could not queue the SO." };
  }
}
