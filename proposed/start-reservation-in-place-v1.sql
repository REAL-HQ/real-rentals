-- PROPOSED, NOT APPLIED. Needs Dolmar's approval. Apply this file as written,
-- once, to the live database. Nothing else in this change needs applying.
--
-- Start a reservation in place (Dec 7 2026, Adam Waez).
--
-- Before: activate_rental_tx always INSERTed a new rentals row with status
-- active. The renter's own Pending Reservation / Reserved row was never
-- converted, and since rentals_one_holding_per_vehicle_idx (First To Pay)
-- allows one holding rental per car, that INSERT is refused while the
-- reservation still holds the car. The only cleanup was the Drivers screen
-- cancelling the reservation AFTER a successful activation
-- (clearReservationAfterActivate), which never runs when the INSERT fails,
-- and which would have left the Stripe subscription, saved card, autopay date
-- and Reservation Fee on a cancelled row.
--
-- After: when this renter (application) has a Pending Reservation or Reserved
-- rental on this car, that row becomes the active rental (same id). Kept as
-- they are: stripe_customer_id, stripe_subscription_id,
-- stripe_payment_method_id, card fields, autopay_active,
-- autopay_next_charge_on, reservation_deposit_* fields, reservation_note,
-- payment links and every payment already on the rental. next_payment_due is
-- kept when it is later than the start date. Set: status active, start_date,
-- end_date, weekly_rate, deposit fields, driver. The vehicle becomes rented,
-- the application active and the signed agreement is linked, exactly as
-- before. An audit row (rental.reservation_started_in_place) is written in the
-- same transaction; activate_rental_checked_tx still writes rental.activated.
-- No reservation on this car for this renter: a new row is inserted, as before.
--
-- activate_rental_checked_tx is NOT changed: it calls this function.
-- Signature, owner, SECURITY DEFINER and grants are unchanged (CREATE OR
-- REPLACE keeps the existing grants: service_role only).
-- No table, column, index, trigger or row is changed by this file. It creates
-- no charge and sends nothing.
--
-- Until this is applied the app refuses the start with a clear message and
-- changes nothing (src/lib/activation-readiness.ts activationTxBlocker).

