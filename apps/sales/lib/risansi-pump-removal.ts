/**
 * Naming a pump, and saying when it left.
 *
 * Both the Client 360 panel and the visit form's pump editor show removals, and
 * both have to answer "which pump?" in one line and "when?" without pulling in
 * a date library. The two surfaces used to each have their own answer; this is
 * the one they share, so a removal reads the same wherever it is shown — and
 * the same as the line the server writes into the activity log.
 *
 * No `server-only` here: these are client components.
 */

export interface PumpNameable {
  pump_model_plate?: string | null;
  pump_sl_no?: string | null;
  ec_number?: string | null;
  so_number?: string | null;
}

const t = (v: string | null | undefined) => (v ?? '').trim();

/**
 * "4152 (SR 3307)" — the model, then whichever identity number the row has.
 * Serial first because it is the pump; EC and SO only stand in when there is no
 * serial, which is 167 of the 6,438 rows on file. Every row has a model.
 */
export function pumpOneLine(p: PumpNameable): string {
  const model = t(p.pump_model_plate);
  const id = t(p.pump_sl_no) ? `SR ${t(p.pump_sl_no)}`
           : t(p.ec_number)  ? `EC ${t(p.ec_number)}`
           : t(p.so_number)  ? `SO ${t(p.so_number)}`
           : '';
  const head = model || 'Pump';
  return id ? `${head} (${id})` : head;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "Removed 5 Dec 2026". Hand-rolled from the UTC parts with IST added, not
 * toLocaleDateString: a client component that formats by locale renders one
 * string on the server and another in the browser, and React calls that a
 * hydration mismatch. The complaint trail does the same for the same reason.
 */
export function removedWhen(iso: string | null | undefined): string {
  if (!iso) return 'Removed';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Removed';
  const d = new Date(ms + 5.5 * 60 * 60 * 1000);   // IST
  return `Removed ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
