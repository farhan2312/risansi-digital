/**
 * What a narrow role may open, in one place.
 *
 * Three roles exist to do one small thing each, and none of them climbs the
 * `rep → manager → admin` ladder. What they can reach is therefore not a
 * level test but a list, and this is the list.
 *
 * ── Why a list and not a set of blocks ──────────────────────────
 *
 * An allowlist fails closed. A screen added next month is unreachable for
 * these roles until somebody names it here, which is the right default: the
 * alternative is a new page quietly inheriting an audience it was never
 * designed for. The cost is that adding a page for them is two lines rather
 * than none, and that cost is the feature.
 *
 * ── Why this file imports almost nothing ────────────────────────
 *
 * It is read by both `proxy.ts`, which runs on the edge, and
 * `app/risansi/layout.tsx`, which runs on the server. Importing anything from
 * `lib/risansi-auth.ts` would pull `pg` into the edge bundle. Both ends need
 * the same answer and the previous version of this rule was written out twice,
 * once in each file, which is how `staff` ended up with a sidebar listing ten
 * screens it is redirected away from.
 *
 * The one import is lib/risansi-view-pages.ts, which is import-free for the
 * same reason and holds 360° View's page list.
 *
 * `/print/client` is on every list that includes Client 360: it is the same
 * client data, laid out for paper.
 */

import {
  ALL_VIEW_PATHS, NO_PAGES_HREF, VIEW_360, VIEW_PAGES,
  homeFor, isView360, mayOpenPath, pathsFor, pickedPages,
} from './risansi-view-pages';

export interface RoleSurface {
  /** Page prefixes this role may open. Exact match, or a sub-path. */
  paths: string[];
  /**
   * Paths matched EXACTLY, sub-routes excluded.
   *
   * For the portal's own root, `/risansi`, and nothing else so far: it is the
   * prefix of every page in the app, so putting it in `paths` would grant all
   * of them — the admin screens included — to anybody allowed the dashboard.
   */
  exactPaths?: string[];
  /** Where to send them when they ask for anything else, and their home. */
  home: string;
  /** The sidebar heading, since "Sales" is not what any of them is doing. */
  navLabel: string;
  /** Sidebar entries to keep, by `SALES_NAV` id. */
  navIds: string[];
}

// Everyone's page, narrow roles included. It shows the reader the bugs THEY
// reported and nothing else, so there is no surface here to widen: a role that
// can open the portal at all can be trusted with its own reports. Named rather
// than spelled out four times, so adding a narrow role cannot quietly omit it.
const MY_BUGS = '/risansi/my-bugs';
const MY_BUGS_NAV = 'my-bugs';

export const NARROW_ROLES: Record<string, RoleSurface> = {
  // Complaints, and the client an arriving complaint is about.
  staff: {
    paths: ['/risansi/clients', '/risansi/complaints', '/print/client', MY_BUGS],
    home: '/risansi/complaints',
    navLabel: 'Complaints',
    navIds: ['client360', 'complaints', MY_BUGS_NAV],
  },

  // Look a client up. Added 16 Oct 2026: twelve of the thirteen admins owned no
  // accounts and held admin purely to read Client 360, so this is that, and
  // only that. The whole page, read-only, exportable.
  viewer: {
    paths: ['/risansi/clients', '/print/client', MY_BUGS],
    home: '/risansi/clients',
    navLabel: 'Clients',
    navIds: ['client360', MY_BUGS_NAV],
  },

  // The Action Registry, plus the clients actions are raised against — an
  // action hangs off a client, so the register is unusable without it.
  registry: {
    paths: ['/risansi/clients', '/risansi/registry', '/print/client', MY_BUGS],
    home: '/risansi/registry',
    navLabel: 'Actions',
    navIds: ['registry', 'client360', MY_BUGS_NAV],
  },

  // 360° View. The one surface that is DATA rather than a list written here:
  // which pages this account sees is ticked per person on Users & Access
  // (lib/risansi-view-pages.ts). What stands here is the outer bound — every
  // page that CAN be ticked — because this file is also read by proxy.ts on
  // the edge, where there is no database and so no way to know which of them
  // were. `surfaceFor` below narrows it to the account's own ticks in the
  // layout, once the row has been read.
  //
  // So the edge refuses anything no 360° View account could ever open, and the
  // layout refuses everything this one in particular cannot. Both fail closed:
  // an unreadable tick list is no pages, never all of them.
  [VIEW_360]: {
    paths: [...ALL_VIEW_PATHS.prefix, MY_BUGS],
    exactPaths: ALL_VIEW_PATHS.exact,
    home: NO_PAGES_HREF,
    navLabel: '360° View',
    navIds: [...VIEW_PAGES.map(p => p.navId), MY_BUGS_NAV],
  },
};

/** The role's surface, or null for anybody on the ordinary ladder. */
export function narrowSurface(role: string | null | undefined): RoleSurface | null {
  return (role && NARROW_ROLES[role]) || null;
}

/**
 * The surface this PERSON has, not just their role.
 *
 * Identical to `narrowSurface` for every role but 360° View, whose pages are
 * per account. Pass the ticks wherever they are known — the layout, the sidebar,
 * the phone tab bar — and the menu, the landing page and the door all come from
 * the same answer.
 *
 * Called with no ticks for a 360° View account, it hands back a surface of
 * nothing but the no-pages page. That is the safe direction, and it is also
 * correct: somebody nobody has ticked a box for sees nothing.
 */
export function surfaceFor(
  role: string | null | undefined,
  viewPages?: readonly string[] | null,
): RoleSurface | null {
  const base = narrowSurface(role);
  if (!base || !isView360(role)) return base;
  const paths = pathsFor(viewPages);
  return {
    paths: paths.prefix,
    exactPaths: paths.exact,
    home: homeFor(viewPages),
    navLabel: base.navLabel,
    navIds: pickedPages(viewPages).map(p => p.navId),
  };
}

/** May this surface open this path? A null surface is somebody on the ordinary
 *  ladder, who is not answered by an allowlist at all. */
export function surfaceMayOpen(surface: RoleSurface | null, pathname: string): boolean {
  if (!surface) return true;
  return mayOpenPath({ prefix: surface.paths, exact: surface.exactPaths ?? [] }, pathname);
}

/**
 * May this role open this path?
 *
 * True for every role that is not narrow — this answers the allowlist question
 * only, and says nothing about the admin gates, which are a separate test on
 * both ends.
 *
 * For 360° View this is the role-wide bound, not the person's: see the note on
 * its entry above. The per-account answer is `surfaceMayOpen(surfaceFor(...))`.
 */
export function mayOpen(role: string | null | undefined, pathname: string): boolean {
  return surfaceMayOpen(narrowSurface(role), pathname);
}
