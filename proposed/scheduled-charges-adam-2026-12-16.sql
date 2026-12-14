-- RUN ONCE on the live database Dec 14 2026 (Dolmar approved, t1110u): row c25ca4a0-ae13-4d16-b5bd-3be676dcff7e. Do not run again.
-- Adam, rental adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72 (CZO7DA): $250 on Dec 16 2026 at 10:30 AM ET,
-- a Stripe PaymentIntent with metadata { rentalId, reason: "rent", for_date } that FLEET runs.
-- This row only tells Earnings to expect it. It does not charge anything. Dolmar approves before it is run.
-- Run once: the guard keeps a second run from adding a second row.
INSERT INTO public.scheduled_charges (rental_id, amount, charge_on, reason, notes)
SELECT 'adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72', 250.00, DATE '2026-12-16', 'rent',
       'FLEET charges $250 Dec 16 2026 10:30 AM ET as a PaymentIntent (Dolmar t1110u).'
WHERE NOT EXISTS (
  SELECT 1 FROM public.scheduled_charges
  WHERE rental_id = 'adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72' AND charge_on = DATE '2026-12-16' AND amount = 250.00
);

-- When the charge has run, FLEET (or staff) can close the row, though Earnings drops it on its own once the payments row exists:
-- UPDATE public.scheduled_charges SET status = 'done', payment_id = '<payments.id>', stripe_payment_intent_id = '<pi_...>', updated_at = now()
--   WHERE rental_id = 'adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72' AND charge_on = DATE '2026-12-16' AND status = 'scheduled';
-- Rollback: DELETE FROM public.scheduled_charges WHERE rental_id = 'adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72' AND charge_on = DATE '2026-12-16';
