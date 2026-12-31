import { eq } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { getClientIp, logAudit } from "@/lib/audit";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { performanceReviews } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Removes a Performance review: an Admin, or whoever recorded it (to correct a mistake by recording it again). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) return error("Review not found", 404);
  const [review] = await db.select().from(performanceReviews).where(eq(performanceReviews.id, id)).limit(1);
  if (!review) return error("Review not found", 404);
  if (claims.role !== "admin" && review.recordedBy !== claims.sub) {
    return error("Only an Admin or the person who recorded this review can remove it.", 403);
  }

  await db.delete(performanceReviews).where(eq(performanceReviews.id, id));

  await logAudit({
    ipAddress: getClientIp(req),
    userId: claims.sub,
    userEmail: claims.email,
    eventType: "delete",
    entityType: "performance_review",
    entityId: review.id,
    entityLabel: review.model,
    details: `Performance review removed: ${review.oldReportNo ?? review.oldReportId} vs ${review.newReportNo ?? review.newReportId} (${review.outcome})`,
  });

  return json({ ok: true });
}
