-- 0018  SO to Dispatch's Operation role.
--
-- Central Visibility's view, read-only, of every SO in SO to Dispatch — the
-- Dashboard, the Orders list, every department, the Dispatch Plan and the
-- Order Making page — with chat and the SO discussion, as a Rep. Apply
-- migrations/so2dispatch/0049_operation_view_role.sql to ec_to_dispatch first:
-- until that is in, an account there cannot hold this role. Idempotent.
INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('so2dispatch', 'operation_view', 'Operation',
   'What Central Visibility sees, read-only, for every SO in SO to Dispatch. May chat and post in an SO''s discussion.', 7)
ON CONFLICT (app_slug, role) DO NOTHING;

-- Operation straight after 360° View; explicit numbers, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = v.n
  FROM (VALUES
    ('admin', 1), ('central_visibility', 2), ('rep', 3), ('rep_manager', 4), ('crm', 5), ('view_360', 6),
    ('operation_view', 7), ('order_making', 8), ('order_making_so', 9), ('operations', 10), ('accounts', 11),
    ('drawing', 12), ('purchase', 13), ('qc', 14), ('planning', 15),
    ('assembly', 16), ('dispatch', 17)
  ) AS v(role, n)
 WHERE identity.app_roles.app_slug = 'so2dispatch' AND identity.app_roles.role = v.role;
