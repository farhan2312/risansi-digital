/**
 * Shared helpers for the route handlers — JSON responses and the snake_case
 * row serializers that match the old function_app.py `_row_to_dict` /
 * `_user_to_dict` conventions the frontend services still expect.
 */
import { NextResponse } from "next/server";

import type * as schema from "./db/schema";

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function error(message: string, status = 400): NextResponse {
  return json({ error: message }, status);
}

/** True when a thrown DB error is a Postgres unique-constraint violation
 * (SQLSTATE 23505). Drizzle wraps the driver error, so the real `code` lives
 * on the `cause` chain rather than the top-level error — check both. */
export function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 5; depth++) {
    if ((e as { code?: string }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

type UserRow = typeof schema.users.$inferSelect;
type ProjectRow = typeof schema.projects.$inferSelect;

/** Mirrors _user_to_dict(): raw snake_case columns, minus password_hash. */
export function userToDict(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    status: u.status,
    reviewed_by: u.reviewedBy,
    reviewed_at: u.reviewedAt,
    created_at: u.createdAt,
  };
}

/** Mirrors _row_to_dict(Project): raw snake_case columns, plus the creator's
 * display name (joined separately — projects.created_by is just a user id). */
export function projectToDict(p: ProjectRow, createdByName?: string | null, assignedToName?: string | null) {
  return {
    order_type: p.orderType,
    order_subtype: p.orderSubtype,
    enquiry_category: p.enquiryCategory,
    completed_on: p.completedOn,
    commercial_completed_on: p.commercialCompletedOn,
    reviewed_at: p.reviewedAt,
    released_to_operation_at: p.releasedToOperationAt,
    first_sent_for_mail_at: p.firstSentForMailAt,
    tat_late_reason_group: p.tatLateReasonGroup,
    tat_late_reason: p.tatLateReason,
    tat_late_remarks: p.tatLateRemarks,
    tat_late_at: p.tatLateAt,
    technical_status_override: p.technicalStatusOverride,
    commercial_status_override: p.commercialStatusOverride,
    version_no: p.versionNo,
    commercial_version_no: p.commercialVersionNo,
    technical_version_no: p.technicalVersionNo,
    version_kind: p.versionKind,
    root_project_id: p.rootProjectId,
    is_latest: p.isLatest,
    revision_note: p.revisionNote,
    assigned_to: p.assignedTo,
    assigned_to_name: assignedToName ?? null,
    assigned_at: p.assignedAt,
    client_primary_rep: p.clientPrimaryRep,
    client_secondary_reps: p.clientSecondaryReps,
    client_market_type: p.clientMarketType,
    client_zone: p.clientZone,
    id: p.id,
    project_code: p.projectCode,
    name: p.name,
    customer_name: p.customerName,
    client_code: p.clientCode,
    industry: p.industry,
    enquiry_date: p.enquiryDate,
    remarks: p.remarks,
    status: p.status,
    created_by: p.createdBy,
    created_by_name: createdByName ?? null,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  };
}

export function toFloat(v: unknown, fallback = 0.0): number {
  if (v === null || v === undefined || v === "") return fallback;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isNaN(n) ? fallback : n;
}
