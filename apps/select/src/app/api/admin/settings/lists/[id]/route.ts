import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, requireSystemAdmin } from "@/lib/auth";
import { settingsListDef } from "@/lib/settings-lists";
import { SettingsError, updateRow } from "@/lib/settings-lists-server";

export const dynamic = "force-dynamic";

// PATCH /api/admin/settings/lists/[id] {list, <field>: value..., active?} - edit an option,
// hide it (active false) or restore it. System admin only; audited. Saved enquiries keep
// the value they have.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let claims;
  try {
    claims = await requireSystemAdmin(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const def = settingsListDef(body.list);
  if (!def) return error("Unknown list.", 400);
  try {
    const change = await updateRow(def, id, body, claims.sub);
    const action = body.active === false ? "settings.list_hide" : body.active === true ? "settings.list_restore" : "settings.list_edit";
    await logAudit(req, { action, entity: def.key, entityId: id, detail: `Settings: ${def.group} / ${def.label}: ${change}` });
    return json({ ok: true });
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
}
