import { and, eq, lte, ne, sql } from "drizzle-orm";

import { calendarEventToDict } from "@/lib/api";
import { db } from "@/lib/db";
import { calendarEvents } from "@/lib/db/schema";
import { findBedClash, formatSlot, type BookingFields } from "@/lib/testBedSchedule";

/** Server side of a test bed booking: the event already on the same bed that overlaps this booking,
 * or null. Only events whose days reach this booking's days are read; the overlap itself is decided by
 * findBedClash (lib/testBedSchedule.ts), the same rule the calendar screen uses. */
export async function findBookingClash(booking: BookingFields & { end_date: string }, excludeId?: string) {
  if (!booking.test_bed) return null;
  const conditions = [
    eq(calendarEvents.testBed, booking.test_bed),
    lte(calendarEvents.eventDate, booking.end_date),
    sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.eventDate}) >= ${booking.event_date}`,
  ];
  if (excludeId) conditions.push(ne(calendarEvents.id, excludeId));
  const rows = await db.select().from(calendarEvents).where(and(...conditions));
  return findBedClash(booking, rows.map(calendarEventToDict), excludeId);
}

/** "Bed 2 is already booked for REQ-000123 · H40 (10:00 – 12:00 on 6 Jan). Pick another bed or time." */
export const clashMessage = (bed: string, other: ReturnType<typeof calendarEventToDict>) => {
  const slot = formatSlot(other);
  const sameDay = !other.end_date || other.end_date === other.event_date;
  const [y, m, d] = other.event_date.split("-").map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${bed} is already booked for ${other.title} (${slot ?? ""}${sameDay ? ` on ${day}` : ""}). Pick another bed or time.`;
};
