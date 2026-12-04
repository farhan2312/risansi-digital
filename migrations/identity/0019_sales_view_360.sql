-- 0019  The sales portal's 360° View role.
--
-- Reads the whole company, changes nothing, on the pages a sysadmin ticks for
-- the account in the sales portal (Users & Access → 360° View pages). The same
-- shape the Testing portal and SO to Dispatch already have.
--
-- Apply apps/sales/migrations/0136_view_360_role.sql to the sales database
-- FIRST. Until it is in, users_role_check cannot hold 'view_360', and a person
-- granted this role has no sales row yet — salesRowFor() would try to create
-- one carrying the grant's role, the INSERT would be refused, and the portal
-- would render that as no session, i.e. the hub tile apparently reloading the
-- hub. That is precisely how 'viewer' was dead for a week in October.
--
-- Idempotent and additive.
INSERT INTO identity.app_roles (app_slug, role, label, description, sort_order) VALUES
  ('sales', 'view_360', '360° View',
   'Every client, visit, opportunity, complaint and figure in the portal, read-only, on the pages a sysadmin picks for the account in the sales portal. Changes nothing anywhere. For somebody who needs to see the business without working it.', 0)
ON CONFLICT (app_slug, role) DO NOTHING;

-- Where it sits in the list an approver is offered: with the other read-only
-- roles, below `rep`, before the ladder starts. staff / viewer / registry hold
-- -3 / -2 / -1 from 0009, so 0 puts 360° View last of the four and still ahead
-- of `rep`, which is 1. Explicit, so a re-run changes nothing.
UPDATE identity.app_roles SET sort_order = 0
 WHERE app_slug = 'sales' AND role = 'view_360';
