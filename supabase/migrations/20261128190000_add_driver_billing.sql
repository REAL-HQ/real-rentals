-- Add Driver weekly billing (Dolmar, Nov 28 2026: "i dont want to have to do anything manually").
--
-- NOT APPLIED. Owner approval required before this runs on any hosted database.
-- Needs 20261125160000_rental_additional_drivers.sql and
-- 20261128170100_add_driver_requests.sql (both already on the live database).
--
-- When staff approve an Add Driver request, server code copies the driver into
-- public.rental_additional_drivers and adds a $100/Week line to the rental's
-- Stripe subscription (proration off), so billing starts on the first renewal
-- on or after the prepaid first week ends. These columns record what happened:
--
--   roster_driver_id  the rental_additional_drivers row made on approval
--   billing_status    none | billed | scheduled | failed | stopped
--   billing_start_at  when the prepaid first week ends (scheduled starts after it)
--   billed_at         when the weekly line was added to the subscription
--   billing_note      one plain sentence for staff (never shown to the renter)
--
-- Nothing here changes a signed agreement, the guard trigger, or the policies.
-- Writes stay service role only (server functions).
--
-- Rollback:
--   ALTER TABLE public.additional_driver_requests
--     DROP CONSTRAINT IF EXISTS additional_driver_requests_billing_chk,
--     DROP COLUMN IF EXISTS billing_note,
--     DROP COLUMN IF EXISTS billed_at,
--     DROP COLUMN IF EXISTS billing_start_at,
--     DROP COLUMN IF EXISTS billing_status,
--     DROP COLUMN IF EXISTS roster_driver_id;
--   DROP INDEX IF EXISTS public.additional_driver_requests_billing_idx;
-- (Removing the Stripe lines is done with Stop Billing, not by this rollback.)

ALTER TABLE public.additional_driver_requests
  ADD COLUMN IF NOT EXISTS roster_driver_id uuid REFERENCES public.rental_additional_drivers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS billing_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS billing_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS billed_at timestamptz,
  ADD COLUMN IF NOT EXISTS billing_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'additional_driver_requests_billing_chk'
      AND conrelid = 'public.additional_driver_requests'::regclass
  ) THEN
    ALTER TABLE public.additional_driver_requests
      ADD CONSTRAINT additional_driver_requests_billing_chk
      CHECK (billing_status IN ('none', 'billed', 'scheduled', 'failed', 'stopped'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS additional_driver_requests_billing_idx
  ON public.additional_driver_requests (rental_id)
  WHERE billing_status = 'scheduled';
