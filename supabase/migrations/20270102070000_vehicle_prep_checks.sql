-- Vehicle Prep Checklist ticks (CRC Fleet Manager review, Jan 2 2027).
--
-- NOT APPLIED. Do not run this against the hosted database until Dolmar
-- approves. Until it is applied the Prep Checklist still shows the three items
-- the site already knows (2 Keys, Tracker Online, Registration & Insurance) and
-- the three ticked items (Cleaned, Photos Taken, Tires & Fluids) read Not Done
-- and say "Not Turned On" when ticked. Nothing else changes.
--
-- Warning only: no trigger, no function and no constraint here touches
-- vehicles.status, public.vehicle_rental_ready_missing or rentals. The
-- available_from auto-flip in the automations cron does not read this table.
--
-- Append only: each tick or untick is a new row (who and when), so the history
-- of every turnaround stays. Team only, service role only (same as internal_notes).
--
-- Rollback: DROP TABLE IF EXISTS public.vehicle_prep_checks;

CREATE TABLE IF NOT EXISTS public.vehicle_prep_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  item text NOT NULL,
  checked boolean NOT NULL DEFAULT true,
  checked_at timestamptz NOT NULL DEFAULT now(),
  checked_by uuid,
  checked_by_label text,
  note text,
  CONSTRAINT vehicle_prep_checks_item_check CHECK (item IN ('cleaned', 'photos', 'tires_fluids')),
  CONSTRAINT vehicle_prep_checks_note_len CHECK (note IS NULL OR length(note) <= 500)
);

COMMENT ON TABLE public.vehicle_prep_checks IS
  'Staff ticks for the Vehicle Prep Checklist (Cleaned, Photos Taken, Tires & Fluids). Append only. Warning only: never gates status, rental-ready or availability.';

CREATE INDEX IF NOT EXISTS vehicle_prep_checks_vehicle_idx ON public.vehicle_prep_checks (vehicle_id, checked_at DESC);

ALTER TABLE public.vehicle_prep_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_prep_checks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_prep_checks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.vehicle_prep_checks TO service_role;
