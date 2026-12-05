import { NextResponse } from 'next/server';
import risansiPool from '@/lib/db-risansi';
import { getCurrentUser, canViewClient } from '@/lib/risansi-auth';

// Pumps for one client, used by the visit-form pump editor.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const clientId = parseInt(searchParams.get('clientId') ?? '', 10);
  if (!Number.isInteger(clientId)) return NextResponse.json({ pumps: [] });

  const user = await getCurrentUser();
  if (!(await canViewClient(user, clientId))) {
    return NextResponse.json({ pumps: [] }, { status: 403 });
  }

  // Installed pumps first, then the ones recorded as removed — the editor shows
  // both, under separate headings, so a rep who removed the wrong pump can see
  // it and put it back. Live is removed_at IS NULL, and live is what every
  // count of the install base reads; the caller splits the two.
  const { rows } = await risansiPool.query(
    `SELECT id, pump_model_plate, pump_sl_no, ec_number, so_number, liquid, capacity, head,
            batch_id::text AS batch_id,
            to_char(removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS removed_at,
            removed_by, removed_reason, removed_on_visit
     FROM client_pumps WHERE client_id = $1
     ORDER BY (removed_at IS NOT NULL), id`,
    [clientId],
  );
  return NextResponse.json({ pumps: rows });
}
