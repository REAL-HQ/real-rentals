-- Allowed toll_charges.status values. Existing rows stay valid: billed is
-- normalized to rebilled, and the check also accepts billed so a row written
-- before this migration cannot fail the constraint.
UPDATE public.toll_charges SET status = 'rebilled' WHERE status = 'billed';

ALTER TABLE public.toll_charges DROP CONSTRAINT IF EXISTS toll_charges_status_check;
ALTER TABLE public.toll_charges ADD CONSTRAINT toll_charges_status_check CHECK (
  status IN ('new', 'assigned', 'rebilled', 'billed', 'paid', 'disputed', 'written_off')
);
