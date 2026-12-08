"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { createApiKey, revokeApiKey } from "@/lib/api-keys";
import { getErpOrder, getErpOrdersForDay } from "@/lib/erp-api";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A new ERP API key, Admin only: the key comes back once, to copy. */
export async function createApiKeyAction(rawName: string): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (user.role !== "admin") return { ok: false, error: "Only Admin can make API keys." };
  const name = String(rawName ?? "").trim().slice(0, 80);
  if (!name) return { ok: false, error: "Name the key — who or what will use it (e.g. ERP production)." };
  try {
    const { key } = await createApiKey(name, user.id);
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "settings.update",
      category: "activity",
      target: "ERP API key",
      details: `ERP API key made: ${name}`,
    });
    revalidatePath("/risansi/erp-api");
    return { ok: true, key };
  } catch (e) {
    console.error("createApiKeyAction", e);
    return { ok: false, error: "Could not make the key." };
  }
}

/** Revoke an ERP API key, Admin only: it stops working at once. */
export async function revokeApiKeyAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (user.role !== "admin") return { ok: false, error: "Only Admin can revoke API keys." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Key not found." };
  try {
    const done = await revokeApiKey(id, user.id);
    if (!done) return { ok: false, error: "That key is already revoked." };
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "settings.update",
      category: "activity",
      target: "ERP API key",
      details: `ERP API key revoked: ${done.name}`,
    });
    revalidatePath("/risansi/erp-api");
    return { ok: true };
  } catch (e) {
    console.error("revokeApiKeyAction", e);
    return { ok: false, error: "Could not revoke the key." };
  }
}

/** What the API gives for an SO, an EC or a day — Admin's preview on the docs page (no key needed). */
export async function previewErpOrderAction(
  by: { soNo?: string; ecNo?: string; createdOn?: string; updatedOn?: string; page?: string }
): Promise<{ ok: true; json: string } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return { ok: false, error: "Admin only." };
  try {
    const day = by.createdOn ?? by.updatedOn;
    const r = day != null
      ? await getErpOrdersForDay({ kind: by.createdOn != null ? "created" : "updated", day, page: by.page })
      : await getErpOrder(by);
    return r.ok ? { ok: true, json: JSON.stringify(r.body, null, 2) } : { ok: false, error: `${r.status}: ${r.error}` };
  } catch (e) {
    console.error("previewErpOrderAction", e);
    return { ok: false, error: "Could not read the SO." };
  }
}
