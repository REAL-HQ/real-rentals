-- Internal Notes: team-only notes on one Pickup / Return photo or one driver
-- profile document.
--
-- NOT APPLIED. Do not run this against the hosted database until Dolmar
-- approves. The app reads and writes through the service role after a staff
-- check (or the FLEET key) and hides the notes box's data until the table
-- exists: every list returns the note as empty and a save says "Internal
-- Notes are not turned on yet. Nothing was saved."
--
-- Why a table and not a column: renters have "Drivers read condition media on
-- their rental" and "Drivers view their own documents". RLS is per row, so a
-- new column on condition_media or documents would be readable by the renter
-- who owns the row. This table has no renter policy, no anon policy and no
-- authenticated grant at all.
--
-- One note per photo or per document. No existing table or column is
-- changed. Deleting the photo or document deletes its note (cascade).
--
-- Rollback: DROP TABLE IF EXISTS public.internal_notes;

CREATE TABLE IF NOT EXISTS public.internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_id uuid REFERENCES public.condition_media(id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.documents(id) ON DELETE CASCADE,
  body text NOT NULL,
  updated_by uuid,
  updated_by_label text NOT NULL DEFAULT 'Team',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT internal_notes_one_subject CHECK (num_nonnulls(media_id, document_id) = 1),
  CONSTRAINT internal_notes_body_len CHECK (length(btrim(body)) >= 1 AND length(body) <= 2000)
);

COMMENT ON TABLE public.internal_notes IS
  'Team-only note on one condition_media photo or one documents row. Service role only: no renter, anon or authenticated access.';

CREATE UNIQUE INDEX IF NOT EXISTS internal_notes_media_uidx
  ON public.internal_notes (media_id) WHERE media_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS internal_notes_document_uidx
  ON public.internal_notes (document_id) WHERE document_id IS NOT NULL;

ALTER TABLE public.internal_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_notes FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.internal_notes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.internal_notes TO service_role;

-- No policy on purpose. Only the service role (which bypasses RLS) can read or
-- write, so a renter's browser can never reach a note, whatever it queries.
