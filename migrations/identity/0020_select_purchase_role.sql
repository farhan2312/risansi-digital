-- 0020  Pump Selection: Purchase.
--
-- User decision 2026-12-11. Purchase has three pages only, with full access: BOI
-- Master, Motor Master and Gearbox Master - their prices, price updates and price
-- history. No other sidebar page (not Shaft Dia Master, not My Bug Reports).
-- apps/select middleware.ts closes every other page and API to the role (lib/roles.ts
-- PURCHASE_PAGES).
--
-- Idempotent.

INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('select', 'purchase', 'Purchase',
   'BOI Master, Motor Master and Gearbox Master only, with full access (prices, price updates, history).', 8)
ON CONFLICT (app_slug, role) DO NOTHING;

-- Purchase straight after 360° View; explicit numbers, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = v.n
  FROM (VALUES
    ('user_master', 1), ('user_worker', 2), ('rep', 3), ('rep_manager', 4), ('operation', 5), ('crm', 6),
    ('view_360', 7), ('purchase', 8), ('selection_head', 9), ('pulley_owner', 10), ('admin', 11), ('system_admin', 12), ('user', 99)
  ) AS v(role, n)
 WHERE identity.app_roles.app_slug = 'select' AND identity.app_roles.role = v.role;
