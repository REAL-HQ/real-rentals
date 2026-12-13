-- Late fee caps: a deal that stops a week's late fees after N days ("Capped 3 Days").
-- Approved by Dolmar Dec 12 2026 ("publish", t1068u) with PR 757. Additive and idempotent: one new table,
-- its RLS policy, grants and an updated_at trigger. No existing row is changed; nothing is sent; Stripe untouched.
-- Read by the daily late fee sweep, the late fee ledger, reminder texts, Manage Late Fees and the
-- Bookings > Active Status column. Every reader tolerates the table being absent.
-- One row per rental and due week; max_days = 0 means no fees for that week.
-- Rollback: DROP TABLE public.rent_late_fee_caps;  (fees already lowered stay lowered)
CREATE TABLE IF NOT EXISTS public.rent_late_fee_caps (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  due_date date NOT NULL,
  max_days integer NOT NULL CHECK (max_days >= 0 AND max_days <= 30),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  set_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  set_by_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rental_id, due_date)
);
--> statement-breakpoint
ALTER TABLE public.rent_late_fee_caps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers manage late fee caps" ON public.rent_late_fee_caps;
--> statement-breakpoint
CREATE POLICY "Managers manage late fee caps" ON public.rent_late_fee_caps
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());
--> statement-breakpoint
REVOKE ALL ON public.rent_late_fee_caps FROM anon;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_late_fee_caps TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_late_fee_caps TO service_role;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.touch_rent_late_fee_caps()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS rent_late_fee_caps_touch ON public.rent_late_fee_caps;
--> statement-breakpoint
CREATE TRIGGER rent_late_fee_caps_touch BEFORE UPDATE ON public.rent_late_fee_caps
  FOR EACH ROW EXECUTE FUNCTION public.touch_rent_late_fee_caps();
