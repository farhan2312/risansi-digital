-- What was sent back to the customer, item by item, with quantities.
--
-- Page 5 (Corrective Action / CAPA) records that a replacement happened: the
-- action category says Free Replacement or Replace Material, there is an FR EC
-- number, a challan, a dispatch date and two value figures. What it never
-- recorded is WHAT was replaced. "Free Replacement, 2 nos" is in a remarks box
-- somewhere, or in nobody's hands at all.
--
-- That gap costs two answers the complaint register is asked for every month.
-- Which part do we end up replacing most, and how many of it did we give away
-- in a year. Both are a GROUP BY over rows that have not existed until now;
-- neither can be reconstructed from a text field.
--
-- Same shape as complaint_parts (migration 0106) and the same two dropdowns,
-- on purpose. The part that failed and the part we sent to replace it are
-- drawn from one vocabulary, so "which part fails" and "which part we replace"
-- are comparable figures rather than two spellings of the same thing. They are
-- NOT the same list, though, and that is why this is its own table rather than
-- a flag on complaint_parts: a stator that failed is often replaced by a whole
-- joint, a joint by three of its children, and sometimes nothing is replaced
-- at all.
--
-- Additive and idempotent. No existing table or row is touched, and a complaint
-- with no replacement rows reads exactly as it does today.

CREATE TABLE IF NOT EXISTS complaint_replacements (
  id           serial      PRIMARY KEY,
  complaint_id integer     NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  sort_order   integer     NOT NULL DEFAULT 0,
  part_type    text,
  part_name    text,
  quantity     numeric,
  moc          text,
  remarks      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE complaint_replacements IS
  'The items sent to the customer as a replacement on one complaint, one row each, with quantity. Page 5 of the complaint form. Separate from complaint_parts, which is what FAILED: the two lists are routinely different, and both are wanted. See migration 0138.';
COMMENT ON COLUMN complaint_replacements.sort_order IS
  'The order the rows were entered in, so the list reads back as it was typed.';
COMMENT ON COLUMN complaint_replacements.part_type IS
  'Rubber Part, BOI, External, Joint or Child Parts of Joints - the same part_type lookup page 2 uses, so failures and replacements can be counted against one vocabulary.';
COMMENT ON COLUMN complaint_replacements.part_name IS
  'The item itself - the part_name lookup, filtered by parent_value = part_type.';
COMMENT ON COLUMN complaint_replacements.quantity IS
  'How many were sent. The figure the whole table exists for: a year of free replacements is a SUM over this column.';
COMMENT ON COLUMN complaint_replacements.moc IS
  'Material of construction of the item sent. Often deliberately different from the one that failed, which is the point of recording it.';
COMMENT ON COLUMN complaint_replacements.remarks IS
  'Anything about this one item that is not the four columns beside it - a serial number, a part sent short, a substitution agreed with the customer.';

CREATE INDEX IF NOT EXISTS complaint_replacements_complaint_idx
  ON complaint_replacements (complaint_id, sort_order);
-- "Which part do we replace most" reads this one.
CREATE INDEX IF NOT EXISTS complaint_replacements_part_name_idx
  ON complaint_replacements (part_name) WHERE part_name IS NOT NULL;
