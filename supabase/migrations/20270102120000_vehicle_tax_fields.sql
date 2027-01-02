-- Tax (Dolmar t1546u, Jan 2 2027). NOT APPLIED: apply only with Dolmar's OK.
--
-- Per car, for the Earnings > Tax depreciation estimate:
--   in_service_on        entered in-service date; null = the car's first rental start
--   depreciation_method  macrs_5_hy (default when null), section_179 or bonus
-- Bonus % and the yearly caps live in app_settings key depreciation_settings
-- (absent = not set). The toll transponder already has vehicles.toll_transponder_id.
-- Additive only. No data is changed.
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS in_service_on date;
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS depreciation_method text
  CHECK (depreciation_method IS NULL OR depreciation_method IN ('macrs_5_hy', 'section_179', 'bonus'));

COMMENT ON COLUMN public.vehicles.in_service_on IS 'Tax in-service date. Null = first rental start.';
COMMENT ON COLUMN public.vehicles.depreciation_method IS 'Tax method for the depreciation estimate. Null = MACRS 5-year half-year.';
