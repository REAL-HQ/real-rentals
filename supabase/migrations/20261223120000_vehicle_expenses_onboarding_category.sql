-- Onboarding costs on the vehicle expense ledger (Dolmar, Dec 23 2026).
-- Same check as before, with 'onboarding' added beside 'purchase'.
ALTER TABLE public.vehicle_expenses DROP CONSTRAINT IF EXISTS vehicle_expenses_category_check;
ALTER TABLE public.vehicle_expenses ADD CONSTRAINT vehicle_expenses_category_check CHECK (category IN (
  'registration',
  'insurance',
  'maintenance',
  'repair',
  'tires',
  'fuel',
  'cleaning',
  'towing',
  'parking',
  'tolls',
  'finance',
  'purchase',
  'onboarding',
  'gps',
  'other',
  'reimbursement'
));
