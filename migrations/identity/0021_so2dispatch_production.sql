-- 0021  SO to Dispatch's Production role.
--
-- The Planning page and the Dispatch Plan in SO to Dispatch, read-only, for
-- the SOs Planning works — with chat and the SO discussion. Apply
-- migrations/so2dispatch/0054_production_role.sql to ec_to_dispatch first:
-- until that is in, an account there cannot hold this role. Idempotent.
INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('so2dispatch', 'production', 'Production',
   'The Planning page and the Dispatch Plan in SO to Dispatch, read-only. May chat and post in an SO''s discussion.', 8)
ON CONFLICT (app_slug, role) DO NOTHING;

-- Production straight after Operation; explicit numbers, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = v.n
  FROM (VALUES
    ('admin', 1), ('central_visibility', 2), ('rep', 3), ('rep_manager', 4), ('crm', 5), ('view_360', 6),
    ('operation_view', 7), ('production', 8), ('order_making', 9), ('order_making_so', 10), ('operations', 11),
    ('accounts', 12), ('drawing', 13), ('purchase', 14), ('qc', 15), ('planning', 16),
    ('assembly', 17), ('dispatch', 18)
  ) AS v(role, n)
 WHERE identity.app_roles.app_slug = 'so2dispatch' AND identity.app_roles.role = v.role;
