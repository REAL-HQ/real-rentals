# FLEET and VIBE deals API

One endpoint, `/api/public/fleet/deals`, writes and reads the same deal record as the admin Deal form
(src/lib/deal-save.server.ts). Auth: `Authorization: Bearer <FLEET_API_KEY>` (history shows "fleet") or
`Bearer <VIBE_API_KEY>` (history shows "vibe"). Nothing here calls Stripe; Stripe changes wait for the owner's
Approve in the Deals tab.

FLEET's flow changes from "write the deal in notes" to: **preview, get Dolmar's yes in his own words, then create.**

## Preview (writes nothing)

```json
POST /api/public/fleet/deals
{ "action": "preview", "form": {
  "rentalId": "<rental id>", "agreedOn": "2026-12-14", "approvedBy": "Dolmar",
  "lines": [
    { "type": "waive_days", "from": "2026-12-14", "through": "2026-12-15" },
    { "type": "prorate", "from": "2026-12-16", "through": "2026-12-20", "dailyRate": "50", "due": "2026-12-16" },
    { "type": "credit", "amount": "100", "reason": "Ant Issue", "due": "2026-12-16" },
    { "type": "credit", "amount": "50", "reason": "Car Wash", "due": "2026-12-16" }
  ] } }
```

Returns `preview.rows` (Date, Item, Before, After), `owesBefore`, `owesAfter`, `nextAfter` (for example $100 on
Dec 16, 2026), warnings, and `stripe_plan`. A form with problems returns 422 with `problems` in plain words.

## Create

Same body with `"action": "create"`, an `idempotency_key` (8 to 120 letters, digits, dashes or colons; the same key
returns the same deal), and `form.approvalRef` holding Dolmar's own words approving the deal. Returns 201
`{ deal_id }`. The site changes right away.

## Cancel, list, payment link

- `{ "action": "cancel", "deal_id": "...", "reason": "..." }`
- `GET /api/public/fleet/deals?rental_id=...` or `{ "action": "list", "rental_id": "..." }`: Owes now, Next Due and every active deal.
- `{ "action": "payment_link", "deal_id": "...", "line_id": "..." }`: the live registered link for that line, or 202
  `waiting_for_approval` with the planned link until the owner approves the Stripe changes. Only the link the
  renter was sent works; older ones are turned off when a new one is made.

## Line types

`waive_days` (from, through), `credit` (amount, reason, due), `prorate` (from, through, dailyRate, due),
`custom_charge` (label, chargeKind, amount, due), `move_due` (target, due), `installment` (target, parts),
`late_fee` with `lateFee` = `late_fee_add` | `late_fee_set` (target, amount), `late_fee_cap` (target, capDays),
`late_fee_forgive` (target), `rate_change` (newRate, from), `pass_through` (label, amount, ourFee, due).
`target` is `"pay:<payment id>"` or `"date:YYYY-MM-DD"`. Amounts are dollars as strings.

Renter-facing text (renterNote) may not mention autopay, automatic charges, a card on file or a deposit; say
Reservation Fee.
