/**
 * Who is asking, for every route handler.
 *
 * The only credential this portal accepts is the Risansi Digital session
 * (the shared `risansi_session` cookie, issued by the hub). This app's own
 * `auth_token` JWT -- minted by the old login form and signed with the
 * JWT_SECRET it shared with the sales portal -- is no longer read: the form
 * went on 12 Oct 2026, so every one of those 12-hour tokens has long expired,
 * and accepting them only left a second way in for anybody able to sign one.
 */
import { randomUUID } from "node:crypto";

import { COOKIE_NAME as SHARED_COOKIE, mayOpen, readToken } from "@risansi/identity";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

import { db } from "./db";
import { identityDb } from "./db-identity";
import { users } from "./db/schema";
import { isView360, view360MayCall } from "./viewOnly";

/** This portal, as `identity.apps.slug` spells it. */
const APP_SLUG = "testing";

const JWT_EXPIRY_SECONDS = 60 * 60 * 12; // 12 hours

/** The cookie the old login form used to set. Nothing reads it any more;
 * logout still clears it from any browser that holds one. */
export const AUTH_COOKIE_NAME = "auth_token";

/** Reused (with maxAge: 0) to clear the old cookie on logout -- Set-Cookie
 * deletion only takes effect in every browser when the attributes match the
 * cookie that was set. */
export function authCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: JWT_EXPIRY_SECONDS,
  };
}

/** Reads the auth cookie straight off the Cookie request header rather than
 * via next/headers' cookies() -- keeps decodeToken a plain sync function of
 * `req: Request`, matching every route handler's existing call shape. */
function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export interface TokenClaims {
  sub: string;
  email: string;
  role: string;
  /**
   * Still holding a password somebody else chose for them.
   *
   * From the shared session, not from `users.must_change_password`. That
   * column is no longer clearable here — the change-password form went with
   * the login — so anybody it still says `true` for is stuck behind a modal
   * that cannot save and cannot be dismissed. amit.sharma@ hit exactly that
   * on 14 Oct, and four more rows were one visit away from it.
   *
   * Always false on the shared path, because `sharedClaims` refuses the
   * request outright when the session says otherwise and sends them to the
   * hub to deal with it. Carried as a field anyway so `/api/auth/me` reads it
   * from one place instead of going back to the table.
   */
  mustChangePassword: boolean;
  iat: number;
  exp: number;
}

export class AuthError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.statusCode = statusCode;
    this.name = "AuthError";
  }
}

/** Methods that change nothing, so a cross-site request for one can do no harm. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Refuses a state-changing request that a browser sent from another site.
 *
 * The session cookie is SameSite=Lax, which stops other *sites* -- but every
 * subdomain of risansi.com counts as the same site, and the routes parse a JSON
 * body whatever Content-Type it arrives with. So without this, a page on any
 * sibling subdomain could post, patch or delete here as whoever is signed in.
 *
 * Browsers send Origin on every POST / PATCH / PUT / DELETE, so it is compared
 * with the host this request was addressed to. Where Origin is missing, the
 * browser's Sec-Fetch-Site says the same thing. A request with neither did not
 * come from a browser and so carries nobody else's cookie: it is let through,
 * and the session check after this still decides who it is.
 */
function assertSameOrigin(req: Request): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return;

  const origin = req.headers.get("origin");
  if (origin) {
    let originHost: string | null = null;
    try {
      originHost = origin === "null" ? null : new URL(origin).host;
    } catch {
      originHost = null;
    }
    const hosts = new Set<string>();
    const forwarded = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    if (forwarded) hosts.add(forwarded);
    const host = req.headers.get("host");
    if (host) hosts.add(host);
    try {
      hosts.add(new URL(req.url).host);
    } catch {
      // No URL to read; the headers above are enough.
    }
    if (originHost && hosts.has(originHost)) return;
    throw new AuthError("Cross-site request refused.", 403);
  }

  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new AuthError("Cross-site request refused.", 403);
  }
}

/** A valid signature only proves the token was minted for someone at login --
 * not that they may still act. Every request therefore re-reads the account:
 * a deactivated, rejected or deleted user is cut off immediately instead of
 * riding out the rest of their 12h token, and the role comes from the
 * database, so a demotion applies straight away too.
 *
 * Cached for a minute per user so a page firing a dozen API calls -- and the
 * layout's 30-second notification polls -- cost one lookup, not one each. The
 * cache holds the lookup itself (a promise), so calls that arrive together on
 * a cold server share one trip to the database instead of all missing at once.
 * forgetCachedUser() drops a user's entries the moment an admin changes that
 * account (same server instance; others catch up within the TTL, so a refused
 * or demoted account loses access within a minute everywhere). */
const LIVE_USER_TTL_MS = 60_000;

interface LiveUser {
  /** "active" or anything else; only "active" may act. */
  status: string | null;
  role: string | null;
  /** Why they were refused, when identity is the one refusing. */
  reason: string | null;
}

