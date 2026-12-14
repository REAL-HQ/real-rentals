-- APPLIED to the live database Dec 14 2026 (Dolmar approved, t1110u) through the Lovable query tool, not as a Drizzle
-- migration, so drizzle/migrations has no record of it. Do not add this file to drizzle/migrations or supabase/migrations.
-- Scheduled one-off charges for the Earnings projections
-- (Dolmar t1110u, Dec 14 2026: "they're projected to happen, we adjust down if it doesn't happen").
--
-- A charge staff or FLEET will run on a set day that does not exist in Stripe yet
-- (example: Adam, rental adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72, $250 on Dec 16 2026 at 10:30 AM ET as
-- a PaymentIntent with metadata { rentalId, reason: "rent", for_date }). Earnings > Upcoming and
-- Projected Net count a row from today through its charge_on day (src/lib/earnings-expected.ts).
-- It leaves Upcoming when status is no longer 'scheduled', when a payments row for the same amount
-- appears on or after charge_on (Revenue or Overdue then holds it), or after charge_on passes, so it
-- is never counted twice. Nothing here charges anyone: it is a note of an intended charge.
--
-- Until this is installed the app reads "no scheduled charges" (src/lib/expected-charges.server.ts).
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS public.scheduled_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  -- Eastern calendar day the charge will run.
  charge_on date NOT NULL,
  reason text NOT NULL DEFAULT 'rent',
  -- The Stripe metadata for_date, when the charge pays a rent day.
  for_date date,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'canceled')),
  -- Set when the charge has run: the payments row and Stripe PaymentIntent that hold it.
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  stripe_payment_intent_id text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.scheduled_charges ENABLE ROW LEVEL SECURITY;
-- Service role only (no policies): the server reads it for Earnings, staff and FLEET write through the admin side.
REVOKE ALL ON public.scheduled_charges FROM anon, authenticated;
CREATE INDEX IF NOT EXISTS scheduled_charges_open_idx ON public.scheduled_charges (charge_on) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS scheduled_charges_rental_idx ON public.scheduled_charges (rental_id);

-- Rollback: DROP TABLE public.scheduled_charges;
