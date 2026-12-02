-- 0016  Pump Selection: 360° View (read-only, everything).
--
-- User decision 2026-12-02. 360° View sees everything in the portal - every page
-- a system admin sees (Approvals, the master pages, Users & Access, Audit Log,
-- Bug Tracker), Operation's Pump Docs and Spare Docs, and every enquiry - but
-- only views. apps/select middleware.ts refuses every call that would change
-- anything (GET only, plus the read-only calculations in lib/roles.ts
-- VIEW_360_READ_POSTS); the pages hide what would save.
--
-- Idempotent.

INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('select', 'view_360', '360° View',
   'Read-only: every page and every enquiry in Pump Selection, nothing can be changed.', 7)
ON CONFLICT (app_slug, role) DO NOTHING;

-- 360° View straight after CRM; explicit numbers, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = v.n
  FROM (VALUES
    ('user_master', 1), ('user_worker', 2), ('rep', 3), ('rep_manager', 4), ('operation', 5), ('crm', 6),
    ('view_360', 7), ('selection_head', 8), ('pulley_owner', 9), ('admin', 10), ('system_admin', 11), ('user', 99)
  ) AS v(role, n)
 WHERE identity.app_roles.app_slug = 'select' AND identity.app_roles.role = v.role;
