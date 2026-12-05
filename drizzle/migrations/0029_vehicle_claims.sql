-- Owner Claims tracker (Dolmar t993u, Dec 4 2026). NOT APPLIED by the PR.
-- Apply through the Lovable agent after Dolmar approves. Additive only: one
-- new table, no change to incidents or any existing table.
CREATE TABLE IF NOT EXISTS public.vehicle_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  rental_id uuid NULL REFERENCES public.rentals(id) ON DELETE SET NULL,
  incident_id uuid NULL REFERENCES public.incidents(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','approved','paid','closed')),
  amount_claimed numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount_claimed >= 0),
  amount_approved numeric(12,2) NULL CHECK (amount_approved IS NULL OR amount_approved >= 0),
  amount_paid numeric(12,2) NULL CHECK (amount_paid IS NULL OR amount_paid >= 0),
  opened_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/New_York')::date),
  decided_on date NULL,
  paid_on date NULL,
  closed_on date NULL,
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 4000),
  photo_paths text[] NOT NULL DEFAULT '{}',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_claims TO authenticated;
GRANT ALL ON public.vehicle_claims TO service_role;
CREATE INDEX IF NOT EXISTS vehicle_claims_vehicle_idx ON public.vehicle_claims (vehicle_id, opened_on DESC);
CREATE INDEX IF NOT EXISTS vehicle_claims_open_idx ON public.vehicle_claims (status) WHERE status <> 'closed';

ALTER TABLE public.vehicle_claims ENABLE ROW LEVEL SECURITY;

-- Staff (Manager and up) read and write. The app's server functions use the
-- service role and check the tier again before every read or write.
CREATE POLICY "Managers manage vehicle claims" ON public.vehicle_claims
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());

-- Owners read only the claims on their own vehicles.
CREATE POLICY "Owners view their vehicle claims" ON public.vehicle_claims
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.vehicles v JOIN public.partners p ON p.id = v.partner_id
      WHERE v.id = vehicle_claims.vehicle_id AND p.user_id = auth.uid()
    )
  );

REVOKE ALL ON public.vehicle_claims FROM anon;
