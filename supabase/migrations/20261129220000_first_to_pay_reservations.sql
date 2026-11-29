-- First To Pay (Dolmar, Nov 29 2026, t842u).
--
-- Staff and FLEET may send agreements to several applicants for the same car
-- without voiding anyone. Whoever pays the Reservation Fee first gets the car.
--
-- DO NOT apply from the app. Dolmar approves, then an owner applies it.
--
-- 1. Drop applications_one_approved_per_vehicle (proposed/fleet-assign-vehicle-v1.sql).
--    It allowed one Approved applicant per car, which is what forced a void
--    before a second agreement could go out on the same car.
-- 2. One holding rental per car across every holding status. The existing
--    per-status indexes (rentals_one_pending_reservation_per_vehicle_idx,
--    rentals_one_reserved_per_vehicle_idx, rentals_one_on_hold_per_vehicle_idx,
--    rentals_one_active_per_vehicle_idx) each allow one row per status, so a
--    Pending Reservation for one payer and a Reserved row for another (the
--    second payer already had an insurance card on file) could both exist.
--    This index makes the Reservation Fee hold the single atomic claim: when
--    two payments land at the same moment, the second insert fails with
--    23505 and that payer is flagged for staff, never given the car.
-- 3. car_taken_notice_jobs: the queue for the Car Taken text, one per
--    agreement ever. Sent by the automations cron 8 AM to 9 PM ET, only while
--    Back Office > Automations > Car Taken Text (car_taken_notice) is on.
--
-- Preflight (must return 0 rows; checked on production Nov 29 2026: 0 rows):
--   SELECT vehicle_id, count(*) FROM public.rentals
--   WHERE status IN ('pending_reservation','reserved','on_hold','active')
--   GROUP BY 1 HAVING count(*) > 1;
--
-- Rollback:
--   DROP TABLE IF EXISTS public.car_taken_notice_jobs;
--   DROP INDEX IF EXISTS public.rentals_one_holding_per_vehicle_idx;
--   CREATE UNIQUE INDEX IF NOT EXISTS applications_one_approved_per_vehicle
--     ON public.applications (vehicle_id)
--     WHERE vehicle_id IS NOT NULL AND status = 'approved' AND deleted_at IS NULL;
--   (the last one only after clearing duplicate cars on Approved applicants)

DROP INDEX IF EXISTS public.applications_one_approved_per_vehicle;

CREATE UNIQUE INDEX IF NOT EXISTS rentals_one_holding_per_vehicle_idx
  ON public.rentals (vehicle_id)
  WHERE status IN ('pending_reservation', 'reserved', 'on_hold', 'active');

COMMENT ON INDEX public.rentals_one_holding_per_vehicle_idx IS
  'First To Pay: one holding rental per car (Pending Reservation, Reserved, On Hold or Active). The first Reservation Fee hold wins.';

CREATE TABLE IF NOT EXISTS public.car_taken_notice_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.agreements(id),
  application_id uuid NOT NULL REFERENCES public.applications(id),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id),
  winner_rental_id uuid REFERENCES public.rentals(id) ON DELETE SET NULL,
  scheduled_for timestamptz NOT NULL,
  sent_at timestamptz,
  cancelled_at timestamptz,
  body text,
  other_cars integer,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One text per agreement, ever.
CREATE UNIQUE INDEX IF NOT EXISTS car_taken_notice_jobs_one_per_agreement
  ON public.car_taken_notice_jobs (agreement_id);

CREATE INDEX IF NOT EXISTS car_taken_notice_jobs_due_idx
  ON public.car_taken_notice_jobs (scheduled_for)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;

CREATE INDEX IF NOT EXISTS car_taken_notice_jobs_application_idx
  ON public.car_taken_notice_jobs (application_id);

ALTER TABLE public.car_taken_notice_jobs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.car_taken_notice_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.car_taken_notice_jobs TO service_role;

COMMENT ON TABLE public.car_taken_notice_jobs IS
  'Queued Car Taken texts (First To Pay). Processed by the automations cron 8 AM to 9 PM ET. Never sent while the Automations switch car_taken_notice is off.';
