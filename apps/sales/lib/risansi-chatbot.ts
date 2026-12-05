import 'server-only';

/**
 * Who may use the Sales Portal assistant.
 *
 * Two gates, deliberately not the same answer:
 *
 *   Gate 1 - who may ASK. A setting, `chatbot_enabled_roles` in app_settings,
 *            seeded to sysadmin alone. Read on every request so turning it on
 *            for reps is a click rather than a deploy.
 *   Gate 2 - who may CHANGE that setting. Hardcoded below to sysadmin, and it
 *            must never read the setting itself. If both gates read one value,
 *            a bad edit locks everybody out of the screen that would undo it.
 *
 * Gate 2 was admin AND sysadmin until 5 Dec 2026, which is why the toggle had
 * a screen of its own: admins could reach it and the Settings page is
 * sysadmin-only. Narrowed to sysadmin on Farhan's call, and the toggle moved
 * into Settings, which gates on exactly this answer. An admin who follows an
 * old link now gets Access Denied, which is correct rather than unfortunate -
 * the thing behind the toggle reads every client in the company.
 *
 * The page gate is separate again and lives where every other one does
 * (lib/risansi-role-paths.ts); this file only answers "is this role allowed
 * the assistant at all".
 */

import { cache } from 'react';
import risansiPool from '@/lib/db-risansi';
import type { CurrentUser } from '@/lib/risansi-auth';

export const CHATBOT_ROLES_KEY = 'chatbot_enabled_roles';

/**
 * The roles the toggle offers, in ladder order.
 *
 * The four narrow roles - staff, viewer, registry, view_360 - are missing on
 * purpose, and the Settings page says so in as many words. Each of
 * them reaches the portal through an allowlist of paths in
 * lib/risansi-role-paths.ts that does not name /risansi/assistant, so ticking
 * a box here would enable the API for somebody the layout still bounces off
 * the page. A toggle that half works is worse than one that is honest about
 * its range: offering them needs the path added to their surface as well, and
 * that is a code change with a reason to write down.
 */
export const CHATBOT_ELIGIBLE_ROLES = ['rep', 'manager', 'admin', 'sysadmin'] as const;
export type ChatbotRole = (typeof CHATBOT_ELIGIBLE_ROLES)[number];

/**
 * Who can see and change the list. Hardcoded - see Gate 2 above.
 *
 * The same answer as the Settings page's own gate, by design and not by
 * coincidence: the toggle lives on that page, so if these two ever disagree
 * the result is a form nobody can submit or one reachable by someone the page
 * turns away. Change them together.
 */
export function maySetChatbotRoles(role: string | null | undefined): boolean {
  return role === 'sysadmin';
}

/**
 * The roles currently allowed to ask, from the setting.
 *
 * cache() is per request, which is the point: a page that asks three times
 * pays for one query, and the next request still sees a change made in
 * between. Module scope would be a toggle that needs a redeploy, which is
 * not a toggle.
 *
 * Empty on any failure. Every other setting in this portal fails open because
 * failing open means people keep working; this one fails closed, because the
 * thing behind it costs money per question and reads every client in the
 * company.
 */
export const chatbotEnabledRoles = cache(async (): Promise<string[]> => {
  try {
    const { rows } = await risansiPool.query<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = $1 LIMIT 1`, [CHATBOT_ROLES_KEY]);
    return parseRoleList(rows[0]?.value);
  } catch (err) {
    console.error('[assistant] could not read', CHATBOT_ROLES_KEY, err);
    return [];
  }
});

/** 'sysadmin, admin' -> ['sysadmin','admin'], keeping only roles that exist. */
export function parseRoleList(value: string | null | undefined): string[] {
  const seen = new Set(
    (value ?? '').split(',').map(r => r.trim().toLowerCase()).filter(Boolean),
  );
  return CHATBOT_ELIGIBLE_ROLES.filter(r => seen.has(r));
}

/** ['admin','sysadmin'] -> 'admin,sysadmin', in ladder order, no duplicates. */
export function formatRoleList(roles: readonly string[]): string {
  const seen = new Set(roles.map(r => r.trim().toLowerCase()));
  return CHATBOT_ELIGIBLE_ROLES.filter(r => seen.has(r)).join(',');
}

/**
 * May this person ask the assistant a question?
 *
 * The three checks in order, and all three are the server's: the nav link is
 * hidden for anybody who fails, but a hidden link is decoration and this is
 * the gate. `getCurrentUser` has already resolved a withdrawn or unapproved
 * account to a null email, so the first test covers steps 1 and 2 together.
 */
export async function mayUseChatbot(user: CurrentUser): Promise<boolean> {
  if (!user.email || user.id == null) return false;
  const allowed = await chatbotEnabledRoles();
  return allowed.includes(user.role);
}
