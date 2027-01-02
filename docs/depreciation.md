# Tax (Depreciation Estimate)

Dolmar, Jan 2 2027: "does the company benefit from depreciations for taxes? these are things we also need to track."

Earnings > **Tax** (Manager+). Every figure is an **Estimate**; the CPA confirms the method and limits.

## Per car
- **Cost Basis** = purchase + onboarding (the same capital expense rows as ROI; never in operating expenses).
- **In Service** = `vehicles.in_service_on` when entered, else the car's first rental start (a swap-in counts).
- **Method** (editable): MACRS 5-Year half-year (default, IRS Pub. 946 Table A-1: 20%, 32%, 19.2%, 11.52%, 11.52%, 5.76%), Section 179 (whole basis in year one), or Bonus (Bonus % of basis in year one, MACRS on the rest).
- Tax-year depreciation, Accumulated, Remaining basis. Totals row and KPI cards.
- **Export CSV** for the CPA: settings, then one row per car, then totals.

## Settings (Owner, app_settings `depreciation_settings`)
- **Bonus %**: empty until set. Bonus cars show "Needs Bonus %" until then.
- **Year 1 / 2 / 3 / Later Cap**: yearly deduction caps (e.g. the Section 280F passenger-auto limits). Empty = no cap. No IRS dollar figure is built in. A capped year's shortfall is taken after the recovery period at the Later Cap.

## Not modeled (for the CPA)
Mid-quarter convention, business-use percentage under 100%, disposals and recapture, state conformity.

## Toll transponder
`vehicles.toll_transponder_id` already exists and is editable (Service in the vehicle editor); the profile now shows **Toll Transponder** in Vehicle Details.

## Migration
`supabase/migrations/20270102120000_vehicle_tax_fields.sql` (NOT APPLIED): `vehicles.in_service_on`, `vehicles.depreciation_method`. Without it the tab still shows MACRS from first rental; the per-car controls stay read only.
