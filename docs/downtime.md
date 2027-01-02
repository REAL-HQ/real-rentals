# Downtime

Dolmar, Jan 2 2027 (plan item "tracking how many days a car is down for repairs").

## What shows
Vehicle profile, managers only, under Lifetime P&L: **Downtime Days** and **Lost Rent** cards and a month table (Month, Downtime Days, Lost Rent). Marked Estimate.

## Rules
- Out of service = status Maintenance or Unavailable.
- Never while the car is on a rental (including the time before a swap for the car swapped out, and from the swap for the car swapped in).
- Only from the car's first rental on: prep before a car's first rental is onboarding, not downtime.
- Lost Rent = Downtime Days x weekly rate / 7. Whole days per month add up to the rounded total.

## Status history
Today only `audit_log` "vehicle.status.changed" rows exist (15 in all): rental start/end, swaps, the Available-date flip and FLEET changes never log a status change. So the count is incomplete until the migration is applied.

Migration `supabase/migrations/20270102110000_vehicle_status_events.sql` (NOT APPLIED): table `vehicle_status_events` filled by a trigger on every `vehicles.status` change and insert, plus one seed row per car with its status at apply time. Additive only. Without it, the section reads the audit rows alone.
