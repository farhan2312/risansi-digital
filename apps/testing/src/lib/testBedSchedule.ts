/** Test bed bookings on the Testing Calendar. An event has its own Date (the day it sits on in the
 * calendar), and separately a booking: the test bed it runs on, from a start date and time to an end date
 * and time. Shared by the API (validation, clash check) and the calendar screen (daily utilisation), so
 * both always agree. Client-safe: no DB access here (see lib/bedBooking.ts).
 *
 * Times are wall-clock "HH:MM" on plain calendar days, so all the arithmetic below is on day numbers and
 * minutes -- no time zones involved. */
import { TEST_BEDS } from "@/types/testing";

/** Hours one test bed is available in a working day (09:00 to 17:00) -- what daily utilisation is measured
 * against. A bed booked outside those hours still counts, so a day can go over 100%. */
export const BED_HOURS_PER_DAY = 8;
const BED_MINUTES_PER_DAY = BED_HOURS_PER_DAY * 60;

/** A test can't be booked for longer than this -- catches a mistyped end date. */
export const MAX_TEST_DAYS = 7;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export const isClockTime = (v: unknown): v is string => typeof v === "string" && TIME_RE.test(v);

/** A real calendar day, YYYY-MM-DD. */
export const isIsoDay = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  const m = DAY_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

export const isTestBed = (v: unknown): v is string => typeof v === "string" && (TEST_BEDS as readonly string[]).includes(v);

/** Days since 1970-01-01 -- plain calendar arithmetic. */
const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
};
const minutesOfClock = (hhmm: string) => {
  const m = TIME_RE.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** A booking on its own: bed, start date and time, end date and time. */
export interface Booking {
  test_bed: string | null;
  start_date: string;
  start_time: string | null;
  /** null = the same day as start_date. */
  end_date: string | null;
  end_time: string | null;
}

/** An event's fields as the API returns them (CalendarEvent's own names). */
export interface BookedEventFields {
  test_bed: string | null;
  event_date: string;
  bed_start_date: string | null;
  start_time: string | null;
  end_date: string | null;
  end_time: string | null;
}

/** An event's booking. An event saved before the booking had its own start date used its Date for it. */
export const bookingOf = (e: BookedEventFields): Booking => ({
  test_bed: e.test_bed,
  start_date: e.bed_start_date ?? e.event_date,
  start_time: e.start_time,
  end_date: e.end_date,
  end_time: e.end_time,
});

/** A booked slot in minutes since 1970-01-01 00:00 -- null when the booking has no full start and end
 * (an event from before test beds were tracked) or ends before it starts. */
export const slotOf = (b: Omit<Booking, "test_bed">): { start: number; end: number } | null => {
  if (!isIsoDay(b.start_date) || !b.start_time || !b.end_time) return null;
  const startMin = minutesOfClock(b.start_time);
  const endMin = minutesOfClock(b.end_time);
  if (startMin === null || endMin === null) return null;
  const endDay = b.end_date && isIsoDay(b.end_date) ? b.end_date : b.start_date;
  const start = dayNumber(b.start_date) * 1440 + startMin;
  const end = dayNumber(endDay) * 1440 + endMin;
  return end > start ? { start, end } : null;
};

/** What's wrong with a booking, in words for the form, or null when it is complete and makes sense. */
export const bookingProblem = (b: { test_bed: string; start_date: string; start_time: string; end_date: string; end_time: string }): string | null => {
  if (!isTestBed(b.test_bed)) return `Choose the test bed (${TEST_BEDS.join(", ")}).`;
  if (!isIsoDay(b.start_date)) return "Enter the bed's start date.";
  if (!isClockTime(b.start_time)) return "Enter the start time.";
  if (!isIsoDay(b.end_date)) return "Enter the end date.";
  if (!isClockTime(b.end_time)) return "Enter the end time.";
  const slot = slotOf(b);
  if (!slot) return "The end must be after the start.";
  if (slot.end - slot.start > MAX_TEST_DAYS * 1440) return `A test can't be booked for more than ${MAX_TEST_DAYS} days. Check the end date.`;
  return null;
};

/** The first other event on the same bed whose booking overlaps this one, or null. One test ending at
 * 11:00 and the next starting at 11:00 is not a clash. */
export const findBedClash = <T extends BookedEventFields & { id: string }>(booking: Booking, others: T[], selfId?: string): T | null => {
  const slot = slotOf(booking);
  if (!slot || !booking.test_bed) return null;
  for (const other of others) {
    if (other.id === selfId || other.test_bed !== booking.test_bed) continue;
    const s = slotOf(bookingOf(other));
    if (s && s.start < slot.end && slot.start < s.end) return other;
  }
  return null;
};

/** Minutes `bed` is booked on day `iso`: every booking cut to that day, overlaps merged so a double
 * booking is never counted twice. Events without a bed or full times don't count. */
export const bedMinutesOnDay = (events: BookedEventFields[], bed: string, iso: string): number => {
  const dayStart = dayNumber(iso) * 1440;
  const dayEnd = dayStart + 1440;
  const parts: [number, number][] = [];
  for (const e of events) {
    if (e.test_bed !== bed) continue;
    const s = slotOf(bookingOf(e));
    if (!s) continue;
    const from = Math.max(s.start, dayStart);
    const to = Math.min(s.end, dayEnd);
    if (to > from) parts.push([from, to]);
  }
  parts.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [from, to] of parts) {
    if (from > curEnd) {
      total += curEnd - curStart;
      curStart = from;
      curEnd = to;
    } else if (to > curEnd) {
      curEnd = to;
    }
  }
  return total + (curEnd - curStart);
};

/** Booked minutes as a % of the bed's working day (BED_HOURS_PER_DAY), rounded. */
export const utilisationPct = (minutes: number) => Math.round((minutes / BED_MINUTES_PER_DAY) * 100);

/** "45 min", "2 h", "2 h 30 min". */
export const formatDuration = (minutes: number): string => {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
};

const shortDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** "10:00 – 12:30" for a booking on `onDay` (the day the event is shown on); with dates
 * ("6 Jan 15:00 – 7 Jan 11:00") when it is on another day or runs over several; just the start time when
 * there is no end; null with no start time at all. */
export const formatSlot = (b: Omit<Booking, "test_bed">, onDay?: string): string | null => {
  if (!b.start_time) return null;
  const endDay = b.end_date ?? b.start_date;
  const plain = endDay === b.start_date && (!onDay || onDay === b.start_date);
  if (!b.end_time) return plain ? b.start_time : `${shortDay(b.start_date)} ${b.start_time}`;
  if (plain) return `${b.start_time} – ${b.end_time}`;
  if (endDay === b.start_date) return `${shortDay(b.start_date)} ${b.start_time} – ${b.end_time}`;
  return `${shortDay(b.start_date)} ${b.start_time} – ${shortDay(endDay)} ${b.end_time}`;
};
