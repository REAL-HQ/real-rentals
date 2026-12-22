-- Allow cargo_van as a distinct vehicles.body_type.
-- Existing values, including van and minivan, stay valid.
-- PREPARED IN THIS PR ONLY. Apply to the live database on deploy.

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_body_type_check;
ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_body_type_check
  CHECK (body_type IS NULL OR body_type IN (
    'sedan','suv','xl','truck','van','minivan','cargo_van','coupe','hatchback','wagon','convertible','other'
  ));
