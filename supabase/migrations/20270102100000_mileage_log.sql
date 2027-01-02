-- Mileage Log (Dolmar t1546u, Jan 2 2027). NOT APPLIED: apply only with Dolmar's OK.
--
-- 1. The odometer when Real Rentals bought the car. Miles since purchase and
--    miles per year start here. Null = not recorded (never guessed).
-- 2. Fuel level on an odometer reading, so a pickup or return reading carries
--    both (same values as the pickup handover: E, 1/8 ... 7/8, F). Swaps keep
--    their own pickup_fuel / return_fuel.
-- Additive only. No data is changed.
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS purchase_odometer integer
  CHECK (purchase_odometer IS NULL OR (purchase_odometer >= 0 AND purchase_odometer < 2000000));

ALTER TABLE public.odometer_readings
  ADD COLUMN IF NOT EXISTS fuel_level text
  CHECK (fuel_level IS NULL OR fuel_level IN ('E', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'F'));

COMMENT ON COLUMN public.vehicles.purchase_odometer IS 'Odometer at purchase (Mileage Log). Null = not recorded.';
COMMENT ON COLUMN public.odometer_readings.fuel_level IS 'Fuel level with this reading (pickup or return), E to F in eighths.';

-- Optional, separate decision: prefill purchase_odometer from a title reading
-- where the title reading is the car's earliest reading. Review before running.
-- UPDATE public.vehicles v SET purchase_odometer = t.mileage
-- FROM (SELECT DISTINCT ON (vehicle_id) vehicle_id, mileage FROM public.odometer_readings
--       WHERE status = 'valid' AND source_type = 'title' ORDER BY vehicle_id, observed_on) t
-- WHERE t.vehicle_id = v.id AND v.purchase_odometer IS NULL;
