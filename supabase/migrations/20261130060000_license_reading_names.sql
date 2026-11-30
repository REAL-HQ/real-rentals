-- License readings keep the printed name (Dolmar, t863u).
-- Additive only: three nullable text columns. A reading is never a
-- verification; the app copies a name onto applications.full_name only to
-- fill a missing last name, never to replace one (src/lib/legal-name.ts).
-- The app works without this migration: name columns are skipped when absent.
ALTER TABLE public.fleet_license_readings
  ADD COLUMN IF NOT EXISTS name_first text CHECK (name_first IS NULL OR length(btrim(name_first)) BETWEEN 1 AND 40),
  ADD COLUMN IF NOT EXISTS name_middle text CHECK (name_middle IS NULL OR length(btrim(name_middle)) BETWEEN 1 AND 40),
  ADD COLUMN IF NOT EXISTS name_last text CHECK (name_last IS NULL OR length(btrim(name_last)) BETWEEN 1 AND 40);

COMMENT ON COLUMN public.fleet_license_readings.name_last IS
  'Family name as printed on the license photo. Not a verification.';
