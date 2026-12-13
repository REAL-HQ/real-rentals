-- =============================================================================
-- Late fee caps (a deal that stops a week's late fees after N days)       v1
-- PROPOSED, NOT APPLIED. Needs Dolmar's approval before it runs on production.
--
-- Why: Dolmar works out special deals with renters ("fees stop after 3 days").
-- Waiving days (rent_late_fee_waivers, whole week or through a date) and pausing
-- fees during an approved payment deal (payment_text_pauses) already exist. A
-- limit on how many days of fees can build up did not. This adds that, and only that.
--
-- What reads it (all tolerate the table being absent, so merging code first is safe):
--   * the daily late fee sweep (late-fees.server.ts applyLateFees): chargeable days
--     for the week are limited to max_days. Waived and deal days do not count.
--   * the late fee ledger, the reminder texts and Manage Late Fees (late-fee-ledger.ts).
--   * Bookings > Active Status column: shows "Capped N Days".
--   * Waive Late Fee dialog, "Cap Days" (setLateFeeCap): saves the row and lowers the
--     open rent row (late_fees and balance_due) to what the cap allows.
--
-- One row per rental and due week. max_days = 0 means no fees for that week.
-- Nothing here sends a message, touches Stripe, or changes an existing row.
-- Rollback: DROP TABLE public.rent_late_fee_caps;  (fees already lowered stay lowered)
-- =============================================================================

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

ALTER TABLE public.rent_late_fee_caps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Managers manage late fee caps" ON public.rent_late_fee_caps;
CREATE POLICY "Managers manage late fee caps" ON public.rent_late_fee_caps
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());

REVOKE ALL ON public.rent_late_fee_caps FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_late_fee_caps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_late_fee_caps TO service_role;

CREATE OR REPLACE FUNCTION public.touch_rent_late_fee_caps()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rent_late_fee_caps_touch ON public.rent_late_fee_caps;
CREATE TRIGGER rent_late_fee_caps_touch BEFORE UPDATE ON public.rent_late_fee_caps
  FOR EACH ROW EXECUTE FUNCTION public.touch_rent_late_fee_caps();
