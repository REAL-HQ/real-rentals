# FLEET: Status, Journey And Balance (read-only)

One endpoint for "where is everybody, and who has to act next?".
Same contract as the other FLEET endpoints: `POST`, JSON body,
`Authorization: Bearer <FLEET_API_KEY>`, `Cache-Control: no-store` replies.
It writes nothing, sends nothing and mints no links.

`POST https://drivereal.com/api/public/fleet/status`

## `{ "action": "digest" }`

The whole journey on one page (names and ids only, no phone numbers):

| field | what |
|---|---|
| `stages` | open applications by status (`partial`, `new`, `reviewing`, `complete`, `approved`, `active`) |
| `queues.ready_for_review` | applicants FLEET can review now (same rule as `/fleet/applicants`) |
| `queues.needs_staff` | open Needs Staff flags, oldest first (`lead_id, name, reason, since`) |
| `queues.approved_no_vehicle` | approved, no car yet → `/fleet/assign-vehicle` |
| `queues.approved_no_agreement` | approved with a car, no agreement → confirm terms, `/fleet/send-agreement` |
| `queues.agreements_unsigned` | sent/viewed rental agreements and addenda with `hours_since_sent` and email/text delivery status. Insurance Cancellation, Lease Termination, Return notices, expired links and other standalone documents are excluded → `/fleet/resend-link` |
| `waitlist.count` | people waiting on the public waitlist (`waitlist.status = waiting`) |
| `waitlist.approved_queue` | approved applicants holding for a car (`application_waitlist_holds`) |
| `rentals.collected_revenue_this_week` | collected revenue this Eastern week: non-cash credits out, toll/ticket principal out (only our fee counts) |
| `queues.signed_no_pickup` | signed, no booked pickup (a Pending Reservation with no pickup time still counts here) → `/fleet/pickup-slots` |
| `queues.pickups_next_2_days` | booked pickups (reserved, or a Pending Reservation with a pickup time; not On Hold) today through 2 days out (Eastern) |
| `rentals.active`, `rentals.autopay` | active rentals, how many on autopay |
| `rentals.past_due` | active rentals with overdue rent (`overdue_owed`, `late_fees_owed`, `oldest_due`) |
| `rentals.failed_payments_7d` | unpaid rows whose last attempt failed in the last 7 days |
| `rentals.open_balance_total` | everything still owed |
| `rentals.returned_with_balance` | closed rentals with a return balance |
| `webhooks_24h` | FLEET webhook deliveries by status |
| `staff_actions` | what a person has to do now: Needs Staff, pickup handovers, insurance verification, return balances |

Lists are capped at 25 rows; counts are exact.

## `{ "action": "lead", "lead_id": "…" }`

One renter's journey:

- `steps`: `applied`, `contacted`, `documents` (with `missing`), `approved`,
  `vehicle_assigned`, `agreement_sent`, `agreement_signed`, `reservation_fee`
  (`paid | waived | not_required | due | unknown`; read from the open rental, which
  includes `pending_reservation` and `on_hold`, else a paid payment row of type
  `reservation`, reason `reservation_fee` or legacy `deposit`), `pickup_booked`
  (reserved or on_hold, or a `pending_reservation` once a pickup time is stored),
  `card_on_file`, `insurance` (always `owner: "staff"`), `active`.
- `next`: `{ step, owner, detail, api }`. `owner` is `fleet` (an endpoint
  exists; `api` names it), `renter` (waiting on them), `staff` (a person must
  act) or `none` (declined, closed, duplicate, deleted). An open Needs Staff
  flag or a staff-handling pause always makes the owner `staff`.
- `agreement` (latest live one: status, sent/viewed/signed times, link expiry,
  email and text delivery status), `rental`, `balance` (as below),
  `needs_staff`, `bot_pause`, `last_inbound` (last Quo event), `last_outbound`.
- `bot_text_pause`: `{ paused: true, until, since, reason: "staff_texting" }`
  while a person on the team is texting this lead from Quo, else `null`
  ([staff-text-pause.md](staff-text-pause.md)). `bots_paused` is `true` when
  either `bot_pause` (handoff) or `bot_text_pause` is set. **While
  `bots_paused` is true FLEET sends this person nothing from Quo**: no texts,
  no calls, no link resends. A staff-text pause is light: `next` is unchanged
  and nothing is flagged. Unreadable counts as paused (`until: null`).

- Contact Status (the dialing log staff keep in Drivers): `contact_status`,
  `contact_status_note` (Latest Note), `contact_follow_up_on`,
  `contact_status_at`, `contact_status_by` (`FLEET`, `staff` or null),
  `contact_status_by_name`, `contact_closed` (Declined or Unqualified) and
  `contact_fleet_may_set`. See [fleet-contact-status.md](fleet-contact-status.md).

`phone` and `email` are the primary contacts. `contacts` lists every phone and email on the profile:

```json
"contacts": {
  "phones": [
    { "value": "+15550100000", "label": null, "is_primary": true, "receives_messages": true, "sms_ok": true, "sms_reason": null }
  ],
  "emails": [
    { "value": "driver@example.com", "label": null, "is_primary": true, "receives_messages": true }
  ]
}
```

`sms_ok` is true only when that exact number can be texted (consent + not opted out). Extra numbers are opted in for messages only when staff turns "also send messages here" on, and they get texts only with consent coverage for that number.

## `{ "action": "lookup", "phone": "…" }` (or `"email"`)

Match a driver by any phone or email on file, including extras. Reply:

`lead_id, name, phone, email, stage, matched { kind, value, is_primary }, contacts`

`phone` / `email` on the reply are still the primary. `matched` is the contact that hit.

## `{ "action": "balance", "rental_id": "…" }` (or `"lead_id"`)

With `lead_id` the active rental is used, else the newest one.
Reply: `rental_id, lead_id, rental_status, weekly_rate, autopay, card_last4,
payment_status, next_payment_due, total_owed, overdue_owed, late_fees_owed,
return_balance, oldest_overdue_due_date, failed_attempts, open_rows[]`
(`payment_id, type, due_date, status, amount, late_fees, owed, failure_reason,
attempts, invoice_url`). A row owes its `balance_due` when set, else
`amount + late_fees`; paid, void, refunded, cancelled and waived rows owe
nothing. Overdue means due before today's Eastern date.

Charging, waiving and payment deals stay with staff. A deal's text pause is
`/api/public/fleet/payment-text-pause`.

Errors: `400` (bad action, id, or a lookup with no phone/email), `401`, `404`, `405` (not POST), `503`
(key not configured or a read failed).
