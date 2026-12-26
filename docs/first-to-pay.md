# First To Pay: Several Agreements On One Car

Dolmar (Nov 29 2026, t842u): "I'd like to not have to void an agreement in order
to send another one for the same vehicle. ... let whoever pays the reservation
fee first be the one to get the car. Then and only then, an automated text is
sent to let the other people who had an agreement on the same car know that
someone else rented the car."

## What changed

| Before | Now |
| --- | --- |
| One Approved applicant per car (`applications_one_approved_per_vehicle`). A second agreement on the same car needed the first one voided or its hold released. | Any number of Approved applicants may have the same car and an agreement out on it, from staff or FLEET. |
| An unpaid Reservation Fee held the car for 24 hours (`reservationFeeHoldConflict`, `assignmentStillBlocks`). | An unpaid fee holds nothing. The car is held only when a fee is paid. |
| Pending Reservation and Reserved had separate one-per-car indexes, so two different statuses could both hold one car. | `rentals_one_holding_per_vehicle_idx`: one holding rental per car (Pending Reservation, Reserved, On Hold, Active). |

## Multi-assign until paid (Dolmar, Dec 26 2026)

The same Available car may be assigned to any number of Approved applicants
(Admin driver profile picker, Available Cars board, FLEET `assign-vehicle`) and
an agreement sent to each (Admin send, FLEET `send-agreement`). The car locks
only when the first renter both signs AND pays the Reservation Fee:

| Step | What happens to the others |
| --- | --- |
| A renter signs (not paid yet) | Nothing. Every other agreement on the car stays open and signable; nothing is voided or expired on signing. |
| A signed renter pays the Reservation Fee | Their holding rental is created (Pending Reservation). `settleCarTaken` marks the others Car Taken, clears their car and turns off their fee link. A second payer is refused or flagged (see below). |
| The car goes out on rent (Active) | Competing unsigned agreements on the car are expired (`expireCompetingUnsignedAgreements`, rentals.functions.ts). |

Live checks (another renter's holding rental on the car: Pending Reservation,
Reserved, On Hold or Active):

- Signing page load: shows "Car No Longer Available" with the Car Taken message
  instead of the signing form (`getAgreementByToken` returns `car_taken: true`).
- Signing submit (email link and portal): refused with the Car Taken message,
  even before the agreement carries the Car Taken mark (`signingCarTaken`).
- Reservation Fee link: refused (`carTakenRefusal`).
- New agreement send (Admin and FLEET `send-agreement`): blocker "Vehicle
  Already Reserved" (paid hold) or "Vehicle Already Rented" (active); FLEET gets
  `409 { status: "car_taken" }`. Addenda and swaps for the holder still go.
- Staff assignment (driver profile picker, Available Cars board): refused for a
  car another renter paid to reserve or is renting; other unpaid agreements on
  the car never block.

Tests: `scripts/multi-assign-until-paid.test.ts`.

## Who wins

The payments webhook (`payment_intent.succeeded`, reason `reservation_fee`) calls
`holdReservationForFee`, which inserts the one holding rental for the car. The
database index refuses a second one, so two payments landing at the same moment
cannot both win: the second insert fails (23505) and that payer gets no car.

## The others (`settleCarTaken`, src/lib/first-to-pay.server.ts)

Right after the winning hold, every other agreement still in the race for that
car (original agreement, sent/viewed/signed, no rental yet, sent in the last 30
days, applicant still Approved) is:

1. Marked **Car Taken** (`agreements.metadata.car_taken`: when, car, winning
   rental and applicant). The status is not changed and nothing is voided.
2. Freed: `applications.vehicle_id` is cleared so staff or FLEET can assign
   another car and send an updated agreement.
3. Payment link off: an open Stripe Checkout is expired and the unpaid fee row
   becomes `expired` ("Car Taken: payment link turned off."). A Checkout that is
   already complete is left alone (that person paid; see below).
4. Texted once (only while the switch is on, they have text consent and have
   not paid): a `car_taken_notice_jobs` row, sent 8 AM to 9 PM ET. Outside
   those hours it waits for 8 AM ET.

