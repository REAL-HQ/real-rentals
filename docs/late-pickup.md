# Late Pickup Release

Dolmar's decision (Nov 16 2026, SOP D25; changed from 15 to 30 minutes in
t309u, "more fair for the renter"): a renter 30+ minutes late to pickup can lose
the reservation; the $50 Reservation Fee is kept.

Changed Nov 30 2026 (Dolmar): "Next time for the $50 release for no show, ask me
first before sending that text. Since field reps are in the field, things may
happen to change timing." So the job never releases, keeps a fee or texts a
renter on its own. It flags the reservation for **Late Pickup Review** and a
Manager or Owner decides.

Switch: "Late Pickup Release" (`late_pickup_release`) in Back Office →
Automations, OFF by default. Runs every 5 minutes inside
`/api/public/cron/renter-reminders` (needs `proposed/renter-reminders-v1.sql` and
`proposed/team-alerts-v1.sql`; without the team alert table nothing is flagged).

## Rule

For each Reserved rental with pickup today (Eastern) whose pickup time was
30 minutes to 6 hours ago:

1. Skip it when it is already picked up (pickup checklist started) or paid for
   the current period with autopay: a subscription on the rental, autopay on, a
   paid rent row for the rental, or an active Stripe subscription whose metadata
   names the rental.
2. Otherwise flag it once (`renter_reminder_sends` key `late_release:<rental>`,
   status `review`). Nothing else changes.
3. Staff: one team alert (email team@drivereal.com and a text to the field rep).
   "LATE PICKUP REVIEW: <name> - Approve Or Keep".

## Decision (Manager or Owner only)

- **Bookings**: the Reserved booking shows a Late Pickup Review card with
  **Keep Reservation** and **Approve Release**. Approve asks to confirm and has a
  **Text Renter** box (off by default).
- **FLEET**: `GET /api/public/fleet/late-pickup-review` lists open reviews.
  `POST` with `{ rental_id, decision: "release" | "keep", approved_by, notify_renter, note? }`.
  `approved_by` must name the Manager or Owner who approved it; `notify_renter`
  (true or false) is required for a release. FLEET never decides on its own.

Approve Release re-checks that the rental is still Reserved, still under review
and not picked up or paid, then: rental → cancelled; car → Available if nothing
else holds it; the applicant's car assignment is cleared; a paid Reservation Fee
stays paid and is marked kept (auto credit mode saves it as a staff-only credit);
the renter text goes only when asked, 8 AM–9 PM ET, and never while staff are
texting that renter. Keep Reservation closes the review with nothing changed.

## Renter text (wording approved by Dolmar, t309u; sent only on an approved release with Text Renter)

> Real Rentals: We missed you! We held your car until 30 minutes after your 10:00 AM ET pickup, and it has now been released. Your $50 Reservation Fee is non-refundable for a missed pickup. Still want a car? Reply here or call (888) 833-8280 to rebook. Reply STOP to opt out.

(Without a paid fee the fee sentence is left out.)

Email subject: "Your REAL RENTALS Pickup Was Released", same wording.

## Also

With the Reservation Fee switch on, the same job marks a reservation held once
a fee paid after the reservation was made has been paid (the payments webhook
also does this as soon as Stripe reports the Reservation Fee paid).
