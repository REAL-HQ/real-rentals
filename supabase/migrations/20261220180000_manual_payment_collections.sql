-- Manual Payments: live collections against existing payments charges.
-- PREPARED IN THIS PR ONLY. Do not apply to production without review.
-- Additive and idempotent. Does not rewrite existing payment rows.
-- Writes go through the RPCs below; authenticated staff can SELECT.

CREATE TABLE IF NOT EXISTS public.manual_payment_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('cash_app','venmo','zelle','cash','bank_transfer','check','money_order','other')),
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  received_on date NOT NULL,
  reference text,
  receipt_path text,
  has_receipt boolean NOT NULL DEFAULT false,
  cash_recipient text,
  notes text,
  status text NOT NULL CHECK (status IN ('pending','verified','rejected','reversed','expired')),
  recorded_by uuid,
  recorded_by_name text,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  self_exception text,
  expires_at timestamptz NOT NULL,
  audit jsonb NOT NULL DEFAULT '[]'::jsonb,
  payment_before jsonb,
  reference_norm text GENERATED ALWAYS AS (nullif(regexp_replace(lower(coalesce(reference, '')), '[^a-z0-9]', '', 'g'), '')) STORED,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.manual_payment_collections IS
  'Money received outside card checkout against one payments charge. Pending rows reserve balance; only verified rows change payments.balance_due.';

CREATE INDEX IF NOT EXISTS manual_payment_collections_payment_idx
  ON public.manual_payment_collections (payment_id, status);
CREATE INDEX IF NOT EXISTS manual_payment_collections_queue_idx
  ON public.manual_payment_collections (status, recorded_at DESC);
CREATE INDEX IF NOT EXISTS manual_payment_collections_expiry_idx
  ON public.manual_payment_collections (expires_at) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS manual_payment_collections_idem_uidx
  ON public.manual_payment_collections (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS manual_payment_collections_reference_uidx
  ON public.manual_payment_collections (method, reference_norm)
  WHERE method <> 'cash' AND reference_norm IS NOT NULL AND status IN ('pending', 'verified', 'expired');

ALTER TABLE public.manual_payment_collections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.manual_payment_collections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.manual_payment_collections TO authenticated;
GRANT ALL ON public.manual_payment_collections TO service_role;

DROP POLICY IF EXISTS "Staff read manual payment collections" ON public.manual_payment_collections;
CREATE POLICY "Staff read manual payment collections" ON public.manual_payment_collections
  FOR SELECT TO authenticated
  USING (private.is_staff());

CREATE OR REPLACE FUNCTION public.manual_payment_collections_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS manual_payment_collections_touch ON public.manual_payment_collections;
CREATE TRIGGER manual_payment_collections_touch
  BEFORE UPDATE ON public.manual_payment_collections
  FOR EACH ROW EXECUTE FUNCTION public.manual_payment_collections_touch();

-- Receipt files for manual collections. Private; staff upload and read.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'payment-receipts',
  'payment-receipts',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Staff read payment receipt objects" ON storage.objects;
CREATE POLICY "Staff read payment receipt objects" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'payment-receipts' AND private.is_staff());

DROP POLICY IF EXISTS "Staff upload payment receipt objects" ON storage.objects;
CREATE POLICY "Staff upload payment receipt objects" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-receipts' AND private.is_staff());

DROP POLICY IF EXISTS "Staff update payment receipt objects" ON storage.objects;
CREATE POLICY "Staff update payment receipt objects" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'payment-receipts' AND private.is_staff())
  WITH CHECK (bucket_id = 'payment-receipts' AND private.is_staff());

CREATE OR REPLACE FUNCTION public.manual_payment__staff_name()
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text;
BEGIN
  SELECT coalesce(
    nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data->>'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Team'
  ) INTO v_name
  FROM auth.users u WHERE u.id = auth.uid();
  RETURN coalesce(v_name, 'Team');
END $$;

