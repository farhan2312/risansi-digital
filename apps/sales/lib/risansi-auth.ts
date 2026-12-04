import { cache } from 'react';
import { returnableOnlyUserIds } from '@/lib/risansi-settings';
import { getServerSession } from 'next-auth/next';
import type { Session } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import risansiPool from '@/lib/db-risansi';
import identityPool from '@/lib/db-identity';
import { readSharedSession } from '@/lib/risansi-shared-session';
import { isView360 } from '@/lib/risansi-view-pages';

export { isView360 };

export type RisansiRole =
  | 'staff' | 'viewer' | 'registry' | 'view_360'   // narrow, functional, level 0
  | 'rep' | 'manager' | 'admin' | 'sysadmin';      // the ladder

/** The complaint-module functions a person can work in, as the specification
 *  names them (migration 0075). Flat: none of these outranks another, and a
 *  person holds ZERO OR MORE of them. Independent of `role`: a rep who also
 *  sits on the Complaint Team keeps every bit of their rep access and gains the
 *  complaint pages that team owns. */
export const DEPARTMENTS = [
  'Complaint Team', 'QC', 'Quotation Team', 'Billing Team', 'Purchase',
] as const;
export type Department = typeof DEPARTMENTS[number];
export const isDepartment = (v: unknown): v is Department =>
  typeof v === 'string' && (DEPARTMENTS as readonly string[]).includes(v);

// Role hierarchy: higher level = more access. Anything unknown is level 0.
//
// 'staff' is level 0 ON PURPOSE, and that is the whole point of it. The ladder
// below is a ranking and every test is `level >= required`, so there is no rung
// that means "works complaints, touches nothing else": above rep inherits a
// rep's clients and pipeline, below rep sees nothing at all. Level 0 means
// staff satisfies NO rung — hasRole(staff, 'rep') is false — and every door
// they can open is opened by an explicit allowance further down this file
// rather than by outranking somebody.
const ROLE_LEVEL: Record<RisansiRole, number> = {
  staff:    0,
  viewer:   0,
  registry: 0,
  view_360: 0,
  rep:      1,
  manager:  2,
  admin:    3,
  sysadmin: 4,
};

/**
 * Someone whose access is functional rather than positional.
 *
 * Checked by identity, never by level: `hasRole(role, 'staff')` would be true
 * for absolutely everybody, including a signed-out caller, because level 0 is
 * also what an unrecognised role scores. Nothing may gate on that.
 */
export function isStaff(role: string | null | undefined): boolean {
  return role === 'staff';
}

/** Client 360, read-only, and nothing else. */
export function isViewer(role: string | null | undefined): boolean {
  return role === 'viewer';
}

/** Client 360 read-only, plus the Action Registry: every action visible, only
 *  their own editable. */
export function isRegistry(role: string | null | undefined): boolean {
  return role === 'registry';
}

/**
 * Reads every client, owns none of them.
 *
 * The three narrow roles share one trait: they were created so somebody could
 * LOOK SOMETHING UP. None of them owns an account — of the thirteen admins on
 * 16 Oct, twelve owned nothing and were carrying full admin for exactly this —
 * so scoping them to the accounts they own would show them an empty portal and
 * send them straight back to asking for admin.
 *
 * Read only. Every client write path tests `hasRole(role, 'admin')`, and level
 * 0 fails it, so this widens what is visible without widening what is
 * writable. The one deliberate exception is the Action Registry, which is the
 * whole point of the `registry` role and is still narrowed to their own rows.
 *
 * Identity checks, never levels: level 0 is also what an unrecognised role
 * scores, so `hasRole(role, 'staff')` is true for a signed-out caller. Nothing
 * may gate on that.
 */
export function readsEveryClient(role: string | null | undefined): boolean {
  return isStaff(role) || isViewer(role) || isRegistry(role);
}

/**
 * Reads the whole company. Writes nothing.
 *
 * `readsEveryClient` above opens the CLIENT list to its three roles and then
 * shuts the records: `clientScopeSql` answers FALSE for them, so a Client 360
 * viewer sees an account's details and none of its visits, opportunities or
 * actions. That is right for a role whose job is to look a phone number up.
 *
 * 360° View is the opposite shape — the whole book, every record on it, and a
 * sysadmin decides which pages they get to look at it through — so it needs the
 * admin answer to the read predicates rather than the narrow one. Hence a
 * second helper rather than a fourth name in the first: the two groups want
 * opposite answers from the same functions.
 *
 * Reads ONLY. It is wired into the six predicates that scope reading and into
 * nothing else, and the role satisfies no `hasRole` test, so there is no write
 * path for it to reach. Do not add this to `canViewClient`,
 * `whyCannotWorkClient` or `canEditVisitReport`: those answer "is this account
 * yours to work", and the answer for somebody who owns nothing is no.
 */
function unscopedRead(user: CurrentUser): boolean {
  return hasRole(user.role, 'admin') || isView360(user.role);
}

/**
 * True when `userRole` meets or exceeds `requiredRole` in the hierarchy.
 *   hasRole(role, 'admin')    → admin AND sysadmin
 *   hasRole(role, 'sysadmin') → sysadmin only
 */
export function hasRole(userRole: string | null | undefined, requiredRole: RisansiRole): boolean {
  return (ROLE_LEVEL[userRole as RisansiRole] ?? 0) >= ROLE_LEVEL[requiredRole];
}

