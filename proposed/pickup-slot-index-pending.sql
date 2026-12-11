-- One booking per pickup slot now also covers a Pending Reservation that has a
-- pickup time. The app already refuses a second booking for the same slot
-- (createReservationCore / reuseOpenHoldForPickup) and the open-slots list now
-- counts pending rows; this makes the database enforce the same rule so two
-- saves at the same moment cannot both win.
--
-- A pending hold with no pickup time has a NULL pickup time and is not indexed.
-- Cancelled, closed and released rows are not indexed, so they free the slot.
--
-- NOT APPLIED. Kept in proposed/ (like pickup-schedule-v1.sql) so merging does not run it. Review, then run once. If it fails with a duplicate key error,
-- two open rentals already share a slot: fix those first.
BEGIN;

DROP INDEX IF EXISTS public.rentals_one_reserved_per_pickup_slot;

CREATE UNIQUE INDEX rentals_one_reserved_per_pickup_slot
  ON public.rentals (start_date, private.reservation_pickup_time(reservation_note))
  WHERE status IN ('reserved', 'pending_reservation')
    AND private.reservation_pickup_time(reservation_note) IS NOT NULL;

COMMIT;

-- Rollback:
-- DROP INDEX IF EXISTS public.rentals_one_reserved_per_pickup_slot;
-- CREATE UNIQUE INDEX rentals_one_reserved_per_pickup_slot
--   ON public.rentals (start_date, private.reservation_pickup_time(reservation_note))
--   WHERE status = 'reserved' AND private.reservation_pickup_time(reservation_note) IS NOT NULL;
