-- VIB-21: 'waitlist' as an application status (an applicant who wants to rent and is waiting for a vehicle).
-- Additive only: the same ten values as before plus 'waitlist'. No row is changed.
-- Separate from the website waitlist (public.waitlist) and from application_waitlist_holds.
ALTER TABLE public.applications DROP CONSTRAINT IF EXISTS applications_status_check;
ALTER TABLE public.applications
  ADD CONSTRAINT applications_status_check
  CHECK (status = ANY (ARRAY['partial'::text, 'new'::text, 'complete'::text, 'reviewing'::text, 'approved'::text, 'active'::text, 'suspended'::text, 'declined'::text, 'closed'::text, 'duplicate'::text, 'waitlist'::text]))
  NOT VALID;
ALTER TABLE public.applications VALIDATE CONSTRAINT applications_status_check;