-- Dated availability for public listings. FILE ONLY. Apply before or with
-- the deploy that ships this code, and only after Dolmar approves.
--
-- What this does, and nothing else:
-- 1. public.vehicles.available_from: nullable date. When it is set to a day
--    after today (Eastern time), the public listing shows the car as upcoming
--    ("Available Tue, Jan 5") instead of "Available now", and booking or
--    agreement start dates before it are refused. NULL means no dated
--    availability, exactly as before.
-- 2. public.vehicles_public exposes available_from as its last column. The
--    existing columns, their order, the row filter and the grants are
--    unchanged, so CREATE OR REPLACE VIEW keeps them.
--
-- Until this is applied the public pages read no available_from and behave
-- as they do today.
--
-- Rollback:
--   (drop and recreate vehicles_public without available_from, same grants)
--   ALTER TABLE public.vehicles DROP COLUMN IF EXISTS available_from;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS available_from date;

COMMENT ON COLUMN public.vehicles.available_from IS
  'Optional first day the car can be rented. While it is after today (Eastern time) the public listing shows the car as upcoming.';

CREATE OR REPLACE VIEW public.vehicles_public
  WITH (security_invoker = false, security_barrier = true) AS
  SELECT
    v.id,
    v.year,
    v.make,
    v.model,
    v.trim,
    v.color,
    v.body_type,
    v.status,
    v.weekly_rate,
    v.monthly_rate,
    v.mpg,
    v.miles_per_tank,
    v.doors,
    v.seats,
    v.fuel_type,
    v.uber_eligibility,
    v.badges,
    v.photos,
    v.description,
    v.available_from
  FROM public.vehicles v
  WHERE v.archived_at IS NULL
    AND v.status NOT IN ('retired', 'archived', 'sold', 'for_sale');

COMMENT ON VIEW public.vehicles_public IS
  'The only vehicle data anon may read. Fixed whitelist: a column added to
   public.vehicles does not appear here until someone adds it on purpose.
   For Sale is hidden with retired, archived, and sold. Runs as owner because
   staff and renters share the authenticated role, so SELECT is granted and
   every write privilege is revoked.';

REVOKE ALL ON public.vehicles_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vehicles_public TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
