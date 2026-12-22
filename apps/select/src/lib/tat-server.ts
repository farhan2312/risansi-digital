// TAT in SQL (lib/tat.ts has the rule): the due day and the TAT filter. Outer columns are
// written as projects.*, so it works inside a select on projects (and one joined to its
// tags). Server-only.
import { sql, type SQL } from "drizzle-orm";

import { TAT_DAYS, TAT_FROM, TAT_SPARE_BIG_DAYS, TAT_SPARE_DAYS, TAT_SPARE_QTY, TAT_STATES, type TatState } from "./tat";

/** Constants written into the SQL as they are (they are ours, not input). */
const num = (n: number) => sql.raw(String(Math.trunc(n)));

/** A json value as an array, else empty (so a malformed quote can't break a list). */
const arr = (v: string) => sql.raw(`CASE WHEN jsonb_typeof(${v}) = 'array' THEN ${v} ELSE '[]'::jsonb END`);

/** A spare quotation's parts, every quantity added up. */
const spareQtySql = sql`(
  SELECT coalesce(sum((l->>'qty')::numeric), 0)
  FROM jsonb_array_elements(${arr("projects.spare_quote->'models'")}) m,
       jsonb_array_elements(${arr("m->'lines'")}) l
  WHERE jsonb_typeof(l->'qty') = 'number'
)`;

/** A pump 2 working days; a spare 1, or 2 from 25 parts (user, 2026-12-11). */
export const tatDaysSql = sql<number>`(CASE WHEN coalesce(projects.order_type, '') <> 'spare' THEN ${num(TAT_DAYS)}
  WHEN ${spareQtySql} >= ${num(TAT_SPARE_QTY)} THEN ${num(TAT_SPARE_BIG_DAYS)} ELSE ${num(TAT_SPARE_DAYS)} END)`;

/** The day the clock starts: the day (IST) it was assigned - the Assigned To column's date,
 *  so a reassignment starts it again (user, 2026-12-16; was the Enquiry Date). */
const startDaySql = sql`(projects.assigned_at at time zone 'Asia/Kolkata')::date`;
/** The start day as YYYY-MM-DD, or null - for the Dashboard's average days. */
export const tatStartSql = sql<string | null>`to_char(${startDaySql}, 'YYYY-MM-DD')`;

const todaySql = sql`(now() at time zone 'Asia/Kolkata')::date`;
// TAT stops at the first send for mail: a Reopen and sending again don't move it (user, 2026-12-18).
const sentDaySql = sql`(projects.first_sent_for_mail_at at time zone 'Asia/Kolkata')::date`;

/** Working days the TAT was paused on Hold (user, 2026-12-22): each day after the hold began
 *  (and after the assigned day) up to the day of the next Clear - today while still on Hold -
 *  and no later than the first send; Sundays not counted. Held and cleared the same day
 *  pauses nothing. Hold rows one after another (a new reason) run on as one hold. */
export const tatPausedSql = sql<number>`(SELECT count(DISTINCT d)::int FROM (
    SELECT c.status, (c.created_at at time zone 'Asia/Kolkata')::date AS lo,
      coalesce((lead(c.created_at) OVER (ORDER BY c.created_at) at time zone 'Asia/Kolkata')::date, ${todaySql}) AS hi
    FROM enquiry_clearance c WHERE c.project_id = projects.id
  ) h, generate_series(greatest(h.lo, ${startDaySql}) + 1, least(h.hi, coalesce(${sentDaySql}, ${todaySql})), interval '1 day') d
  WHERE h.status = 'Hold' AND extract(isodow from d) <> 7)`;

/** The due day without Hold (a date), or null: not assigned, Not Quoted / Regret, or entered
 *  before TAT_FROM. n working days after the assigned day: n days, one more when a Sunday falls
 *  in them (n is at most 6, so at most one does). The first Sunday after day d is 7 - (isodow % 7)
 *  days on. Never a Sunday. */
const baseDueDateSql = sql`(CASE
  WHEN projects.assigned_at IS NULL
    OR coalesce(projects.technical_status_override, '') IN ('Not Quoted', 'Regret')
    OR coalesce(projects.commercial_status_override, '') IN ('Not Quoted', 'Regret')
    OR (projects.created_at at time zone 'Asia/Kolkata')::date < DATE ${sql.raw(`'${TAT_FROM}'`)} THEN NULL
  ELSE ${startDaySql} + ${tatDaysSql}
    + (CASE WHEN 7 - (extract(isodow from ${startDaySql})::int % 7) <= ${tatDaysSql} THEN 1 ELSE 0 END)
END)`;

/** The due day (a date), or null: moved on by the working days paused on Hold (p): p days, and
 *  a day more for each Sunday they cross - (Mon = 0 .. Sat = 5) + p, over 6. */
export const tatDueDateSql = sql`(SELECT x.b + x.p + ((extract(isodow from x.b)::int - 1 + x.p) / 6)
  FROM (SELECT ${baseDueDateSql} AS b, ${tatPausedSql} AS p) x)`;

/** The due day as YYYY-MM-DD (text, so it isn't read back as a time), or null. */
export const tatDueSql = sql<string | null>`to_char(${tatDueDateSql}, 'YYYY-MM-DD')`;

/** Past the due day, by working days: after it, but not just the Sunday after it. */
const lateOn = (day: SQL) => sql`(${day} > ${tatDueDateSql} AND NOT (${day} = ${tatDueDateSql} + 1 AND extract(isodow from ${day}) = 7))`;

const sent = sql`projects.first_sent_for_mail_at IS NOT NULL`;
const open = sql`projects.first_sent_for_mail_at IS NULL`;

const TAT_SQL: Record<TatState, SQL> = {
  "On track": sql`(${open} AND ${todaySql} < ${tatDueDateSql})`,
  "Due today": sql`(${open} AND ${todaySql} >= ${tatDueDateSql} AND NOT ${lateOn(todaySql)})`,
  Overdue: sql`(${open} AND ${lateOn(todaySql)})`,
  "Sent on time": sql`(${sent} AND NOT ${lateOn(sentDaySql)})`,
  "Sent late": sql`(${sent} AND ${lateOn(sentDaySql)})`,
};

/** The TAT filter: any of the picked states (enquiries with no TAT match none). */
export function tatFilterSql(picked: string[]): SQL | null {
  const parts = picked.map((p) => TAT_SQL[p as TatState]).filter(Boolean);
  return parts.length ? sql`(${tatDueDateSql} IS NOT NULL AND (${sql.join(parts, sql` OR `)}))` : null;
}

/** Where it stands (a TAT_STATES value), or null with no TAT - for the Dashboard. */
export const tatStateSql = sql<TatState | null>`(CASE WHEN ${tatDueDateSql} IS NULL THEN NULL
  ${sql.join(
    TAT_STATES.map((s) => sql`WHEN ${TAT_SQL[s]} THEN ${sql.raw(`'${s}'`)}`),
    sql` `,
  )} END)`;

/** Today and an enquiry's due day, for Send to operation. late = sending today is past it. */
export const tatNowColumns = {
  tatDue: tatDueSql,
  tatDays: tatDaysSql,
  tatLateToday: sql<boolean>`coalesce(${lateOn(todaySql)}, false)`,
};
