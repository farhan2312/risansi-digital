import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, requireSystemAdmin, type TokenClaims } from "@/lib/auth";
import { settingsListDef } from "@/lib/settings-lists";
import { SettingsError, addRow, listRows } from "@/lib/settings-lists-server";

export const dynamic = "force-dynamic";

// Admin > Settings (user, 2026-12-31) - system admin only.
//   GET  ?list=<key>                   the list's options, hidden ones too, with who added them
//   POST {list, <field>: value...}     add an option (one hidden already: restored). Audited.

async function admin(req: Request): Promise<TokenClaims | Response> {
  try {
    return await requireSystemAdmin(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
}

export async function GET(req: Request) {
  const claims = await admin(req);
  if (claims instanceof Response) return claims;
  const def = settingsListDef(new URL(req.url).searchParams.get("list"));
  if (!def) return error("Unknown list.", 400);
  return json(await listRows(def));
}

export async function POST(req: Request) {
  const claims = await admin(req);
  if (claims instanceof Response) return claims;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const def = settingsListDef(body.list);
  if (!def) return error("Unknown list.", 400);
  try {
    const what = await addRow(def, body, claims.sub);
    await logAudit(req, { action: "settings.list_add", entity: def.key, detail: `Settings: added to ${def.group} / ${def.label}: ${what}` });
    return json({ ok: true }, 201);
  } catch (e) {
    if (e instanceof SettingsError) return error(e.message, e.status);
    throw e;
  }
}
