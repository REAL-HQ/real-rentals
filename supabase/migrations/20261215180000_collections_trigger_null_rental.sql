-- Fix apply_payment_to_collections for paid payments with no rental_id.
-- Before: app := coalesce(p.driver_id, r.application_id) read the record r even when
-- p.rental_id was null and r had never been assigned. PL/pgSQL raises
-- 55000 "record r is not assigned yet", so the AFTER INSERT trigger
-- payments_apply_to_collections aborted every insert of a paid, non-deposit,
-- non-reservation-fee payment without a rental (Kameron's $300 pickup invoice,
-- in_1UmwMaGsNNO50lXbsOMnVDzE, Dec 15 2026). Body otherwise unchanged from live.
-- Apply only with Dolmar's publish approval.
CREATE OR REPLACE FUNCTION public.apply_payment_to_collections(_payment_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; r record; app uuid; pool numeric; take numeric; applied numeric := 0; it record; eligible boolean := false;
BEGIN
  SELECT * INTO p FROM public.payments WHERE id = _payment_id;
  IF NOT FOUND OR p.status <> 'paid' THEN RETURN 0; END IF;

  -- a) The row is itself in Collections: its own lines are paid, principal first, then the late
  --    fees that accrued on it, up to what the charge collected. It never spills onto OTHER rows'
  --    lines: another path (e.g. a Payment Link allocator marking old rows paid) may mark this row
  --    paid with money that was already applied in (b), and spilling would count it twice. Anything
  --    left over shows as unapplied for staff to review.
  IF EXISTS (SELECT 1 FROM public.collection_items WHERE source_payment_id = p.id) THEN
    pool := coalesce(p.amount, 0) - coalesce(p.refunded_amount, 0)
          - coalesce((SELECT sum(amount) FROM public.collection_payment_allocations WHERE payment_id = p.id), 0);
    FOR it IN SELECT * FROM public.collection_items WHERE source_payment_id = p.id AND public.collection_status_is_open(status)
              ORDER BY CASE source_kind WHEN 'payment' THEN 0 ELSE 1 END FOR UPDATE LOOP
      take := least(pool, it.amount - it.amount_paid);
      IF take > 0 THEN
        INSERT INTO public.collection_payment_allocations (payment_id, item_id, amount) VALUES (p.id, it.id, take)
        ON CONFLICT (payment_id, item_id) DO NOTHING;
        IF FOUND THEN
          pool := pool - take; applied := applied + take;
          PERFORM public.collection_log(it.id, 'payment_applied', NULL, NULL, take, p.id, NULL, 'Charge paid' || coalesce(' (' || p.payment_method || ')', ''));
        END IF;
      END IF;
      PERFORM public.collection_recalc_item(it.id, NULL);
    END LOOP;
    RETURN applied;
  END IF;

  -- b) Any other payment for a renter who owes Collections.
  IF p.type = 'deposit' OR p.reason = 'reservation_fee' OR coalesce(p.notes, '') ~ 'reservation_fee:' THEN RETURN 0; END IF;
  -- r is only read when the payment names a rental. A paid row with no rental_id (a Stripe
  -- payment tied only to an application) used to fail here with "record r is not assigned yet",
  -- which rolled back the insert and made the Stripe webhook return 400 (Dec 15 2026).
  app := p.driver_id;
  IF p.rental_id IS NOT NULL THEN
    SELECT id, status, application_id INTO r FROM public.rentals WHERE id = p.rental_id;
    IF app IS NULL THEN app := r.application_id; END IF;
  END IF;
  IF app IS NULL THEN RETURN 0; END IF;
  IF p.reason = 'collections' THEN
    eligible := true;
  ELSIF p.rental_id IS NOT NULL THEN
    eligible := r.status IS DISTINCT FROM 'active'
      AND EXISTS (SELECT 1 FROM public.collection_items WHERE rental_id = p.rental_id AND public.collection_status_is_open(status));
  ELSE
    eligible := NOT EXISTS (SELECT 1 FROM public.rentals WHERE application_id = app AND status = 'active');
  END IF;
  IF NOT eligible THEN RETURN 0; END IF;

  pool := coalesce(p.amount, 0) - coalesce(p.refunded_amount, 0)
        - coalesce((SELECT sum(amount) FROM public.collection_payment_allocations WHERE payment_id = p.id), 0);
  FOR it IN
    SELECT * FROM public.collection_items
    WHERE application_id = app AND public.collection_status_is_open(status) AND amount > amount_paid
      AND (p.reason = 'collections' OR p.rental_id IS NULL OR rental_id = p.rental_id)
    ORDER BY (rental_id IS NOT DISTINCT FROM p.rental_id) DESC, coalesce(week_start, incurred_on, created_at::date),
      CASE reason WHEN 'unpaid_rent' THEN 0 WHEN 'late_fees' THEN 1 ELSE 2 END, created_at, id
    FOR UPDATE
  LOOP
    EXIT WHEN pool <= 0;
    take := least(pool, it.amount - it.amount_paid);
    INSERT INTO public.collection_payment_allocations (payment_id, item_id, amount) VALUES (p.id, it.id, take)
    ON CONFLICT (payment_id, item_id) DO NOTHING;
    IF FOUND THEN
      pool := pool - take; applied := applied + take;
      PERFORM public.collection_log(it.id, 'payment_applied', NULL, NULL, take, p.id, NULL,
        'Payment received' || coalesce(' (' || p.payment_method || ')', '') || ' applied');
    END IF;
    PERFORM public.collection_recalc_item(it.id, NULL);
  END LOOP;
  RETURN applied;
END $function$;
