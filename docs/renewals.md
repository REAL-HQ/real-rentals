# Renewals

Fleet > Renewals (`?tab=renewals`, Managers and Owners) lists every date that expires, soonest first, with estimated cost totals. Requested by Dolmar on Jan 2, 2027.

## Items and sources (existing columns only)

| Item | Source |
| --- | --- |
| Registration | `vehicles.registration_expires_on` |
| Fleet Insurance | `vehicles.insurance_expires_on` |
| License | `applications.license_expiration` or the current `license_front` document's `expires_at` (soonest), for renters on an active rental |
| Renters Insurance | the current `insurance` document's `expires_at` or `applications.insurance_expires_on` (soonest), for renters on an active rental |
| Inspection / Service | active `maintenance_schedules` (`next_due_on`, `next_due_miles` against `vehicles.current_odometer`); inspection when the category or item says inspect. A car with no oil schedule uses `last_oil_change_miles + oil_interval_miles`. |

Archived and retired cars are left out.

## Status

- Expired (red): the date has passed, or the car is past the due mileage.
- Due Soon (yellow): within 30 days, or within 1,000 miles.
- OK (white): everything else.

The 30 / 60 / 90 day cards count items due today through that many days out and never include expired items, which have their own card.

## Est. Cost

No fee is invented.

- Registration: that car's last renewal, meaning its newest `vehicle_expenses` row with category `registration`. Otherwise the **Registration Estimate** setting (`app_settings.renewal_settings.registrationEstimateCents`, empty by default, editable on the page). With neither, the row shows **Set Estimate**.
- A registration renewal is recorded as a `registration` expense when paid. The first tag stays `onboarding` (ROI rule) and is never used as the renewal cost.
- Inspection and service: the last completed `maintenance_records` total of the same category.
- Insurance and renter items: no cost.

## Edits (audited)

- Missing Registration Date: an inline date per car writes `vehicles.registration_expires_on` and logs `vehicle.registration_expires_on_set` in `audit_log`.
- Registration Estimate: writes `app_settings.renewal_settings` and logs `renewals.registration_estimate_set`.

## Vehicle badge

Vehicles list rows and cards show **Expiring** (yellow) or **Expired** (red) when something on that car is within 30 days or past due. Clicking it opens Renewals.

## Renewal Reminders (Automations, default Off)

- Switch `renewal_reminders`, audience Team, email only. It runs in the daily ops-reminders job (8:30 AM ET).
- One email to team@drivereal.com lists the items that reached 60, 30 or 7 days out, or their expiry day (or are already past it), plus mileage items that are Due Soon or over.
- Each item + due date + threshold is claimed once in `team_alert_sends` (kind `renewal_reminder`), so a reminder never repeats. A failed send releases that run's claims so the next day retries.
- Renters never get these.

No migration is needed: every table and column already exists.
