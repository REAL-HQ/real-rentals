# Pending: vehicle_claims (Owner Claims)

Not applied. Kept outside `supabase/migrations/` on purpose so merging this PR
cannot apply it. Until it runs, Issues > Claims shows "Claims Turn On Soon" and
the owner Service tab shows "No Claims Yet".

What it does: adds one table, `public.vehicle_claims`, with RLS (Managers manage
all; Owners can only read claims on their own vehicles). No change to
`incidents` or any existing table, nothing dropped. No insurer column.

Lovable agent prompt (after Dolmar approves):

> Run the SQL in docs/migrations-pending/20261204200000_vehicle_claims.sql exactly
> as written as a new migration. Additive only: do not change, rename or drop any
> existing table, column, policy or data.

Photos use the existing private `vehicle-docs` bucket under `claims/<vehicle id>/`
through server signed URLs, so no storage policy change is needed.
