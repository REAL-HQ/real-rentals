-- Owner Only e-sign documents (Dolmar, Dec 16 2026).
--
-- An admin Documents send flagged Owner Only (agreements.metadata.owner_only =
-- true) is visible only to the Owner tier (role admin, private.is_owner()).
-- Managers, Coordinators and drivers never see the agreement row, its signer
-- rows, its open events, its audit rows, its signed-copy documents row or its
-- PDFs in the rental-agreements bucket.
--
-- Every existing row stays NOT owner-only: the generated column reads a key
-- no existing row has, and documents.owner_only defaults to false.
-- All new policies are RESTRICTIVE, so they only narrow existing access.
-- Server functions use the service role and check the tier themselves
-- (src/lib/owner-only-docs.ts); this is the database boundary behind them.

-- 1. Flags -------------------------------------------------------------------
ALTER TABLE public.agreements
  ADD COLUMN IF NOT EXISTS owner_only boolean
  GENERATED ALWAYS AS (COALESCE((metadata ->> 'owner_only') = 'true', false)) STORED;

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS owner_only boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS agreements_owner_only_idx ON public.agreements (id) WHERE owner_only;
CREATE INDEX IF NOT EXISTS documents_owner_only_idx ON public.documents (id) WHERE owner_only;

-- 2. Helpers -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.agreement_owner_only(_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT a.owner_only FROM public.agreements a WHERE a.id = _id), false)
$$;
REVOKE ALL ON FUNCTION private.agreement_owner_only(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.agreement_owner_only(uuid) TO authenticated, service_role;

-- Text ids (audit_log.entity_id) and storage paths "standalone-src/<uuid>/..."
-- or "standalone-signed/<uuid>/...".
CREATE OR REPLACE FUNCTION private.agreement_text_owner_only(_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN private.agreement_owner_only(_id::uuid)
    ELSE false
  END
$$;
REVOKE ALL ON FUNCTION private.agreement_text_owner_only(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.agreement_text_owner_only(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.standalone_object_owner_only(_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT split_part(_name, '/', 1) IN ('standalone-src', 'standalone-signed')
     AND private.agreement_text_owner_only(split_part(_name, '/', 2))
$$;
REVOKE ALL ON FUNCTION private.standalone_object_owner_only(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.standalone_object_owner_only(text) TO authenticated, service_role;

-- 3. Restrictive policies ----------------------------------------------------
DROP POLICY IF EXISTS owner_only_agreement_containment ON public.agreements;
CREATE POLICY owner_only_agreement_containment ON public.agreements
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT owner_only OR private.is_owner())
  WITH CHECK (NOT owner_only OR private.is_owner());

DROP POLICY IF EXISTS owner_only_recipient_containment ON public.esign_recipients;
CREATE POLICY owner_only_recipient_containment ON public.esign_recipients
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT private.agreement_owner_only(document_id) OR private.is_owner())
  WITH CHECK (NOT private.agreement_owner_only(document_id) OR private.is_owner());

DROP POLICY IF EXISTS owner_only_open_event_containment ON public.agreement_open_events;
CREATE POLICY owner_only_open_event_containment ON public.agreement_open_events
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT private.agreement_owner_only(agreement_id) OR private.is_owner());

DROP POLICY IF EXISTS owner_only_document_containment ON public.documents;
CREATE POLICY owner_only_document_containment ON public.documents
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT owner_only OR private.is_owner())
  WITH CHECK (NOT owner_only OR private.is_owner());

DROP POLICY IF EXISTS owner_only_audit_containment ON public.audit_log;
CREATE POLICY owner_only_audit_containment ON public.audit_log
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (entity_type IS DISTINCT FROM 'esign_document' OR NOT private.agreement_text_owner_only(entity_id) OR private.is_owner());

DROP POLICY IF EXISTS owner_only_standalone_storage_containment ON storage.objects;
CREATE POLICY owner_only_standalone_storage_containment ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id <> 'rental-agreements' OR NOT private.standalone_object_owner_only(name) OR private.is_owner())
  WITH CHECK (bucket_id <> 'rental-agreements' OR NOT private.standalone_object_owner_only(name) OR private.is_owner());