CREATE OR REPLACE FUNCTION public.manual_payment__role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN private.is_owner() THEN 'owner'
    WHEN private.is_manager() THEN 'manager'
    WHEN private.is_staff() THEN 'coordinator'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.manual_payment__audit_row(_id uuid, _action text, _summary text, _meta jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, summary, metadata)
  VALUES (
    auth.uid(),
    coalesce(public.manual_payment__role(), CASE WHEN auth.uid() IS NULL THEN 'system' ELSE 'staff' END),
    _action,
    'manual_payment_collection',
    _id::text,
    _summary,
    coalesce(_meta, '{}'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION public.manual_payment__append_audit(_id uuid, _entry jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.manual_payment_collections
     SET audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(_entry)
   WHERE id = _id;
$$;

CREATE OR REPLACE FUNCTION public.sweep_expired_manual_payment_collections()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0; v_entry jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT private.is_staff() THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT id, expires_at FROM public.manual_payment_collections
     WHERE status = 'pending' AND expires_at <= now()
     FOR UPDATE SKIP LOCKED
  LOOP
    v_entry := jsonb_build_object('at', now(), 'actor', 'system', 'action', 'Expired (48-hour deadline passed)');
    UPDATE public.manual_payment_collections
       SET status = 'expired', audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
     WHERE id = r.id;
    PERFORM public.manual_payment__audit_row(r.id, 'manual_payment.expired',
      'Expired — 48-hour verification deadline passed', jsonb_build_object('deadline', r.expires_at));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.manual_payment__apply_verified(_id uuid, _note text, _self_exception text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.manual_payment_collections%ROWTYPE;
  c public.payments%ROWTYPE;
  v_open numeric;
  v_new numeric;
  v_before jsonb;
  v_entry jsonb;
BEGIN
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status = 'verified' THEN RETURN 'already_verified'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Payment record is %', r.status; END IF;
  IF r.expires_at <= now() THEN RAISE EXCEPTION 'This pending payment has expired'; END IF;

  SELECT * INTO c FROM public.payments WHERE id = r.payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Charge not found'; END IF;
  IF c.status IN ('paid', 'refunded', 'waived', 'void') THEN
    RAISE EXCEPTION 'This charge is already %', c.status;
  END IF;

  v_open := coalesce(c.balance_due, c.amount);
  IF r.amount > v_open - (
    SELECT coalesce(sum(amount), 0) FROM public.manual_payment_collections
     WHERE payment_id = c.id AND id <> r.id AND status = 'pending' AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Amount is more than the remaining balance (%)', v_open;
  END IF;
  v_new := round(v_open - r.amount, 2);
  v_before := jsonb_build_object(
    'status', c.status,
    'balance_due', c.balance_due,
    'paid_date', c.paid_date,
    'payment_method', c.payment_method
  );

  UPDATE public.payments SET
    balance_due = v_new,
    paid_date = r.received_on,
    payment_method = r.method,
    status = CASE WHEN v_new <= 0 THEN 'paid' ELSE status END
  WHERE id = c.id;

  v_entry := jsonb_build_object(
    'at', now(),
    'actor', public.manual_payment__staff_name(),
    'action', CASE WHEN r.recorded_by = auth.uid() THEN 'Verified — Admin Record & Verify' ELSE 'Verified' END,
    'reason', coalesce(nullif(btrim(_self_exception), ''), btrim(_note))
  );

  UPDATE public.manual_payment_collections SET
    status = 'verified',
    decided_by = auth.uid(),
    decided_by_name = public.manual_payment__staff_name(),
    decided_at = now(),
    decision_note = btrim(_note),
    self_exception = nullif(btrim(coalesce(_self_exception, '')), ''),
    payment_before = v_before,
    audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
  WHERE id = _id;

  PERFORM public.manual_payment__audit_row(_id, 'manual_payment.verified',
    'Verified $' || r.amount || ' ' || r.method || ' payment',
    jsonb_build_object('payment_id', c.id, 'amount', r.amount, 'balance_before', v_open, 'balance_after', v_new));
  RETURN 'verified';
END $$;

CREATE OR REPLACE FUNCTION public.record_manual_payment_collection(
  _payment_id uuid,
  _method text,
  _amount numeric,
  _received_on date,
  _reference text,
  _receipt_path text,
  _has_receipt boolean,
  _cash_recipient text,
  _notes text,
  _idem text,
  _verify_now boolean DEFAULT false,
  _funds_confirmed boolean DEFAULT false,
  _verify_note text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c public.payments%ROWTYPE;
  v_id uuid;
  v_open numeric;
  v_pending numeric;
  v_ref text;
  v_role text;
  v_name text;
  v_entry jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_staff() THEN
    RAISE EXCEPTION 'Not allowed to record payments' USING ERRCODE = '42501';
  END IF;
  v_role := public.manual_payment__role();
  v_name := public.manual_payment__staff_name();
  IF coalesce(btrim(_idem), '') = '' THEN RAISE EXCEPTION 'Missing submission key'; END IF;
  SELECT id INTO v_id FROM public.manual_payment_collections WHERE idempotency_key = _idem;
  IF FOUND THEN RETURN v_id; END IF;

  IF _method NOT IN ('cash_app','venmo','zelle','cash','bank_transfer','check','money_order','other') THEN
    RAISE EXCEPTION 'Unknown payment method';
  END IF;
  IF round(_amount, 2) <= 0 THEN RAISE EXCEPTION 'Enter an amount above $0'; END IF;
  IF _received_on > current_date THEN RAISE EXCEPTION 'Date received cannot be in the future'; END IF;

  v_ref := nullif(btrim(coalesce(_reference, '')), '');
  IF _method IN ('cash_app','venmo','zelle','bank_transfer','money_order') AND NOT coalesce(_has_receipt, false) AND v_ref IS NULL THEN
    RAISE EXCEPTION 'Add a receipt or a transaction reference';
  END IF;
  IF _method = 'check' AND NOT coalesce(_has_receipt, false) THEN
    RAISE EXCEPTION 'Add a check image or deposit confirmation';
  END IF;
  IF _method = 'cash' AND (coalesce(btrim(_notes), '') = '' OR coalesce(btrim(_cash_recipient), '') = '') THEN
    RAISE EXCEPTION 'Cash needs a written note and who received it';
  END IF;
  IF _method = 'other' AND (coalesce(btrim(_notes), '') = '' OR (NOT coalesce(_has_receipt, false) AND v_ref IS NULL)) THEN
    RAISE EXCEPTION 'Other needs supporting evidence and an explanation';
  END IF;

  IF v_ref IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.manual_payment_collections
     WHERE method = _method AND reference_norm = nullif(regexp_replace(lower(v_ref), '[^a-z0-9]', '', 'g'), '')
       AND status <> 'rejected'
  ) THEN
    RAISE EXCEPTION 'This reference was already recorded';
  END IF;

  SELECT * INTO c FROM public.payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Charge not found'; END IF;
  IF c.status IN ('paid', 'refunded', 'waived', 'void') THEN RAISE EXCEPTION 'This charge is already %', c.status; END IF;
  IF c.stripe_payment_intent_id IS NOT NULL AND c.status = 'pending' THEN
    RAISE EXCEPTION 'A card payment is in progress for this charge';
  END IF;

  IF _method = 'cash' AND EXISTS (
    SELECT 1 FROM public.manual_payment_collections
     WHERE payment_id = c.id AND method = 'cash' AND status = 'expired'
       AND amount = round(_amount, 2) AND received_on = _received_on
  ) THEN
    RAISE EXCEPTION 'A matching expired cash entry exists — reconcile it instead';
  END IF;

  v_open := coalesce(c.balance_due, c.amount);
  SELECT coalesce(sum(amount), 0) INTO v_pending
    FROM public.manual_payment_collections
   WHERE payment_id = c.id AND status = 'pending' AND expires_at > now();
  IF round(_amount, 2) > v_open - v_pending THEN
    RAISE EXCEPTION 'Amount is more than the remaining balance (% open, % already pending)', v_open, v_pending;
  END IF;

  IF coalesce(_verify_now, false) THEN
    IF v_role <> 'owner' THEN
      RAISE EXCEPTION 'Only the Admin can Record & Verify' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(_funds_confirmed, false) OR coalesce(btrim(_verify_note), '') = '' THEN
      RAISE EXCEPTION 'Confirm the money arrived and say how you checked (a screenshot alone is not proof)';
    END IF;
  END IF;

  v_entry := jsonb_build_object('at', now(), 'actor', v_name, 'action', 'Recorded');
  INSERT INTO public.manual_payment_collections (
    payment_id, method, amount, received_on, reference, receipt_path, has_receipt,
    cash_recipient, notes, status, recorded_by, recorded_by_name, expires_at, audit, idempotency_key
  ) VALUES (
    c.id, _method, round(_amount, 2), _received_on, v_ref, nullif(btrim(coalesce(_receipt_path, '')), ''),
    coalesce(_has_receipt, false) OR nullif(btrim(coalesce(_receipt_path, '')), '') IS NOT NULL,
    nullif(btrim(_cash_recipient), ''), nullif(btrim(_notes), ''),
    'pending', auth.uid(), v_name, now() + interval '48 hours', jsonb_build_array(v_entry), _idem
  ) RETURNING id INTO v_id;

  PERFORM public.manual_payment__audit_row(v_id, 'manual_payment.recorded',
    'Recorded ' || _method || ' payment of $' || round(_amount, 2),
    jsonb_build_object('payment_id', c.id, 'amount', round(_amount, 2), 'method', _method));

  IF coalesce(_verify_now, false) THEN
    PERFORM public.manual_payment__apply_verified(v_id, _verify_note, 'Admin Record & Verify');
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.verify_manual_payment_collection(
  _id uuid, _funds_confirmed boolean, _note text, _self_exception text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.manual_payment_collections%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only a Manager or Admin can verify payments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status = 'verified' THEN RETURN 'already_verified'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Payment record is %', r.status; END IF;
  IF r.expires_at <= now() THEN RAISE EXCEPTION 'This pending payment has expired'; END IF;
  IF NOT coalesce(_funds_confirmed, false) OR coalesce(btrim(_note), '') = '' THEN
    RAISE EXCEPTION 'Confirm the money arrived and say how you checked (a screenshot alone is not proof)';
  END IF;
  IF r.method = 'cash' AND NOT private.is_owner() THEN
    RAISE EXCEPTION 'Cash payments need Admin verification' USING ERRCODE = '42501';
  END IF;
  IF r.recorded_by = auth.uid() THEN
    IF NOT private.is_owner() THEN
      RAISE EXCEPTION 'Another Manager or the Admin must verify a payment you recorded' USING ERRCODE = '42501';
    END IF;
  ELSIF _self_exception IS NOT NULL AND btrim(_self_exception) <> '' THEN
    RAISE EXCEPTION 'Exception reason is only for verifying your own entry';
  END IF;
  RETURN public.manual_payment__apply_verified(_id, _note, _self_exception);
END $$;

CREATE OR REPLACE FUNCTION public.reject_manual_payment_collection(_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.manual_payment_collections%ROWTYPE; v_entry jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only a Manager or Admin can reject payments' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status = 'rejected' THEN RETURN 'already_rejected'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Payment record is %', r.status; END IF;
  v_entry := jsonb_build_object('at', now(), 'actor', public.manual_payment__staff_name(), 'action', 'Rejected', 'reason', btrim(_reason));
  UPDATE public.manual_payment_collections SET
    status = 'rejected', decided_by = auth.uid(), decided_by_name = public.manual_payment__staff_name(),
    decided_at = now(), decision_note = btrim(_reason),
    audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
  WHERE id = _id;
  PERFORM public.manual_payment__audit_row(_id, 'manual_payment.rejected',
    'Rejected $' || r.amount || ' ' || r.method || ' payment',
    jsonb_build_object('payment_id', r.payment_id, 'reason', btrim(_reason)));
  RETURN 'rejected';
END $$;

CREATE OR REPLACE FUNCTION public.reverse_manual_payment_collection(_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.manual_payment_collections%ROWTYPE;
  c public.payments%ROWTYPE;
  v_bal numeric;
  v_before jsonb;
  v_entry jsonb;
  v_other_verified int;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only a Manager or Admin can reverse payments' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status = 'reversed' THEN RETURN 'already_reversed'; END IF;
  IF r.status <> 'verified' THEN RAISE EXCEPTION 'Only verified payments can be reversed'; END IF;
  IF r.method = 'cash' AND NOT private.is_owner() THEN
    RAISE EXCEPTION 'Cash reversals need the Admin' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO c FROM public.payments WHERE id = r.payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Charge not found'; END IF;
  IF c.status IN ('refunded', 'void') THEN RAISE EXCEPTION 'This charge is %; resolve that first', c.status; END IF;

  v_bal := round(coalesce(c.balance_due, 0) + r.amount, 2);
  IF v_bal > coalesce(c.amount, 0) + coalesce(c.late_fees, 0) + 0.001 THEN
    RAISE EXCEPTION 'Reversal would exceed the charge total';
  END IF;

  v_before := coalesce(r.payment_before, '{}'::jsonb);
  SELECT count(*) INTO v_other_verified
    FROM public.manual_payment_collections
   WHERE payment_id = c.id AND id <> r.id AND status = 'verified';

  UPDATE public.payments SET
    balance_due = v_bal,
    status = CASE
      WHEN v_bal <= 0 THEN 'paid'
      WHEN c.status = 'paid' THEN coalesce(nullif(v_before->>'status', ''), CASE WHEN due_date IS NOT NULL AND due_date < current_date THEN 'past_due' ELSE 'unpaid' END)
      ELSE status
    END,
    paid_date = CASE
      WHEN v_bal <= 0 THEN paid_date
      WHEN v_other_verified = 0 THEN NULLIF(v_before->>'paid_date', '')::date
      ELSE paid_date
    END,
    payment_method = CASE
      WHEN v_other_verified = 0 THEN NULLIF(v_before->>'payment_method', '')
      ELSE payment_method
    END
  WHERE id = c.id;

  v_entry := jsonb_build_object('at', now(), 'actor', public.manual_payment__staff_name(), 'action', 'Reversed', 'reason', btrim(_reason));
  UPDATE public.manual_payment_collections SET
    status = 'reversed', decided_by = auth.uid(), decided_by_name = public.manual_payment__staff_name(),
    decided_at = now(), decision_note = btrim(_reason),
    audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
  WHERE id = _id;
  PERFORM public.manual_payment__audit_row(_id, 'manual_payment.reversed',
    'Reversed $' || r.amount || ' ' || r.method || ' payment',
    jsonb_build_object('payment_id', c.id, 'amount', r.amount, 'balance_after', v_bal, 'reason', btrim(_reason)));
  RETURN 'reversed';
END $$;

CREATE OR REPLACE FUNCTION public.extend_manual_payment_collection(_id uuid, _reason text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.manual_payment_collections%ROWTYPE; c public.payments%ROWTYPE; v timestamptz := now() + interval '48 hours'; v_entry jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_owner() THEN
    RAISE EXCEPTION 'Only the Admin can extend a deadline' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status NOT IN ('pending', 'expired') THEN RAISE EXCEPTION 'Payment record is %', r.status; END IF;
  IF r.status = 'expired' THEN
    SELECT * INTO c FROM public.payments WHERE id = r.payment_id FOR UPDATE;
    IF r.amount > coalesce(c.balance_due, c.amount) - (
      SELECT coalesce(sum(amount), 0) FROM public.manual_payment_collections
       WHERE payment_id = c.id AND id <> r.id AND status = 'pending' AND expires_at > now()
    ) THEN
      RAISE EXCEPTION 'Amount is more than the remaining balance';
    END IF;
  END IF;
  v_entry := jsonb_build_object('at', now(), 'actor', public.manual_payment__staff_name(), 'action', 'Deadline extended 48 hours', 'reason', btrim(_reason));
  UPDATE public.manual_payment_collections SET
    status = 'pending',
    expires_at = greatest(v, r.expires_at + interval '1 second'),
    audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
  WHERE id = _id;
  PERFORM public.manual_payment__audit_row(_id, 'manual_payment.extended',
    'Verification deadline extended 48 hours', jsonb_build_object('reason', btrim(_reason)));
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.reconcile_manual_payment_collection(_id uuid, _reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.manual_payment_collections%ROWTYPE; c public.payments%ROWTYPE; v_entry jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only a Manager or Admin can reconcile' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  SELECT * INTO r FROM public.manual_payment_collections WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment record not found'; END IF;
  IF r.status <> 'expired' THEN RAISE EXCEPTION 'Only expired payments can be reconciled'; END IF;
  SELECT * INTO c FROM public.payments WHERE id = r.payment_id FOR UPDATE;
  IF c.status IN ('paid', 'refunded', 'waived', 'void') THEN RAISE EXCEPTION 'This charge is already %', c.status; END IF;
  IF r.amount > coalesce(c.balance_due, c.amount) - (
    SELECT coalesce(sum(amount), 0) FROM public.manual_payment_collections
     WHERE payment_id = c.id AND id <> r.id AND status = 'pending' AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Amount is more than the remaining balance';
  END IF;
  v_entry := jsonb_build_object('at', now(), 'actor', public.manual_payment__staff_name(), 'action', 'Reconciled — back to verification', 'reason', btrim(_reason));
  UPDATE public.manual_payment_collections SET
    status = 'pending', expires_at = now() + interval '48 hours',
    audit = coalesce(audit, '[]'::jsonb) || jsonb_build_array(v_entry)
  WHERE id = _id;
  PERFORM public.manual_payment__audit_row(_id, 'manual_payment.reconciled',
    'Expired payment returned to verification', jsonb_build_object('reason', btrim(_reason)));
  RETURN 'pending';
END $$;

REVOKE ALL ON FUNCTION public.manual_payment__staff_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manual_payment__role() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manual_payment__audit_row(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manual_payment__append_audit(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manual_payment__apply_verified(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manual_payment_collections_touch() FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.sweep_expired_manual_payment_collections() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_manual_payment_collection(uuid, text, numeric, date, text, text, boolean, text, text, text, boolean, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_manual_payment_collection(uuid, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_manual_payment_collection(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reverse_manual_payment_collection(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.extend_manual_payment_collection(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reconcile_manual_payment_collection(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.sweep_expired_manual_payment_collections() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_manual_payment_collection(uuid, text, numeric, date, text, text, boolean, text, text, text, boolean, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_manual_payment_collection(uuid, boolean, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_manual_payment_collection(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reverse_manual_payment_collection(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.extend_manual_payment_collection(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_manual_payment_collection(uuid, text) TO authenticated, service_role;
