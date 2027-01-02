# Mileage Log

Dolmar, Jan 2 2027: "need to also log mileage at purchase so we can track how many miles a renter added to each vehicle at the end of each year."

## Data (one ledger)
- **Purchase:** `vehicles.purchase_odometer` (new), dated by `vehicle_finance.purchase_date`, else the car's earliest Purchase expense date.
- **Pickup / return:** `odometer_readings` rows linked from `rentals.pickup_reading_id` / `return_reading_id` (existing). New: `odometer_readings.fuel_level` (E, 1/8 ... 7/8, F).
- **Swaps:** `rental_vehicle_swaps.return_reading_id` ends the old car's stint, `pickup_reading_id` starts the new one (existing, with return_fuel / pickup_fuel).
- Superseded readings never count. A reading lower than an earlier one is left out of the timeline.

## Screens
- **Vehicle profile > Mileage:** At Purchase, Latest, Since Purchase cards; a table of each renter's time on this car (pickup and return odometer, fuel, miles, "So Far" while still out); miles by calendar year with each renter's share. **Log Reading** records a pickup or return odometer and fuel for a rental on this car (a second reading of the same kind supersedes the first; logged in audit_log as vehicle.mileage_logged).
- **Vehicle editor:** Purchase Odometer beside Odometer.
- **Vehicles > Miles By Year:** year-end CSV for every car (last year through January, then this year): a total row per car plus each renter's miles.

## Rules
- Miles in a year come from the odometer timeline; a year edge between readings is a straight-line estimate and marked Est.
- A renter's miles across New Year are shared by days.

## Migration
`supabase/migrations/20270102100000_mileage_log.sql`, additive, NOT APPLIED. Apply before merging: the vehicle editor saves purchase_odometer with Vehicle Details.
