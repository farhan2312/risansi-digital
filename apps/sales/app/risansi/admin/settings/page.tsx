import { Topbar } from '@/components/risansi';
import risansiPool from '@/lib/db-risansi';
import { getCurrentUser } from '@/lib/risansi-auth';
import { hufConfigured } from '@/lib/risansi-huf';
import { CHATBOT_ELIGIBLE_ROLES, CHATBOT_ROLES_KEY, chatbotEnabledRoles } from '@/lib/risansi-chatbot';
import { AccessDenied } from '../_components/AccessDenied';
import { SettingsForm } from './SettingsForm';
import { UsdRateForm } from './UsdRateForm';
import { RepTargetsForm } from './RepTargetsForm';
import { ComplaintEditOverrideForm } from './ComplaintEditOverrideForm';
import { ChatbotRolesForm, type RoleRow } from './ChatbotRolesForm';
import { DEFAULT_USD_INR_RATE, complaintEditOverride, COMPLAINT_EDIT_OVERRIDE_KEY } from '@/lib/risansi-settings';
import { getRepTargets, equalShareCr, DEFAULT_ANNUAL_TARGET_CR } from '@/lib/risansi-targets';

export const dynamic = 'force-dynamic';

const ROLE_LABELS: Record<string, string> = {
  rep:      'Sales Representative',
  manager:  'Sales Manager',
  admin:    'Admin',
  sysadmin: 'System Admin',
};

// The four roles the assistant toggle does not offer, and the reason, said on
// the page rather than only in a comment. Somebody will come here looking for
// them. See lib/risansi-chatbot.ts for why.
const NARROW_ROLES = ['Complaints + Client 360', 'Client 360 View', 'Action Register', '360° View'];

