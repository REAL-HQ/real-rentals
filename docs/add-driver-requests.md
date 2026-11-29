# Add Driver Requests

Dolmar, Nov 28 2026 11:41 AM ET: make it easy for a renter to ask to add a driver from their portal.

## Switch

Automations → **Add Driver (Portal)**, key `renter_add_driver` in `app_settings.automation_controls`. Off until an Owner turns it on.
Off hides the Add Driver button and refuses new uploads, requests and payments. Requests that already exist stay visible to the renter and staff can keep working them.

Needs migration `supabase/migrations/20261128170100_add_driver_requests.sql` (not applied).

## Renter (Driver Portal → Documents → Additional Drivers)

1. **Add Driver** opens a form: full name, date of birth, phone, email, relationship, home address (prefilled with the renter's address on file), license number, state and expiration, years licensed, license front and back (drag and drop, browse or camera), and the driver's agreement to the insurance use of their information.
2. Shown before sending: $100/Week cost, the driver is added to the insurance policy, approval depends on the driving record, and only a driver at the same address can be added.
3. Same address only. The address is compared after normalizing (street words such as Street/St, unit markers such as Apt/#/Unit, state names, ZIP+4). A different address blocks sending and shows the Apply For A Car link (`/apply`). The server checks again.
4. After sending, the renter is taken to Stripe Checkout for the first $100/Week. The request shows **Requested** until paid.
5. Approved shows the driver with an **Insurance Card** link. Denied shows a short status. Staff notes are never shown to the renter.

Needs an active rental and a home address on file. Uploads go to the private `driver-docs` bucket under `<application id>/additional-driver/` through signed upload URLs; the renter's own documents (license, insurance) are not touched.

## Payment

- One `payments` row per request, written before Stripe: `type fee`, `reason add_driver`, `notes add_driver:<request id>`, `driver_id` = application, no `rental_id` while owed (so the rent balance, Pay Now and reminders never pick it up). Once paid it is filed on the rental for revenue.
- Checkout metadata (both slots): `rental_id`, `lead_id`, `reason=add_driver`, `for_date`, `renter`, `plate`, plus `paymentIds` and `add_driver_request_id`.
- `payment_intent.succeeded` marks the row paid (existing paymentIds path) and `settleAddDriverPayment` moves the request to **Paid**. A read also catches up a request whose row is paid.
- A declined card inside Checkout is not a failed rent payment: the webhook leaves the row owed and the rental untouched.
- No renter email for this payment: no app receipt and no portal welcome.

## Staff (Drivers → Add Driver tab, driver profile, vehicle profile)

Manager or Owner only.

| Status | Who moves it | Next |
| --- | --- | --- |
| Requested | Renter sends the form | Paid (webhook) or Denied |
| Paid | Payments webhook | Start Insurance or Deny |
| Insurance Pending | Staff press Start Insurance | Approve (upload insurance card) or Deny |
| Approved | Staff, with the insurance card | Final |
| Denied | Staff, with a note | Final |

Nothing is sent to an insurer automatically. Staff or the bot apply for the driver's insurance outside the app and record the outcome here. A denied request that was paid is **not** refunded automatically; refund it in Payments and note it on the request. A denied request that was not yet paid has its first $100/Week row voided and its open Checkout closed.

The database guard (`public.guard_additional_driver_request`) refuses a skipped or backward step, an Approved without a staff decision and an insurance card, a Denied without a note, and any change to the submitted details. Browser sessions can only read (renter: own rows; Manager+: all).

## Not in this change

- Nothing here auto-bills a rejected or unpaid request. Billing starts only from an Approved request.

## Weekly billing (migration 20261128190000, applied)

Approve now bills automatically. No staff step.

- **Roster.** Approve copies the driver into `rental_additional_drivers` (no text consent, not marked insured or signed). The roster blacklist and under-23 checks run first, so a refused driver blocks the approval.
- **Charge.** One $100 weekly line is added to the rental's weekly Stripe subscription, proration off. Product `add_driver_weekly`, line name "Add Driver $100/Week". The line carries rental_id, lead_id, reason=add_driver, for_date, renter, plate and the request id as item metadata. Stripe copies only subscription metadata onto the weekly charge itself, so the combined weekly charge shows the rent metadata and the Add Driver line is a separate named line on the invoice.
- **Start rule.** The first week is prepaid by Checkout. Prepaid through = paid_at + 7 days. If the next renewal is on or after that, the line is added now. Otherwise the request shows Starts Later and the `invoice.paid` webhook adds the line after the next renewal. The first $100 is always on the first renewal on or after the prepaid week ends.
- **Proration (t798u).** The days between the end of the prepaid week and the first weekly charge are billed by the day at $100/7 per day, only when the gap is 1 to 6 days (Eastern calendar dates). Cents are computed on the total and rounded once: 1 day $14.29, 2 days $28.57, 3 days $42.86, 6 days $85.71. It is a one-time Stripe invoice item on the subscription, so it lands on the next renewal invoice as one combined charge with a separate line named Add Driver Proration. Metadata: rental_id, lead_id, reason=add_driver_proration, for_date, renter, plate, driver id and the request id. Repeat safe: found again by metadata and created with a fixed idempotency key. A zero gap creates nothing. Stop Billing removes a gap charge that is not invoiced yet.
- **Stop.** Stop Billing (staff) or the FLEET route removes the line, no proration credit. Removing a driver stops the charge.
- **Repeat safe.** The line is found again by its metadata, so pressing Bill Weekly twice or replaying a webhook never adds a second line.
- **Failures never undo an approval.** They show as Needs Retry with a plain note and a Bill Weekly button.
- **FLEET.** `POST /api/public/fleet/add-driver-billing` with `status`, `add` or `remove`. Bearer auth. Add and remove are gated by the default-off switch `fleet_add_driver_billing`.
- **Not handled.** A rental with no weekly subscription (cash or manual) is not billed. The note says so.
- No texts or emails to the renter or the driver.
