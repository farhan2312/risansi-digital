'use server';

/**
 * Who may use the Sales Portal assistant.
 *
 * Gate 2 of the two in lib/risansi-chatbot.ts: a sysadmin may change the list,
 * and the list itself is a separate value that starts at sysadmin only. The
 * two being separate is the point. If this action read the setting to decide
 * who may call it, one bad edit would lock everybody out of the only screen
 * that could undo it.
 */

import { revalidatePath } from 'next/cache';
import risansiPool from '@/lib/db-risansi';
import { getSession } from '@/lib/risansi-auth';
import { recordAudit } from '@/lib/audit';
import {
  CHATBOT_ELIGIBLE_ROLES, CHATBOT_ROLES_KEY, formatRoleList, maySetChatbotRoles, parseRoleList,
} from '@/lib/risansi-chatbot';

export type SaveResult = { ok: true } | { ok: false; error: string };

export async function setChatbotRoles(formData: FormData): Promise<SaveResult> {
  const session = await getSession();
  const role  = session?.user?.role ?? '';
  const email = (session?.user?.email ?? '').toLowerCase();
  if (!maySetChatbotRoles(role)) {
    // Returned, not thrown: a Server Function is reachable by direct POST with
    // or without a button, and a thrown message is redacted in production.
    return { ok: false, error: 'Only a system admin can change who may use the assistant.' };
  }

  // Read from the form rather than trusted: anything that is not one of the
  // four eligible roles is dropped on the floor by formatRoleList.
  const picked = CHATBOT_ELIGIBLE_ROLES.filter(r => formData.get(`role:${r}`) === 'on');
  const after  = formatRoleList(picked);

  let before = '';
  try {
    const { rows } = await risansiPool.query<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = $1 LIMIT 1`, [CHATBOT_ROLES_KEY]);
    before = rows[0]?.value ?? '';
  } catch { /* the row may not exist yet */ }

  if (parseRoleList(before).join(',') === after) return { ok: true };

  try {
    await risansiPool.query(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [CHATBOT_ROLES_KEY, after, email || 'system'],
    );
  } catch (err) {
    console.error('[assistant] could not save the role list', err);
    return { ok: false, error: 'Could not save. Try again, and tell a system admin if it keeps failing.' };
  }

  // audit_log rather than auth_audit. auth_audit is the sign-in record -
  // login, logout, password changes - and this is a company setting, which is
  // what the Audit Log page reads out of audit_log.
  await recordAudit({
    action: 'update',
    entityType: 'app_setting',
    entityId: CHATBOT_ROLES_KEY,
    entityLabel: 'Assistant access',
    summary: after
      ? `Assistant enabled for: ${after.split(',').join(', ')}`
      : 'Assistant disabled for every role',
    metadata: { before, after },
  });

  revalidatePath('/risansi/admin/settings');
  revalidatePath('/risansi/assistant');
  revalidatePath('/risansi');
  return { ok: true };
}
