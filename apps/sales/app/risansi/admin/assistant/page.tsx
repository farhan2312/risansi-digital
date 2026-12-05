import { Topbar } from '@/components/risansi';
import risansiPool from '@/lib/db-risansi';
import { getCurrentUser } from '@/lib/risansi-auth';
import { hufConfigured } from '@/lib/risansi-huf';
import {
  CHATBOT_ELIGIBLE_ROLES, CHATBOT_ROLES_KEY, chatbotEnabledRoles, maySetChatbotRoles,
} from '@/lib/risansi-chatbot';
import { AccessDenied } from '../_components/AccessDenied';
import { ChatbotRolesForm, type RoleRow } from './ChatbotRolesForm';

export const dynamic = 'force-dynamic';

const LABELS: Record<string, string> = {
  rep:      'Sales Representative',
  manager:  'Sales Manager',
  admin:    'Admin',
  sysadmin: 'System Admin',
};

// The four roles the toggle does not offer, and the reason, said on the page
// rather than only in a comment. Somebody will come here looking for them.
const NARROW = ['Complaints + Client 360', 'Client 360 View', 'Action Register', '360° View'];

export default async function AssistantSettingsPage() {
  const me = await getCurrentUser();
  // Gate 2: admin AND sysadmin, hardcoded, never read from the setting this
  // page edits. See lib/risansi-chatbot.ts.
  if (!maySetChatbotRoles(me.role)) {
    return <AccessDenied crumbs={['Admin', 'Assistant']} />;
  }

  const enabled = await chatbotEnabledRoles();

  let updatedBy: string | null = null;
  let updatedAt: string | null = null;
  try {
    const { rows } = await risansiPool.query<{ updated_by: string | null; updated_at: string | null }>(
      `SELECT updated_by, to_char(updated_at,'DD Mon YYYY, HH24:MI') AS updated_at
         FROM app_settings WHERE key = $1 LIMIT 1`, [CHATBOT_ROLES_KEY]);
    if (rows[0]) { updatedBy = rows[0].updated_by; updatedAt = rows[0].updated_at; }
  } catch { /* the row may not exist yet */ }

  const counts = new Map<string, number>();
  try {
    const { rows } = await risansiPool.query<{ role: string; n: string }>(
      `SELECT role, COUNT(*)::text AS n FROM users
        WHERE is_active = TRUE AND status = 'Approved' GROUP BY role`);
    for (const r of rows) counts.set(r.role, Number(r.n));
  } catch { /* counts are decoration */ }

  const roles: RoleRow[] = CHATBOT_ELIGIBLE_ROLES.map(r => ({
    role: r, label: LABELS[r] ?? r, users: counts.get(r) ?? 0,
  }));

  const configured = hufConfigured();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 10 }}>
        <Topbar crumbs={['Admin', 'Assistant']} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '22px 24px 40px', background: 'var(--bg)' }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.02em', color: 'var(--fg)' }}>Assistant</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 3 }}>
            Who may ask the Sales Portal assistant questions
          </div>
        </div>

        {!configured && (
          <div style={{
            maxWidth: 620, marginBottom: 16, padding: '11px 14px',
            background: 'var(--warn-soft)', borderLeft: '3px solid var(--warn)',
            borderRadius: 5, fontSize: 12, lineHeight: 1.5, color: 'var(--fg-2)',
          }}>
            <strong style={{ color: 'var(--warn-strong)' }}>Not configured on this deployment.</strong>{' '}
            The connection details for the agent are missing, so the page answers
            &ldquo;not configured&rdquo; whoever is ticked below. The list is still worth
            setting; it takes effect the moment the keys are in place.
          </div>
        )}

        <div style={{
          maxWidth: 620, background: 'var(--bg-paper)', border: '1px solid var(--line)',
          borderRadius: 'var(--radius)', padding: 20,
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>
            Roles with access
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 14, lineHeight: 1.55 }}>
            The assistant reads the whole database to answer a question &mdash; every client,
            deal, visit, complaint and outstanding balance, whoever owns it. It is not scoped
            to the person asking. Tick a role and everyone in it can ask anything about the
            company. Changes take effect on their next click; there is no redeploy.
          </div>
          <ChatbotRolesForm roles={roles} current={enabled} />
          {updatedAt && (
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 14 }}>
              Last changed {updatedAt}{updatedBy ? ` by ${updatedBy}` : ''}
            </div>
          )}
        </div>

        <div style={{
          maxWidth: 620, marginTop: 16, background: 'var(--bg-paper)',
          border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20,
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 6 }}>
            The four roles not listed
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', lineHeight: 1.55 }}>
            {NARROW.join(', ')} are missing on purpose. Each of them reaches the portal
            through a short list of pages that does not include the assistant, so ticking a
            box here would switch the gate on for somebody the portal still turns away at the
            door. Offering them needs the page added to their list as well, which is a code
            change. Ask for it if you want it.
          </div>
        </div>

        <div style={{
          maxWidth: 620, marginTop: 16, background: 'var(--bg-paper)',
          border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20,
        }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 6 }}>
            Who can change this
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', lineHeight: 1.55 }}>
            Admins and system admins, and that is written into the code rather than read from
            the list above. If both answers came from one setting, an edit that ticked nothing
            would lock everyone out of the screen that would undo it. Every change is written
            to the Audit Log.
          </div>
        </div>
      </div>
    </div>
  );
}
