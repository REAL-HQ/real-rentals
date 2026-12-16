-- PROPOSED, NOT APPLIED. Deals migration v1, step 2: turn the migrated drafts on.
-- Do NOT run this until the legacy readers (payment deal tags, skip week tags, row level due dates) read the deal record in the same release,
-- or the same money counts twice (once from the old note, once from the deal). See docs/deals-go-live.md. scripts/deal-golive.test.ts holds the proof.
BEGIN;
UPDATE public.rental_deals SET status = CASE WHEN effective_through IS NOT NULL AND effective_through < (now() AT TIME ZONE 'America/New_York')::date THEN 'settled' ELSE 'active' END,
  settled_at = CASE WHEN effective_through IS NOT NULL AND effective_through < (now() AT TIME ZONE 'America/New_York')::date THEN now() END, updated_at = now()
WHERE source = 'migration' AND status = 'draft';
INSERT INTO public.rental_deal_events (deal_id, action, actor_label) SELECT id, 'activated', 'migration' FROM public.rental_deals WHERE source = 'migration' AND status IN ('active', 'settled')
  AND NOT EXISTS (SELECT 1 FROM public.rental_deal_events e WHERE e.deal_id = rental_deals.id AND e.action = 'activated');
-- The scheduled one-off charges now live on the deals (custom charges and late fee lines). The table stays as history.
UPDATE public.scheduled_charges SET status = 'canceled', updated_at = now() WHERE status = 'scheduled'
  AND rental_id IN (SELECT rental_id FROM public.rental_deals WHERE source = 'migration' AND status = 'active');
COMMIT;