/** Return the current session or throw. Use inside server actions / route handlers. */
// One session read per request, shared. getServerSession re-runs next-auth's jwt
// callback — which queries the users table — every call, and a single page render
// calls getCurrentUser/requireSession many times (per gated component). React's
// cache() dedupes them to one lookup for the lifetime of the request.
/**
 * Phase 3 step 3: a session built from the shared Risansi Digital cookie.
 *
 * Returns a Session of exactly the shape NextAuth produces, so everything
 * downstream — getCurrentUser, both requireSession variants, the layout, the
 * 76 files that never touch a session directly — carries on unchanged. That is
 * the whole design: one function learns a second way to answer, and nothing
 * else in the app is edited.
 *
 * ── It can only ADD access, never remove it ──────────────────────
 *
 * This returns null unless the shared cookie resolves all the way to an
 * approved, active sales account. Anything short of that — no cookie, no
 * linked sales row, a grant that is Pending or Revoked, either side
 * deactivated — falls through to NextAuth, which behaves exactly as it did
 * yesterday.
 *
 * So this deploy cannot lock anybody out. Somebody who could sign in this
 * morning still can, by the same route. The refusal becomes real at step 4,
 * when NextAuth goes and there is nothing to fall through to; doing both at
 * once would mean a new way in and a new way to be shut out on the same day,
 * with no way to tell which had misbehaved.
 *
 * ── Where each field comes from ──────────────────────────────────
 *
 * identity owns WHO you are and WHETHER you may open sales. The sales row owns
 * WHAT you are inside it — the integer id that all 48 foreign keys use, and
 * the departments. `role` comes from the grant, because that is now where an
 * approver sets it; the sales column is a fallback for a grant approved before
 * roles were catalogued.
 */
interface SalesRow {
  id: number; email: string; name: string | null; role: string | null;
  is_active: boolean; status: string; departments: string[] | null;
}

const SALES_ROW_COLS = `u.id, u.email, u.name, u.role, u.is_active, u.status,
            ARRAY(SELECT d.department FROM user_departments d
                   WHERE d.user_id = u.id ORDER BY d.department) AS departments`;

/**
 * The sales row behind an approved shared session, creating it if need be.
 *
 * Three steps, in this order, and each one existed for a reason the one before
 * it could not cover:
 *
 *   1. by identity_user_id — the link, once it exists.
 *   2. by email — an account that predates the hub, or one made in Admin ›
 *      Reps & Managers. Claiming it writes the link so step 1 answers next
 *      time.
 *   3. create it.
 *
 * Step 3 is the bug this function was written for. Sales looked up the link
 * and nothing else, so somebody created on the hub with an Approved sales
 * grant had no row here, got no session, and was bounced back — the hub tile
 * appearing to "just reload the hub". It is what Sachin Mehrotra hit, and it
 * would have hit every person created on the hub from here on. The testing and
 * pump-selection portals both provision on first sign-in; sales was the one
 * that never got it.
 *
 * Creating is safe because the grant has already been checked: an approver
 * decided this person belongs in sales, and the row is the mechanical
 * consequence of that decision, not a second grant. The role comes from the
 * grant for the same reason.
 *
 * ON CONFLICT on lower(email) rather than a read-then-write: two tabs opening
 * at once would otherwise race into a unique violation, and the loser would be
 * told they have no access.
 */
async function salesRowFor(
  shared: { userId: string; email: string; name: string },
  grantRole: string | null,
): Promise<SalesRow | null> {
  const byLink = await risansiPool.query<SalesRow>(
    `SELECT ${SALES_ROW_COLS} FROM users u WHERE u.identity_user_id = $1 LIMIT 1`,
    [shared.userId],
  );
  if (byLink.rows[0]) return byLink.rows[0];

  const email = (shared.email ?? '').trim();
  if (!email) return null;

  // Claim an existing row for this address. Guarded on identity_user_id IS
  // NULL so this can never steal a row already linked to somebody else.
  const claimed = await risansiPool.query<SalesRow>(
    `UPDATE users u SET identity_user_id = $1, updated_at = NOW()
      WHERE lower(u.email) = lower($2) AND u.identity_user_id IS NULL
      RETURNING ${SALES_ROW_COLS}`,
    [shared.userId, email],
  ).catch(() => ({ rows: [] as SalesRow[] }));
  if (claimed.rows[0]) {
    console.info('[shared-session] linked existing sales row for', email);
    return claimed.rows[0];
  }

  // Nothing here yet: make it. status/is_active mirror what Admin › Reps &
  // Managers writes for somebody created by hand, because that is what this
  // person is — an approved account, created by a different door.
  // Two statements rather than one clever RETURNING: SALES_ROW_COLS carries a
  // correlated subquery over user_departments, which cannot be reused in an
  // INSERT's RETURNING. The insert returns the id; the row is read back with
  // the same SELECT every other branch uses, so all three return the identical
  // shape.
  const created = await risansiPool.query<{ id: number }>(
    `INSERT INTO users (email, name, role, status, is_active, identity_user_id, created_at, updated_at)
     VALUES ($1, $2, COALESCE($3, 'rep'), 'Approved', TRUE, $4, NOW(), NOW())
     ON CONFLICT (lower(email)) DO UPDATE
        SET identity_user_id = COALESCE(users.identity_user_id, EXCLUDED.identity_user_id),
            updated_at = NOW()
     RETURNING id`,
    [email, shared.name || email, grantRole, shared.userId],
  ).catch(e => {
    console.error('[shared-session] could not provision a sales row for', email, e);
    return { rows: [] as { id: number }[] };
  });
  const newId = created.rows[0]?.id;
  if (newId == null) return null;

  console.info('[shared-session] provisioned sales row for', email);
  const back = await risansiPool.query<SalesRow>(
    `SELECT ${SALES_ROW_COLS} FROM users u WHERE u.id = $1 LIMIT 1`, [newId]);
  return back.rows[0] ?? null;
}

