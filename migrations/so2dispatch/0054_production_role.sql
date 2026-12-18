-- Production: the Planning page and the Dispatch Plan, read-only, with chat
-- (lib/roles.ts production). An account here may hold the role. Idempotent.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD  CONSTRAINT users_role_check
    CHECK (role IN ('admin', 'central_visibility', 'operations', 'accounts',
                    'drawing', 'planning', 'purchase', 'qc',
                    'assembly', 'dispatch', 'order_making', 'order_making_so', 'rep',
                    'rep_manager', 'crm', 'view_360', 'operation_view', 'production'));
