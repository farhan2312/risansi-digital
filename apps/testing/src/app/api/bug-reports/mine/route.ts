import { desc, eq } from "drizzle-orm";

import { bugReportToDict, error, json } from "@/lib/api";
import { BUG_REPORT_COLUMNS } from "@/lib/bugReportColumns";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { bugReports } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

/** Hard cap on one person's list. Nobody files this many, and it keeps the
 * response bounded without paginating a page that is read top to bottom. */
const MAX_ROWS = 200;

/** The signed-in user's own bug reports and feature requests, newest first, so
 * anybody (any role) can follow what happened to what they filed. Only ever
 * their own rows: the full board stays admin-only (GET /api/bug-reports). */
export async function GET(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  const rows = await db
    .select(BUG_REPORT_COLUMNS)
    .from(bugReports)
    .where(eq(bugReports.reportedBy, claims.sub))
    .orderBy(desc(bugReports.createdAt))
    .limit(MAX_ROWS);

  return json({ entries: rows.map(bugReportToDict) });
}
