import { eq } from "drizzle-orm";

import { calendarEventToDict, error, json } from "@/lib/api";
import { getClientIp, logAudit } from "@/lib/audit";
import { AuthError, decodeToken } from "@/lib/auth";
import { clashMessage, findBookingClash } from "@/lib/bedBooking";
import { canManageCalendar } from "@/lib/calendarPermissions";
import { db } from "@/lib/db";
import { calendarEvents } from "@/lib/db/schema";
import { CalendarRuleError, MISSING_LINK_MESSAGE, requireReportFiled, resolveLinkedRequisition } from "@/lib/calendarCompletion";
import { bookingProblem, isClockTime, isIsoDay } from "@/lib/testBedSchedule";
import { CALENDAR_EVENT_STATUSES, CALENDAR_EVENT_TYPES, RESPONSIBLE_PERSONS } from "@/types/testing";

export const dynamic = "force-dynamic";

const FIELD_MAP: Record<string, string> = {
  title: "title",
  model: "model",
  ec_quotation_no: "ecQuotationNo",
  responsible_person: "responsiblePerson",
  status: "status",
  event_date: "eventDate",
  test_bed: "testBed",
  bed_start_date: "bedStartDate",
  start_time: "startTime",
  end_date: "endDate",
  end_time: "endTime",
  notes: "notes",
};

