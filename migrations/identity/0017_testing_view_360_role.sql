-- 0017  Testing Portal: 360° View (read-only, everything).
--
-- User decision 2026-12-02. 360° View sees everything in the Testing portal -
-- every requisition and report (no "own only" scope), Report Compilation, the
-- dashboards, the Testing Calendar, the Action Registry and every Admin page -
-- but only views. apps/testing lib/auth.ts decodeToken refuses the role every
-- call but GET / HEAD (apart from the page-view audit, sign out, reporting a bug
-- and its own bug notifications - lib/viewOnly.ts); the pages hide what would save.
--
-- Idempotent.

INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('testing', 'view_360', '360° View',
   'Read-only: every page, requisition and report in the Testing portal, nothing can be changed.', 4)
ON CONFLICT (app_slug, role) DO NOTHING;

-- 360° View after Central Admin, before Admin; explicit numbers, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = v.n
  FROM (VALUES
    ('source', 1), ('testing', 2), ('central-admin', 3), ('view_360', 4), ('admin', 5), ('user', 9)
  ) AS v(role, n)
 WHERE identity.app_roles.app_slug = 'testing' AND identity.app_roles.role = v.role;
