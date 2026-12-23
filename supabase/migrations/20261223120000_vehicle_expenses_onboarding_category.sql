-- Add Onboarding as a vehicle expense category (Dolmar, Dec 23 2026).
-- Purchase and Onboarding stay on the Expenses ledger. Earnings Overview
-- leaves both out of operating totals. Vehicle ROI counts both as invested.

ALTER TABLE public.vehicle_expenses DROP CONSTRAINT IF EXISTS vehicle_expenses_category_check;
ALTER TABLE public.vehicle_expenses ADD CONSTRAINT vehicle_expenses_category_check
  CHECK (category IN (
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