// event_date is here because a booking saved without its own start date starts on the event's Date.
const BOOKING_KEYS = ["test_bed", "event_date", "bed_start_date", "start_time", "end_date", "end_time"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  if (!canManageCalendar(claims.role)) {
    return error("Only an admin or the testing team can update calendar events.", 403);
  }

  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }

  if (body.event_date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.event_date))) {
    return error("'event_date' must be a YYYY-MM-DD date", 400);
  }
  if (body.title !== undefined && !String(body.title).trim()) {
    return error("'title' cannot be blank", 400);
  }
  if (body.responsible_person !== undefined && !RESPONSIBLE_PERSONS.includes(String(body.responsible_person).trim() as (typeof RESPONSIBLE_PERSONS)[number])) {
    return error(`'responsible_person' must be one of: ${RESPONSIBLE_PERSONS.join(", ")}`, 400);
  }
  if (body.status !== undefined && !CALENDAR_EVENT_STATUSES.includes(body.status as never)) {
    return error(`'status' must be one of: ${CALENDAR_EVENT_STATUSES.join(", ")}`, 400);
  }

  // Completing a linked test needs its report. Checked when the status or the link is part of this edit
  // and the result is "Completed + linked" (re-saving an already-completed event is left alone).
  const [existing] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).limit(1);
  if (!existing) return error("Calendar event not found", 404);
  if (body.event_type !== undefined && !(CALENDAR_EVENT_TYPES as readonly string[]).includes(String(body.event_type))) {
    return error(`'event_type' must be one of: ${CALENDAR_EVENT_TYPES.join(", ")}`, 400);
  }
  let linkValue: string | null | undefined;
  try {
    if (body.requisition_no !== undefined) {
      const linked = await resolveLinkedRequisition(body.requisition_no);
      linkValue = linked?.requisitionNo ?? null;
    }
    const finalStatus = body.status !== undefined ? String(body.status) : existing.status;
    const finalType = body.event_type !== undefined ? String(body.event_type) : existing.eventType;
    // A Meeting / Calibration is not a test: it carries no requisition.
    if (finalType !== "Test") linkValue = null;
    const finalLink = linkValue !== undefined ? linkValue : existing.requisitionNo;
    const touched = body.status !== undefined || body.event_type !== undefined || body.requisition_no !== undefined;
    // Every Test names its requisition. Checked whenever the edit touches the type, link or status, so an
    // old unlinked event can still have its notes fixed but can't be moved along without being linked.
    if (touched && finalType === "Test" && !finalLink) return error(MISSING_LINK_MESSAGE, 400);
    const changed =
      (body.status !== undefined && body.status !== existing.status) ||
      (linkValue !== undefined && linkValue !== existing.requisitionNo) ||
      (body.event_type !== undefined && body.event_type !== existing.eventType);
    if (changed && finalType === "Test" && finalStatus === "Completed" && finalLink) {
      const requisition = await resolveLinkedRequisition(finalLink);
      if (requisition) await requireReportFiled(requisition);
    }
  } catch (e) {
    if (e instanceof CalendarRuleError) return error(e.message, e.status);
    throw e;
  }

  // A Failed event must say why (the reason from this edit, or the one already saved); moving off Failed
  // clears it, so a reason never lingers on a Planned / In Testing / Completed event.
  const finalStatus = body.status !== undefined ? String(body.status) : existing.status;
  let failureReasonValue: string | null | undefined;
  if (finalStatus === "Failed") {
    const reason = body.failure_reason !== undefined ? (typeof body.failure_reason === "string" ? body.failure_reason.trim() : "") : (existing.failureReason ?? "").trim();
    if (!reason) return error("Enter the failure reason for a Failed event.", 400);
    if (body.failure_reason !== undefined) failureReasonValue = reason;
  } else if (existing.failureReason !== null || body.failure_reason !== undefined) {
    failureReasonValue = null;
  }

  // The test bed booking as it will be after this edit. Every event needs a full one (bed, start and end
  // date and time) that doesn't overlap another test on the same bed -- except an older event, from
  // before test beds were tracked, that is already Completed or Failed and still has no bed: its bed and
  // times often aren't known any more, so it can be saved as it is (whatever booking fields it does send
  // must still be well-formed).
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const finalOf = (key: (typeof BOOKING_KEYS)[number], current: string | null) => (body[key] !== undefined ? text(body[key]) : (current ?? ""));
  const finalEventDate = finalOf("event_date", existing.eventDate);
  // The booking has its own start date, separate from the event's Date (which it defaults to).
  const finalStartDate = finalOf("bed_start_date", existing.bedStartDate) || finalEventDate;
  const booking = {
    test_bed: finalOf("test_bed", existing.testBed),
    start_date: finalStartDate,
    start_time: finalOf("start_time", existing.startTime),
    end_date: finalOf("end_date", existing.endDate) || finalStartDate,
    end_time: finalOf("end_time", existing.endTime),
  };
  const bookingTouched = BOOKING_KEYS.some((k) => body[k] !== undefined);
  const exempt = !existing.testBed && !booking.test_bed && (finalStatus === "Completed" || finalStatus === "Failed");
  let checkedBooking = false;
  if (exempt) {
    if (booking.start_time && !isClockTime(booking.start_time)) return error("Enter the start time as HH:MM.", 400);
    if (booking.end_time && !isClockTime(booking.end_time)) return error("Enter the end time as HH:MM.", 400);
    if (body.end_date !== undefined && booking.end_date && !isIsoDay(booking.end_date)) return error("'end_date' must be a YYYY-MM-DD date", 400);
    if (body.bed_start_date !== undefined && text(body.bed_start_date) && !isIsoDay(text(body.bed_start_date))) {
      return error("'bed_start_date' must be a YYYY-MM-DD date", 400);
    }
  } else if (bookingTouched || !existing.testBed) {
    const problem = bookingProblem(booking);
    if (problem) return error(problem, 400);
    const clash = await findBookingClash(booking, existing.id);
    if (clash) return error(clashMessage(booking.test_bed, clash), 409);
    checkedBooking = true;
  }

  const values: Record<string, unknown> = {};
  if (failureReasonValue !== undefined) values.failureReason = failureReasonValue;
  if (linkValue !== undefined) values.requisitionNo = linkValue;
  if (body.event_type !== undefined) values.eventType = String(body.event_type);
  for (const [snakeKey, camelKey] of Object.entries(FIELD_MAP)) {
    if (body[snakeKey] === undefined) continue;
    const v = body[snakeKey];
    // "" clears an optional field (model/start_time/end_time/notes) to NULL, same convention as the
    // requisition PATCH route -- title/event_date are validated above and never blank here.
    values[camelKey] = typeof v === "string" && v.trim() === "" && snakeKey !== "title" && snakeKey !== "event_date" ? null : typeof v === "string" ? v.trim() : v;
  }
  // A checked booking is saved whole, so its start and end dates are always stored.
  if (checkedBooking) {
    values.testBed = booking.test_bed;
    values.bedStartDate = booking.start_date;
    values.startTime = booking.start_time;
    values.endDate = booking.end_date;
    values.endTime = booking.end_time;
  }
  values.updatedAt = new Date();

  const [updated] = await db.update(calendarEvents).set(values).where(eq(calendarEvents.id, id)).returning();
  if (!updated) return error("Calendar event not found", 404);

  await logAudit({
    ipAddress: getClientIp(req),
    userId: claims.sub,
    userEmail: claims.email,
    eventType: "update",
    entityType: "calendar_event",
    entityId: updated.id,
    entityLabel: updated.title,
    details: `Changed: ${Object.keys(values).filter((k) => k !== "updatedAt").join(", ") || "nothing"}`,
  });

  return json(calendarEventToDict(updated));
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  if (!canManageCalendar(claims.role)) {
    return error("Only an admin or the testing team can delete calendar events.", 403);
  }

  const { id } = await params;
  const [existing] = await db.select().from(calendarEvents).where(eq(calendarEvents.id, id)).limit(1);
  if (!existing) return error("Calendar event not found", 404);

  await db.delete(calendarEvents).where(eq(calendarEvents.id, id));

  await logAudit({
    ipAddress: getClientIp(req),
    userId: claims.sub,
    userEmail: claims.email,
    eventType: "delete",
    entityType: "calendar_event",
    entityId: existing.id,
    entityLabel: existing.title,
    details: `${existing.eventDate}${existing.model ? ` · ${existing.model}` : ""}`,
  });

  return json({ ok: true });
}
