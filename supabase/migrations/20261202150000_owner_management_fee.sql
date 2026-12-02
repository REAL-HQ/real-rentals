-- Owner management fee.
--
-- NOT APPLIED by this change. Review and apply separately.
-- Adds the company fee percent for an owner account and an optional
-- per-vehicle override. Null means "not set": the account falls back to
-- 100 minus partners.revenue_split_pct, then to 50. A vehicle value wins
-- over the account fee.
--
-- No new policies and no grant changes. partners stays admin-managed
-- ("Admins manage partners"). vehicles stays manager-managed
-- ("Managers manage vehicles"). The new columns inherit those row policies.

ALTER TABLE public.partners ADD COLUMN IF NOT EXISTS management_fee_pct numeric;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS management_fee_pct numeric;

ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS partners_management_fee_pct_range;
ALTER TABLE public.partners
  ADD CONSTRAINT partners_management_fee_pct_range
  CHECK (management_fee_pct IS NULL OR (management_fee_pct > 0 AND management_fee_pct < 100));

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_management_fee_pct_range;
ALTER TABLE public.vehicles
  ADD CONSTRAINT vehicles_management_fee_pct_range
  CHECK (management_fee_pct IS NULL OR (management_fee_pct > 0 AND management_fee_pct < 100));

COMMENT ON COLUMN public.partners.management_fee_pct IS
  'Real Rentals management fee percent for this owner. Null uses 50, or 100 minus revenue_split_pct when that owner share is set. A vehicle override wins.';
COMMENT ON COLUMN public.vehicles.management_fee_pct IS
  'Per-vehicle management fee percent. Null uses the owner account fee.';