const sessionFromSharedCookie = cache(async (): Promise<Session | null> => {
  // Everything in here is best-effort, and that is the single most important
  // property of this function during step 3.
  //
  // getSession() is now on the path of every request in the app. readToken
  // THROWS when RISANSI_SESSION_SECRET is missing or too short — correct in
  // the hub, where it is the only way in and a silent misconfiguration would
  // be worse than a crash. Here it would mean a sales deploy that forgot one
  // variable locks out every single person, NextAuth users included, for a
  // feature nobody is using yet.
  //
  // So: any failure at all falls through to NextAuth, which is exactly how
  // this app behaved yesterday. The shared session can add a way in. It must
  // not be able to take one away.
  let shared;
  try {
    shared = await readSharedSession();
  } catch (e) {
    console.error('[shared-session] could not be read, falling back to NextAuth:', e);
    return null;
  }
  if (!shared) return null;

  // The grant is read FIRST, because it decides whether this person may have a
  // sales row at all — and if they may, whether one gets created below. It
  // lives in the other database, so this cannot be one join.
  const grant = await identityPool.query<{ status: string; app_role: string | null; is_active: boolean }>(
    `SELECT g.status, g.app_role, u.is_active
       FROM identity.app_grants g
       JOIN identity.users u ON u.id = g.user_id
      WHERE g.user_id = $1 AND g.app_slug = 'sales'
      LIMIT 1`,
    [shared.userId],
  ).catch(() => ({ rows: [] as { status: string; app_role: string | null; is_active: boolean }[] }));

  const g = grant.rows[0];
  if (!g || !g.is_active || g.status !== 'Approved') return null;

  const sales = await salesRowFor(shared, g.app_role);
  if (!sales || !sales.is_active || sales.status !== 'Approved') return null;

  return {
    user: {
      name:  sales.name ?? shared.name,
      email: sales.email,
      image: null,
      risansiAccess: 'Approved',
      role: g.app_role ?? sales.role ?? 'rep',
      repId: sales.id,
      mustChange: shared.mustChangePassword,
      departments: (sales.departments ?? []).filter(isDepartment),
    },
    expires: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
  } satisfies Session;
});

/**
 * The shared Risansi Digital session first, NextAuth second.
 *
 * Both work, deliberately, for one release. See the note above on why this
 * ordering cannot lock anybody out.
 */
export const getSession = cache(async (): Promise<Session | null> =>
  (await sessionFromSharedCookie()) ?? getServerSession(authOptions));

/**
 * Is this session still entitled to the portal?
 *
 * Holding a valid cookie is not the same as still being allowed in. An admin
 * can revoke someone at any moment, and the session they are already holding
 * stays cryptographically valid for the rest of its 8 hours. The jwt callback
 * re-reads `users` on every request, so `risansiAccess` is always current — the
 * bug was that nothing outside proxy.ts ever looked at it.
 *
 * proxy.ts applies this rule to pages, but its matcher is /risansi/* and
 * /admin/* only, so nothing under /api/** ever passes through it. Enforcing it
 * here instead puts the check on the path EVERY caller shares: route handlers,
 * server actions, and server components alike.
 *
 * Anything that is not exactly 'Approved' — Pending, Rejected (which is what a
 * revoke writes), or a status this code has never heard of — is refused.
 */
function isApproved(session: Session | null): boolean {
  return session?.user?.risansiAccess === 'Approved';
}

/**
 * Both of these stay throws, deliberately.
 *
 * They read like messages somebody should see, and a thrown server-action
 * message is redacted in production — which is exactly the bug the rest of this
 * codebase spent a day removing. The difference is that neither is reachable.
 * proxy.ts stops an unsigned or withdrawn request before it arrives: a server
 * action POSTs to the page path it was rendered from, every such page sits under
 * the proxy's matcher, and scripts/proxy-coverage-check.mjs fails the build if a
 * route ever escapes it.
 *
 * So this is the layer underneath that, and reaching it means the proxy was
 * bypassed — which is a fault to read in the logs, not advice to put in front of
 * a user. Converting it would mean threading a result through twenty-odd
 * actions to describe a state none of them can be in.
 */
export const requireSession = cache(async () => {
  const session = await getSession();
  if (!session?.user) throw new Error('Unauthorized');
  if (!isApproved(session)) throw new Error('Your access to the portal has been withdrawn.');
  return session;
});

// ── Current user + visibility (post-unification on `users`) ───────

export interface CurrentUser {
  id:    number | null;   // users.id (same integer space as the old reps.id)
  email: string | null;
  role:  RisansiRole;
  /** Every function they work in. Empty for someone who works none, which is
   *  most of the sales team. Order is not meaningful. */
  departments: Department[];
  /**
   * Restricted to complaints with returnable material (app_settings, see
   * returnableOnlyUserIds). Narrows; never widens. Nobody by default.
   */
  returnableOnly?: boolean;
  /**
   * 360° View only: the pages a sysadmin has ticked for this account
   * (`user_view_pages`). Undefined for every other role, and an empty array for
   * a 360° View account nobody has ticked a box for — which is not the same
   * thing, and the difference is why this is not `string[]` with a default.
   */
  viewPages?: string[];
}

/** A caller with no identity and no privileges. Every scope helper below turns
 *  this into 'FALSE', and every route that tests `user.email` returns 401. */
const SIGNED_OUT: CurrentUser = { id: null, email: null, role: 'rep', departments: [] };

