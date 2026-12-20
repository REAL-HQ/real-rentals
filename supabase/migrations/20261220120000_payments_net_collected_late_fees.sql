-- Combined rent + late-fee payments (Damon Sykes, Dec 19 2026).
--
-- Unpaid rent rows store rent in payments.amount and extra late fees in
-- payments.late_fees. Overview Billed already counts amount + late_fees on
-- those rows. payments.net_collected was generated from amount only, so a
-- paid row could not keep Amount = rent and Late Fees = fees without
-- undercounting collected revenue.
--
-- Live paid and refunded rows currently have late_fees = 0, so this
-- expression does not change historical collected totals. Unpaid rows still
-- generate net_collected = 0.
--
-- Idempotent: safe to run more than once. Does not rewrite Damon Sykes's
-- payment row 59d1cdec-d8f6-4283-bc02-8399a2b064db; that one-time split is
-- documented in the pull request and is applied only after this migration.

DO $$
DECLARE
  expr text;
BEGIN
  SELECT c.generation_expression INTO expr
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'payments'
    AND c.column_name = 'net_collected';

  IF expr IS NULL THEN
    ALTER TABLE public.payments ADD COLUMN net_collected numeric GENERATED ALWAYS AS (
      CASE
        WHEN status IN ('paid', 'refunded') THEN GREATEST(
          COALESCE(amount, 0)
          + CASE WHEN COALESCE(type, 'rent') = 'late_fee' THEN 0 ELSE GREATEST(COALESCE(late_fees, 0), 0) END
          - COALESCE(refunded_amount, 0),
          0)
        ELSE 0
      END
    ) STORED;
  ELSIF expr NOT LIKE '%late_fees%' THEN
    ALTER TABLE public.payments ALTER COLUMN net_collected SET EXPRESSION AS (
      CASE
        WHEN status IN ('paid', 'refunded') THEN GREATEST(
          COALESCE(amount, 0)
          + CASE WHEN COALESCE(type, 'rent') = 'late_fee' THEN 0 ELSE GREATEST(COALESCE(late_fees, 0), 0) END
          - COALESCE(refunded_amount, 0),
          0)
        ELSE 0
      END
    );
  END IF;
END $$;

-- A combined paid rent row can collect amount + late_fees, so a refund of
-- that charge must be allowed up to the same gross. Historical rows with
-- late_fees = 0 keep the old bound (refunded_amount <= amount).
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_refund_bounded;
ALTER TABLE public.payments ADD CONSTRAINT payments_refund_bounded CHECK (
  refunded_amount IS NULL OR (
    refunded_amount >= 0
    AND refunded_amount <= (
      COALESCE(amount, 0)
      + CASE WHEN COALESCE(type, 'rent') = 'late_fee' THEN 0 ELSE GREATEST(COALESCE(late_fees, 0), 0) END
    )
  )
);

CREATE OR REPLACE FUNCTION public.apply_payment_refund(_payment_ids uuid[], _cumulative numeric, _refunds jsonb, _charge_id text, _pi text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record; remaining numeric; share numeric; gross numeric := 0; touched int := 0; x jsonb; row_gross numeric;
BEGIN
  FOR r IN
    SELECT id, amount, type, late_fees
    FROM payments
    WHERE id = ANY(_payment_ids) AND status IN ('paid','refunded')
    ORDER BY id FOR UPDATE
  LOOP
    row_gross := COALESCE(r.amount, 0)
      + CASE WHEN COALESCE(r.type, 'rent') = 'late_fee' THEN 0 ELSE GREATEST(COALESCE(r.late_fees, 0), 0) END;
    gross := gross + row_gross;
  END LOOP;
  remaining := LEAST(GREATEST(COALESCE(_cumulative, 0), 0), gross);
  FOR r IN
    SELECT id, amount, type, late_fees, COALESCE(refunded_amount, 0) AS ra
    FROM payments
    WHERE id = ANY(_payment_ids) AND status IN ('paid','refunded')
    ORDER BY id
  LOOP
    row_gross := COALESCE(r.amount, 0)
      + CASE WHEN COALESCE(r.type, 'rent') = 'late_fee' THEN 0 ELSE GREATEST(COALESCE(r.late_fees, 0), 0) END;
    share := GREATEST(r.ra, LEAST(row_gross, remaining));
    remaining := GREATEST(remaining - share, 0);
    IF share <> r.ra THEN
      UPDATE payments SET refunded_amount = share, refunded_at = now(),
        status = CASE WHEN share >= row_gross THEN 'refunded' ELSE status END
      WHERE id = r.id;
      touched := touched + 1;
    END IF;
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(COALESCE(_refunds, '[]'::jsonb)) LOOP
    INSERT INTO payment_refunds (stripe_refund_id, stripe_charge_id, stripe_payment_intent_id, payment_ids, amount, status)
    VALUES (x->>'id', _charge_id, _pi, _payment_ids, (x->>'amount')::numeric, x->>'status')
    ON CONFLICT (stripe_refund_id) DO UPDATE SET status = EXCLUDED.status;
  END LOOP;
  RETURN jsonb_build_object('gross', gross, 'rows_changed', touched);
END $$;
REVOKE ALL ON FUNCTION public.apply_payment_refund(uuid[], numeric, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_payment_refund(uuid[], numeric, jsonb, text, text) TO service_role;
