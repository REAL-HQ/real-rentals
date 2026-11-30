-- vehicle_pl(): same money rules as every other page (src/lib/money-rules.ts, t866u).
-- 1. Revenue types match the Overview and Bookings: rent, late_fee, other, toll,
--    damage, fee and reservation (Reservation Fees are credited to week 1 rent).
--    Before: rent, late_fee and other only, so $300 of Reservation Fees were missing.
-- 2. A paid row with no vehicle_id falls back to its rental's vehicle. Before:
--    Adam's two paid weeks ($700, CZO7DA) had no vehicle_id and were dropped.
-- Deposits stay out. Expenses, maintenance and days on rent are unchanged.
CREATE OR REPLACE FUNCTION public.vehicle_pl(_from date DEFAULT NULL::date, _to date DEFAULT NULL::date)
 RETURNS TABLE(vehicle_id uuid, year integer, make text, model text, license_plate text, status text, revenue numeric, expenses numeric, maintenance numeric, net numeric, days_on_rent bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH bounds AS (SELECT COALESCE(_from, '1900-01-01'::date) AS lo, COALESCE(_to, '2999-12-31'::date) AS hi),
  rev AS (
    SELECT COALESCE(p.vehicle_id, r.vehicle_id) AS vehicle_id, COALESCE(sum(p.net_collected), 0) AS amt
    FROM public.payments p
    LEFT JOIN public.rentals r ON r.id = p.rental_id
    CROSS JOIN bounds b
    WHERE COALESCE(p.vehicle_id, r.vehicle_id) IS NOT NULL AND p.status IN ('paid','refunded')
      AND p.type IN ('rent', 'late_fee', 'other', 'toll', 'damage', 'fee', 'reservation')
      AND COALESCE(p.paid_date, p.due_date) BETWEEN b.lo AND b.hi
    GROUP BY 1),
  exp AS (SELECT e.vehicle_id, COALESCE(sum(e.amount), 0) AS amt FROM public.vehicle_expenses e, bounds b WHERE e.incurred_on BETWEEN b.lo AND b.hi GROUP BY e.vehicle_id),
  maint AS (SELECT m.vehicle_id, COALESCE(sum(COALESCE(m.company_share, m.total_cost, 0)), 0) AS amt FROM public.maintenance_records m, bounds b
    WHERE m.vehicle_id IS NOT NULL AND COALESCE(m.performed_on, m.completed_at::date, m.created_at::date) BETWEEN b.lo AND b.hi GROUP BY m.vehicle_id),
  onrent AS (SELECT r.vehicle_id, COALESCE(sum(GREATEST(0,(LEAST(COALESCE(r.end_date, b.hi), b.hi) - GREATEST(r.start_date, b.lo)) + 1)), 0)::bigint AS days
    FROM public.rentals r, bounds b WHERE r.vehicle_id IS NOT NULL AND r.start_date <= b.hi AND COALESCE(r.end_date, b.hi) >= b.lo GROUP BY r.vehicle_id)
  SELECT v.id, v.year, v.make, v.model, v.license_plate, v.status,
    COALESCE(rev.amt, 0), COALESCE(exp.amt, 0), COALESCE(maint.amt, 0),
    COALESCE(rev.amt, 0) - COALESCE(exp.amt, 0) - COALESCE(maint.amt, 0), COALESCE(onrent.days, 0)
  FROM public.vehicles v
  LEFT JOIN rev ON rev.vehicle_id = v.id LEFT JOIN exp ON exp.vehicle_id = v.id
  LEFT JOIN maint ON maint.vehicle_id = v.id LEFT JOIN onrent ON onrent.vehicle_id = v.id
  ORDER BY (COALESCE(rev.amt,0) - COALESCE(exp.amt,0) - COALESCE(maint.amt,0)) DESC
$function$;
