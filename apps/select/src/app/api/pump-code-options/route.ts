import { and, asc, eq, ne, sql } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { tryDecodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { pumpCodeOption } from "@/lib/db/schema";
import { CODE_SEGMENTS, OTHER_RUBBER_CODE, OTHER_RUBBER_SEGMENT, SEGMENT_DB } from "@/lib/pump-code";

export const dynamic = "force-dynamic";

// GET  /api/pump-code-options — every active choice for the pump product-code
//      builder (Commercial → Pump & Qty), in display order.
// POST /api/pump-code-options {segment, code, label?} — "+ Add" a choice to an
//      addable part (series, sub-category, size, model, MOC, rubber), or an other
//      rubber from the MOC step ({segment: "rubber_other", label}: code "X" in the
//      product code; its own code is only a key). Audited.

const ADDABLE = new Set([...CODE_SEGMENTS.filter((s) => s.addable).map((s) => SEGMENT_DB[s.key]), OTHER_RUBBER_SEGMENT]);

export async function GET() {
  const rows = await db
    .select({ segment: pumpCodeOption.segment, code: pumpCodeOption.code, label: pumpCodeOption.label })
    .from(pumpCodeOption)
    .where(eq(pumpCodeOption.active, true))
    .orderBy(asc(pumpCodeOption.segment), asc(pumpCodeOption.sortOrder), asc(pumpCodeOption.code));
  return json(rows);
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const segment = String(body.segment ?? "");
  if (!ADDABLE.has(segment)) return error("This part's choices can't be added to.", 400);
  // An other rubber: the name is what counts; its key is the name in capitals.
  if (segment === OTHER_RUBBER_SEGMENT) {
    const name = String(body.label ?? body.code ?? "").trim().replace(/\s+/g, " ");
    if (!name || name.length > 100) return error("Type the rubber's name (max 100).", 400);
    if (name.toLowerCase() === "others") return error("Type the rubber's name.", 400);
    body = { ...body, label: name, code: name.toUpperCase().replace(/[^A-Z0-9.]/g, "").slice(0, 30) || "OTHER" };
  }
  // Codes go into product codes: upper-case letters, digits and "." only.
  let code = String(body.code ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (segment === "model") code = code.replace(/^H/, ""); // typed "H95" → model code "95"
  if (!/^[A-Z0-9.]{1,30}$/.test(code)) return error("Use letters, digits or '.' only (max 30).", 400);
  const label =
    String(body.label ?? "").trim().slice(0, 100) || (segment === "model" ? `H${code}` : segment === "size" ? `${code}"` : code);

  const [existing] = await db
    .select({ id: pumpCodeOption.id, segment: pumpCodeOption.segment, code: pumpCodeOption.code, label: pumpCodeOption.label, active: pumpCodeOption.active })
    .from(pumpCodeOption)
    .where(and(eq(pumpCodeOption.segment, segment), eq(pumpCodeOption.code, code)))
    .limit(1);
  if (existing) {
    // Hidden in Admin > Settings: added again, it is back on the list.
    if (!existing.active) await db.update(pumpCodeOption).set({ active: true }).where(eq(pumpCodeOption.id, existing.id));
    return json({ segment: existing.segment, code: existing.code, label: existing.label });
  }

  const claims = await tryDecodeToken(req);
  const createdBy = claims?.sub && /^[0-9a-f-]{36}$/i.test(claims.sub) ? claims.sub : null;
  const [{ next }] = await db
    .select({ next: sql<number>`coalesce(max(${pumpCodeOption.sortOrder}), 0) + 1` })
    .from(pumpCodeOption)
    // A new rubber goes before "Others" (X, kept last).
    .where(and(eq(pumpCodeOption.segment, segment), ne(pumpCodeOption.code, OTHER_RUBBER_CODE)));
  const [created] = await db
    .insert(pumpCodeOption)
    .values({ segment, code, label, sortOrder: Number(next), createdBy })
    .onConflictDoNothing()
    .returning({ segment: pumpCodeOption.segment, code: pumpCodeOption.code, label: pumpCodeOption.label });
  const row = created ?? { segment, code, label };
  await logAudit(req, {
    action: "pump_code_option.add",
    entity: "pump_code_option",
    entityId: `${segment}:${code}`,
    detail: `Added pump code ${segment.replace("_", "-")} option ${code}${label !== code ? ` (${label})` : ""}`,
  });
  return json(row, 201);
}
