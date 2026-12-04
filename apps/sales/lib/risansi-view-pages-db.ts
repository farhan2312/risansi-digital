import 'server-only';

/**
 * 360° View's pages, kept per account in `user_view_pages`.
 *
 * The rule itself — which pages exist, what a tick opens, where somebody lands —
 * is in lib/risansi-view-pages.ts, which has no imports so the edge proxy and
 * the client components can read it too. This file is only the database side.
 */

import risansiPool from '@/lib/db-risansi';
import identityPool from '@/lib/db-identity';
import { VIEW_360, VIEW_PAGE_HREFS, pickedPages } from '@/lib/risansi-view-pages';

/**
 * The pages ticked for an account, in the sidebar's order.
 *
 * Filtered through VIEW_PAGE_HREFS rather than returned raw: a page renamed in
 * a later release leaves its old href in the table, and a stale row must not
 * become a path nothing else in the app knows about.
 */
export async function viewPagesFor(userId: number): Promise<string[]> {
  const { rows } = await risansiPool.query<{ page: string }>(
    `SELECT page FROM user_view_pages WHERE user_id = $1`, [userId],
  );
  const mine = new Set(rows.map(r => r.page));
  return VIEW_PAGE_HREFS.filter(h => mine.has(h));
}

export interface ViewPagesPerson {
  id: number;
  name: string;
  email: string;
  /** What the sales row records. May lag the hub; `viaHub` says whether the
   *  live role came from a grant instead. */
  role: string;
  viaHub: boolean;
  pages: string[];
}

/**
 * Every account whose LIVE sales role is 360° View, with its pages.
 *
 * Two doors, because there are two. `getSession` reads the role from the hub's
 * grant — `role: g.app_role ?? sales.role` — so a role changed at Risansi
 * Digital takes effect on the person's next click while `users.role` still says
 * whatever it said when the row was made. Listing only the sales column would
 * therefore leave somebody granted the role this morning off this page, with
 * nobody able to tick a single box for them.
 *
 * The second door is an account not linked to the hub, which keeps the old rule
 * and carries the role in `users.role` itself.
 *
 * Two queries, not one join: the grants are in the other database.
 */
export async function listViewPagesPeople(): Promise<ViewPagesPerson[]> {
  const granted = await identityPool.query<{ user_id: string }>(
    `SELECT g.user_id
       FROM identity.app_grants g
       JOIN identity.users u ON u.id = g.user_id
      WHERE g.app_slug = 'sales' AND g.status = 'Approved'
        AND u.is_active AND g.app_role = $1`,
    [VIEW_360],
  ).catch(() => ({ rows: [] as { user_id: string }[] }));

  const { rows } = await risansiPool.query<{
    id: number; name: string; email: string; role: string;
    via_hub: boolean; pages: string[];
  }>(
    `SELECT u.id, u.name, u.email, u.role,
            (u.identity_user_id = ANY($2::uuid[])) AS via_hub,
            COALESCE((SELECT array_agg(p.page) FROM user_view_pages p WHERE p.user_id = u.id), '{}') AS pages
       FROM users u
      WHERE u.is_active = TRUE AND u.status = 'Approved'
        AND (u.role = $1 OR u.identity_user_id = ANY($2::uuid[]))
      ORDER BY lower(u.name)`,
    [VIEW_360, granted.rows.map(r => r.user_id)],
  );

  return rows.map(r => ({
    id: r.id, name: r.name, email: r.email, role: r.role,
    viaHub: r.via_hub === true && r.role !== VIEW_360,
    pages: pickedPages(r.pages).map(p => p.href),
  }));
}

/**
 * Set an account's pages to exactly these.
 *
 * Delete-then-insert in one transaction, so a save that fails half way leaves
 * the account on the pages it had rather than on some of them. Anything that is
 * not a page is dropped before either statement runs.
 */
export async function setViewPages(userId: number, pages: string[], actorId: number | null): Promise<void> {
  const keep = [...new Set(pages)].filter(p => VIEW_PAGE_HREFS.includes(p));
  const client = await risansiPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM user_view_pages WHERE user_id = $1 AND NOT (page = ANY($2::text[]))`,
      [userId, keep],
    );
    if (keep.length) {
      await client.query(
        `INSERT INTO user_view_pages (user_id, page, created_by)
         SELECT $1, p, $3 FROM unnest($2::text[]) AS p
         ON CONFLICT (user_id, page) DO NOTHING`,
        [userId, keep, actorId],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