A Car Taken agreement cannot be signed ("This car was rented by someone else.
Text us and we can send you an updated agreement for another car.") and cannot
get a Reservation Fee link (staff Copy link and FLEET `reservation-fee-link`
return "This Car Was Rented By Someone Else. Send An Updated Agreement For
Another Car."; FLEET gets 409 `car_taken`).

A Car Taken agreement also gets no "please sign" reminders, FLEET
`resend-link` refuses it (409 `car_taken`), and it no longer counts as "an
agreement already out" (`hasOpenOrSignedAgreement`), so an updated agreement
for another car can go out to that person.

## Someone pays after the car is taken (losing payer)

They keep a paid fee and get **no car**. Nothing is refunded automatically. The
fee row stays `paid` with the `reservation_fee_no_hold` marker, an audit entry
`reservation_fee.paid_without_hold` (reason `car_taken`) is written, and staff
get a bell notice plus a team email:

> Reservation Fee Paid After Car Taken. {Name} paid $50.00 after the car was
> rented by someone else. The fee was kept and nothing was refunded. Offer
> another car with an updated agreement, or refund it (no car for them is an
> approved refund reason).

Staff then either send an updated agreement for another car (the paid fee can be
applied as a renter credit) or refund it through Refund Reservation ("no car on
the start date" is one of the six approved reasons, docs/reservation-fee-refunds.md).

## Staff Reserve

While the Reservation Fee is on, staff cannot Reserve the car for an applicant
who has not paid while someone else has an agreement out on it ("Other
Agreements Are Out On This Car. The First To Pay The Reservation Fee Gets It.").
A paid applicant books as before.

## Switch

Back Office > Automations > **Car Taken Text** (`car_taken_notice`), default
**Off**. Off still marks Car Taken, frees the applicants and turns off their
links; only the text is skipped, and turning it on later does not send old
ones. Kind `car_taken_notice` is a bot outreach kind (Pause Bots When Staff
Text holds it; STOP, DNC and Blacklist suppress it).

## The text (shown on the Automations card)

Other cars available (1):

> Real Rentals: Uh oh! Another driver beat you to it and paid the Reservation Fee first, so the car in your agreement is no longer available. But don't worry, we have another car available for you! If you still want to move forward and reserve it, just reply here and we'll send you an updated agreement. Don't let this one get away! Once the Reservation Fee is paid, we set up insurance in your name and schedule your pickup. Reply STOP to opt out.

Two or more: "But don't worry, we have 3 other cars available for you!" and "If you still want to move forward and reserve one of them, just reply here..."

No other cars:

> Real Rentals: Uh oh! Another driver beat you to it and paid the Reservation Fee first, so the car in your agreement is no longer available. We don't have another car open right now. If you still want to move forward, just reply here and we'll send you an updated agreement as soon as a car opens up. Be ready to move fast next time! Once the Reservation Fee is paid, we set up insurance in your name and schedule your pickup. Reply STOP to opt out.

The count is Available cars with a listed rate and no hold, other than the taken
car, worked out when the text is sent. No plate, no other renter, no insurer.

## Staff screens

Vehicle profile (Overview) and the booking (rental) page show a **Same Car**
card when more than one agreement went out on the car: each applicant, the date
sent ("Nov 28, 2026") and Won / Car Taken / Signed / Viewed / Sent.

## Database

`supabase/migrations/20261129220000_first_to_pay_reservations.sql` (not applied):
drops `applications_one_approved_per_vehicle`, adds
`rentals_one_holding_per_vehicle_idx` and `car_taken_notice_jobs`. Production
preflight (Nov 29 2026): no car has more than one holding rental. Until it is
applied, the old index still refuses a second Approved applicant on the same
car (FLEET gets a clear 409), and the per-status indexes still stop a
same-status double hold.

Tests: `scripts/first-to-pay.test.ts`, `scripts/first-to-pay-postgres.test.ts`.
