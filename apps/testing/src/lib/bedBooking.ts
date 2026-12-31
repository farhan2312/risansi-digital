import { and, eq, ne, sql } from "drizzle-orm";

import { calendarEventToDict } from "@/lib/api";
import { db } from "@/lib/db";
import { calendarEvents } from "@/lib/db/schema";
import { findBedClash, formatSlot, type Booking } from "@/lib/testBedSchedule";

/** SQL for an event's booking start / end day (an older event falls back to its Date, like bookingOf). */
export const bookingStartSql = sql`coalesce(${calendarEvents.bedStartDate}, ${calendarEvents.eventDate})`;
export const bookingEndSql = sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.bedStartDate}, ${calendarEvents.eventDate})`;

/** Server side of a test bed booking: the event already on the same bed whose booking overlaps this one,
 * or null. Only bookings whose days reach this booking's days are read; the overlap itself is decided by
 * findBedClash (lib/testBedSchedule.ts), the same rule the calendar screen uses. */
export async function findBookingClash(booking: Booking & { end_date: string }, excludeId?: string) {
  if (!booking.test_bed) return null;
  const conditions = [
    eq(calendarEvents.testBed, booking.test_bed),
    sql`${bookingStartSql} <= ${booking.end_date}`,
    sql`${bookingEndSql} >= ${booking.start_date}`,
  ];
  if (excludeId) conditions.push(ne(calendarEvents.id, excludeId));
  const rows = await db.select().from(calendarEvents).where(and(...conditions));
  return findBedClash(booking, rows.map(calendarEventToDict), excludeId);
}

/** "Bed 2 is already booked for REQ-000123 · H40 (6 Jan 10:00 – 12:00). Pick another bed or time." */
export const clashMessage = (bed: string, other: ReturnType<typeof calendarEventToDict>) => {
  const start = other.bed_start_date ?? other.event_date;
  // Passing a day that never matches makes formatSlot always include the date.
  const slot = formatSlot({ start_date: start, start_time: other.start_time, end_date: other.end_date, end_time: other.end_time }, "");
  return `${bed} is already booked for ${other.title} (${slot ?? start}). Pick another bed or time.`;
};
