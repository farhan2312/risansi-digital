import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { error } from "@/lib/api";
import { AuthError, decodeToken, requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { bugReports } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

/** Admins (and 360° View) can open any report's screenshot; anybody else only
 * the one on a report they filed themselves (My Bug Reports). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  let seesAll = true;
  try {
    await requireAdmin(req);
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    seesAll = false;
  }

  const { id } = await params;
  const [report] = await db.select().from(bugReports).where(eq(bugReports.id, id)).limit(1);
  // Someone else's report reads as "not found", not "forbidden": it doesn't confirm the id exists.
  if (!report || (!seesAll && report.reportedBy !== claims.sub)) return error("Screenshot not found", 404);
  if (!report.screenshotData) return error("Screenshot not found", 404);

  const bytes = report.screenshotData;
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": report.screenshotMimeType ?? "application/octet-stream",
      "Content-Length": String(report.screenshotFileSize ?? bytes.byteLength),
      "Content-Disposition": `inline; filename="${encodeURIComponent(report.screenshotFileName ?? "screenshot")}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
