-- The SO's secondary rep(s): the sales portal's client_secondary_reps names,
-- comma-separated, beside its primary rep (orders.reps). A secondary rep sees
-- the SO as the primary does. Additive.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS secondary_reps TEXT;
COMMENT ON COLUMN orders.secondary_reps IS 'Secondary rep(s) of the client, from the sales portal (client_secondary_reps), comma-separated';