CREATE OR REPLACE FUNCTION public.activate_rental_tx(_application_id uuid, _vehicle_id uuid, _driver_id uuid, _weekly_rate numeric, _deposit numeric, _deposit_held boolean, _start date, _end date, _pickup_miles integer DEFAULT NULL::integer, _actor uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_app record; v_veh record; v_rental uuid; v_missing text[]; v_hist integer; v_read uuid;
  v_hold record; v_same_reading boolean := false;
BEGIN
  PERFORM set_config('app.rental_tx', 'on', true);
  IF _end IS NOT NULL AND _end <= _start THEN RAISE EXCEPTION 'invalid_dates'; END IF;
  IF _weekly_rate IS NULL OR _weekly_rate <= 0 THEN RAISE EXCEPTION 'no_weekly_rate'; END IF;
  IF _pickup_miles IS NOT NULL AND (_pickup_miles < 0 OR _pickup_miles > 2000000) THEN RAISE EXCEPTION 'invalid_mileage'; END IF;
  SELECT id, status, user_id INTO v_app FROM public.applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF v_app.status NOT IN ('approved','active') THEN RAISE EXCEPTION 'not_approved'; END IF;
  IF v_app.user_id IS DISTINCT FROM _driver_id THEN RAISE EXCEPTION 'account_conflict'; END IF;
  SELECT id, status, archived_at INTO v_veh FROM public.vehicles WHERE id = _vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vehicle_not_found'; END IF;
  IF v_veh.archived_at IS NOT NULL OR v_veh.status IN ('archived','sold','retired') THEN RAISE EXCEPTION 'vehicle_unavailable'; END IF;
  v_missing := public.vehicle_rental_ready_missing(_vehicle_id);
  IF array_length(v_missing,1) > 0 THEN RAISE EXCEPTION 'vehicle_not_rental_ready:%', array_to_string(v_missing, ','); END IF;
  IF EXISTS (SELECT 1 FROM public.rentals WHERE vehicle_id = _vehicle_id AND status = 'active') THEN RAISE EXCEPTION 'vehicle_busy'; END IF;
  IF EXISTS (SELECT 1 FROM public.rentals WHERE driver_id = _driver_id AND status = 'active') THEN RAISE EXCEPTION 'already_active'; END IF;
  IF _pickup_miles IS NOT NULL THEN
    SELECT max(mileage) INTO v_hist FROM public.odometer_readings WHERE vehicle_id = _vehicle_id AND status = 'valid';
    IF v_hist IS NOT NULL AND _pickup_miles + 500 < v_hist THEN RAISE EXCEPTION 'pickup_below_history:%', v_hist; END IF;
  END IF;
  -- This renter's own open reservation on this car (Pending Reservation or
  -- Reserved) is started IN PLACE: same rental id, so its Stripe customer,
  -- subscription, saved card, autopay, Reservation Fee fields and every payment
  -- already linked to it stay where they are. On Hold is not started here:
  -- staff resume it first. No row found: a new rental is inserted, as before.
  SELECT r.id, r.status, r.start_date, r.next_payment_due, r.pickup_reading_id INTO v_hold
    FROM public.rentals r
   WHERE r.application_id = _application_id AND r.vehicle_id = _vehicle_id
     AND r.status IN ('pending_reservation', 'reserved')
   ORDER BY r.created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    v_rental := v_hold.id;
    UPDATE public.rentals SET
      status = 'active',
      driver_id = _driver_id,
      start_date = _start,
      end_date = _end,
      weekly_rate = _weekly_rate,
      deposit_amount = COALESCE(_deposit, 0),
      deposit_held = COALESCE(_deposit_held, false),
      -- A later due date already on the row (a paid first week, autopay's next
      -- charge) is kept. It is never pulled back to the start date.
      next_payment_due = CASE WHEN next_payment_due IS NOT NULL AND next_payment_due > _start THEN next_payment_due ELSE _start END
     WHERE id = v_rental;
    INSERT INTO public.audit_log (actor_user_id, action, entity_type, entity_id, summary, metadata)
    VALUES (_actor, 'rental.reservation_started_in_place', 'rental', v_rental::text,
      'Reservation started in place (same rental, nothing new created)',
      jsonb_build_object('application_id', _application_id, 'vehicle_id', _vehicle_id, 'from_status', v_hold.status,
        'previous_start_date', v_hold.start_date, 'previous_next_payment_due', v_hold.next_payment_due,
        'start_date', _start, 'source', 'activate_rental_tx'));
  ELSE
    INSERT INTO public.rentals (driver_id, vehicle_id, application_id, start_date, end_date, status,
      weekly_rate, deposit_amount, deposit_held, next_payment_due)
    VALUES (_driver_id, _vehicle_id, _application_id, _start, _end, 'active',
      _weekly_rate, COALESCE(_deposit, 0), COALESCE(_deposit_held, false), _start)
    RETURNING id INTO v_rental;
  END IF;
  IF _pickup_miles IS NOT NULL THEN
    -- A pickup reading already on the reservation with the same mileage is kept.
    IF v_hold.pickup_reading_id IS NOT NULL THEN
      SELECT EXISTS (SELECT 1 FROM public.odometer_readings o WHERE o.id = v_hold.pickup_reading_id
        AND o.mileage = _pickup_miles AND o.status = 'valid') INTO v_same_reading;
    END IF;
    IF NOT v_same_reading THEN
      v_read := private.rental_mileage_reading(_vehicle_id, v_rental, _driver_id, _pickup_miles, 'rental_checkout', 'pre_delivery', _actor);
      UPDATE public.rentals SET pickup_reading_id = v_read WHERE id = v_rental;
    END IF;
  END IF;
  UPDATE public.vehicles SET status = 'rented' WHERE id = _vehicle_id;
  UPDATE public.applications SET status = 'active', vehicle_id = _vehicle_id WHERE id = _application_id;
  UPDATE public.agreements SET rental_id = v_rental WHERE application_id = _application_id AND rental_id IS NULL;
  PERFORM set_config('app.rental_tx', 'off', true);
  RETURN v_rental;
EXCEPTION WHEN unique_violation THEN
  IF SQLERRM LIKE '%rentals_one_active_per_vehicle_idx%' THEN RAISE EXCEPTION 'vehicle_busy'; END IF;
  IF SQLERRM LIKE '%rentals_one_active_per_driver_idx%' THEN RAISE EXCEPTION 'already_active'; END IF;
  -- Another person's reservation (or an On Hold rental) holds this car.
  IF SQLERRM LIKE '%rentals_one_holding_per_vehicle_idx%' THEN RAISE EXCEPTION 'vehicle_held'; END IF;
  RAISE;
