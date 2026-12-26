# FLEET: Send The Rental Agreement

After the phone call, once the applicant has confirmed the terms, FLEET asks the
site to send the rental agreement. Same key and contract as the other FLEET
endpoints (`Authorization: Bearer <FLEET_API_KEY>`, JSON, POST).

`POST https://drivereal.com/api/public/fleet/send-agreement`

```json
{
  "lead_id": "…",
  "idempotency_key": "agreement-<lead_id>-1",
  "terms_confirmation": {
    "confirmed_at": "2026-11-16T15:04:00-05:00",
    "channel": "call",
    "call_id": "AC…",
    "message_id": null,
    "summary": "Confirmed $325/week, no deposit, pickup Wed 11/18, 2021 Camry, weekly autopay.",
    "weekly_rate": 325,
    "deposit": 0,
    "start_date": "2026-11-18",
    "vehicle_id": "…"
  }
}
```

- `lead_id` (or `rental_id`, which resolves to its application).
- `channel` is `call` (needs `call_id`, the Quo call id) or `sms` (needs
  `message_id`, the Quo message id). `confirmed_at` must include a time zone,
  not be in the future, and be at most 7 days old.
- `weekly_rate`, `deposit` (0 if none), `start_date` (YYYY-MM-DD) and
  `vehicle_id` must match exactly what the agreement will print, which comes
  from the applicant's record (weekly rent, or the vehicle's rate; deposit;
  contract start date; assigned vehicle).
- `reservation_fee` is optional for `call`/`sms`; when sent it must equal the
  Reservation Fee this send prints and signing charges (`reservation_fee_auto`:
  its amount when on, 0 when off). For `staff` it always comes from the Move
  Forward row and is checked the same way.

What happens, in order (each step must pass):

1. The applicant must be Approved, with no agreement already out or signed.
2. The agreement must have a vehicle, a weekly rate and no other missing
   details (start date, VIN, address, approved template, ...).
3. The confirmed terms must match the agreement. On a mismatch nothing is sent;
   the reply lists `mismatches` and the `agreement_terms` the site would print.
4. The confirmation is stored.
5. The agreement is sent through the same function staff use, by email and
   text, with the company signer from Settings (currently Rosa DeJesus,
   Authorized Representative; FLEET does not change it).

Reply `201`: `{ ok, lead_id, agreement_id, confirmation_id, delivery {email,
sms, delivered}, terms }`. The signing link is never returned. A repeat with the
same `idempotency_key` returns `duplicate: true`; if the first try stored the
confirmation but the send failed, the repeat retries the send.

Errors: `400` bad input, `401` wrong key, `404` not found, `409` refused (not
approved, already out, missing details, mismatch, send failed), `503` not set up
or the database is unavailable.

An **active** rental (already signed and picked up) is refused here with
`use: "/api/public/fleet/amend-agreement"`: send an updated agreement through
[fleet-amend-agreement.md](fleet-amend-agreement.md) instead.

When the renter signs, FLEET gets `agreement_signed_by_renter` as today.

Storage: `public.agreement_terms_confirmations`
(`proposed/agreement-terms-confirmations-v1.sql`). Audit actions:
`agreement.fleet_sent`, `agreement.fleet_send_failed`, labelled
"FLEET (automated)".

## Confirming by text (YES reply, Dolmar t298s1611)