/**
 * A 360° View account's ticked pages, or none.
 *
 * Imported lazily so the only role that has them is the only one that loads the
 * module, and swallowed so an unreadable tick list cannot break the portal for
 * somebody. The failure direction matters: no pages sends them to the page that
 * says so, which is visibly wrong and reports itself. Every page would be a
 * silent grant.
 */
async function viewPagesOrNone(userId: number): Promise<string[]> {
  try {
    const { viewPagesFor } = await import('@/lib/risansi-view-pages-db');
    return await viewPagesFor(userId);
  } catch (err) {
    console.error('[view-360] could not read the ticked pages for user', userId, err);
    return [];
  }
}

/**
 * Resolve the signed-in user from the session. role defaults to 'rep'.
 *
 * A session whose access is no longer 'Approved' resolves to SIGNED_OUT rather
 * than to its old identity — see isApproved above. Returning the real id and
 * role here is what let a revoked rep keep calling /api/risansi/** with a
 * cookie they were no longer entitled to.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const session = await getSession();
  if (!isApproved(session)) return SIGNED_OUT;
  const raw = session?.user?.departments;
  const id = (session?.user?.repId as number | null) ?? null;
  // Read here, not in the session: it is a company setting somebody may change
  // this afternoon, and a JWT minted this morning would keep the old answer
  // until the token expired. Both reads are cache()d, so a page that asks
  // eight times pays for one query.
  const restricted = id == null ? [] : await returnableOnlyUserIds();
  const role = ((session?.user?.role as RisansiRole) ?? 'rep');
  return {
    id,
    email: session?.user?.email ?? null,
    role,
    // Only for the one role that has them, so nobody else pays for the query.
    // Fails narrow: if the ticks cannot be read, no pages — never every page.
    viewPages: isView360(role) && id != null ? await viewPagesOrNone(id) : undefined,
    // Filtered rather than trusted: the list arrives through a JWT, and an
    // unrecognised value would otherwise reach a stage-permission check.
    departments: Array.isArray(raw) ? raw.filter(isDepartment) : [],
    returnableOnly: id != null && restricted.includes(id),
  };
});

/**
 * Does this person work in this function?
 *
 * The question every complaint stage will ask. Answered from the set, so
 * somebody who holds Stores and Dispatch passes for both — which is the whole
 * reason departments stopped being a single column.
 */
export function hasDepartment(user: CurrentUser, dept: Department): boolean {
  return user.departments.includes(dept);
}

/** Does this person work in any of these functions? For a stage owned jointly —
 *  Returnable Material is Stores and Accounts together. */
export function hasAnyDepartment(user: CurrentUser, depts: readonly Department[]): boolean {
  return depts.some(d => user.departments.includes(d));
}

