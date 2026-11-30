-- Driver address primary switch: clear the old primary BEFORE setting the new
-- one, so driver_addresses_one_primary (unique application_id WHERE is_primary)
-- never sees two primaries. Before this, setting is_primary = true directly, or
-- editing applications.address to match another saved address, failed with
-- 23505 and rolled the save back (Nov 30 2026). The app's Make Primary path
-- (setPrimaryAddressCore) already clears first and works without this
-- migration; this fixes every other writer. No RLS or constraint change.

CREATE OR REPLACE FUNCTION public.driver_addresses_clear_other_primary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_primary IS TRUE AND (TG_OP = 'INSERT' OR OLD.is_primary IS DISTINCT FROM TRUE) THEN
    UPDATE public.driver_addresses
       SET is_primary = false, updated_at = now()
     WHERE application_id = NEW.application_id
       AND id IS DISTINCT FROM NEW.id
       AND is_primary IS TRUE;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS driver_addresses_clear_other_primary ON public.driver_addresses;
CREATE TRIGGER driver_addresses_clear_other_primary
  BEFORE INSERT OR UPDATE OF is_primary ON public.driver_addresses
  FOR EACH ROW EXECUTE FUNCTION public.driver_addresses_clear_other_primary();
