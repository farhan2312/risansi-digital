-- 360° View: the read-only role, and the pages each such account sees.
--
-- ── Why the role exists ─────────────────────────────────────────
--
-- The three narrow roles added so far each do exactly one thing — staff is
-- Complaints, viewer is Client 360, registry is the Action Register — and a
-- fixed path list per role is the right shape for a role with one job. The
-- people asking for a wide read are not one audience: a works manager wants
-- Complaints and the Action Registry, a finance reviewer wants Revenue, a
-- director wants the Executive Review. Three more fixed roles would be three
-- more deploys and the fourth request would be a fourth.
--
-- So: one role, and which pages it opens is data. A sysadmin ticks them per
-- account on Users & Access. The same shape as SO to Dispatch's 360° View
-- (migrations/so2dispatch/0023) and the Testing portal's.
--
-- ── Read-only is structural, not a list of refusals ─────────────
--
-- `view_360` scores 0 in ROLE_LEVEL (lib/risansi-auth.ts), so it satisfies no
-- `hasRole` test, and every write path in the portal is behind one. It is also
-- named in none of the by-name allowances the other level-0 roles have. What it
-- widens is READING: `unscopedRead` in lib/risansi-auth.ts, wired into the six
-- predicates that scope reads and nothing else.
--
-- Additive and idempotent. Nobody holds the role until it is granted, so
-- applying this changes nothing for anybody already in the portal.

-- ── 1. The column may hold it ───────────────────────────────────
--
-- Not a formality. A person approved on the hub has no row in `users` until
-- their first arrival; salesRowFor() creates it carrying the grant's role, and
-- an INSERT refused by this constraint is caught and returns null — which the
-- portal renders as "no session", i.e. the hub tile apparently reloading the
-- hub. That is exactly how 'viewer' was unusable for a week (see 0128).
--
-- scripts/user-role-vocabulary-check.mjs compares this list with ROLE_LEVEL and
-- with identity.app_roles on every build, so the three cannot drift again.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role = ANY (ARRAY[
    'staff', 'viewer', 'registry', 'view_360', 'rep', 'manager', 'admin', 'sysadmin'
  ]));

COMMENT ON COLUMN users.role IS
  'Sales role. staff / viewer / registry / view_360 are flat, level 0, functional: they satisfy no hasRole test and each door is opened for them by name. rep < manager < admin < sysadmin is the ladder. Must match ROLE_LEVEL in lib/risansi-auth.ts.';

-- ── 2. The pages picked for each account ────────────────────────
--
-- One row per page, keyed by its href rather than by a number: the hrefs are
-- what lib/risansi-view-pages.ts already names and what the sidebar already
-- links to, so there is no second vocabulary to keep in step. A page renamed in
-- a later release leaves its old row behind, which is harmless — viewPagesFor()
-- filters everything through VIEW_PAGE_HREFS, so a stale row is ignored rather
-- than becoming a path nothing recognises.
--
-- No role column here on purpose. Who holds the role is the hub's answer
-- (identity.app_grants.app_role) and it can change this afternoon; a copy of it
-- in this table would be a second truth that nothing updates. The server action
-- checks the live role before it writes.
CREATE TABLE IF NOT EXISTS user_view_pages (
    user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page       TEXT        NOT NULL,
    created_by INTEGER     REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, page)
);

COMMENT ON TABLE user_view_pages IS
  'Which pages a 360 View account (users.role / grant app_role = view_360) may open, by href. Ticked by a sysadmin on Users & Access. See lib/risansi-view-pages.ts for the page list and lib/risansi-view-pages-db.ts for the reads.';
