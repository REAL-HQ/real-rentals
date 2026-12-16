# Deals go-live: what has to be true before `proposed/deals-activate-v1.sql` runs

Status: the 10 migrated deals are drafts on the live database (applied Dec 16, 2026). Drafts are read by nothing.
Activating them (draft to active) makes every money view read them. The old hand-kept notes are still in the data,
so some figures would count the same money twice or move. Do not run the activation SQL until every item below is done.

## What matches today (proved by scripts/deal-golive.test.ts)
With the deals active and the old tags neutralized, every rental's ledger (Owes, Next Due, overdue, Bookings balance)
equals today's, for all rentals, with one status chip difference (Damon, below).

## What blocks activation
1. **Tags still move money.** Schrita's payment deal and late fee deal tags, and Adam's skip week tag, are read by
   paymentDealDue, skippedRentWeeks and parsePaymentDeal at about 12 places (rental-ledger, week-calendar,
   earnings-outlook, payments-summary, fleet-performance, driver-payment-status, PaymentsPanel, BookingDetails,
   late-fee-deals). With the deal also active, Schrita's balance doubles ($882.62 becomes $1,415.24). Each place has to
   read the deal's move_due and skip lines instead (a helper `movedDueByPayment(deals)`), or the tags must be neutralized.
2. **Payments Overdue card.** payments-summary decides overdue from the tag date. With the tag ignored, Schrita's
   moved $500 row reads overdue ($600 becomes $1,100, 2 renters).
3. **This Week Expected and the week calendar** are only deal aware after PR 796. Re-take the golden on that tip.
4. **Damon.** His chip changes from Upcoming to Due, and his $200 late fee appears on the Dec 19 calendar day.
   Confirm that is wanted.
5. **Adam's open $100 row** (4096ec4c). Tested both ways with the deals active and the tags neutralized: if the row stays open, his Next Due reads $128.55 instead of $100 (the row is not matched to the deal charge); if the row is voided, every figure matches. But FLEET status reads that row for his balance. Either teach the resolver to match the row to the deal charge, or teach FLEET status the deals, before activation. Do not void it silently.
6. **Schrita's $850 link** was made before deals existed (no dealLineId in its metadata). Her payment settles through
   payment-deal-settle.server.ts (it reads the tag). Keep that writer until her row is paid.
7. Scheduled charges: the activation SQL cancels the ones the deals replace (Adam c25ca4a0, Damon 55b42865).

## Order when ready
Merge the release code, apply the activation SQL, then re-read Adam, Schrita and Damon, Overview, Payments and the calendar.
deal_stripe_apply stays off.
