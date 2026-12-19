import { desc, eq, ilike, sql } from "drizzle-orm";

import { error, json, pointToDict, reportToDict } from "@/lib/api";
import { getClientIp, logAudit } from "@/lib/audit";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { pumpModels, pumpTestReportPoints, pumpTestReports, testRequisitions, users } from "@/lib/db/schema";
import { REPORT_FIELD_MAP, POINT_FIELD_MAP } from "@/lib/reportFieldMaps";
import { enrichReports } from "@/lib/reportEnrichment";
import { findRequisitionByIdOrNo, type RequisitionRow } from "@/lib/requisitionLookup";
import { missingPumps, pumpCount, reportFormatOf, reportPumpNo } from "@/lib/pumpProgress";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  const { searchParams } = new URL(req.url);
  const model = searchParams.get("model");
  const limit = Math.min(Number(searchParams.get("limit") ?? 200), 500);

  const reports = model
    ? await db.select().from(pumpTestReports).where(ilike(pumpTestReports.model, `%${model}%`)).orderBy(desc(pumpTestReports.createdAt)).limit(limit)
    : await db.select().from(pumpTestReports).orderBy(desc(pumpTestReports.createdAt)).limit(limit);

  return json(await enrichReports(reports));
}

export async function POST(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  if (claims.role === "source") {
    return error("Source team cannot submit test reports.", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }

  const model = body.model;
  if (!model) {
    return error("'model' is required", 400);
  }

  // The caller may pass either the requisition's real uuid or its
  // human-facing requisition_no (a report-fill page's URL, and thus its
  // "which requisition is this for" param, addresses by the latter now) --
  // resolve to the real row once and use ITS id for the actual FK-style
  // storage below, never the raw string the caller sent.
  const requisitionIdOrNo = body.requisitionId ? String(body.requisitionId) : null;
  let requisitionId: string | null = null;
  let requisition: RequisitionRow | null = null;
  // Which pump of the requisition this report is for -- a requisition with
  // Test Qty 3 gets a report per pump per format (the form's Pump 1/2/3 tabs).
  let pumpNo: number | null = null;
  if (requisitionIdOrNo) {
    requisition = await findRequisitionByIdOrNo(requisitionIdOrNo);
    if (!requisition) {
      return error("Requisition not found", 404);
    }
    requisitionId = requisition.id;

    const pumps = pumpCount(requisition.testQty);
    pumpNo = body.pump_no === undefined || body.pump_no === null || body.pump_no === "" ? 1 : Number(body.pump_no);
    if (!Number.isInteger(pumpNo) || pumpNo < 1 || pumpNo > pumps) {
      return error(`Pump ${String(body.pump_no)} is not part of this testing summary (it tests ${pumps} pump${pumps === 1 ? "" : "s"}).`, 400);
    }

    const format = reportFormatOf({ report_format: typeof body.report_format === "string" ? body.report_format : null });
    const existing = await db
      .select({ pumpNo: pumpTestReports.pumpNo, reportFormat: pumpTestReports.reportFormat })
      .from(pumpTestReports)
      .where(eq(pumpTestReports.requisitionId, requisitionId));
    const duplicate = existing.some(
      (r) => reportPumpNo({ pump_no: r.pumpNo }) === pumpNo && reportFormatOf({ report_format: r.reportFormat }) === format
    );
    if (duplicate) {
      const formatLabel = format === "viscosity-chart" ? "Viscosity Correction Chart" : "Observation Sheet";
      return error(`Pump ${pumpNo}'s ${formatLabel} has already been submitted.`, 409);
    }
  }

  const seqResult = await db.execute<{ n: number }>(
    sql`select nextval('pump_test_reports_report_no_seq') as n`
  );
  const reportNo = `TR-${String(seqResult.rows[0].n).padStart(6, "0")}`;

  // "Prepared By" is always the logged-in submitter, computed server-side —
  // never trusted from the request body, and never touched on edit.
  const [submitter] = await db.select().from(users).where(eq(users.id, claims.sub)).limit(1);
  const preparedBy = submitter?.name ?? claims.email;

  const reportValues: Record<string, unknown> = { model, requisitionId, reportNo, preparedBy, pumpNo };
  for (const [snakeKey, camelKey] of Object.entries(REPORT_FIELD_MAP)) {
    if (body[snakeKey] !== undefined && body[snakeKey] !== "") {
      reportValues[camelKey] = body[snakeKey];
    }
  }

  const [report] = await db
    .insert(pumpTestReports)
    .values(reportValues as typeof pumpTestReports.$inferInsert)
    .returning();

  const rawPoints = Array.isArray(body.points) ? (body.points as Record<string, unknown>[]) : [];
  const pointRows = rawPoints.map((point) => {
    const values: Record<string, unknown> = { reportId: report.id };
    for (const [snakeKey, camelKey] of Object.entries(POINT_FIELD_MAP)) {
      if (point[snakeKey] !== undefined) {
        values[camelKey] = point[snakeKey];
      }
    }
    return values as typeof pumpTestReportPoints.$inferInsert;
  });

  const insertedPoints = pointRows.length
    ? await db.insert(pumpTestReportPoints).values(pointRows).returning()
    : [];

  // The requisition closes once every pump it tests has a report (in either
  // format) -- with Test Qty 1 that is this first report, as before.
  if (requisitionId && requisition && requisition.status !== "Closed") {
    const all = await db
      .select({ pumpNo: pumpTestReports.pumpNo, reportFormat: pumpTestReports.reportFormat })
      .from(pumpTestReports)
      .where(eq(pumpTestReports.requisitionId, requisitionId));
    const stillMissing = missingPumps(
      pumpCount(requisition.testQty),
      all.map((r) => ({ pump_no: r.pumpNo, report_format: r.reportFormat }))
    );
    if (stillMissing.length === 0) {
      await db
        .update(testRequisitions)
        .set({ status: "Closed", closedAt: new Date(), updatedAt: new Date() })
        .where(eq(testRequisitions.id, requisitionId));

      // A model typed via the requisition form's "+ Add New Model" option only
      // becomes a shared dropdown suggestion once its testing actually closes.
      await db.insert(pumpModels).values({ model: String(model) }).onConflictDoNothing();
    }
  }

  await logAudit({
    ipAddress: getClientIp(req),
    userId: claims.sub,
    userName: preparedBy,
    userEmail: claims.email,
    eventType: "create",
    entityType: "report",
    entityId: report.id,
    entityLabel: report.reportNo ?? report.model,
  });

  return json(
    {
      ...reportToDict(report),
      points: insertedPoints.map(pointToDict),
    },
    201
  );
}
