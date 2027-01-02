-- Team Tasks and Pinned Notes (CRC Fleet Manager review, Jan 2 2027).
--
-- NOT APPLIED. Do not run this against the hosted database until Dolmar
-- approves. Until it is applied the Tasks tab, the profile Tasks & Notes card
-- and the FLEET team-tasks endpoint show empty lists and refuse to save with
-- "Tasks are not turned on yet. Nothing was saved."
--
-- Team only. Both tables have no renter, anon or authenticated policy or grant:
-- the app reads and writes through the service role after a staff check (or the
-- FLEET key), the same way as public.internal_notes. A renter's browser can
-- never reach a task or a pinned note.
--
-- Why a table for pinned notes: renter notes today are free text appended to
-- applications.notes and vehicles have no notes table, so there is no note row
-- to put a pinned flag on. Nothing existing is changed.
--
-- Rollback: DROP TABLE IF EXISTS public.pinned_notes; DROP TABLE IF EXISTS public.team_tasks;

CREATE TABLE IF NOT EXISTS public.team_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  details text,
  due_on date,
  assignee_label text,
  assignee_user_id uuid,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  rental_id uuid REFERENCES public.rentals(id) ON DELETE SET NULL,
  application_id uuid REFERENCES public.applications(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open',
  source text NOT NULL DEFAULT 'staff',
  idempotency_key text,
  created_by uuid,
  created_by_label text NOT NULL DEFAULT 'Team',
  completed_at timestamptz,
  completed_by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_tasks_title_len CHECK (length(btrim(title)) >= 1 AND length(title) <= 200),
  CONSTRAINT team_tasks_details_len CHECK (details IS NULL OR length(details) <= 2000),
  CONSTRAINT team_tasks_status_check CHECK (status IN ('open', 'done', 'cancelled')),
  CONSTRAINT team_tasks_source_check CHECK (source IN ('staff', 'fleet')),
  CONSTRAINT team_tasks_done_has_time CHECK (status <> 'done' OR completed_at IS NOT NULL)
);

COMMENT ON TABLE public.team_tasks IS
  'Team to-dos with an optional vehicle, rental or renter. Service role only: no renter, anon or authenticated access.';

CREATE UNIQUE INDEX IF NOT EXISTS team_tasks_idem_uidx ON public.team_tasks (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS team_tasks_open_due_idx ON public.team_tasks (status, due_on);
CREATE INDEX IF NOT EXISTS team_tasks_vehicle_idx ON public.team_tasks (vehicle_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS team_tasks_application_idx ON public.team_tasks (application_id) WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS team_tasks_rental_idx ON public.team_tasks (rental_id) WHERE rental_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pinned_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.applications(id) ON DELETE CASCADE,
  body text NOT NULL,
  pinned boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_by_label text NOT NULL DEFAULT 'Team',
  unpinned_at timestamptz,
  unpinned_by_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pinned_notes_one_subject CHECK (num_nonnulls(vehicle_id, application_id) = 1),
  CONSTRAINT pinned_notes_body_len CHECK (length(btrim(body)) >= 1 AND length(body) <= 1000)
);

COMMENT ON TABLE public.pinned_notes IS
  'Team-only note pinned to the top of one vehicle or renter profile. Unpinning keeps the row as history. Service role only.';

CREATE INDEX IF NOT EXISTS pinned_notes_vehicle_idx ON public.pinned_notes (vehicle_id) WHERE vehicle_id IS NOT NULL AND pinned;
CREATE INDEX IF NOT EXISTS pinned_notes_application_idx ON public.pinned_notes (application_id) WHERE application_id IS NOT NULL AND pinned;

ALTER TABLE public.team_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pinned_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pinned_notes FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.team_tasks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.pinned_notes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.team_tasks TO service_role;
GRANT ALL ON public.pinned_notes TO service_role;

-- No policy on purpose: only the service role (which bypasses RLS) reads or writes.