END $function$;

-- Rollback: run the previous definition (as it was on Dec 7 2026).
/*
CREATE OR REPLACE FUNCTION public.activate_rental_tx(_application_id uuid, _vehicle_id uuid, _driver_id uuid, _weekly_rate numeric, _deposit numeric, _deposit_held boolean, _start date, _end date, _pickup_miles integer DEFAULT NULL::integer, _actor uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_app record; v_veh record; v_rental uuid; v_missing text[]; v_hist integer; v_read uuid;
BEGIN
  PERFORM set_config('app.rental_tx', 'on', true);
  IF _end IS NOT NULL AND _end <= _start THEN RAISE EXCEPTION 'invalid_dates'; END IF;
  IF _weekly_rate IS NULL OR _weekly_rate <= 0 THEN RAISE EXCEPTION 'no_weekly_rate'; END IF;
  IF _pickup_miles IS NOT NULL AND (_pickup_miles < 0 OR _pickup_miles > 2000000) THEN RAISE EXCEPTION 'invalid_mileage'; END IF;
  SELECT id, status, user_id INTO v_app FROM public.applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'application_not_found'; END IF;
  IF v_app.status NOT IN ('approved','active') THEN RAISE EXCEPTION 'not_approved'; END IF;
  IF v_app.user_id IS DISTINCT FROM _driver_id THEN RAISE EXCEPTION 'account_conflict'; END IF;
  SELECT id, status, archived_at INTO v_veh FROM public.vehicles WHERE id = _vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vehicle_not_found'; END IF;
  IF v_veh.archived_at IS NOT NULL OR v_veh.status IN ('archived','sold','retired') THEN RAISE EXCEPTION 'vehicle_unavailable'; END IF;
  v_missing := public.vehicle_rental_ready_missing(_vehicle_id);
  IF array_length(v_missing,1) > 0 THEN RAISE EXCEPTION 'vehicle_not_rental_ready:%', array_to_string(v_missing, ','); END IF;
  IF EXISTS (SELECT 1 FROM public.rentals WHERE vehicle_id = _vehicle_id AND status = 'active') THEN RAISE EXCEPTION 'vehicle_busy'; END IF;
  IF EXISTS (SELECT 1 FROM public.rentals WHERE driver_id = _driver_id AND status = 'active') THEN RAISE EXCEPTION 'already_active'; END IF;
  IF _pickup_miles IS NOT NULL THEN
    SELECT max(mileage) INTO v_hist FROM public.odometer_readings WHERE vehicle_id = _vehicle_id AND status = 'valid';
    IF v_hist IS NOT NULL AND _pickup_miles + 500 < v_hist THEN RAISE EXCEPTION 'pickup_below_history:%', v_hist; END IF;
  END IF;
  INSERT INTO public.rentals (driver_id, vehicle_id, application_id, start_date, end_date, status,
    weekly_rate, deposit_amount, deposit_held, next_payment_due)
  VALUES (_driver_id, _vehicle_id, _application_id, _start, _end, 'active',
    _weekly_rate, COALESCE(_deposit, 0), COALESCE(_deposit_held, false), _start)
  RETURNING id INTO v_rental;
  IF _pickup_miles IS NOT NULL THEN
    v_read := private.rental_mileage_reading(_vehicle_id, v_rental, _driver_id, _pickup_miles, 'rental_checkout', 'pre_delivery', _actor);
    UPDATE public.rentals SET pickup_reading_id = v_read WHERE id = v_rental;
  END IF;
  UPDATE public.vehicles SET status = 'rented' WHERE id = _vehicle_id;
  UPDATE public.applications SET status = 'active', vehicle_id = _vehicle_id WHERE id = _application_id;
  UPDATE public.agreements SET rental_id = v_rental WHERE application_id = _application_id AND rental_id IS NULL;
  PERFORM set_config('app.rental_tx', 'off', true);
  RETURN v_rental;
EXCEPTION WHEN unique_violation THEN
  IF SQLERRM LIKE '%rentals_one_active_per_vehicle_idx%' THEN RAISE EXCEPTION 'vehicle_busy'; END IF;
  IF SQLERRM LIKE '%rentals_one_active_per_driver_idx%' THEN RAISE EXCEPTION 'already_active'; END IF;
  RAISE;
END $function$;
*/