A YES text reply is enough to send the agreement. FLEET texts the terms from
the line the applicant uses (888 by default), only to applicants with text
consent, using this template (needs Dolmar's OK before first use):

> Real Rentals: Your quote is ready: {vehicle} at ${weekly_rate}/week, {no security deposit | ${deposit} security deposit}, starting {Wed, Nov 18} with pickup at 3500 E Hillsborough Ave, Tampa, FL 33610. Rent is paid weekly.{ After you sign, you'll pay a $50 Reservation Fee by card to hold the car. It is applied to your first week, and that card is saved on file for your rental balance.} Reply YES to accept and we'll send your rental agreement to sign. Reply STOP to opt out.

The weekly rate includes `(includes ${surcharge}/week for your insurance quote)` when the insurance quote is over $350/month (docs/fleet-assign-vehicle.md), and the Reservation Fee sentence appears only while `reservation_fee_auto` is on (docs/reservation-fee.md). The Reservation Fee is never called a deposit; "security deposit" is only the per-car deposit. `/fleet/assign-vehicle` returns the exact text as `quote_text`.

When the YES arrives (FLEET gets it as `quo_message_received`), call
send-agreement with `channel: "sms"`, `message_id` = the Quo message id of the
YES (`quo.resource_id` in the event), `confirmed_at` = when it arrived, and
`summary` = the terms text it answered. The site checks, before anything is
stored or sent:

- the id is an inbound `message.received` text logged on our lines (`quo_events`);
- it came from this applicant's phone number (last 10 digits);
- it reads as a plain YES (yes, y, yep, ok, confirmed, I agree, ...) with no
  question mark or "no / not / wait / change / stop / how / what" in it;
- it arrived within the last 7 days and within 10 minutes of `confirmed_at`.

Anything else is refused (`409`, or `400` for the time) and nothing is sent:
ask again, or hand it to staff. A call confirmation works as before.

## Confirmed by staff (Move Forward, Nov 17 2026)

FLEET no longer calls approved applicants. Rosa or another manager calls,
goes over the terms, and clicks **Move Forward** on the profile's Terms
Confirmed row. The site stores the click (`staff_terms_confirmations`) and
sends FLEET the `applicant_ready_for_agreement` webhook. FLEET then sends:

```json
{ "lead_id": "…", "terms_confirmation": { "channel": "staff", "staff_event_id": "<event_id from the webhook>" } }
```

- The event must exist, belong to `lead_id`, and be at most 7 days old.
- Its stored terms are the confirmed terms. Leave the terms out, or send the
  same ones; different values are refused (409).
- They must match what the agreement would print, like any other channel.
- No `idempotency_key` needed: the event id is the key (`staff:<event_id>`).
- The contact belongs to the staff member, so FLEET does not stamp
  contacted_at; the agreement step is still recorded as sent by FLEET.

## Approved applicants: no terms confirmation (Nov 27 2026)

Dolmar (Nov 27 2026): "I don't want this block. I need to move fast." and, at
1:28 PM ET, "Count FLEET's approvals too". When the applicant is Approved and
has an approval on record, FLEET may send the agreement without
`terms_confirmation`:

```json
{ "lead_id": "…", "idempotency_key": "…" }
```

- "Approval on record" = the latest `application.approved` audit entry is
  either a staff/owner approval (signed-in `actor_user_id`, no `decided_by`) or
  FLEET's automated approval (no actor, `decided_by: "FLEET (automated)"`).
  An applicant with no such entry, or not Approved, still needs
  `terms_confirmation` (400 `terms_confirmation is required.`).
- Multi-assign until paid (docs/first-to-pay.md): other applicants with the
  same car on an unpaid agreement never block a send. A car another renter
  already paid to reserve (Pending Reservation, Reserved, On Hold) or is renting
  is refused with `409 { ok: false, status: "car_taken", blockers }` ("Vehicle
  Already Reserved" / "Vehicle Already Rented"), before any other check on the
  terms, and nothing is sent.
- Every other check still runs: FLEET auth, Approved status, the internal DNC
  List (409, nothing sent), no agreement already out or signed, the agreement
  blockers (vehicle, weekly rate, start date, template…), and the same
  `issueAgreement` send.
- Each waiver writes `agreement.terms_confirmation_waived_approved` to the audit
  log (actor FLEET, application id, `approved_by_kind` staff|fleet, approver
  label/user/email/role, approved_at, the approval audit id, the terms sent),
  then the usual `agreement.fleet_sent` with `channel: "waived_approved"`. No
  `agreement_terms_confirmations` row is stored and `contacted_at` is not stamped.
- Response: `201 { ok, lead_id, agreement_id, confirmation_id: null,
  terms_confirmation_waived: true, approved_by, approved_at, delivery, terms }`.
  A repeat call refuses with 409 "already out" once the agreement exists.
- Sending `terms_confirmation` anyway keeps the confirmed-terms flow exactly as above.

The DNC List check applies to every FLEET agreement send, confirmed or waived.

## Changes (Dec 9, 2026): approved_by_staff instead of a renter YES

Dolmar does not want renters texting YES. Omit `terms_confirmation` and send a written reason:

```json
{ "lead_id": "44556b7c-09d4-4956-9853-aeaecde0c5aa", "approved_by_staff": "Dolmar approved Jose and the terms by text on Dec 9, 2026" }
```

- `approved_by_staff`: 8 to 500 characters. Used only when `terms_confirmation` is absent (ignored if one is sent).
- The applicant must be Approved. With the reason, no approval entry is needed on record (before, an Approved applicant without a staff, owner or FLEET approval entry was refused). A recorded approval is kept and the reason is added.
- Logged: `agreement.terms_confirmation_waived_approved` (summary and metadata `approved_by_staff`) and `agreement.fleet_sent` (`channel: "waived_approved"`, `approved_by_staff`). The reply includes `approved_by_staff`.
- Every other gate stays: Approved status, DNC List, no agreement already out, a Valid DMV check under 24 hours old, license number, state and expiry, home address, contract of 4 weeks to 11 months, vehicle, rate, deposit and the blacklist (all in the agreement blockers).

## Start Date (Dec 26, 2026)

`start_date` on this call is a date-only Eastern calendar day (`YYYY-MM-DD`). When it is sent, the site writes that day to `applications.contract_start_date` and to an open hold (`pending_reservation` / `reserved` / `on_hold`) before the agreement is prepared, so the contract prints that day. Parsing never uses `new Date("YYYY-MM-DD")`.

```json
{ "lead_id": "…", "approved_by_staff": "Dolmar approved the Dec 29 start", "start_date": "2026-12-29" }
```

- Omit `start_date` to keep the date already on the record.
- If a reservation already has a pickup booked on a different day, or an active rental starts on a different day, the call returns `409` and sends nothing:

```json
{ "ok": false, "error": "Start date mismatch: expected 2026-12-29, existing 2026-12-28. Nothing was changed.", "expected": "2026-12-29", "existing": "2026-12-28", "mismatch": { "field": "start_date", "expected": "2026-12-29", "existing": "2026-12-28" } }
```

Set the start without sending an agreement:

`POST https://drivereal.com/api/public/fleet/set-start-date`

```json
{ "lead_id": "…", "start_date": "2026-12-29" }
```

Same Bearer key. `rental_id` may be sent instead of `lead_id`. Reply `200 { ok, lead_id, rental_id, start_date, previous_start_date, changed, sent: false }`. The write is audited as `rental.start_date_updated`. Pickup booking also writes `applications.pickup_date` to the booked day.
