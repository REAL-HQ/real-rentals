-- Final Notice tracking, synced with the Recovery card (Earnings > Payments > Recovery).
--
-- NOT APPLIED. Do not run this against the hosted database until Dolmar approves.
-- Additive and idempotent: creates one new table and touches no existing rows.
-- Until it exists, the app treats Final Notices as "not installed": the Recovery card
-- keeps its current look and the Recovery panel shows Recovery balances only.
--
-- One row per Final Notice (or revision) sent to a renter whose rental ended with a balance.
-- notice_amount and line_items_snapshot freeze the exact open collection_items at send time,
-- so the notice can be compared to the current Recovery balance to the penny.
-- past_due is never stored: it is derived (due_date < today ET and still unpaid).

CREATE TABLE IF NOT EXISTS public.final_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_id uuid REFERENCES public.rentals(id) ON DELETE SET NULL,
  application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('draft', 'sent', 'sent_to_collections', 'paid', 'void')),
  notice_amount numeric(12,2) NOT NULL CHECK (notice_amount >= 0),
  line_items_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  sent_at timestamptz,
  due_date date,
  recipient_email text,
  stripe_payment_url text,
  sent_to_collections_at timestamptz,
  notes text,
  created_by uuid,
  created_by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.final_notices IS
  'Final Notices sent to renters in Recovery. notice_amount / line_items_snapshot are the open collection_items frozen when the notice was recorded. Staff read; writes only through the service role after a Manager+ check.';
COMMENT ON COLUMN public.final_notices.status IS
  'draft, sent, sent_to_collections, paid, void. Past due / Ready For Collections is derived from due_date in America/New_York.';

CREATE INDEX IF NOT EXISTS final_notices_rental_idx ON public.final_notices (rental_id, revision DESC);
CREATE INDEX IF NOT EXISTS final_notices_application_idx ON public.final_notices (application_id, created_at DESC);

ALTER TABLE public.final_notices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.final_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.final_notices TO authenticated;
GRANT ALL ON public.final_notices TO service_role;

DROP POLICY IF EXISTS "Staff read final notices" ON public.final_notices;
CREATE POLICY "Staff read final notices" ON public.final_notices
  FOR SELECT TO authenticated
  USING (private.is_staff());

CREATE OR REPLACE FUNCTION public.final_notices_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS final_notices_touch ON public.final_notices;
CREATE TRIGGER final_notices_touch
  BEFORE UPDATE ON public.final_notices
  FOR EACH ROW EXECUTE FUNCTION public.final_notices_touch();

-- Rollback:
--   DROP TABLE IF EXISTS public.final_notices;
--   DROP FUNCTION IF EXISTS public.final_notices_touch();
