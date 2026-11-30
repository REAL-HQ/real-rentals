-- Agreement opens (Dolmar, Nov 29 2026, t854u): count each time an applicant
-- or renter opens their signing link, to show interest.
--
-- DO NOT apply from the app. Dolmar approves, then an owner applies it.
-- Until it is applied the app records nothing and shows nothing (every read
-- and write is optional and fails quietly).
--
-- 1. agreement_open_events: one row per counted open of the public signing
--    page (/sign/<token>). Stores the agreement, its applicant and rental,
--    the signer recipient (multi-signer links), a SHA-256 of a per-tab
--    session id, and a trimmed user agent. No IP address.
-- 2. record_agreement_open(): the ONLY write path. Security definer,
--    executable by the service role only (the signing page's server
--    function). Ignores a repeat open from the same session within the
--    debounce window (default 120 seconds) so refreshes do not inflate the
--    count. Staff opens are filtered out in the server before this is called.
-- 3. agreement_open_stats(): count, first and last open per agreement.
--    Security invoker, so RLS applies: staff see counts, renters and anon
--    see nothing.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.agreement_open_stats(uuid[]);
--   DROP FUNCTION IF EXISTS public.record_agreement_open(uuid, uuid, text, text, integer);
--   DROP TABLE IF EXISTS public.agreement_open_events;

CREATE TABLE IF NOT EXISTS public.agreement_open_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.agreements(id) ON DELETE CASCADE,
  application_id uuid,
  rental_id uuid,
  recipient_id uuid,
  session_hash text NOT NULL CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 400),
  opened_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agreement_open_events_agreement_idx
  ON public.agreement_open_events (agreement_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS agreement_open_events_session_idx
  ON public.agreement_open_events (agreement_id, session_hash, opened_at DESC);
CREATE INDEX IF NOT EXISTS agreement_open_events_application_idx
  ON public.agreement_open_events (application_id) WHERE application_id IS NOT NULL;

ALTER TABLE public.agreement_open_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agreement_open_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.agreement_open_events TO authenticated;
GRANT ALL ON TABLE public.agreement_open_events TO service_role;

DROP POLICY IF EXISTS "Staff read agreement opens" ON public.agreement_open_events;
CREATE POLICY "Staff read agreement opens" ON public.agreement_open_events
  FOR SELECT TO authenticated USING (private.is_staff());
-- No insert, update or delete policy: rows are written only by
-- record_agreement_open() and never edited.

CREATE OR REPLACE FUNCTION public.record_agreement_open(
  _agreement_id uuid,
  _recipient_id uuid,
  _session_hash text,
  _user_agent text,
  _debounce_seconds integer DEFAULT 120
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _app uuid;
  _rental uuid;
  _window integer := least(greatest(coalesce(_debounce_seconds, 120), 0), 3600);
BEGIN
  IF _session_hash IS NULL OR _session_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'record_agreement_open: invalid session hash' USING ERRCODE = '22023';
  END IF;

  SELECT a.application_id, a.rental_id INTO _app, _rental
  FROM public.agreements a WHERE a.id = _agreement_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Two tabs refreshing at once from the same session count once.
  PERFORM pg_advisory_xact_lock(hashtextextended('agreement_open:' || _agreement_id::text || ':' || _session_hash, 0));

  IF EXISTS (
    SELECT 1 FROM public.agreement_open_events e
    WHERE e.agreement_id = _agreement_id
      AND e.session_hash = _session_hash
      AND e.opened_at > clock_timestamp() - make_interval(secs => _window)
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.agreement_open_events (agreement_id, application_id, rental_id, recipient_id, session_hash, user_agent, opened_at)
  VALUES (_agreement_id, _app, _rental, _recipient_id, _session_hash, nullif(left(btrim(coalesce(_user_agent, '')), 400), ''), clock_timestamp());
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_agreement_open(uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_agreement_open(uuid, uuid, text, text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.agreement_open_stats(_agreement_ids uuid[])
RETURNS TABLE (agreement_id uuid, open_count bigint, first_opened_at timestamptz, last_opened_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT e.agreement_id, count(*)::bigint, min(e.opened_at), max(e.opened_at)
  FROM public.agreement_open_events e
  WHERE e.agreement_id = ANY (_agreement_ids)
  GROUP BY e.agreement_id;
$$;

REVOKE ALL ON FUNCTION public.agreement_open_stats(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.agreement_open_stats(uuid[]) TO authenticated, service_role;

COMMENT ON TABLE public.agreement_open_events IS 'Counted opens of the public signing page. Written only by record_agreement_open (service role). Staff read only.';
