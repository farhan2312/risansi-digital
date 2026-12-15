import "server-only";
import { query } from "@/lib/db";
import { hasNoChat } from "@/lib/roles";
import { hubApproved, inAtHub, unreadChatStats } from "@/lib/order-messages";
import { getTeamRepNames } from "@/lib/market-intell";
import type { UnreadAnalytics, UnreadUserRow } from "@/lib/unread-analytics-shared";

/** A Rep's names as the orders carry them; a Rep Manager's team too, as their badge counts them. */
async function repNames(u: { role: string; full_name: string; email: string }): Promise<string[]> {
  const names = [u.full_name.trim()].filter(Boolean);
  if (u.role === "rep_manager") {
    try {
      names.push(...(await getTeamRepNames(u.email)));
    } catch {
      // The sales portal is unreachable: own SOs only, as their session would.
    }
  }
  return names;
}

/** Run `fn` over `items`, a few at a time, keeping their order. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/**
 * Every active user's unread backlog: SO-chat messages across all SOs, as
 * their own badge counts them (per person — one teammate reading does not
 * clear another's). Counts only. Admin analysis.
 *
 * Admins are left out (they oversee rather than work the chats), as are
 * departments with no SO chat (CRM, 360° View), and anyone refused,
 * withdrawn or pending at Risansi Digital — the same rule as who can be
 * tagged.
 */
export async function getUnreadAnalytics(): Promise<UnreadAnalytics> {
  const [users, granted] = await Promise.all([
    query<{ id: string; full_name: string; email: string; role: string; identity_user_id: string | null }>(
      `SELECT id, full_name, email, role, identity_user_id::text AS identity_user_id
         FROM users WHERE status = 'approved' AND role <> 'admin' ORDER BY full_name`
    ),
    hubApproved(),
  ]);

  // A department with no SO chat (CRM, 360° View) has nothing to read.
  const people = users.rows.filter((u) => !hasNoChat(u.role)).filter(inAtHub(granted));

  const rows = await mapLimited(people, 6, async (u): Promise<UnreadUserRow> => {
    const rep_names = u.role === "rep" || u.role === "rep_manager" ? await repNames(u) : undefined;
    const chat = await unreadChatStats({ id: u.id, role: u.role, rep_names });
    return {
      id: u.id,
      name: u.full_name,
      email: u.email,
      role: u.role,
      ...chat,
    };
  });

  return { generatedAt: new Date().toISOString(), rows };
}