// All ids below come from the trusted session (integers), so inlining them
// into SQL is injection-safe and keeps callers free of param-index juggling.
function intOrNull(v: unknown): number | null {
  // null, undefined and '' are all rejected explicitly, and the result must be
  // positive. Number(null) and Number('') are both 0, and Number.isInteger(0) is
  // true — so the obvious version hands back a user id of 0 for someone who has
  // no id at all. Every caller here turns that into a predicate like
  // `primary_rep_id = 0`, which matches nothing only because no row happens to
  // carry id 0. That is luck rather than a rule, and the callers all document
  // themselves as returning FALSE for an unlinked user, so make it true.
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The clients a person may see, as SQL.
 *
 * I am the primary rep, I am a secondary rep, or I manage somebody who is
 * either. Managers reach clients through their team rather than through a route,
 * and one level only — a manager under a manager inherits nothing, because the
 * tours this replaced were never a hierarchy and inventing one would be a guess.
 *
 * There is no fourth limb. There used to be: client_rep_access held one-off
 * grants from an admin, which is the same access a secondary rep has but
 * recorded as an exception nobody could find or edit. Assigning a covering rep
 * says the same thing in the place people already look.
 *
 * Admins are unrestricted and get null, meaning no predicate at all. A signed-out
 * or unlinked user gets 'FALSE' rather than an empty string, so a missing id can
 * never widen a query instead of narrowing it.
 */
function clientRuleSql(uid: number, clientIdCol: string): string {
  return `(${clientIdCol} IN (
      SELECT c2.id FROM clients c2
       WHERE c2.primary_rep_id = ${uid}
          OR c2.primary_rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = ${uid})
    )
    OR ${clientIdCol} IN (
      SELECT s.client_id FROM client_secondary_reps s
       WHERE s.rep_id = ${uid}
          OR s.rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = ${uid})
    ))`;
}

/**
 * Work still in flight that this person owns, regardless of who owns the client.
 *
 * A rep keeps sight of their own record until it closes, and then it stops being
 * theirs: once an opportunity is Won, Lost or Dropped — or a visit completed, or
 * an action done — it is only reachable through the client, like everything else.
 * So a rep finishes what they started on an account that has moved to a colleague,
 * and does not keep a permanent window into it.
 *
 * This matters more than it sounds. Scoping records purely through the client
 * would have taken 403 open opportunities, 10 visits and 19 action items out of
 * the view of the very people working them on the day of the switch. The set
 * drains on its own as those records close.
 *
 * `ownOpen` is written by the caller because only the caller knows the table:
 * pass 'o.rep_id = :uid AND o.stage NOT IN (...)' from an opportunities query.
 * Use the :uid placeholder; it is replaced with the integer id.
 */
export function clientScopeSql(
  user: CurrentUser, clientIdCol: string, ownOpen?: string,
): string | null {
  // Admin, and 360° View: no predicate at all. For 360° View this is the whole
  // point of the role — the records are what the pages are made of, and a
  // Field Activity or Opportunities tick that showed nothing would be a tick
  // for an empty screen.
  if (unscopedRead(user)) return null;
  // Staff have no sales records of their own and no business seeing anybody
  // else's. Their read of Client 360 is granted by clientVisibilitySql below;
  // this helper scopes VISITS, OPPORTUNITIES and ACTIONS, and for staff the
  // answer to all three is none. Refusing here rather than relying on the
  // pages: this is the predicate every record query shares.
  // Same for the two roles added on 16 Oct. A Client 360 viewer and an Action
  // Registry user have no visits and no opportunities of their own, and this
  // helper is what every visit/opportunity query shares. The Registry board
  // does NOT come through here — it builds its own predicate in
  // lib/risansi-action-queue.ts — so returning FALSE closes the records they
  // should not see without closing the one thing they are here to do.
  if (readsEveryClient(user.role)) return 'FALSE';
  const uid = intOrNull(user.id);
  if (uid == null) return 'FALSE';
  const base = clientRuleSql(uid, clientIdCol);
  if (!ownOpen) return base;
  // split/join rather than a regex: the id is a verified integer, and a literal
  // replace cannot be broken by an escape going astray on the way into the file.
  return `(${base} OR (${ownOpen.split(':uid').join(String(uid))}))`;
}

/**
 * Narrow a view to the accounts this person actually owns.
 *
 * NOT a permission. `clientScopeSql` and `clientVisibilitySql` above decide
 * what somebody is allowed to see, and this never widens that — it is only
 * ever ANDed on top. It answers a different question: of the accounts I can
 * see, which are mine rather than ones I cover for a colleague.
 *
 * It exists because the Executive Review counts owned accounts only while the
 * Opportunities board counts owned plus covered, so the same rep saw two
 * different Lost totals on 12 Oct — ₹1.69 Cr against ₹2.74 Cr — and had no
 * way to tell which question either page was answering. Now they can ask.
 *
 * "Owned" is `primary_rep_id`, the same definition the Executive Review's own
 * scope selector uses. Deliberately not widened to a manager's team: a
 * manager ticking "only mine" is asking for their own book, and if it meant
 * "my team's" the box would do nothing for them.
 */
export function ownedOnlySql(user: CurrentUser, clientIdCol: string): string | null {
  const uid = intOrNull(user.id);
  if (uid == null) return null;
  return `${clientIdCol} IN (SELECT id FROM clients WHERE primary_rep_id = ${uid})`;
}

/** The same rule against a `clients` query aliased `alias`. */
export function clientVisibilitySql(user: CurrentUser, alias = 'c'): string | null {
  if (unscopedRead(user)) return null;
  // Staff read every client. A complaint arrives against any account in the
  // book, and a quality engineer who can only see the accounts they own — none —
  // could not open the client a complaint is about. Read-only: nothing in the
  // client write path accepts a caller who is not admin.
  // And the two roles added on 16 Oct, for the same reason stated at
  // readsEveryClient: they own nothing, so any narrower answer is an empty
  // screen. This single predicate is what both the Client 360 list and its
  // Excel export go through (lib/risansi-client-filter.ts), so read and export
  // open together, which is what was asked for.
  if (readsEveryClient(user.role)) return null;
  const uid = intOrNull(user.id);
  if (uid == null) return 'FALSE';
  return clientRuleSql(uid, `${alias}.id`);
}

/** Ready-made open-record predicates, so the three tables spell it the same way. */
export const OWN_OPEN = {
  opportunity: (alias = 'o') => `${alias}.rep_id = :uid AND ${alias}.stage NOT IN ('Won','Lost','Dropped')`,
  visit:       (alias = 'v') => `${alias}.rep_id = :uid AND ${alias}.status <> 'completed'`,
  task:        (alias = 't') => `${alias}.assigned_to_rep = :uid AND ${alias}.status <> 'completed'`,
} as const;

export async function canViewClient(user: CurrentUser, clientId: number): Promise<boolean> {
  if (hasRole(user.role, 'admin')) return true;
  const uid = intOrNull(user.id);
  if (uid == null) return false;
  // Client-level only, with no open-record limb: this answers "may I open this
  // account", and owning a live opportunity on someone else's client does not
  // make the account yours. The record stays reachable from the lists that scope
  // with clientScopeSql; the client page itself does not open.
  const { rows } = await risansiPool.query<{ ok: boolean }>(
    `SELECT (EXISTS (
       SELECT 1 FROM clients c
        WHERE c.id = $1
          AND (c.primary_rep_id = $2
               OR c.primary_rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2))
     ) OR EXISTS (
       SELECT 1 FROM client_secondary_reps s
        WHERE s.client_id = $1
          AND (s.rep_id = $2
               OR s.rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2))
     )) AS ok`,
    [clientId, uid],
  );
  return rows[0]?.ok ?? false;
}

/**
 * May this person OPEN this client's 360 page?
 *
 * Deliberately a different question from canViewClient above, and splitting
 * the two is what made the narrow roles possible.
 *
 * canViewClient answers "is this account yours" — owner, covering rep, or the
 * manager of one. Three things lean on that answer and must keep leaning on
 * it: who may edit the client's contacts, who may raise a visit, and which
 * actions somebody may change. Widening it to let a Client 360 viewer read an
 * account would have silently handed them all three.
 *
 * So reading the page gets its own gate. It also repairs `staff`, which has
 * been broken since the role was introduced: staff pass clientVisibilitySql
 * and so see every client in the list, then every row 404s, because the page
 * itself gated on canViewClient and a quality engineer owns no accounts. The
 * list worked and nothing in it opened.
 */
export async function canReadClient(user: CurrentUser, clientId: number): Promise<boolean> {
  if (readsEveryClient(user.role) || unscopedRead(user)) return true;
  return canViewClient(user, clientId);
}

/**
 * May this person write client-level records — contacts, pumps, comments —
 * from inside a visit to that client?
 *
 * canViewClient on its own is the wrong gate for the visit form, and it took a
 * field rep three failed saves to show why. A visit can be assigned to anyone;
 * the visit itself is visible to its rep through the in-flight rule; the form
 * then asks them for the client's contacts and installed pumps and refuses to
 * store the answer, because owning an open visit does not make the account
 * theirs. Eleven open visits were in exactly that state.
 *
 * So: the account's people, OR the rep on an open visit to it. The second limb
 * is OWN_OPEN.visit, the same rule that let them open the report — read and
 * write now agree. It closes with the visit: once completed, the client page
 * and its records are reachable only through ownership again, as before.
 *
 * Deliberately NOT folded into canViewClient. That one also gates the Client
 * 360 page, and the migration's decision that a visit does not open the whole
 * account stands. This is narrower: it is for writes the visit form makes.
 */
export async function canWorkClient(user: CurrentUser, clientId: number): Promise<boolean> {
  return (await whyCannotWorkClient(user, clientId)) === null;
}

/** The one line every blocked visit and opportunity shows. Decided 12 Sep 2026. */
export const BLOCKED_CLIENT = 'Blocked — this client is not assigned to you. Please contact an admin.';

/**
 * Why this person may not write to this client — or null when they may.
 *
 * One sentence per cause, because "You do not have access to this client" was
 * true and useless: the rep had access to the visit, which is how they got to
 * the form, and nothing told them the client was somebody else's. The causes
 * are different problems with different fixes, so they get different words.
 *
 * There is deliberately no in-flight allowance here. For a day there was one —
 * a rep with an open visit to a client could add to it — and it was withdrawn
 * the same day: a visit or an opportunity on a client that is not yours is
 * shown as Blocked, with the line above, until an admin assigns the client.
 * You can still SEE it (clientScopeSql keeps the in-flight limb for reading, so
 * the record does not vanish); you cannot work it.
 *
 * Returned, never thrown. Every caller is a server action, and a thrown message
 * is redacted in production.
 */
export async function whyCannotWorkClient(user: CurrentUser, clientId: number): Promise<string | null> {
  if (hasRole(user.role, 'admin')) return null;
  const uid = intOrNull(user.id);
  if (uid == null) {
    return 'Your account is not linked to a rep profile, so it cannot own or work any client. Ask a sysadmin to link it under Users & Access.';
  }

  const { rows } = await risansiPool.query<{
    exists: boolean; archived: boolean; owner_id: number | null; owner_name: string | null;
    owns: boolean; covers: boolean; via_team: boolean;
  }>(
    `SELECT
       c.id IS NOT NULL                                          AS exists,
       c.deleted_at IS NOT NULL                                  AS archived,
       c.primary_rep_id                                          AS owner_id,
       (SELECT u.name FROM users u WHERE u.id = c.primary_rep_id) AS owner_name,
       c.primary_rep_id = $2                                     AS owns,
       EXISTS (SELECT 1 FROM client_secondary_reps s
                WHERE s.client_id = c.id AND s.rep_id = $2)      AS covers,
       (c.primary_rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2)
        OR EXISTS (SELECT 1 FROM client_secondary_reps s
                    WHERE s.client_id = c.id
                      AND s.rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2))) AS via_team
     FROM (SELECT $1::int AS id) want
     LEFT JOIN clients c ON c.id = want.id`,
    [clientId, uid],
  );
  const r = rows[0];

  if (!r?.exists) return 'This client no longer exists.';
  if (r.archived) return 'This client has been archived. Restore it from Admin › Recoverable before adding to it.';
  if (r.owns || r.covers || r.via_team) return null;

  if (r.owner_id == null) {
    return `${BLOCKED_CLIENT} It has no rep at all yet; Admin › Reps & Managers › Unassigned lists it.`;
  }
  return `${BLOCKED_CLIENT} It is assigned to ${r.owner_name ?? 'another rep'}; ask them or an admin to add you as a covering rep.`;
}

/**
 * SQL: is the person in `repCol` a stranger to the client aliased `c` — neither
 * its owner, nor covering it, nor a manager of either, nor an admin? A visit or
 * an opportunity whose rep is a stranger is an orphan: it is shown as Blocked
 * and cannot be worked until an admin assigns the client. Used by the board and
 * the calendar so the badge and the refusal agree.
 */
export function orphanSql(repCol: string, c = 'c'): string {
  return `(${repCol} IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM users ua WHERE ua.id = ${repCol} AND ua.role IN ('admin','sysadmin'))
    AND ${c}.primary_rep_id IS DISTINCT FROM ${repCol}
    AND NOT EXISTS (SELECT 1 FROM client_secondary_reps s WHERE s.client_id = ${c}.id AND s.rep_id = ${repCol})
    AND NOT (${c}.primary_rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = ${repCol}))
    AND NOT EXISTS (SELECT 1 FROM client_secondary_reps s WHERE s.client_id = ${c}.id
                     AND s.rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = ${repCol})))`;
}

/**
 * Why this person may not be given a visit to this client — or null when they may.
 *
 * A visit belongs to somebody who works the client: its owner, a rep covering
 * it, or a manager of either. Nobody else — not by an admin's hand on Plan
 * Visit, not by the follow-up the system raises from a report's next-visit
 * date, and not from an exhibition meeting. That is the rule chosen on 11 Sep
 * 2026 over "warn and allow" and "make them a covering rep automatically":
 * being sent to a client is not how you come to cover it; being made to cover
 * it is, on Reps & Managers, where it can be seen and undone.
 *
 * Until now nothing checked, and fourteen open visits belonged to people with
 * no relation to the client — including the one that broke the visit form,
 * because its rep could reach the visit and not the client. The in-flight rule
 * still lets those finish; this stops new ones being made.
 *
 * Unlike whyCannotWorkClient this is about the TARGET, not the actor, so it
 * takes a user id rather than a session. An admin or sysadmin may be the target
 * of a visit anywhere, as they may do anything anywhere.
 *
 * Returned, never thrown: every caller is a server action.
 */
export async function whyCannotVisitClient(repId: number, clientId: number): Promise<string | null> {
  const { rows } = await risansiPool.query<{
    rep_name: string | null; rep_role: string | null; rep_active: boolean | null;
    exists: boolean; archived: boolean; client_name: string | null;
    owner_name: string | null; covering: string | null;
    owns: boolean; covers: boolean; via_team: boolean;
  }>(
    `SELECT
       u.name                                                     AS rep_name,
       u.role                                                     AS rep_role,
       u.is_active                                                AS rep_active,
       c.id IS NOT NULL                                           AS exists,
       c.deleted_at IS NOT NULL                                   AS archived,
       c.legal_name                                               AS client_name,
       (SELECT o.name FROM users o WHERE o.id = c.primary_rep_id) AS owner_name,
       (SELECT string_agg(s2.name, ', ' ORDER BY s2.name)
          FROM client_secondary_reps s JOIN users s2 ON s2.id = s.rep_id
         WHERE s.client_id = c.id)                                AS covering,
       c.primary_rep_id = $2                                      AS owns,
       EXISTS (SELECT 1 FROM client_secondary_reps s
                WHERE s.client_id = c.id AND s.rep_id = $2)       AS covers,
       (c.primary_rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2)
        OR EXISTS (SELECT 1 FROM client_secondary_reps s
                    WHERE s.client_id = c.id
                      AND s.rep_id IN (SELECT rep_id FROM manager_reps WHERE manager_id = $2))) AS via_team
     FROM (SELECT $1::int AS client_id, $2::int AS rep_id) want
     LEFT JOIN clients c ON c.id = want.client_id
     LEFT JOIN users   u ON u.id = want.rep_id`,
    [clientId, repId],
  );
  const r = rows[0];

  if (!r?.rep_name)  return 'That person is not a user of this portal any more.';
  if (!r.rep_active) return `${r.rep_name}'s account is deactivated, so no visit can be planned for them.`;
  if (!r.exists)     return 'This client no longer exists.';
  if (r.archived)    return 'This client has been archived. Restore it from Admin › Recoverable before planning a visit to it.';
  if (hasRole(r.rep_role, 'admin')) return null;
  if (r.owns || r.covers || r.via_team) return null;

  const client = r.client_name ?? 'this client';
  if (!r.owner_name && !r.covering) {
    return `${client} has no rep assigned, so nobody can be given a visit to it yet. `
      + 'Assign an owner on Admin › Reps & Managers › Unassigned first.';
  }
  const who = [r.owner_name && `assigned to ${r.owner_name}`, r.covering && `covered by ${r.covering}`]
    .filter(Boolean).join(' and ');
  return `${r.rep_name} does not work ${client} — it is ${who}. `
    + 'A visit can only be planned for the owner, a covering rep, or their manager. '
    + `To send ${r.rep_name}, add them as a covering rep on Admin › Reps & Managers first.`;
}

/**
 * Can this user access a single complaint? admin/sysadmin always; otherwise
 * when they raised it, it's assigned to them, or they work its client.
 * Mirrors the complaints page visibility predicate.
 */
export async function canAccessComplaint(user: CurrentUser, complaintId: number): Promise<boolean> {
  // The same narrowing as complaintVisibilitySql, and first for the same
  // reason. Without it the list would hide a complaint that could still be
  // opened by typing its id into the address bar.
  if (user.returnableOnly) {
    const { rows } = await risansiPool.query<{ returnable: boolean | null }>(
      'SELECT material_returnable AS returnable FROM complaints WHERE id = $1', [complaintId]);
    return rows[0]?.returnable === true;
  }
  if (unscopedRead(user)) return true;
  // The module's staff, and anyone in a complaint department, see every
  // complaint — the workflow hands one record between them (matches
  // complaintVisibilitySql, which returns null for the same people).
  if (isStaff(user.role) || user.departments.length > 0) return true;
  const uid = intOrNull(user.id);
  const { rows } = await risansiPool.query<{
    client_id: number | null; assigned_to_user: number | null; created_by: string | null;
    investigation_assigned_to: number | null; action_assigned_to: number | null; returnable_owner: number | null; reported_by_user: number | null;
  }>(
    `SELECT client_id, assigned_to_user, created_by, investigation_assigned_to, action_assigned_to, returnable_owner, reported_by_user
       FROM complaints WHERE id = $1`, [complaintId],
  );
  const r = rows[0];
  if (!r) return false;
  if (uid != null && [r.assigned_to_user, r.investigation_assigned_to, r.action_assigned_to, r.returnable_owner, r.reported_by_user].includes(uid)) return true;
  if (user.email && r.created_by && r.created_by.toLowerCase() === user.email.toLowerCase()) return true;
  if (r.client_id != null) return canViewClient(user, r.client_id);
  return false;
}

/** SQL predicate scoping a `complaints` query (aliased `cm`) to what a user may see. */
export function complaintVisibilitySql(user: CurrentUser, alias = 'cm'): string | null {
  // Before everything, including admin: this NARROWS, and a rule that widens
  // on the way past the one place it was meant to stop is not a rule. Somebody
  // whose whole job is the returnable material sees the returnable material.
  if (user.returnableOnly) return `${alias}.material_returnable IS TRUE`;
  if (unscopedRead(user)) return null;
  // The module staff exist to work. Every complaint, because the workflow hands
  // one record between departments and a stores clerk cannot be shown only the
  // complaints they happen to be named on before they are named on them. The
  // same for a rep or manager who also sits in a complaint department.
  //
  // The 16 Oct roles are here for a different reason: a client's complaints are
  // part of its 360, and "everything on the page" was the requirement. This is
  // the READ predicate only. canAccessComplaint — which gates opening and
  // acting on a single complaint — deliberately does NOT widen, and neither
  // role can reach /risansi/complaints at all (lib/risansi-role-paths.ts). They
  // see a client's complaints on the client's own page and nowhere else.
  if (readsEveryClient(user.role) || user.departments.length > 0) return null;
  const uid = intOrNull(user.id);
  if (uid == null) return 'FALSE';
  const email = (user.email ?? '').replace(/'/g, "''").toLowerCase();
  // The client limb goes through clientRuleSql rather than spelling itself out,
  // which is how it came to be left behind on the route rule while everything
  // else moved: a complaint on a client you own was invisible unless you also
  // happened to share a route with it.
  return `(
    ${alias}.assigned_to_user = ${uid}
    OR ${alias}.investigation_assigned_to = ${uid}
    OR ${alias}.action_assigned_to = ${uid}
    OR ${alias}.returnable_owner = ${uid}
    OR ${alias}.reported_by_user = ${uid}
    OR lower(${alias}.created_by) = '${email}'
    OR ${clientRuleSql(uid, `${alias}.client_id`)}
  )`;
}

/**
 * The people a manager may act for: their team, plus themselves. Drives "who can
 * I assign to", the rep dropdown, the visit-report edit gate, the quotation-file
 * gate and the Executive Review scope.
 *
 * This used to mean "everybody who shares a route with me", which was symmetric
 * — so a peer manager on the same route counted as assignable, and a rep on a
 * busy shared route inherited a dozen colleagues nobody had put them under. The
 * hierarchy is explicit now, so the answer is exactly the reps beneath them.
 *
 * A manager with no team gets just themselves, which is right: several of them
 * own clients directly and have nobody underneath.
 */
export async function getManagerAssignableReps(managerRepId: number): Promise<number[]> {
  const res = await risansiPool.query<{ rep_id: number }>(
    `SELECT rep_id FROM manager_reps WHERE manager_id = $1`,
    [managerRepId],
  );

  const repIds = res.rows.map(r => r.rep_id);
  if (!repIds.includes(managerRepId)) repIds.push(managerRepId);
  return repIds;
}

/**
 * Whose Executive Review may this user open?
 *   admin / sysadmin → null (no restriction — every TSM)
 *   manager          → their team plus themselves (getManagerAssignableReps).
 *                      No longer symmetric: a peer manager is not on your team
 *                      merely because you both work the same territory.
 *   rep              → themselves only
 * Returns the allowed users.id list, or null meaning "no restriction". An empty
 * array means "nobody" (a user with no linked id), which callers must treat as
 * no access rather than as unrestricted.
 */
export async function getReviewableRepIds(user: CurrentUser): Promise<number[] | null> {
  // 360° View with the Executive Review ticked gets every TSM, as an admin
  // does. Their own id would be a review of nobody: they own no accounts.
  if (unscopedRead(user)) return null;
  const uid = intOrNull(user.id);
  if (uid == null) return [];
  if (user.role === 'manager') return getManagerAssignableReps(uid);
  return [uid];
}

/**
 * Who may fill or correct a visit report: the assigned rep, a manager that rep
 * reports to, or admin/sysadmin. Same shape as the
 * opportunity edit gate (userCanEditOpp) so record editing stays consistent
 * across the app. The 30-day re-open window is applied on top of this, not
 * inside it — this answers "is this person allowed at all?", the window answers
 * "is it still soon enough?".
 */
export async function canEditVisitReport(
  user: { role?: string | null; repId?: number | null },
  visitRepId: number | null,
  /** When given, being the visit's rep is not enough: the client must be theirs too (see whyCannotWorkClient). */
  clientId?: number | null,
): Promise<boolean> {
  const role = user.role ?? 'rep';
  if (hasRole(role, 'admin')) return true;                       // admin + sysadmin
  let mine = false;
  if (user.repId != null && visitRepId != null && Number(visitRepId) === Number(user.repId)) mine = true;
  else if (role === 'manager' && user.repId != null && visitRepId != null) {
    const assignable = await getManagerAssignableReps(user.repId);
    mine = assignable.includes(Number(visitRepId));
  }
  if (!mine) return false;
  if (clientId == null) return true;
  // The visit is theirs; is the client? An orphaned visit — assigned before
  // ownership existed, or by an admin to a stranger — is Blocked, not workable.
  const me: CurrentUser = { id: user.repId ?? null, email: null, role: role as RisansiRole, departments: [] };
  return (await whyCannotWorkClient(me, Number(clientId))) === null;
}
