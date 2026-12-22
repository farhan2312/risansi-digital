// TAT, turnaround time (user, 2026-12-11). A pump enquiry is due 48 hours after the day
// it was assigned (the Assigned To date - a reassignment starts it again; user, 2026-12-16,
// was the Enquiry Date), Sundays not counted, as whole days: the end of the 2nd working day
// after it (Monday's is due Wednesday, Friday's and Saturday's Tuesday). A spare has 24 hours
// (the end of the next working day), or 48 hours once its quotation has 25 parts or more
// in all (every part's quantity added up, as typed on the Commercial page). Review > Send
// for mail stops the clock. Each version has its own, from the day it was assigned.
// Hold doesn't stop it - the late reason says why. Sent after the due day needs a
// reason (projects.tat_late_*). Not Quoted / Regret (picked on the Edit form) have none,
// nor enquiries entered before TAT_FROM. The due day is worked out in SQL
// (lib/tat-server.ts) and comes on the list rows as tat_due. Client-safe.

/** Working days for a pump: 48 hours. */
export const TAT_DAYS = 2;
/** Working days for a spare under TAT_SPARE_QTY parts: 24 hours. */
export const TAT_SPARE_DAYS = 1;
/** Working days for a spare of TAT_SPARE_QTY parts or more: 48 hours. */
export const TAT_SPARE_BIG_DAYS = 2;
export const TAT_SPARE_QTY = 25;
/** The rule in words, for headings and hints. */
export const TAT_RULE = "Turnaround time: assigned date to Send for mail, Sundays not counted. Pump 48 h; spare 24 h, or 48 h from 25 parts. Paused while on Hold: the due day moves on by the days held.";
/** Enquiries (versions) entered from this day (IST) have a TAT. */
export const TAT_FROM = "2026-12-11";

/** The TAT filter's values: open ones by where they stand today, sent ones by whether
 *  they went in time. */
export const TAT_STATES = ["On track", "Due today", "Overdue", "Sent on time", "Sent late"] as const;
export type TatState = (typeof TAT_STATES)[number];

/** A day as YYYY-MM-DD in India. */
export const istDay = (d: Date = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

const SUNDAY = 0;
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** Working days after `due` up to and including `day` (Sundays skipped); 0 when day is on or before it. */
export function workingDaysLate(due: string, day: string): number {
  let n = 0;
  for (let d = utc(due), end = utc(day); d < end; ) {
    d = new Date(d.getTime() + 86_400_000);
    if (d.getUTCDay() !== SUNDAY) n += 1;
  }
  return n;
}

/** Where an enquiry stands: sent (released to operation) on or before its due day, or after
 *  it; open and due later, today, or overdue. `late` = working days past the due day. */
export function tatState(due: string, sentAt: string | null, today: string = istDay()): { state: TatState; late: number } {
  if (sentAt) {
    const late = workingDaysLate(due, istDay(new Date(sentAt)));
    return { state: late > 0 ? "Sent late" : "Sent on time", late };
  }
  const late = workingDaysLate(due, today);
  // Due on a Saturday: the Sunday after it isn't counted, so it is still due that day.
  return { state: late > 0 ? "Overdue" : today >= due ? "Due today" : "On track", late };
}

/** How long it took to assign (user, 2026-12-16): working days (Sundays not counted) from the
 *  Enquiry Date to the day it was assigned - the Assigned To date, as TAT starts from it.
 *  0 = the same day (or assigned before the Enquiry Date); null without both dates. */
export function assignDelayDays(enquiryDate: string | null | undefined, assignedAt: string | null | undefined): number | null {
  if (!enquiryDate || !assignedAt) return null;
  return workingDaysLate(enquiryDate.slice(0, 10), istDay(new Date(assignedAt)));
}

/** "Assigned same day" / "Assigned in 2 days". */
export const assignDelayText = (n: number) => (n === 0 ? "Assigned same day" : `Assigned in ${daysText(n)}`);

/** The rule behind it, for hints. */
export const ASSIGN_DELAY_RULE = "Enquiry Date to the date it was assigned, in working days (Sundays not counted).";

/** "48 h" / "72 h". */
export const tatHours = (days: number) => `${days * 24} h`;

/** "1 day" / "3 days". */
export const daysText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
