-- One billed-tracker count for GPS. Spares are this quantity minus trackers
-- installed in in-fleet cars. 17 is the One Step GPS bill (invoice 2090686).
ALTER TABLE public.fixed_cost_items ADD COLUMN IF NOT EXISTS quantity integer;

UPDATE public.fixed_cost_items
SET quantity = 17
WHERE id = 'bc18f452-a103-45cf-9988-97c75ff128dc'
  AND quantity IS NULL;
