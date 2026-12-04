/**
 * 360° View — the pages an account with that role sees.
 *
 * A read of the whole company, on the pages a sysadmin ticks for the account
 * (Users & Access → 360° View pages, `user_view_pages`, by href). The sidebar
 * and the phone tab bar show only those, and every other page sends them to
 * the first one of theirs.
 *
 * ── Why per-account and not per-role ────────────────────────────
 *
 * The three roles already here — staff, viewer, registry — each do ONE thing,
 * so a fixed path list per role is the right shape for them. The people asking
 * for this are not one audience: a works manager wants Complaints and the
 * Action Registry, a finance reviewer wants Revenue and Outstanding, a director
 * wants the Executive Review. Three more fixed roles would be three more
 * deploys, and the fourth request would be a fourth. So the role is one role
 * and the surface is data.
 *
 * ── Read-only comes for free, and that is deliberate ────────────
 *
 * `view_360` scores level 0 in ROLE_LEVEL, so it satisfies no `hasRole` test —
 * and every write path in this portal is behind one. It is also named nowhere
 * in the by-name allowances the other level-0 roles have (the Action Registry's
 * own rows, a complaint department's stages), so there is nothing for it to
 * write. The role widens READING only, which is `clientScopeSql`,
 * `clientVisibilitySql`, `complaintVisibilitySql` and their three companions in
 * lib/risansi-auth.ts — see `unscopedRead` there.
 *
 * ── Why this file has no imports ────────────────────────────────
 *
 * Same reason as lib/risansi-role-paths.ts, which imports it: that file is read
 * by `proxy.ts` on the edge, and anything reaching lib/risansi-auth.ts would
 * pull `pg` into the edge bundle. The DB side lives in
 * lib/risansi-view-pages-db.ts, which is `server-only`.
 */

export const VIEW_360 = 'view_360';

/** The role, checked by identity. Never by level: level 0 is also what an
 *  unrecognised role scores, so a level test would be true for a signed-out
 *  caller. */
export const isView360 = (role: string | null | undefined): boolean => role === VIEW_360;

export interface ViewPage {
  /** The page itself, and what a tick records. */
  href: string;
  /** What the tick is called on Users & Access. */
  label: string;
  /** The `SALES_NAV` id, so the sidebar can draw the same list. */
  navId: string;
  /**
   * Opened along with it. Sub-routes come for free (a prefix match), so this is
   * for the addresses that live somewhere else: the print views, and the pages
   * a nav entry owns under a different path.
   */
  also?: string[];
  /**
   * Exact match only, no sub-paths. True for the dashboard alone: `/risansi` is
   * the prefix of every page in the portal, so a prefix match there would tick
   * one box and hand over all eleven — the admin screens included.
   */
  exact?: true;
}

/** Every page that can be ticked, in the sidebar's order. */
export const VIEW_PAGES: ViewPage[] = [
  // `/risansi/mobile` is the same dashboard on a phone, and app/risansi/page.tsx
  // redirects there itself — without it, ticking Dashboard would work on a
  // desktop and bounce on a phone.
  { href: '/risansi',                  label: 'Dashboard',         navId: 'dash',        also: ['/risansi/mobile'], exact: true },
  { href: '/risansi/registry',         label: 'Action Registry',   navId: 'registry' },
  // `/print/client` is on every list that includes Client 360: the same client
  // data, laid out for paper.
  { href: '/risansi/clients',          label: 'Client 360',        navId: 'client360',   also: ['/print/client'] },
  // Field Activity owns the visit routes and both of their print views.
  { href: '/risansi/field',            label: 'Field Activity',    navId: 'field',       also: ['/risansi/visits', '/print/visit', '/print/planned-visits'] },
  { href: '/risansi/revenue',          label: 'Revenue',           navId: 'revenue' },
  { href: '/risansi/pipeline',         label: 'Opportunities',     navId: 'pipeline' },
  { href: '/risansi/compete',          label: 'Competition',       navId: 'compete' },
  { href: '/risansi/complaints',       label: 'Complaints',        navId: 'complaints' },
  { href: '/risansi/exhibitions',      label: 'Exhibitions',       navId: 'exhibitions' },
  { href: '/risansi/executive-review', label: 'Executive Review',  navId: 'exec-review' },
  { href: '/risansi/reports',          label: 'Reports',           navId: 'reports' },
];

export const VIEW_PAGE_HREFS: string[] = VIEW_PAGES.map(p => p.href);

/**
 * Where somebody with nothing ticked goes: a page saying so.
 *
 * Always open to the role, or the redirect that sends them there would be sent
 * away again from it.
 */
export const NO_PAGES_HREF = '/risansi/no-pages';

/** The pages ticked for an account, in the sidebar's order, ignoring anything
 *  that is not a page (a renamed route left behind in the table). */
export function pickedPages(pages: readonly string[] | null | undefined): ViewPage[] {
  const mine = new Set(pages ?? []);
  return VIEW_PAGES.filter(p => mine.has(p.href));
}

/**
 * Every path those ticks open — the page, its sub-routes and its companions.
 *
 * Split into the two kinds `mayOpenPath` needs, because the dashboard cannot be
 * prefix-matched (see `exact` above).
 */
export function pathsFor(pages: readonly string[] | null | undefined): { prefix: string[]; exact: string[] } {
  const picked = pickedPages(pages);
  return {
    prefix: picked.flatMap(p => (p.exact ? (p.also ?? []) : [p.href, ...(p.also ?? [])])),
    // The no-pages page is always theirs, ticks or none.
    exact: [NO_PAGES_HREF, ...picked.filter(p => p.exact).map(p => p.href)],
  };
}

/** Does one of these path sets cover this address? */
export function mayOpenPath(paths: { prefix: string[]; exact: string[] }, pathname: string): boolean {
  if (paths.exact.includes(pathname)) return true;
  return paths.prefix.some(p => pathname === p || pathname.startsWith(`${p}/`));
}

/** The account's first ticked page, in the sidebar's order — or the page saying none is. */
export function homeFor(pages: readonly string[] | null | undefined): string {
  return pickedPages(pages)[0]?.href ?? NO_PAGES_HREF;
}

/** Every tickable path, for a gate that cannot read the ticks — the edge proxy,
 *  which has no database. The outer bound: the layout narrows it to the account's
 *  own ticks once the row has been read. */
export const ALL_VIEW_PATHS: { prefix: string[]; exact: string[] } = pathsFor(VIEW_PAGE_HREFS);
