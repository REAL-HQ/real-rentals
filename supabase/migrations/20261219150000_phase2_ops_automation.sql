-- Phase 2 P1 operational automation: Pause / Arrangement, recovery fee, daily plans.
--
-- NOT APPLIED. Do not run this against the hosted database until Dolmar
-- approves. The app reads and writes these columns through the service role
-- after a Manager+ check (or the FLEET key). Until the columns exist, pause
-- and daily-plan saves refuse with a clear message and nothing is written.
--
-- What this adds
--   1. Pause / Arrangement on rentals: resume date, start date, reason, notes,
--      and the due date saved before the pause so Resume can restore it.
--   2. First-class daily plans on rentals (billing_cadence, daily_rate, plan
--      dates). app_settings.daily_rent_plans stays as a fallback for plans
--      saved before this migration.
--   3. Recovery fee tracking: one payments row per repo or off-site return,
--      pointed at by rentals.recovery_fee_payment_id so the fee is never
--      added twice. return_location records Office/Shop vs Off-Site.
--   4. Collections maps a recovery fee to Towing/Repo.
--
-- Rollback:
--   ALTER TABLE public.rentals
--     DROP COLUMN IF EXISTS pause_resume_on,
--     DROP COLUMN IF EXISTS pause_started_on,
--     DROP COLUMN IF EXISTS pause_reason,
--     DROP COLUMN IF EXISTS pause_notes,
--     DROP COLUMN IF EXISTS next_payment_due_before_pause,
--     DROP COLUMN IF EXISTS billing_cadence,
--     DROP COLUMN IF EXISTS daily_rate,
--     DROP COLUMN IF EXISTS daily_plan_starts_on,
--     DROP COLUMN IF EXISTS daily_plan_ends_on,
--     DROP COLUMN IF EXISTS daily_plan_note,
--     DROP COLUMN IF EXISTS recovery_fee_payment_id,
--     DROP COLUMN IF EXISTS return_location;

ALTER TABLE public.rentals
  ADD COLUMN IF NOT EXISTS pause_resume_on date,
  ADD COLUMN IF NOT EXISTS pause_started_on date,
  ADD COLUMN IF NOT EXISTS pause_reason text,
  ADD COLUMN IF NOT EXISTS pause_notes text,
  ADD COLUMN IF NOT EXISTS next_payment_due_before_pause date,
  ADD COLUMN IF NOT EXISTS billing_cadence text,
  ADD COLUMN IF NOT EXISTS daily_rate numeric,
  ADD COLUMN IF NOT EXISTS daily_plan_starts_on date,
  ADD COLUMN IF NOT EXISTS daily_plan_ends_on date,
  ADD COLUMN IF NOT EXISTS daily_plan_note text,
  ADD COLUMN IF NOT EXISTS recovery_fee_payment_id uuid,
  ADD COLUMN IF NOT EXISTS return_location text;

ALTER TABLE public.rentals DROP CONSTRAINT IF EXISTS rentals_billing_cadence_check;
ALTER TABLE public.rentals
  ADD CONSTRAINT rentals_billing_cadence_check
  CHECK (billing_cadence IS NULL OR billing_cadence IN ('weekly', 'daily'));

ALTER TABLE public.rentals DROP CONSTRAINT IF EXISTS rentals_return_location_check;
ALTER TABLE public.rentals
  ADD CONSTRAINT rentals_return_location_check
  CHECK (return_location IS NULL OR return_location IN ('office', 'off_site'));

ALTER TABLE public.rentals DROP CONSTRAINT IF EXISTS rentals_daily_rate_positive;
ALTER TABLE public.rentals
  ADD CONSTRAINT rentals_daily_rate_positive
  CHECK (daily_rate IS NULL OR daily_rate > 0);

COMMENT ON COLUMN public.rentals.pause_resume_on IS
  'Pause / Arrangement resume date (Eastern). Null when the rental is not paused.';
COMMENT ON COLUMN public.rentals.billing_cadence IS
  'weekly (default) or daily. Daily rent is staff-only and never shown on public pages.';
COMMENT ON COLUMN public.rentals.recovery_fee_payment_id IS
  'The one Vehicle Recovery Fee payments row for this rental, so repo and off-site return never add it twice.';
COMMENT ON COLUMN public.rentals.return_location IS
  'office = returned to a Real Rentals location; off_site = recovered or returned away from the office/shop.';

-- Recovery fees move to Collections as Towing/Repo.
CREATE OR REPLACE FUNCTION public.collection_reason_for_payment(_type text, _reason text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _type = 'rent' THEN 'unpaid_rent'
    WHEN _type = 'late_fee' THEN 'late_fees'
    WHEN _type = 'toll' THEN 'tolls_tickets'
    WHEN _type = 'damage' THEN 'damage'
    WHEN lower(coalesce(_reason, '')) ~ '(key)' THEN 'key_replacement'
    WHEN lower(coalesce(_reason, '')) ~ '(tow|repo|recovery)' THEN 'towing_repo'
    WHEN lower(coalesce(_reason, '')) ~ '(clean|detail)' THEN 'cleaning'
    WHEN lower(coalesce(_reason, '')) ~ '(toll|ticket|citation)' THEN 'tolls_tickets'
    WHEN lower(coalesce(_reason, '')) ~ '(damage)' THEN 'damage'
    ELSE 'other'
  END
$$;
