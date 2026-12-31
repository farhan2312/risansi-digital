import { desc, eq, inArray, sql } from "drizzle-orm";

import { error, json, performanceReviewToDict } from "@/lib/api";
import { getClientIp, logAudit } from "@/lib/audit";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { performanceReviews, pumpTestReportPoints, users } from "@/lib/db/schema";
import { modelDisplayLabel, normalizeModelKey } from "@/lib/modelKey";
import { offsetFor, PAGE_SIZE, parsePage } from "@/lib/pagination";
import { COMPARISON_BASES, compareReports, type ComparisonBasis } from "@/lib/reportComparison";
import { findReportByIdOrNo } from "@/lib/reportLookup";
import { canRecordPerformanceReview } from "@/lib/requisitionPermissions";
import { isView360 } from "@/lib/viewOnly";
import { REVIEW_OUTCOMES, REVIEW_REASON_OTHER, REVIEW_REASONS, type ReviewOutcome } from "@/types/testing";

export const dynamic = "force-dynamic";

const MAX_REMARKS = 2000;
const MAX_ACTION_POINTS = 30;
const MAX_ACTION_POINT_LENGTH = 500;

/** Same matching as every per-pump view: upper-case, letters and digits only (lib/modelKey.ts). */
const modelKeySql = sql`upper(regexp_replace(${performanceReviews.model}, '[^A-Za-z0-9]', '', 'g'))`;

/**
 * GET ?model=H-85 -- every review of that pump, newest first (Compare Reports, the pump's page); anyone signed
 * in may read these, like the pump page itself.
 * GET (no model) -- every review, newest first, 25 a page: the Action Registry's Performance reviews list,
 * so the same people as the Action Registry (Admin, Central Admin, 360° View).
 */
export async function GET(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  const model = new URL(req.url).searchParams.get("model")?.trim();
  if (model) {
    const key = normalizeModelKey(model);
    if (!key) return error("Model is required", 400);
    const rows = await db.select().from(performanceReviews).where(eq(modelKeySql, key)).orderBy(desc(performanceReviews.createdAt)).limit(200);
    return json({ entries: rows.map(performanceReviewToDict) });
  }

  if (claims.role !== "admin" && claims.role !== "central-admin" && !isView360(claims.role)) {
    return error("Only Admin or Central Admin can view every performance review.", 403);
  }
  const page = parsePage(req);
  const [rows, [{ count }]] = await Promise.all([
    db.select().from(performanceReviews).orderBy(desc(performanceReviews.createdAt)).limit(PAGE_SIZE).offset(offsetFor(page)),
    db.select({ count: sql<number>`count(*)::int` }).from(performanceReviews),
  ]);
  return json({ entries: rows.map(performanceReviewToDict), total: count, page, page_size: PAGE_SIZE });
}

/**
 * Records a Performance review of two reports of one pump: the result (Improved / Deteriorated / No change),
 * why, and action points. The figures saved with it are worked out here from both reports' points, the same
 * way Compare Reports shows them (lib/reportComparison.ts), never taken from the request.
 */
export async function POST(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  if (!canRecordPerformanceReview(claims.role)) {
    return error("Only the Testing Team, Central Admin or Admin can record a performance review.", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Invalid request body", 400);
  }

  const oldRef = typeof body.old_report_id === "string" ? body.old_report_id.trim() : "";
  const newRef = typeof body.new_report_id === "string" ? body.new_report_id.trim() : "";
  if (!oldRef || !newRef) return error("Pick the two reports to compare.", 400);

  const basis = body.basis as ComparisonBasis;
  if (!COMPARISON_BASES.includes(basis)) return error("Unknown comparison.", 400);
  let head: number | null = null;
  if (basis === "at_head") {
    head = Number(body.compared_at_head);
    if (body.compared_at_head === null || body.compared_at_head === "" || !Number.isFinite(head) || head <= 0 || head > 1000) {
      return error("Enter the head to compare at.", 400);
    }
  }

  const outcome = body.outcome as ReviewOutcome;
  if (!REVIEW_OUTCOMES.includes(outcome)) return error("Pick whether performance improved, deteriorated or did not change.", 400);

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason && !REVIEW_REASONS.includes(reason)) return error("Pick a reason from the list.", 400);
  if (!reason && outcome !== "No change") return error("Pick why the performance changed.", 400);

  const remarks = typeof body.remarks === "string" ? body.remarks.trim() : "";
  if (remarks.length > MAX_REMARKS) return error(`Remarks can be at most ${MAX_REMARKS} characters.`, 400);
  if (reason === REVIEW_REASON_OTHER && !remarks) return error("Add remarks to say what the other reason is.", 400);

  const actionPoints = Array.isArray(body.action_points)
    ? (body.action_points as unknown[]).map((v) => String(v ?? "").trim()).filter((v) => v !== "")
    : [];
  if (actionPoints.length > MAX_ACTION_POINTS) return error(`At most ${MAX_ACTION_POINTS} action points.`, 400);
  if (actionPoints.some((p) => p.length > MAX_ACTION_POINT_LENGTH)) {
    return error(`Each action point can be at most ${MAX_ACTION_POINT_LENGTH} characters.`, 400);
  }

  const [older, newer] = await Promise.all([findReportByIdOrNo(oldRef), findReportByIdOrNo(newRef)]);
  if (!older || !newer) return error("Report not found", 404);
  if (older.id === newer.id) return error("Pick two different reports.", 400);
  if (normalizeModelKey(older.model) !== normalizeModelKey(newer.model)) {
    return error("Both reports have to be of the same pump model.", 400);
  }

  const points = await db.select().from(pumpTestReportPoints).where(inArray(pumpTestReportPoints.reportId, [older.id, newer.id]));
  const comparable = (reportId: string) =>
    points
      .filter((p) => p.reportId === reportId)
      .map((p) => ({
        rpm: p.rpm,
        head_kgcm2: p.headKgcm2,
        capacity_calculated_m3hr: p.capacityCalculatedM3hr,
        power_calculated_kw: p.powerCalculatedKw,
        volumetric_efficiency: p.volumetricEfficiency,
        mechanical_efficiency: p.mechanicalEfficiency,
      }));
  const figures = compareReports(comparable(older.id), comparable(newer.id), basis, head);

  const [recorder] = await db.select({ name: users.name }).from(users).where(eq(users.id, claims.sub)).limit(1);
  const recordedByName = recorder?.name ?? claims.email;

  const [row] = await db
    .insert(performanceReviews)
    .values({
      model: modelDisplayLabel([newer, older]),
      oldReportId: older.id,
      oldReportNo: older.reportNo,
      newReportId: newer.id,
      newReportNo: newer.reportNo,
      basis: figures.basis,
      comparedAtHead: figures.head === null ? null : String(figures.head),
      figures,
      outcome,
      reason: reason || null,
      remarks: remarks || null,
      actionPoints: actionPoints.length ? actionPoints.join("\n") : null,
      recordedBy: claims.sub,
      recordedByName,
    } as typeof performanceReviews.$inferInsert)
    .returning();

  await logAudit({
    ipAddress: getClientIp(req),
    userId: claims.sub,
    userName: recordedByName,
    userEmail: claims.email,
    eventType: "create",
    entityType: "performance_review",
    entityId: row.id,
    entityLabel: row.model,
    details: `Performance review: ${older.reportNo ?? older.id} vs ${newer.reportNo ?? newer.id} -- ${outcome}${reason ? ` (${reason})` : ""}`,
  });

  return json(performanceReviewToDict(row), 201);
}
