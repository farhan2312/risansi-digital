-- Motor kW and pump RPM on a duty row.
--
-- Asked for on 5 Dec 2026. A Performance complaint is about duty rather than a
-- broken part, so page 2's row already asks Liquid / Head / Capacity / MOC.
-- Those four describe what the pump was asked to do and say nothing about what
-- was driving it, and a performance shortfall is often read off exactly that:
-- the same pump on a smaller motor, or running at the wrong speed, misses its
-- duty while every other figure on the row looks right.
--
-- text, not numeric, and deliberately — the same decision head and capacity
-- were given. Those columns hold "15 MWC" and "30 M3/hr": the unit travels with
-- the figure because the people filling this in write it that way, and a
-- numeric column would either drop the unit or refuse the entry. Motor ratings
-- arrive the same way ("7.5 kW", "7.5 HP") and speeds carry a qualifier often
-- enough ("1450", "1450 rpm", "variable") that refusing them would push the
-- answer back into a remarks box, which is the thing this table exists to stop.
--
-- Additive and idempotent. Every existing row reads exactly as it does today,
-- with both columns null; nothing is backfilled, because nobody recorded these
-- and a guessed rating is worse than a blank one.

ALTER TABLE complaint_parts ADD COLUMN IF NOT EXISTS motor_kw text;
ALTER TABLE complaint_parts ADD COLUMN IF NOT EXISTS pump_rpm text;

COMMENT ON COLUMN complaint_parts.motor_kw IS
  'Motor rating as written, unit included (e.g. "7.5 kW"). Performance duty rows. See migration 0140.';
COMMENT ON COLUMN complaint_parts.pump_rpm IS
  'Pump speed as written (e.g. "1450", "variable"). Performance duty rows. See migration 0140.';