export default async function SettingsPage() {
  const me = await getCurrentUser();
  if (me.role !== 'sysadmin') {
    return <AccessDenied crumbs={['System Admin', 'Settings']} />;
  }

  let annualTarget = '32';
  let updatedBy: string | null = null;
  let updatedAt: string | null = null;
  try {
    const { rows } = await risansiPool.query<{ value: string; updated_by: string | null; updated_at: string | null }>(
      `SELECT value, updated_by, to_char(updated_at,'DD Mon YYYY, HH24:MI') AS updated_at
         FROM app_settings WHERE key = 'annual_target_cr' LIMIT 1`,
    );
    if (rows[0]) { annualTarget = rows[0].value; updatedBy = rows[0].updated_by; updatedAt = rows[0].updated_at; }
  } catch { /* table may not exist yet */ }

  let usdRate = String(DEFAULT_USD_INR_RATE);
  let usdUpdatedBy: string | null = null;
  let usdUpdatedAt: string | null = null;
  try {
    const { rows } = await risansiPool.query<{ value: string; updated_by: string | null; updated_at: string | null }>(
      `SELECT value, updated_by, to_char(updated_at,'DD Mon YYYY, HH24:MI') AS updated_at
         FROM app_settings WHERE key = 'usd_inr_rate' LIMIT 1`,
    );
    if (rows[0]) { usdRate = rows[0].value; usdUpdatedBy = rows[0].updated_by; usdUpdatedAt = rows[0].updated_at; }
  } catch { /* table may not exist yet */ }

  const editOverride = await complaintEditOverride();
  let ovUpdatedBy: string | null = null;
  let ovUpdatedAt: string | null = null;
  try {
    const { rows } = await risansiPool.query<{ updated_by: string | null; updated_at: string | null }>(
      `SELECT updated_by, to_char(updated_at,'DD Mon YYYY, HH24:MI') AS updated_at
         FROM app_settings WHERE key = $1 LIMIT 1`, [COMPLAINT_EDIT_OVERRIDE_KEY]);
    if (rows[0]) { ovUpdatedBy = rows[0].updated_by; ovUpdatedAt = rows[0].updated_at; }
  } catch { /* table may not exist yet */ }

  // Who may use the assistant. Gate 1 of the two in lib/risansi-chatbot.ts;
  // this page's own sysadmin check above is gate 2, and they are deliberately
  // separate values - a tick list that locked you out of the page holding it
  // would have no way back.
  const chatbotEnabled = await chatbotEnabledRoles();
  let asstUpdatedBy: string | null = null;
  let asstUpdatedAt: string | null = null;
  try {
    const { rows } = await risansiPool.query<{ updated_by: string | null; updated_at: string | null }>(
      `SELECT updated_by, to_char(updated_at,'DD Mon YYYY, HH24:MI') AS updated_at
         FROM app_settings WHERE key = $1 LIMIT 1`, [CHATBOT_ROLES_KEY]);
    if (rows[0]) { asstUpdatedBy = rows[0].updated_by; asstUpdatedAt = rows[0].updated_at; }
  } catch { /* the row may not exist yet */ }

  // Head counts beside each role, so ticking one says how many people it is.
  // Decoration: an empty map just shows zeroes.
  const roleCounts = new Map<string, number>();
  try {
    const { rows } = await risansiPool.query<{ role: string; n: string }>(
      `SELECT role, COUNT(*)::text AS n FROM users
        WHERE is_active = TRUE AND status = 'Approved' GROUP BY role`);
    for (const r of rows) roleCounts.set(r.role, Number(r.n));
  } catch { /* counts are decoration */ }

  const chatbotRoles: RoleRow[] = CHATBOT_ELIGIBLE_ROLES.map(r => ({
    role: r, label: ROLE_LABELS[r] ?? r, users: roleCounts.get(r) ?? 0,
  }));
  const hufReady = hufConfigured();

  // The per-rep split. The company figure above stays the one that is edited
  // and the one the dashboards show; this list is held against it so a split
  // that does not add up is visible rather than quietly reconciled.
  const reps = await getRepTargets();
  const companyTargetCr = Number.isFinite(parseFloat(annualTarget)) && parseFloat(annualTarget) > 0
    ? parseFloat(annualTarget) : DEFAULT_ANNUAL_TARGET_CR;
  const share = equalShareCr(companyTargetCr, reps.length);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 10 }}>
        <Topbar crumbs={['System Admin', 'Settings']} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '22px 24px 40px', background: 'var(--bg)' }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 22, fontWeight: 500, letterSpacing: '-0.02em', color: 'var(--fg)' }}>Settings</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginTop: 3 }}>Company-wide configuration</div>
        </div>

        {/* Was a screen of its own at app/risansi/admin/assistant until
            5 Dec 2026. It lived apart because admins could change it as well
            and this page is sysadmin-only; once that narrowed to sysadmin the
            split had nothing left to buy, and a nav entry called "Assistant"
            next to the assistant itself was read as a second assistant.

            First on the page on purpose. It is the only setting here that
            decides who may read the whole company. */}
        <div style={{ maxWidth: 620, background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20, marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Assistant Access</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 14, lineHeight: 1.55 }}>
            The assistant reads the whole database to answer a question &mdash; every client,
            deal, visit, complaint and outstanding balance, whoever owns it. It is not scoped
            to the person asking. Tick a role and everyone in it can ask anything about the
            company. Changes take effect on their next click; there is no redeploy.
          </div>

          {!hufReady && (
            <div style={{
              marginBottom: 14, padding: '11px 14px',
              background: 'var(--warn-soft)', borderLeft: '3px solid var(--warn)',
              borderRadius: 5, fontSize: 12, lineHeight: 1.5, color: 'var(--fg-2)',
            }}>
              <strong style={{ color: 'var(--warn-strong)' }}>Not configured on this deployment.</strong>{' '}
              The connection details for the agent are missing, so the assistant answers
              &ldquo;not configured&rdquo; whoever is ticked below. The list is still worth
              setting; it takes effect the moment the keys are in place.
            </div>
          )}

          <ChatbotRolesForm roles={chatbotRoles} current={chatbotEnabled} />
          {asstUpdatedAt && (
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 14 }}>
              Last changed {asstUpdatedAt}{asstUpdatedBy ? ` by ${asstUpdatedBy}` : ''}
            </div>
          )}

          <div style={{
            marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)',
            fontSize: 11.5, color: 'var(--fg-3)', lineHeight: 1.55,
          }}>
            <strong style={{ color: 'var(--fg-2)' }}>Four roles are not listed.</strong>{' '}
            {NARROW_ROLES.join(', ')} are missing on purpose. Each of them reaches the portal
            through a short list of pages that does not include the assistant, so ticking a
            box here would switch the gate on for somebody the portal still turns away at the
            door. Offering them needs the page added to their list as well, which is a code
            change. Ask for it if you want it.
          </div>

          <div style={{ marginTop: 11, fontSize: 11.5, color: 'var(--fg-3)', lineHeight: 1.55 }}>
            <strong style={{ color: 'var(--fg-2)' }}>Only a system admin can change this</strong>{' '}
            &mdash; the same answer that gates this page &mdash; and it is written into the code
            rather than read from the list above. If both answers came from one setting, an edit
            that ticked nothing would lock everyone out of the screen that would undo it. Every
            change is written to the Audit Log.
          </div>
        </div>

        <div style={{ maxWidth: 460, background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Annual Revenue Target</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 14 }}>
            Shown on the Executive Dashboard. Enter the company-wide target in Crores (₹).
          </div>
          <SettingsForm current={annualTarget} />
          {updatedAt && (
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 12 }}>
              Last updated {updatedAt}{updatedBy ? ` by ${updatedBy}` : ''}
            </div>
          )}
        </div>

        <div style={{ maxWidth: 460, background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20, marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>USD → INR Rate</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 14 }}>
            Used to show quoted values in USD alongside ₹ on the Opportunities and Client pages. Enter how many rupees equal $1.
          </div>
          <UsdRateForm current={usdRate} />
          {usdUpdatedAt && (
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 12 }}>
              Last updated {usdUpdatedAt}{usdUpdatedBy ? ` by ${usdUpdatedBy}` : ''}
            </div>
          )}
        </div>

        <div style={{ maxWidth: 560, background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20, marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Complaint Editing</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 14, lineHeight: 1.5 }}>
            Normally a complaint page is editable only by its department, the person it is assigned
            to, or the rep who works the client &mdash; and a closed complaint is read-only for
            everyone but an admin. <strong style={{ color: 'var(--fg-2)' }}>Open to all</strong> lifts
            those three rules for anyone who can already see the complaint, so documents can be
            attached to older and closed records. It does not change who can see a complaint, and it
            does not let anyone move a complaint between statuses.
          </div>
          <ComplaintEditOverrideForm current={editOverride} />
          {ovUpdatedAt && (
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 12 }}>
              Last changed {ovUpdatedAt}{ovUpdatedBy ? ` by ${ovUpdatedBy}` : ''}
            </div>
          )}
        </div>

        <div style={{ maxWidth: 680, background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 20, marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fg)', marginBottom: 4 }}>Targets by Rep</div>
          <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 6 }}>
            Each rep&rsquo;s own share of the year, in Crores. Reps and managers only; admin and
            back-office accounts carry no quota.
          </div>
          <div style={{ fontSize: 11, color: 'var(--fg-3)', marginBottom: 14, lineHeight: 1.5 }}>
            Provisional: every rep currently holds an equal share of the company target. Replace
            them when the split from management arrives.
          </div>
          <RepTargetsForm reps={reps} companyTargetCr={companyTargetCr} equalShareCr={share} />
        </div>
      </div>
    </div>
  );
}
