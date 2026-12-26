# Deals

A deal is any agreement with a renter that changes what they owe or when: waived or paused days, credits,
prorated rent, a custom amount or date, a split payment, a late fee added, set, capped or forgiven, a toll or
ticket with our fee, or a rate change. It is recorded once and every money view reads it.

## Where it lives

- rental_deals: one agreement (status draft, active, settled, cancelled, superseded). Only active deals change money.
- rental_deal_lines: what it changes, one row per effect. Amounts are whole cents, dates are Eastern days.
- rental_deal_allocations: which payments row paid which line. Credits are never payments rows.
- rental_deal_events: insert-only history.
- rental_payment_links: every link we create, so only the one sent to the renter stays active (phase 7).
- rental_payment_covers: which rent week a payment covers when it is not the week it is dated on. On Time
  judges that payment against the covered week's due date (Damon CZO6DA: paid Dec 14, covers the Dec 10 week, late).

Migration: drizzle/migrations/0033_rental_deals.sql. Not applied yet; every reader treats missing tables as no deals.

## Rules (src/lib/deal-schedule.ts applyDeals)

1. No active deal line: the schedule comes back untouched.
2. Order: rate change, waived days, prorate, moved dates, splits, late fee lines, custom charges, tolls, credits last.
3. A waived or prorated day is worth the week's amount / 7. Paid weeks are never changed.
4. Credits come off the earliest open charge on or after the credit date (or the line they name).
5. Tolls and tickets owe the full bill; only our fee is revenue.
5a. A Waiver line (fee_waiver) takes matching fees off. Scope is one charge, a date range, or Standing until End. Full, a dollar amount, or a percent. All Fees covers every agreement fee, never rent.
6. Overdue means the date has passed (Eastern). A charge due today is Due until the day ends.
7. A billed row a deal moves later stays owed, due on the new date. Unbilled deal charges are upcoming.

## Code

- src/lib/deal-schedule.ts: types, rows to records, the rules. Pure.
- src/lib/deal-resolver.ts: resolveRentalSchedule (ledger plus dated items for a range).
- src/lib/rental-ledger.ts rentalLedger({ deals }) and src/lib/week-calendar.ts scheduledItemsForRental({ deals }) apply the same rules.
- src/lib/deal-records.server.ts: loadActiveDeals, loadPaymentCovers (tolerate missing tables).
- src/lib/deal-legacy.ts: deals still kept as notes tags, scheduled_charges, credit rows and text pauses (read only, for the badge and the mismatch check, until phase 9 moves them).

## Tests

scripts/deal-schedule.test.ts. The live snapshot (scripts/fixtures/deal-live-snapshot-2026-12-15.json, no names or
contact details) must give the same figures as the base commit (scripts/fixtures/deal-live-golden-2026-12-15.json,
made with scripts/deal-golden.ts on 32fcecf81).
