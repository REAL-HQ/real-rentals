-- Car Taken waitlist and Car Available texts. FILE ONLY. Apply before or with
-- the deploy that ships this code, and only after Dolmar approves.
--
-- What this does, and nothing else:
-- 1. application_waitlist_holds.source also allows 'car_taken' (an applicant
--    whose car was rented by someone who paid the Reservation Fee first).
--    Like auto_capacity, a car_taken hold has no staff added_by and may be
--    closed without a staff removed_by. Manual holds are unchanged.
-- 2. waitlist_car_available_jobs: queue for the Car Available text, one row
--    per waitlist hold per opening (unique application_id + opening_key).
--    RLS on, no policies, service role only. Nothing is sent while the
--    Automations switch waitlist_car_available is off (default Off).
--
-- Until this is applied the code falls back to source auto_capacity for a
-- Car Taken hold and queues no Car Available texts.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.waitlist_car_available_jobs;
--   (car_taken holds would first need to be closed or recorded elsewhere
--    before restoring the old source check.)

ALTER TABLE public.application_waitlist_holds
  DROP CONSTRAINT IF EXISTS application_waitlist_holds_source_check;
ALTER TABLE public.application_waitlist_holds
  ADD CONSTRAINT application_waitlist_holds_source_check
  CHECK (source IN ('manual', 'auto_capacity', 'car_taken'));

ALTER TABLE public.application_waitlist_holds
  DROP CONSTRAINT IF EXISTS application_waitlist_holds_manual_actor_check;
ALTER TABLE public.application_waitlist_holds
  ADD CONSTRAINT application_waitlist_holds_manual_actor_check
  CHECK (source IN ('auto_capacity', 'car_taken') OR added_by IS NOT NULL);

ALTER TABLE public.application_waitlist_holds
  DROP CONSTRAINT IF EXISTS application_waitlist_holds_removed_pair_check;
ALTER TABLE public.application_waitlist_holds
  ADD CONSTRAINT application_waitlist_holds_removed_pair_check
  CHECK (
    (removed_at IS NULL AND removed_by IS NULL)
    OR (removed_at IS NOT NULL AND removed_by IS NOT NULL)
    OR (removed_at IS NOT NULL AND removed_by IS NULL AND source IN ('auto_capacity', 'car_taken'))
  );

CREATE TABLE IF NOT EXISTS public.waitlist_car_available_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.applications(id),
  opening_key text NOT NULL,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  scheduled_for timestamptz NOT NULL,
  sent_at timestamptz,
  cancelled_at timestamptz,
  body text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One text per person per opening, ever.
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_car_available_jobs_one_per_opening
  ON public.waitlist_car_available_jobs (application_id, opening_key);

CREATE INDEX IF NOT EXISTS waitlist_car_available_jobs_due_idx
  ON public.waitlist_car_available_jobs (scheduled_for)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;

ALTER TABLE public.waitlist_car_available_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.waitlist_car_available_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.waitlist_car_available_jobs TO service_role;

COMMENT ON TABLE public.waitlist_car_available_jobs IS
  'Queued Car Available texts to the waitlist. Processed by the automations cron. Never sent while the waitlist_car_available switch is off.';
