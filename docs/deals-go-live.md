# Deals go-live: what has to be true before `proposed/deals-activate-v1.sql` runs

Status (Dec 16, 2026): the 10 migrated deals are drafts on the live database. Drafts are read by nothing. This branch
(PR 798, a draft) makes every money view read the deals once they are active, and proves the figures stay put.
Nothing here has been merged, deployed or activated.

## How an active deal reads
- **The deal record alone moves a dealt rental's money.** The legacy tags (`[payment-deal]`, `[late-fee-deal]`,
  `[skip-week]`) stay on the rows as history but stop moving dates or skipping weeks while the rental has an active
  deal (`rowsUnderDeals` in `deal-schedule.ts`). Rentals without a deal read the tags exactly as before.
- **Dates:** every row reader takes the deal's Move Due date first (`movedDueByPayment`), then the tag, then the row's own
  date: Overdue Now (Payments card, snapshot, Earnings), the Payments list status and Due column, the Bookings money
  table, the driver Payment cell, Fleet Performance On Time and Pricing Suggestions. FLEET status adds `deal_due_on` to an
  open row a deal moved.
- **An open row a deal charge carries** (Adam's `4096ec4c`, due Dec 16 for $100) is that charge, not a second one. It is
  matched on rental, type, open status, nothing collected, and its due date inside the deal's window or on the charge's date
  (Damon's $200 late fee row on the calendar, by the fee line's date and amount). It stays open and is never voided; its link
  stays on the charge.
- **A PAID row that is the money for a deal charge stays matched** (`dealsWithMatchedPayments`): same rental, due on the
  charge's date, paid exactly the charge's amount after the deal's credits. The deal then shows that charge paid and the row
  is not counted again. No data is written for this. A recorded allocation always wins.
- **Chips:** Damon's status chip stays Upcoming while his $200 late fee (Dec 19) shows on the Dec 19 calendar day. A rental on
  autopay with a charge due today stays Upcoming. Due today is never overdue or Due until the ET day ends.
- **The Deal chip** ("Deal $850") reads the active deal's Move Due date and the rent and fees due on it; the tag is the fallback.
- **Schrita's pre-deal $850 link** still settles through `payment-deal-settle.server.ts` (it reads the tag). Keep that
  writer until her row is paid.

## What the tests prove (`scripts/deal-golive.test.ts`)
On two captures of the live data (Dec 15 before the deals, Dec 16 after PR 796 was deployed), with the deals active and the
rows exactly as stored: every rental's Owes, Next Due, overdue, charges, chip and Bookings balance, the Overview and Payments
cards, FLEET status, the Earnings outlook (leaving out the 2 scheduled charges activation cancels) and every calendar day
equal that day's figures with no deals, except Adam's calendar (below). Also tested: Adam's row open and paid, Schrita's moved
row on the Overdue card, the Deal chip, and the activation SQL.

## Owner decision: Adam's calendar (Dec 16, 2026)
Under his deal the Dec 14 week is waived and $100 is due Dec 16. Bookings and FLEET already say that, so the old calendar
line (the waived week as $350 Paid, nothing on Dec 16) was the inconsistency. On the Dec 15 snapshot the deal values are
asserted: This Week Expected $3,632.62 (was $3,882.62), week projected $3,632.62, remaining $2,482.62, month projected
$12,310.98, remaining $7,282.62. On the Dec 16 capture the old and deal figures are identical.

## Still open before the activation SQL runs
1. **Damon's late fee line.** The migrated draft has his $200 late fee due Dec 19, matching his row today. If his rows are
   moved to Dec 10 (data work in progress), the draft's date and the row must move together, or the calendar shows the fee
   twice. Re-take the capture and re-run this test after that data change.
2. **Re-take the capture the day of activation** (Adam may have paid; his paid case is tested, not yet live).
3. Scheduled charges: the activation SQL cancels the ones the deals replace (Adam c25ca4a0, Damon 55b42865).

## Order when ready
Merge the release code and deploy it, apply the activation SQL, then re-read Adam, Schrita and Damon, Overview, Payments, the
calendar and Earnings. `deal_stripe_apply` stays off.
