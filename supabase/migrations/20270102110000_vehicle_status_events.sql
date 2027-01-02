-- Downtime (Dolmar t1544u, Jan 2 2027). NOT APPLIED: apply only with Dolmar's OK.
--
-- Status history for every car, so Downtime Days can be counted per month.
-- Today only some status changes land in audit_log (vehicle.status.changed,
-- 15 rows); rental start/end, swaps, the Available-date flip and FLEET changes
-- do not. A trigger on vehicles.status catches every path.
--
-- The trigger is AFTER, only inserts into the new table, and swallows its own
-- errors (EXCEPTION WHEN OTHERS -> WARNING), so it can never block or fail a
-- status update, including the available_from auto-flip cron.
--
-- Additive: a new table, a trigger that only inserts into it, and one seed row
-- per car with its status now (so a car already in Maintenance starts counting
-- from today, not from an unknown start). No existing row is changed.
CREATE TABLE IF NOT EXISTS public.vehicle_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'trigger'
);
CREATE INDEX IF NOT EXISTS vehicle_status_events_vehicle_at ON public.vehicle_status_events (vehicle_id, changed_at);

-- Server reads go through the service role; no browser access.
ALTER TABLE public.vehicle_status_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.log_vehicle_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Never blocks or fails a vehicles write (status change, available_from
  -- auto-flip in the automations cron, rental start/end, swaps): any error
  -- here is swallowed as a warning and the update goes through unlogged.
  BEGIN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO public.vehicle_status_events (vehicle_id, from_status, to_status, source)
      VALUES (NEW.id, NULL, COALESCE(NEW.status::text, 'unknown'), 'insert');
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO public.vehicle_status_events (vehicle_id, from_status, to_status, source)
      VALUES (NEW.id, OLD.status::text, COALESCE(NEW.status::text, 'unknown'), 'trigger');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'log_vehicle_status_event skipped for vehicle %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON public.vehicle_status_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.vehicle_status_events TO service_role;

DROP TRIGGER IF EXISTS vehicles_status_event ON public.vehicles;
CREATE TRIGGER vehicles_status_event
AFTER INSERT OR UPDATE OF status ON public.vehicles
FOR EACH ROW EXECUTE FUNCTION public.log_vehicle_status_event();

INSERT INTO public.vehicle_status_events (vehicle_id, from_status, to_status, source)
SELECT v.id, NULL, COALESCE(v.status::text, 'unknown'), 'seed'
FROM public.vehicles v
WHERE NOT EXISTS (SELECT 1 FROM public.vehicle_status_events e WHERE e.vehicle_id = v.id);
