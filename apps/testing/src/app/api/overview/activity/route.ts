import { desc, sql } from "drizzle-orm";

import { error, json, requisitionToDict } from "@/lib/api";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { pumpTestReports, testRequisitions } from "@/lib/db/schema";
import { LEGACY_IMPORT_PREPARED_BY } from "@/lib/dataSource";
import { overviewScope } from "@/lib/overviewScope";

export const dynamic = "force-dynamic";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The rows behind one point on the Dashboard's activity chart.
 *
 * `?bucket=YYYY-MM` (a month) or `YYYY-MM-DD` (a day), plus the Dashboard's own filters (from, to, mine,
 * source, category, model, status). Returns the requisitions raised, the reports filed and the requisitions
 * closed in that bucket, using the same rules GET /api/overview counts them with (lib/overviewScope.ts),
 * so each list is as long as the figure the chart shows.
 */
export async function GET(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  const { searchParams } = new URL(req.url);
  const bucket = searchParams.get("bucket") ?? "";
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(bucket)) return error("'bucket' must be YYYY-MM or YYYY-MM-DD", 400);
  const bucketFormat = sql.raw(bucket.length === 10 ? "'YYYY-MM-DD'" : "'YYYY-MM'");
  const inBucket = (col: ReturnType<typeof sql>) => sql`to_char(${col}, ${bucketFormat}) = ${bucket}`;

  const { to, reqDateCol, reportDateCol, ownOnly, reportScope } = await overviewScope(searchParams, claims);
  // The chart stops at the window's end date, or today when there is none.
  const until = to ?? isoDay(new Date());
  const closedDate = sql`${testRequisitions.closedAt}::date`;

  const [raised, reports, closed] = await Promise.all([
    db
      .select()
      .from(testRequisitions)
      .where(sql`${inBucket(reqDateCol)} and ${reqDateCol} <= ${until} and ${ownOnly}`)
      .orderBy(desc(testRequisitions.createdAt)),
    db
      .select({
        id: pumpTestReports.id,
        reportNo: pumpTestReports.reportNo,
        model: pumpTestReports.model,
        pumpNo: pumpTestReports.pumpNo,
        reportFormat: pumpTestReports.reportFormat,
        testedBy: pumpTestReports.testedBy,
        testDate: pumpTestReports.testDate,
        createdAt: pumpTestReports.createdAt,
        preparedBy: pumpTestReports.preparedBy,
      })
      .from(pumpTestReports)
      .where(sql`${inBucket(reportDateCol)} and ${reportDateCol} <= ${until} and ${reportScope}`)
      .orderBy(desc(pumpTestReports.createdAt)),
    db
      .select()
      .from(testRequisitions)
      .where(sql`${testRequisitions.closedAt} is not null and ${inBucket(closedDate)} and ${closedDate} <= ${until} and ${ownOnly}`)
      .orderBy(desc(testRequisitions.closedAt)),
  ]);

  return json({
    bucket,
    raised: raised.map(requisitionToDict),
    reports: reports.map((r) => ({
      id: r.id,
      report_no: r.reportNo,
      model: r.model,
      pump_no: r.pumpNo,
      report_format: r.reportFormat,
      tested_by: r.testedBy,
      test_date: r.testDate,
      created_at: r.createdAt,
      legacy: r.preparedBy === LEGACY_IMPORT_PREPARED_BY,
    })),
    closed: closed.map(requisitionToDict),
  });
}