interface CacheEntry<T> {
  at: number;
  value: Promise<T>;
  /** Set once the lookup has finished, so forgetCachedUser can find entries by result. */
  resolved?: T;
}

/** Local users.id -> what they may do now. */
const liveUserCache = new Map<string, CacheEntry<LiveUser>>();
/** Risansi Digital (identity) user id -> this portal's users.id. Only found rows are kept. */
const localIdCache = new Map<string, CacheEntry<string | undefined>>();

/** The cached lookup for `key`, or a fresh one that every caller arriving meanwhile shares. A failed
 * lookup is dropped at once (the next call retries), and so is a result `keep` rejects. */
function cachedLookup<T>(cache: Map<string, CacheEntry<T>>, key: string, load: () => Promise<T>, keep: (v: T) => boolean = () => true): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < LIVE_USER_TTL_MS) return hit.value;
  const entry: CacheEntry<T> = { at: Date.now(), value: load() };
  cache.set(key, entry);
  entry.value.then(
    (v) => {
      entry.resolved = v;
      if (!keep(v) && cache.get(key) === entry) cache.delete(key);
    },
    () => {
      if (cache.get(key) === entry) cache.delete(key);
    },
  );
  return entry.value;
}

export function forgetCachedUser(userId: string): void {
  liveUserCache.delete(userId);
  for (const [key, entry] of localIdCache) {
    if (entry.resolved === userId) localIdCache.delete(key);
  }
}

/**
 * Phase 4b: the role comes from Risansi Digital, not from this database.
 *
 * `identity.app_grants` is the source of truth for whether somebody may open
 * this portal and in which role. `users.role` and `users.status` stay in the
 * table and are still written by the admin screens, but they are no longer
 * what the answer is read from — for anybody who has been linked.
 *
 * **Unlinked accounts keep the old behaviour, deliberately.** Seven rows were
 * left out of the Phase 4 seed on purpose: the shared mailboxes, the test
 * logins, and Narendra's duplicate. They have no identity row, so there is no
 * grant to read, and refusing them here would lock them out weeks before the
 * cutover that is supposed to do that. They fall through to `status` and
 * `role` below and stop working on the day, as agreed — not today.
 *
 * The fallback is what makes this change safe to deploy on its own. If the
 * identity link is wrong for somebody, they are refused and we hear about it
 * from one person; if the whole thing is wrong, the fallback is already
 * carrying everyone who matters.
 */
function loadLiveUser(userId: string): Promise<LiveUser> {
  return cachedLookup(liveUserCache, userId, () => readLiveUser(userId));
}

