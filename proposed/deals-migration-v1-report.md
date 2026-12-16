# Deals migration v1: dry-run report

Read only look at the live data on 2026-12-15T23:50:00-05:00. Nothing was written. Applying proposed/deals-migration-v1.sql adds 10 deals as drafts; drafts change no figure.

## Deals that would be created

### Schrita (EC78YX)

- **Moved Due Date** (draft), 2 lines, approved by Dolmar.
  - Move the Dec 9, 2026 rent to Dec 16, 2026.
  - Set the late fees on it to $150.
  - With the next rent that makes $850 due Dec 16, 2026 (the tag's total).
  - Retires when deals go live: The payment deal and late fee deal tags in the notes of payments row 814f5d5e, and the text pause that goes with them.
- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 16, 2026 week.
  - Retires when deals go live: Waiver row 93f0e71e keeps feeding the daily sweep until the sweep reads deals.

### Adam (CZO7DA)

- **Prorated Week** (draft), 4 lines, approved by Dolmar.
  - Waive rent from Dec 14, 2026 through Dec 15, 2026 (the skipped days).
  - Prorate Dec 16, 2026 through Dec 20, 2026: 5 days at $50 = $250, due Dec 16, 2026.
  - Credit $100 for the ant issue and $50 for the car wash, both against that charge.
  - Result: $100 due Dec 16, 2026, then normal rent.
  - Retires when deals go live: Scheduled charge c25ca4a0 ($100 on Dec 16, 2026).
  - Retires when deals go live: The open $100 row 4096ec4c that FLEET wrote by hand, and its skipped week tag.
  - Retires when deals go live: The two voided credit rows (1a69510f, 5cb6fdc9), which already count for nothing.

### Damon (CZO6DA)

- **Late Fee Deal** (draft), 1 line, approved by Dolmar.
  - Set the late fees on the Dec 10, 2026 week to $200, due Dec 19, 2026.
  - Retires when deals go live: Scheduled charge 55b42865. The pending late fee row 9c66b2bf is the same money and is matched to the deal, not added twice.
- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 5, 2026 week.
  - Retires when deals go live: Waiver row b8acdd9f keeps feeding the daily sweep until the sweep reads deals.
- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 12, 2026 week ($150).
  - Retires when deals go live: Waiver row ce0adecb keeps feeding the daily sweep until the sweep reads deals.
- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 26, 2026 week ($50).
  - Retires when deals go live: Waiver row 2b0409c2 keeps feeding the daily sweep until the sweep reads deals.

### Rental d8fbb519

- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 9, 2026 week.
  - Retires when deals go live: Waiver row c71d7e00 keeps feeding the daily sweep until the sweep reads deals.

### Rental 9108ea8c

- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Nov 26, 2026 week.
  - Retires when deals go live: Waiver row 7cb047a2 keeps feeding the daily sweep until the sweep reads deals.

### Rental c1a5a06e

- **Fee Waiver** (draft), 1 line, approved by Dolmar.
  - Forgive the late fees on the Dec 11, 2026 week ($50).
  - Retires when deals go live: Waiver row a9730819 keeps feeding the daily sweep until the sweep reads deals.

## Checked against the Dec 15, 2026 snapshot

- 49f6008f: today the site reads Owes now $532.62, Next Due $882.62 on Dec 16, 2026. As active deals with the old notes taken away it reads Owes now $532.62, Next Due $882.62 on Dec 16, 2026 (same).
- adbf1eed: today the site reads Owes now $0.00, Next Due $100.00 on Dec 16, 2026. As active deals with the old notes taken away it reads Owes now $0.00, Next Due $100.00 on Dec 16, 2026 (same).
- 83668a8d: today the site reads Owes now $200.00, Next Due $350.00 on Dec 17, 2026. As active deals with the old notes taken away it reads Owes now $200.00, Next Due $350.00 on Dec 17, 2026 (same).

## Left as they are

- Text pause 6677e615 for Schrita (EC78YX) until Dec 16, 2026: it only holds notices, not money. It stays as it is.
- Text pause 3f19bbb9 for Adam (CZO7DA) until Dec 21, 2026: it only holds notices, not money. It stays as it is.
- Text pause 54fe2f29 for Rental 9108ea8c until Dec 31, 2026: it only holds notices, not money. It stays as it is.
- Text pause 820645ae for Rental 36973513 until Jan 3, 2027: it only holds notices, not money. It stays as it is.
- Daily plans (Regina) stay plans, shown with a Plan badge.
- The 2 renter credits (Reservation Fee credits) stay in renter_credits as Credit Available, never counted as collected.

## The 11 credit-like paid rows (last 60 days)

None is stored as a credit row. Each is real money received, so none inflates Collected.

- $50 reservation paid Dec 9, 2026 (row 9c7cc819): Reservation Fee credited to week one. Real money received, counted once.
- $300 rent paid Dec 7, 2026 (row d5e6e703): Week one rent paid with its Reservation Fee credited. Real money received, counted once.
- $50 reservation paid Dec 6, 2026 (row f1b8f83a): Reservation Fee credited to week one. Real money received, counted once.
- $300 rent paid Nov 30, 2026 (row beb24c99): Week one rent paid with its Reservation Fee credited. Real money received, counted once.
- $300 rent paid Nov 27, 2026 (row 60085a30): Week one rent paid with its Reservation Fee credited. Real money received, counted once.
- $50 reservation paid Nov 27, 2026 (row 036f49ac): Reservation Fee credited to week one. Real money received, counted once.
- $300 rent paid Nov 27, 2026 (row aa0851f4): Week one rent paid with its Reservation Fee credited. Real money received, counted once.
- $50 reservation paid Nov 26, 2026 (row 68f63e8b): Reservation Fee credited to week one. Real money received, counted once.
- $50 reservation paid Nov 25, 2026 (row 5400d3da): Reservation Fee credited to week one. Real money received, counted once.
- $50 reservation paid Nov 23, 2026 (row 1d8b86ca): Reservation Fee kept as a credit for the next rental. Real money received, counted once.
- $50 reservation paid Nov 18, 2026 (row 03733dbe): Reservation Fee kept as a credit for the next rental. Real money received, counted once.
