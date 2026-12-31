"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, CircleCheck, FileText, Info, Loader2, Trash2, TriangleAlert } from "lucide-react";
import NativeSelect from "@/components/ui/NativeSelect";
import { Button } from "@/components/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Input } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { createCalendarEvent, listCalendarEcOptions, listCalendarRequisitionOptions, updateCalendarEvent } from "@/services/calendarService";
import { getRequisition, listPumpModels } from "@/services/testingService";
import { formatDate, targetDateFor } from "@/lib/formUtils";
import { powerLabel } from "@/lib/requirementCheck";
import { bookingProblem, formatDuration, slotOf } from "@/lib/testBedSchedule";
import {
  CALENDAR_EVENT_STATUSES,
  RESPONSIBLE_PERSONS,
  TEST_BEDS,
  type CalendarEcOption,
  type CalendarEvent,
  type CalendarEventStatus,
  type CalendarEventType,
  type CalendarRequisitionOption,
  type TestRequisition,
} from "@/types/testing";

interface CalendarEventModalProps {
  /** Editing this event, or null when creating a new one. */
  event: CalendarEvent | null;
  /** Pre-fills the date field when creating (the day the user clicked "+" on). */
  defaultDate?: string;
  /** Pre-fills the test bed when creating from a bed's row. */
  defaultBed?: string;
  /** false = every field is read-only, Close is the only action. */
  canManage: boolean;
  onClose: () => void;
  onSaved: () => void;
  onRequestDelete: (event: CalendarEvent) => void;
}

const errorMessage = (err: unknown, fallback: string): string => {
  const response = (err as { response?: { data?: { error?: string } } })?.response;
  return response?.data?.error ?? fallback;
};

const dash = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "-" : String(v));
const withUnit = (v: number | null | undefined, unit: string | null | undefined) => (v === null || v === undefined ? "-" : `${v}${unit ? ` ${unit}` : ""}`);