async function readLiveUser(userId: string): Promise<LiveUser> {
  let row: { status: string | null; role: string | null; identityUserId: string | null } | undefined;
  try {
    [row] = await db
      .select({ status: users.status, role: users.role, identityUserId: users.identityUserId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
  } catch (err) {
    // A signed token whose subject isn't even a uuid can't belong to anyone.
    if (String(err).includes("invalid input syntax")) {
      return { status: null, role: null, reason: null };
    }
    throw err;
  }

  let live: LiveUser;
  if (row?.identityUserId) {
    const verdict = await mayOpen(identityDb, row.identityUserId, APP_SLUG);
    live = verdict.allowed
      // An Approved grant with no role is a fault, not a default: the foreign
      // key on (app_slug, app_role) is MATCH SIMPLE, so null satisfies it.
      // Falling back to the local role keeps somebody working rather than
      // handing them an unassigned one.
      ? { status: "active", role: verdict.appRole ?? row.role, reason: null }
      : { status: "refused", role: null, reason: verdict.reason };
  } else {
    live = { status: row?.status ?? null, role: row?.role ?? null, reason: null };
  }

  return live;
}

/**
 * Give somebody a row here the first time they arrive with a grant.
 *
 * Without this a grant cannot do anything on its own. The local `users.id` is
 * still the foreign key on requisitions, calendar events and audit rows, so a
 * person approved in the hub but with no row here would be handed a grant
 * that resolves to nothing and sent back to the login page — which is exactly
 * what happened to the three people made admins on 12 Oct, two of whose six
 * grants were inert.
 *
 * The gate is the grant itself. Nothing is created for somebody who has not
 * been approved for this application by a human on the approvals screen, so
 * this cannot quietly populate the table with anyone holding a hub account.
 *
 * ── The password column ─────────────────────────────────────────
 *
 * `password_hash` is NOT NULL and these accounts have no local password at
 * all — the credential lives in identity. It is filled with a bcrypt hash of
 * a random uuid that is then discarded: valid in shape, impossible to match,
 * and no special case anywhere else in the app. `must_change_password` is
 * explicitly false, because the column defaults to true here and a true would
 * pin them to a change-password screen for a password that does not exist.
 *
 * ── On conflict ─────────────────────────────────────────────────
 *
 * Matching on email rather than failing: a row already here under that
 * address means the Phase 4 seed missed it, and linking is the repair. It
 * also makes two simultaneous first requests settle as one row rather than a
 * unique-violation on whichever lost.
 */
async function provisionFromIdentity(
  identityUserId: string,
  email: string,
  name: string,
): Promise<string | null> {
  const verdict = await mayOpen(identityDb, identityUserId, APP_SLUG);
  if (!verdict.allowed) return null;

  const [row] = await db
    .insert(users)
    .values({
      email,
      name,
      passwordHash: await bcrypt.hash(randomUUID(), 10),
      role: verdict.appRole ?? "user",
      status: "active",
      mustChangePassword: false,
      identityUserId,
    })
    .onConflictDoUpdate({ target: users.email, set: { identityUserId } })
    .returning({ id: users.id });

  return row?.id ?? null;
}

/**
 * A Risansi Digital session, resolved into this portal's own claims.
 *
 * Phase 4b. The shared cookie's `sub` is an `identity.users.id`; everything
 * downstream of here expects `claims.sub` to be this app's own `users.id` —
 * it is the foreign key on requisitions, calendar events, audit rows and the
 * rest. So the identity uuid is translated to the local one through
 * `users.identity_user_id` and the rest of the app never learns that anything
 * changed. That is the whole seam.
 *
 * Returns null for every ordinary "no shared session" case, so the caller can
 * fall back to this app's own cookie: no cookie, expired, wrong issuer,
 * signed with a different secret, or an identity that has no account here.
 *
 * **Including when the secret is missing.** `readToken` throws on that, and
 * it would be thrown on every request — locking out everybody still holding
 * a perfectly good local cookie because of a variable that is not needed for
 * their path at all. The sales portal has the same catch for the same reason.
 */
async function sharedClaims(req: Request): Promise<TokenClaims | null> {
  let session;
  try {
    session = await readToken(readCookie(req, SHARED_COOKIE));
  } catch {
    return null;
  }
  if (!session) return null;

  // Which local account this identity is -- cached like the live check above. A miss isn't kept, so
  // the first request after provisioning (below) finds the new row.
  const identityUserId = session.userId;
  const foundId = await cachedLookup(
    localIdCache,
    identityUserId,
    async () => {
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.identityUserId, identityUserId)).limit(1);
      return row?.id;
    },
    (id) => !!id,
  );
  // No row here yet. If Risansi Digital says they may open this portal, make
  // one; otherwise they are simply not a user here and fall through.
  const localId =
    foundId ?? (await provisionFromIdentity(session.userId, session.email, session.name));
  if (!localId) return null;

  // Phase 4b: the password lives at Risansi Digital, so the flag that says
  // "you are still on an issued one" comes from the token, not from this
  // app's own column. That column can no longer be cleared from here — the
  // change-password form has gone — so trusting it would pin five people to
  // a screen that does not exist. The hub forces the change and reissues the
  // session with the flag off.
  if (session.mustChangePassword) {
    throw new AuthError(
      "Choose a new password at Risansi Digital before opening this portal.",
      401,
    );
  }

  const live = await loadLiveUser(localId);
  if (live.status !== "active") {
    throw new AuthError(live.reason ?? "This account is not active.", 401);
  }

  const now = Math.floor(Date.now() / 1000);
  return {
    sub: localId,
    email: session.email,
    role: live.role ?? "user",
    // Reached only when the session says false — the check above throws
    // otherwise.
    mustChangePassword: false,
    // Synthesised. The shared token's own lifetime was already checked by
    // readToken; nothing downstream reads these for an auth decision.
    iat: now,
    exp: now + JWT_EXPIRY_SECONDS,
  };
}

/**
 * Who is asking - and, for 360° View (lib/viewOnly.ts), whether this call is
 * one they may make. Every route reaches its session through here (or through
 * requireAdmin, which calls this), so refusing the role's changes here closes
 * every saving route to them, including ones added later: only GET / HEAD and
 * the few calls in VIEW_360_ALLOWED_WRITES pass.
 */
export async function decodeToken(req: Request): Promise<TokenClaims> {
  assertSameOrigin(req);
  const claims = await resolveClaims(req);
  if (isView360(claims.role)) {
    let pathname = "";
    try {
      pathname = new URL(req.url).pathname;
    } catch {
      // No URL to read: refused below unless it is a plain read.
    }
    if (!view360MayCall(req.method, pathname)) {
      throw new AuthError("Your role can view only.", 403);
    }
  }
  return claims;
}

async function resolveClaims(req: Request): Promise<TokenClaims> {
  // Risansi Digital is the only way in. sharedClaims returns null for every
  // ordinary "no session" case (no cookie, expired, wrong secret, no account
  // here); a refused or inactive account throws with its own reason.
  const shared = await sharedClaims(req);
  if (shared) return shared;
  throw new AuthError("Not authenticated", 401);
}

export async function requireAdmin(req: Request): Promise<TokenClaims> {
  const claims = await decodeToken(req);
  // 360° View reads every Admin page too; decodeToken has already refused it
  // anything but a read.
  if (claims.role !== "admin" && !isView360(claims.role)) {
    throw new AuthError("Admin access required", 403);
  }
  return claims;
}
