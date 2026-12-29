import { query } from "@/lib/db";
import { deptQueueSql, orderStatusSql } from "@/lib/dept-view";
import { repKeys, repMatchSql } from "@/lib/rep-sql";

/** Days after the PI date by which its payment should be in. */
export const PAYMENT_REMINDER_DAYS = 7;

/**
 * Payment statuses that end the reminder: the PI is paid, or (After Receipt)
 * it is not due until the client has the material.
 */
export const PAYMENT_SETTLED_STATUSES = ["Payment Rcvd", "Advance Rcvd", "After Receipt"] as const;

export type PaymentReminder = {
  pi_id: string;
  order_id: string;
  so_no: string;
  client_name: string;
  reps: string;
  pi_no: string;
  pi_date: string;
  pi_value: number | null;
  amount_received: number | null;
  payment_status: string;
  order_status: string;
  days: number;
  remarks: string;
  remarks_by: string;
  remarks_at: string | null;
};

/**
 * The PIs on Proforma Invoice's SOs whose payment has not come in within
 * PAYMENT_REMINDER_DAYS of the PI date: a numbered, dated PI whose status is
 * not settled and whose amount received falls short of its value. A Rep sees
 * only their own SOs (`reps`). Oldest first.
 */
export async function listPaymentReminders(reps?: string[]): Promise<PaymentReminder[]> {
  const params: unknown[] = [PAYMENT_REMINDER_DAYS, [...PAYMENT_SETTLED_STATUSES]];
  const repClause = reps?.length ? `AND ${repMatchSql("o", `$${params.push(repKeys(reps))}`)}` : "";
  const r = await query<PaymentReminder>(
    `SELECT d.id::text AS pi_id, o.id::text AS order_id,
            COALESCE(o.so_no, '') AS so_no, COALESCE(o.client_name, '') AS client_name,
            COALESCE(o.reps, '') AS reps, btrim(d.pi_no) AS pi_no,
            to_char(d.pi_date, 'YYYY-MM-DD') AS pi_date,
            d.pi_value::float8 AS pi_value, d.pi_amount_received::float8 AS amount_received,
            COALESCE(NULLIF(btrim(d.pi_payment_status), ''), '') AS payment_status,
            COALESCE(${orderStatusSql("o")}, '') AS order_status,
            ((now() AT TIME ZONE 'Asia/Kolkata')::date - d.pi_date)::int AS days,
            COALESCE(d.pi_payment_remarks, '') AS remarks,
            COALESCE(d.pi_payment_remarks_by, '') AS remarks_by,
            to_char(d.pi_payment_remarks_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI') AS remarks_at
       FROM order_billing_docs d
       JOIN orders o ON o.id = d.order_id
      WHERE ${deptQueueSql("billing")}
        -- A fully dispatched SO is off the reminder (its payment is Accounts' to follow).
        AND ${orderStatusSql("o")} <> 'Fully dispatch'
        AND NULLIF(btrim(d.pi_no), '') IS NOT NULL
        AND d.pi_date IS NOT NULL
        AND d.pi_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date - $1::int
        AND COALESCE(btrim(d.pi_payment_status), '') <> ALL($2::text[])
        AND NOT (d.pi_value IS NOT NULL AND d.pi_amount_received IS NOT NULL AND d.pi_amount_received >= d.pi_value)
        ${repClause}
      ORDER BY d.pi_date, o.so_no, d.pi_no`,
    params
  );
  return r.rows;
}

/** Writes the follow-up remark on a PI. Returns the stored stamp, or null when the PI is not found. */
export async function savePaymentReminderRemarks(
  piId: string,
  remarks: string,
  by: string
): Promise<{ order_id: string; pi_no: string; before: string; remarks_at: string } | null> {
  const r = await query<{ order_id: string; pi_no: string; before: string; remarks_at: string }>(
    `UPDATE order_billing_docs d
        SET pi_payment_remarks = NULLIF($2, ''),
            pi_payment_remarks_at = CASE WHEN NULLIF($2, '') IS NULL THEN NULL ELSE now() END,
            pi_payment_remarks_by = CASE WHEN NULLIF($2, '') IS NULL THEN NULL ELSE $3 END
       FROM order_billing_docs old
      WHERE d.id = $1 AND old.id = d.id
      RETURNING d.order_id::text AS order_id, COALESCE(d.pi_no, '') AS pi_no,
                COALESCE(old.pi_payment_remarks, '') AS before,
                COALESCE(to_char(d.pi_payment_remarks_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI'), '') AS remarks_at`,
    [piId, remarks, by]
  );
  return r.rows[0] ?? null;
}
