import { and, desc, eq, inArray } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { auditLog, projects, users } from "@/lib/db/schema";
import { viewDenied } from "@/lib/enquiry-access";
import { SEND_ACTIONS, sendEntry, type SendEntry } from "@/lib/send-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET - this version's Send for mail history, newest first (lib/send-history.ts: read from
 *  the audit trail): each send and reopen, by whom and when. The first send (TAT's) is
 *  "sent"; one after it, "sent again" (user, 2026-12-18). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return error("Invalid project id", 400);
  const notYours = await viewDenied(req, { projectId: id });
  if (notYours) return notYours;
  const [p] = await db.select({ firstSent: projects.firstSentForMailAt }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!p) return error("Project not found", 404);
  const rows = await db
    .select({ action: auditLog.action, detail: auditLog.detail, at: auditLog.createdAt, name: users.name, email: auditLog.userEmail })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.entity, "projects"), eq(auditLog.entityId, id), inArray(auditLog.action, [...SEND_ACTIONS])))
    .orderBy(desc(auditLog.createdAt))
    .limit(200);
  const first = p.firstSent?.getTime() ?? null;
  const out: SendEntry[] = [];
  for (const r of rows) {
    const at = r.at ?? new Date();
    const e = sendEntry({ action: r.action, detail: r.detail, at: at.toISOString(), byName: r.name || r.email || null });
    if (!e) continue;
    // TAT counts the first send; a later one (after a Reopen) is a send again.
    if (e.kind === "sent" && first !== null && at.getTime() > first + 60_000) e.kind = "sent again";
    out.push(e);
  }
  return json(out);
}
