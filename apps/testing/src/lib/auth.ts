/**
 * JWT auth — payload shape and JWT_SECRET stay identical to
 * sales-portal-next/src/lib/auth.ts (a token minted by either app's login is
 * still valid in both, and either app can independently verify the other's
 * token). The TRANSPORT differs here: this app carries the token in an
 * httpOnly/Secure/SameSite=Lax cookie rather than a header, so update
 * sales-portal-next separately if it should also move off Authorization
 * headers -- this file only controls testing-portal's own cookie.
 */
import { randomUUID } from "node:crypto";

import { COOKIE_NAME as SHARED_COOKIE, mayOpen, readToken } from "@risansi/identity";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";

import { db } from "./db";
import { identityDb } from "./db-identity";
import { users } from "./db/schema";
import { isView360, view360MayCall } from "./viewOnly";

/** This portal, as `identity.apps.slug` spells it. */
const APP_SLUG = "testing";

const JWT_ALGORITHM = "HS256" as const;
const JWT_EXPIRY_SECONDS = 60 * 60 * 12; // 12 hours

export const AUTH_COOKIE_NAME = "auth_token";

/** Passed to NextResponse.cookies.set(...) on login, and reused (with
 * maxAge: 0) to clear the cookie on logout -- Set-Cookie deletion only takes
 * effect in every browser when the attributes match the cookie that was set. */
export function authCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: JWT_EXPIRY_SECONDS,
  };
}

function getSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("Missing required environment variable: JWT_SECRET");
  }
  return secret;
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

const readAuthCookie = (req: Request) => readCookie(req, AUTH_COOKIE_NAME);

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

export interface TokenUser {
  id: string;
  email: string;
  role: string | null;
}

export function createToken(user: TokenUser): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: String(user.id),
    email: user.email,
    role: user.role ?? "testing",
    iat: now,
    exp: now + JWT_EXPIRY_SECONDS,
  };
  return jwt.sign(payload, getSecret(), { algorithm: JWT_ALGORITHM });
}

/** A valid signature only proves the token was minted for someone at login --
 * not that they may still act. Every request therefore re-reads the account:
 * a deactivated, rejected or deleted user is cut off immediately instead of
 * riding out the rest of their 12h token, and the role comes from the
 * database, so a demotion applies straight away too.
 *
 * Cached for a few seconds per user so a page firing a dozen API calls costs
 * one lookup, not twelve. forgetCachedUser() drops an entry the moment an
 * admin changes that account (same server instance; others catch up within
 * the TTL). */
const LIVE_USER_TTL_MS = 10_000;

interface LiveUser {
  /** "active" or anything else; only "active" may act. */
  status: string | null;
  role: string | null;
  /** Why they were refused, when identity is the one refusing. */
  reason: string | null;
}

const liveUserCache = new Map<string, { at: number } & LiveUser>();

export function forgetCachedUser(userId: string): void {
  liveUserCache.delete(userId);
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
async function loadLiveUser(userId: string): Promise<LiveUser> {
  const hit = liveUserCache.get(userId);
  if (hit && Date.now() - hit.at < LIVE_USER_TTL_MS) return hit;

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

  liveUserCache.set(userId, { at: Date.now(), ...live });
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

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.identityUserId, session.userId))
    .limit(1);
  // No row here yet. If Risansi Digital says they may open this portal, make
  // one; otherwise they are simply not a user here and fall through.
  const localId =
    row?.id ?? (await provisionFromIdentity(session.userId, session.email, session.name));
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
  // Risansi Digital first. This app's own cookie stays valid behind it so
  // the swap can ship on its own: the accounts deliberately left out of the
  // seed have no shared session to present, and if the shared path is wrong
  // for somebody, one person is affected rather than everybody.
  const shared = await sharedClaims(req);
  if (shared) return shared;

  const token = readAuthCookie(req);
  if (!token) {
    throw new AuthError("Not authenticated", 401);
  }

  let claims: TokenClaims;
  try {
    claims = jwt.verify(token, getSecret(), {
      algorithms: [JWT_ALGORITHM],
    }) as TokenClaims;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AuthError("Token expired", 401);
    }
    throw new AuthError("Invalid token", 401);
  }

  const live = await loadLiveUser(claims.sub);
  if (live.status !== "active") {
    // Identity's own wording when it is the one refusing — "waiting to be
    // approved" and "was withdrawn" are different problems with different
    // next steps, and collapsing both into "not active" sends people to the
    // wrong person.
    throw new AuthError(live.reason ?? "This account is not active.", 401);
  }
  // The local path keeps its old source. Nothing can mint one of these
  // cookies any more, so this drains on its own; until it does, a local
  // session behaves exactly as it did.
  return {
    ...claims,
    role: live.role ?? claims.role,
    mustChangePassword: claims.mustChangePassword ?? false,
  };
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
