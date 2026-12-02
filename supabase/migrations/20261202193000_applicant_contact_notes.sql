-- Applicant contact history.
--
-- NOT APPLIED. Do not run this against a hosted database until it is reviewed.
-- The app reads and writes through the service role after a staff check, and
-- hides this history until the table exists. Applying it is a separate step.
--
-- One row per note a staff member adds on an applicant: conversations,
-- follow-ups, verification results, updates. Newest first in the UI
-- (created_at descending). Rows are append-only: no update or delete grant
-- for authenticated, and no update or delete policy.
--
-- applications.notes is not read, copied, or changed. The notes already on
-- the applicant stay on that column and stay visible as Previous Notes.
-- There is no backfill.
--
-- Access matches applicants (public.applications):
--   Staff view applications    SELECT  private.is_staff()
--   Staff update applications  UPDATE  private.is_staff()
-- private.is_staff() is Owner, Manager, or Coordinator
-- (user_roles.role in admin, team, coordinator).
-- Renters have "Users can view their own application" on applications only.
-- This table has no renter policy and no anon policy.
--
-- Rollback (does not touch applications.notes):
--   DROP TABLE IF EXISTS public.applicant_contact_notes;

CREATE TABLE IF NOT EXISTS public.applicant_contact_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  body text NOT NULL,
  author_id uuid NOT NULL,
  author_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT applicant_contact_notes_body_len CHECK (
    length(btrim(body)) >= 1 AND length(body) <= 50000
  ),
  CONSTRAINT applicant_contact_notes_author_label_len CHECK (
    length(btrim(author_label)) >= 1 AND length(author_label) <= 200
  )
);

COMMENT ON TABLE public.applicant_contact_notes IS
  'Append-only staff contact history for an applicant. Does not replace or copy applications.notes. Staff only (private.is_staff). Not applied until this migration is run.';

CREATE INDEX IF NOT EXISTS applicant_contact_notes_application_idx
  ON public.applicant_contact_notes (application_id, created_at DESC);

ALTER TABLE public.applicant_contact_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicant_contact_notes FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.applicant_contact_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.applicant_contact_notes TO authenticated;
GRANT ALL ON public.applicant_contact_notes TO service_role;

DROP POLICY IF EXISTS "Staff read applicant contact notes" ON public.applicant_contact_notes;
CREATE POLICY "Staff read applicant contact notes"
  ON public.applicant_contact_notes
  FOR SELECT TO authenticated
  USING ((SELECT private.is_staff()));

-- No INSERT, UPDATE, or DELETE policy. authenticated cannot write.
-- The server function writes with the service role after requireStaff.
-- anon has no grant and no policy. Renters are authenticated but fail is_staff().