/** Read-only view of the picked requisition: every intake field, so nobody has to leave the form to look. */
const RequisitionSummary = ({ r }: { r: TestRequisition }) => {
  const target = targetDateFor(r);
  const rows: [string, string][] = [
    ["Requisition No.", dash(r.requisition_no)],
    ["Status", dash(r.status)],
    ["Model", dash(r.model)],
    ["Category", dash(r.category)],
    ["EC / Quotation / Offer No.", dash(r.ec_quotation_no)],
    ["Offer Date", r.offer_date ? formatDate(r.offer_date) : "-"],
    ["Responsible Person", dash(r.responsible_person)],
    ["Source Team", dash(r.source_team)],
    ["Submitted By", dash(r.submitted_by)],
    ["Date of Requisition", r.date_of_requisition ? formatDate(r.date_of_requisition) : "-"],
    ["Target Date", target ? `${formatDate(target.date)}${target.isAuto ? " (auto)" : ""}` : "-"],
    ["Test Qty", dash(r.test_qty)],
    ["QTH", dash(r.qth)],
    ["Specific Gravity", dash(r.specific_gravity)],
    ["Power", powerLabel(r)],
    ["Head", withUnit(r.head_kgcm2, r.head_unit)],
    ["RPM / Motor RPM", `${dash(r.rpm)} / ${dash(r.motor_rpm)}`],
    ["Required Capacity", withUnit(r.req_capacity, r.req_capacity_unit)],
    ["Retest Needed", r.retest_needed === null ? "-" : r.retest_needed ? "Yes" : "No"],
    ["Remarks", dash(r.general_remarks)],
  ];
  return (
    <div className="mt-1 rounded-lg border border-border bg-secondary/60 p-3.5">
      <div className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Requisition details</div>
      <dl className="m-0 grid grid-cols-[1fr_1.2fr] gap-x-3 gap-y-1.5 text-[12.5px]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="m-0 min-w-0 font-semibold break-words text-text-h">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

const INPUT = "h-10 bg-card disabled:opacity-70";
const TEXTAREA =
  "w-full min-w-0 resize-none rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-70";

/** A label over its control, with an "optional" note or a required star. */
const Field = ({ label, htmlFor, optional, required, children }: { label: string; htmlFor: string; optional?: boolean; required?: boolean; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1.5">
    <label htmlFor={htmlFor} className="text-[13px] font-semibold text-foreground">
      {label}
      {required && <span className="text-neg"> *</span>}
      {optional && <span className="ml-1 text-xs font-normal text-text-faint">(optional)</span>}
    </label>
    {children}
  </div>
);

/** Create/edit/view for one Testing Calendar event. `canManage` means "may edit this form": an admin for an
 * existing event, an admin or testing-team member for a new one. Anyone else sees the same layout read-only, since the calendar itself is visible to
 * the whole portal. EC / Quotation No. is searchable against every number already on a requisition or
 * report, and picking one fills in Model when that is still empty. */
const CalendarEventModal = ({ event, defaultDate, defaultBed, canManage, onClose, onSaved, onRequestDelete }: CalendarEventModalProps) => {
  const [title, setTitle] = useState(event?.title ?? "");
  const [model, setModel] = useState(event?.model ?? "");
  const [ecNo, setEcNo] = useState(event?.ec_quotation_no ?? "");
  const [person, setPerson] = useState<string>(event?.responsible_person ?? RESPONSIBLE_PERSONS[0]);
  const [status, setStatus] = useState<CalendarEventStatus>(event?.status ?? "Planned");
  // Every calendar event is a Test, linked to a requisition (CALENDAR_EVENT_TYPES).
  const eventType: CalendarEventType = "Test";
  const isTest = eventType === "Test";
  // The event's own Date: the day it sits on in the calendar.
  const [eventDate, setEventDate] = useState(event?.event_date ?? defaultDate ?? "");
  // The test bed booking, separate from the Date: bed, start date + time, end date + time
  // (lib/testBedSchedule.ts). The bed's start date follows the Date, and the end date follows the start
  // date, until each is changed by hand -- most tests run on their Date and finish the same day.
  const initialBedStart = event?.bed_start_date ?? event?.event_date ?? defaultDate ?? "";
  const [testBed, setTestBed] = useState(event?.test_bed ?? defaultBed ?? "");
  const [bedStartDate, setBedStartDate] = useState(initialBedStart);
  const [bedStartTouched, setBedStartTouched] = useState(!!event?.bed_start_date && event.bed_start_date !== event.event_date);
  const [startTime, setStartTime] = useState(event?.start_time ?? "");
  const [endDate, setEndDate] = useState(event?.end_date ?? initialBedStart);
  const [endDateTouched, setEndDateTouched] = useState(!!event?.end_date && event.end_date !== initialBedStart);
  const [endTime, setEndTime] = useState(event?.end_time ?? "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  // Required while the status is Failed; not sent for any other status.
  const [failureReason, setFailureReason] = useState(event?.failure_reason ?? "");
  const isFailed = status === "Failed";

  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [ecOptions, setEcOptions] = useState<CalendarEcOption[]>([]);
  // Requisition No. search (New Event only): type or pick a number and the whole requisition is shown.
  const [reqNo, setReqNo] = useState(event?.requisition_no ?? "");
  const [reqOptions, setReqOptions] = useState<CalendarRequisitionOption[]>([]);
  const [reqDetails, setReqDetails] = useState<TestRequisition | null>(null);
  const [reqLoading, setReqLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    listPumpModels()
      .then(setModelOptions)
      .catch(() => {});
    listCalendarEcOptions()
      .then(setEcOptions)
      .catch(() => {});
    listCalendarRequisitionOptions()
      .then(setReqOptions)
      .catch(() => {});
  }, [canManage]);

  // An event that is already linked: load its requisition so we know whether the test report is filed.
  useEffect(() => {
    if (!event?.requisition_no) return;
    let cancelled = false;
    setReqLoading(true);
    getRequisition(event.requisition_no)
      .then((full) => {
        if (!cancelled) setReqDetails(full);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReqLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [event?.requisition_no]);

  const changeBedStartDate = (value: string) => {
    setBedStartDate(value);
    if (!endDateTouched || !endDate || (value && endDate < value)) setEndDate(value);
  };
  const changeEventDate = (value: string) => {
    setEventDate(value);
    if (!bedStartTouched) changeBedStartDate(value);
  };

  // An older event (from before test beds were tracked) that is already Completed or Failed and has no
  // bed can be saved without a booking -- the same exception the API makes. Every other event needs one.
  const bookingOptional = !!event && !event.test_bed && !testBed && (status === "Completed" || status === "Failed");
  const slot = slotOf({ start_date: bedStartDate, start_time: startTime, end_date: endDate, end_time: endTime });

  // The linked requisition (once loaded). Completing a linked test needs its report to be filed first.
  const linkedNo = reqDetails?.requisition_no ?? "";
  const reportFiled = (reqDetails?.reports?.length ?? 0) > 0;
  const needsReport = isTest && status === "Completed" && !!linkedNo && !reportFiled && !reqLoading;

  const reqMatch = (value: string) => reqOptions.find((o) => o.requisition_no.toLowerCase() === value.trim().toLowerCase());

  /** Typing or picking a requisition number: load the full record, show it, and carry its Model, EC /
   * Quotation No. and Responsible Person into the form (Title too while it is still empty). */
  const handleReqChange = async (value: string) => {
    setReqNo(value);
    const match = reqMatch(value);
    if (!match) {
      setReqDetails(null);
      return;
    }
    setReqLoading(true);
    try {
      const full = await getRequisition(match.requisition_no);
      setReqDetails(full);
      setModel(full.model);
      if (full.ec_quotation_no) setEcNo(full.ec_quotation_no);
      if (full.responsible_person && (RESPONSIBLE_PERSONS as readonly string[]).includes(full.responsible_person)) setPerson(full.responsible_person);
      setTitle((t) => (t.trim() ? t : `${match.requisition_no} · ${full.model}`));
    } catch {
      setReqDetails(null);
      setFormError("Could not load that requisition.");
    } finally {
      setReqLoading(false);
    }
  };

  const handleEcChange = (value: string) => {
    setEcNo(value);
    // An exact pick from the list carries its model along -- only fills Model when it is still empty,
    // so it never overwrites something already typed.
    const match = ecOptions.find((o) => o.ec_quotation_no === value.trim());
    if (match?.model && !model.trim()) setModel(match.model);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!title.trim()) {
      setFormError("Title is required.");
      return;
    }
    if (!eventDate) {
      setFormError("Date is required.");
      return;
    }
    if (!bookingOptional) {
      const problem = bookingProblem({ test_bed: testBed, start_date: bedStartDate, start_time: startTime, end_date: endDate, end_time: endTime });
      if (problem) {
        setFormError(problem);
        return;
      }
    }
    if (isTest && !linkedNo) {
      setFormError("Pick the requisition this test is for (Requisition No.).");
      return;
    }
    if (needsReport) {
      setFormError(`Fill the test report for ${linkedNo} first -- a test is completed by filing its report.`);
      return;
    }
    if (isFailed && !failureReason.trim()) {
      setFormError("Failure reason is required when the status is Failed.");
      return;
    }
    setFormError("");
    setIsSubmitting(true);
    try {
      const payload = {
        event_type: eventType,
        requisition_no: isTest ? linkedNo : "",
        title: title.trim(),
        event_date: eventDate,
        model,
        ec_quotation_no: ecNo,
        responsible_person: person,
        status,
        test_bed: testBed,
        bed_start_date: bedStartDate,
        start_time: startTime,
        end_date: endDate,
        end_time: endTime,
        notes,
        failure_reason: isFailed ? failureReason.trim() : "",
      };
      if (event) await updateCalendarEvent(event.id, payload);
      else await createCalendarEvent(payload);
      onSaved();
    } catch (err) {
      setFormError(errorMessage(err, event ? "Could not update the event." : "Could not create the event."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const heading = canManage ? (event ? "Edit Event" : "New Event") : "Event Details";
  // A wide, two-column form when the requisition panel is shown (the requisition on the left, the event on
  // the right); a narrower single column for the view-only version, which has no requisition panel.
  const twoColumn = canManage && isTest;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={cn(
          "max-h-[92vh] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] gap-0 overflow-y-auto bg-card p-0",
          twoColumn ? "sm:max-w-5xl" : "sm:max-w-2xl"
        )}
      >
        <DialogHeader className="border-b border-border px-6 py-4 text-left">
          <DialogTitle className="flex items-center gap-2.5 text-lg font-bold text-text-h">
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
              <CalendarDays className="size-4" />
            </span>
            {heading}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {canManage ? "A test booked on a test bed, linked to its requisition." : "View only -- the testing team and admins maintain this calendar."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col">
          <div className={cn("grid gap-6 px-6 py-6", twoColumn && "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8")}>
            {formError && (
              <div
                className={cn("flex items-start gap-2 rounded-lg border border-neg/30 bg-neg-soft px-3.5 py-2.5 text-[13px] font-medium text-neg-strong", twoColumn && "lg:col-span-2")}
                role="alert"
              >
                <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
                {formError}
              </div>
            )}

            {twoColumn && (
              <div className="flex min-w-0 flex-col gap-4">
                <Field label="Requisition No." htmlFor="cal-event-req" required>
                  <Input
                    id="cal-event-req"
                    type="text"
                    value={reqNo}
                    onChange={(e) => handleReqChange(e.target.value)}
                    list="cal-event-req-options"
                    autoComplete="off"
                    className={INPUT}
                    placeholder="Search or type, e.g. REQ-000035"
                  />
                  <datalist id="cal-event-req-options">
                    {reqOptions.map((o) => (
                      <option key={o.requisition_no} value={o.requisition_no}>
                        {o.model}
                        {o.ec_quotation_no ? ` · ${o.ec_quotation_no}` : ""} · {o.status}
                      </option>
                    ))}
                  </datalist>
                  {reqNo.trim() && !reqMatch(reqNo) && reqOptions.length > 0 && (
                    <p className="m-0 text-xs text-muted-foreground">No requisition with this number yet. Keep typing or pick one from the list.</p>
                  )}
                  {reqLoading && (
                    <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      Loading requisition…
                    </p>
                  )}
                  {reqDetails && <RequisitionSummary r={reqDetails} />}
                  {linkedNo && (
                    <p className={cn("m-0 flex items-start gap-1.5 text-xs", reportFiled ? "text-pos-strong" : "text-muted-foreground")}>
                      {reportFiled ? <CircleCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" /> : <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
                      {reportFiled
                        ? "The test report for this requisition is filed, so the test can be marked Completed."
                        : "A test is completed by filing its report. Until it is filed this event can't be marked Completed."}
                    </p>
                  )}
                </Field>
              </div>
            )}

            <div className={cn("flex min-w-0 flex-col gap-5", twoColumn && "lg:border-l lg:border-border lg:pl-8")}>
              <Field label="Title" htmlFor="cal-event-title">
                <Input id="cal-event-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canManage} className={INPUT} placeholder="e.g. H40 retest, panel calibration" />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="EC / Quotation No." htmlFor="cal-event-ec" optional>
                  <Input
                    id="cal-event-ec"
                    type="text"
                    list="cal-event-ec-options"
                    value={ecNo}
                    onChange={(e) => handleEcChange(e.target.value)}
                    disabled={!canManage}
                    className={INPUT}
                    placeholder="Search EC or quotation no."
                    autoComplete="off"
                  />
                  <datalist id="cal-event-ec-options">
                    {ecOptions.map((o) => (
                      <option key={o.ec_quotation_no} value={o.ec_quotation_no}>
                        {o.model ?? ""}
                      </option>
                    ))}
                  </datalist>
                </Field>

                <Field label="Model" htmlFor="cal-event-model" optional>
                  <Input
                    id="cal-event-model"
                    type="text"
                    list="cal-event-model-options"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    disabled={!canManage}
                    className={INPUT}
                    placeholder="Which pump, if any"
                  />
                  <datalist id="cal-event-model-options">
                    {modelOptions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </Field>
              </div>

              {needsReport && (
                <div className="rounded-lg border border-warn/40 bg-warn-soft px-3.5 py-3 text-[13px] text-text-h" role="alert">
                  <p className="m-0 flex items-start gap-2">
                    <TriangleAlert className="mt-px size-4 shrink-0 text-warn" aria-hidden="true" />
                    <span>
                      <strong>Fill the completion report first.</strong> To mark {linkedNo} Completed, the test report has to be filed.
                    </span>
                  </p>
                  <Button asChild size="sm" className="mt-2.5 ml-6">
                    <Link href={`/requisitions/${linkedNo}/report`}>
                      <FileText />
                      Fill the report
                    </Link>
                  </Button>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Date" htmlFor="cal-event-date" required>
                  <Input id="cal-event-date" type="date" value={eventDate} onChange={(e) => changeEventDate(e.target.value)} disabled={!canManage} className={INPUT} />
                </Field>
                <Field label="Assigned to" htmlFor="cal-event-person">
                  <NativeSelect id="cal-event-person" value={person} onChange={(e) => setPerson(e.target.value)} disabled={!canManage}>
                    {RESPONSIBLE_PERSONS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Status" htmlFor="cal-event-status">
                  <NativeSelect id="cal-event-status" value={status} onChange={(e) => setStatus(e.target.value as CalendarEventStatus)} disabled={!canManage}>
                    {CALENDAR_EVENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s === "Failed" ? "Failed (needs a reason)" : s}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              </div>

              {isFailed && (
                <div className="flex flex-col gap-1.5 rounded-lg border border-neg/30 bg-neg-soft px-3.5 py-3">
                  <label htmlFor="cal-event-failure" className="text-[13px] font-semibold text-neg-strong">
                    Failure reason <span aria-hidden="true">*</span>
                  </label>
                  <textarea
                    id="cal-event-failure"
                    value={failureReason}
                    onChange={(e) => setFailureReason(e.target.value)}
                    disabled={!canManage}
                    required
                    rows={3}
                    placeholder="Why did this test fail? e.g. head not achieved, seal leakage, motor tripped"
                    className={cn(TEXTAREA, "border-neg/40 focus-visible:border-neg focus-visible:ring-neg/25")}
                  />
                  {canManage && <p className="m-0 text-xs text-neg-strong">Required -- this event will show on the calendar as a failed testing event.</p>}
                </div>
              )}

              <fieldset className="m-0 flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-secondary/40 p-3.5">
                <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Test bed booking</legend>
                <Field label="Test bed" htmlFor="cal-event-bed" required={!bookingOptional} optional={bookingOptional}>
                  <NativeSelect id="cal-event-bed" value={testBed} onChange={(e) => setTestBed(e.target.value)} disabled={!canManage}>
                    <option value="">{bookingOptional ? "Not recorded" : "Choose a bed"}</option>
                    {TEST_BEDS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Start date" htmlFor="cal-event-bed-start" required={!bookingOptional} optional={bookingOptional}>
                    <Input
                      id="cal-event-bed-start"
                      type="date"
                      value={bedStartDate}
                      onChange={(e) => {
                        changeBedStartDate(e.target.value);
                        setBedStartTouched(true);
                      }}
                      disabled={!canManage}
                      className={INPUT}
                    />
                  </Field>
                  <Field label="Start time" htmlFor="cal-event-start" required={!bookingOptional} optional={bookingOptional}>
                    <Input id="cal-event-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} disabled={!canManage} className={INPUT} />
                  </Field>
                  <Field label="End date" htmlFor="cal-event-end-date" required={!bookingOptional} optional={bookingOptional}>
                    <Input
                      id="cal-event-end-date"
                      type="date"
                      value={endDate}
                      min={bedStartDate || undefined}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        setEndDateTouched(true);
                      }}
                      disabled={!canManage}
                      className={INPUT}
                    />
                  </Field>
                  <Field label="End time" htmlFor="cal-event-end" required={!bookingOptional} optional={bookingOptional}>
                    <Input id="cal-event-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} disabled={!canManage} className={INPUT} />
                  </Field>
                </div>
                {slot ? (
                  <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Info className="size-3.5 shrink-0" aria-hidden="true" />
                    Runs for <strong className="font-semibold text-text-h">{formatDuration(slot.end - slot.start)}</strong>
                    {testBed ? ` on ${testBed}` : ""}. Two tests can&apos;t overlap on the same bed.
                  </p>
                ) : bookingOptional ? (
                  <p className="m-0 flex items-start gap-1.5 text-xs text-muted-foreground">
                    <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    This test was recorded before test beds were tracked, so its bed and times are optional.
                  </p>
                ) : (
                  canManage && (
                    <p className="m-0 text-xs text-muted-foreground">
                      The bed&apos;s start date follows the Date, and the end date follows the start date. Change them only if the bed is used on another day or past midnight.
                    </p>
                  )
                )}
              </fieldset>

              <Field label="Notes" htmlFor="cal-event-notes" optional>
                <textarea id="cal-event-notes" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!canManage} rows={3} className={TEXTAREA} />
              </Field>

              {event && (
                <p className="m-0 text-xs text-text-faint">
                  Added by {event.created_by_name}
                  {event.updated_at !== event.created_at ? " · edited since" : ""}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border bg-secondary/40 px-6 py-3.5">
            <div>
              {canManage && event && (
                <Button type="button" variant="outline" className="border-neg/30 bg-neg-soft text-neg-strong hover:bg-neg hover:text-white" onClick={() => onRequestDelete(event)}>
                  <Trash2 />
                  Delete
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="bg-card" onClick={onClose}>
                {canManage ? "Cancel" : "Close"}
              </Button>
              {canManage && (
                <Button type="submit" disabled={isSubmitting || needsReport} title={needsReport ? "File the test report first" : undefined}>
                  {isSubmitting && <Loader2 className="animate-spin" />}
                  {isSubmitting ? "Saving…" : event ? "Save Changes" : "Create Event"}
                </Button>
              )}
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default CalendarEventModal;
