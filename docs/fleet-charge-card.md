# FLEET: charge a renter's saved card

`POST https://drivereal.com/api/public/fleet/charge-card`

Charges a renter's saved card once, right now, through the same charge path as **Charge Card** in Payments. The charge is written to Payments first, then the card on file is charged with one off-session Stripe PaymentIntent. Every page (Payments, Bookings, Overview, Earnings, the driver profile) reads that row, so a paid charge shows everywhere without any other step.

## Before it works

- Automations switch **Card Charges (FLEET)** (`fleet_card_charges`) is Off by default. While it is Off every call answers `409` with `status: "switched_off"` and nothing is charged.
- Auth is the same as every FLEET endpoint: `Authorization: Bearer <FLEET_API_KEY>`. No new secret.

## Body

| field | required | notes |
|---|---|---|
| `idempotency_key` | yes | 1 to 120 characters, unique per charge. Reuse it only to ask "what happened to that charge?" |
| `type` | yes | `rent`, `late_fee`, `toll`, `ticket`, `damage`, `cleaning`, `fuel`, `fee` or `other` |
| `amount` | yes | dollars, at least 0.50. For an existing row it must equal what the row still owes. For a NEW toll or ticket it is the pass-through amount only. |
| `description` | yes | what the charge is for, up to 300 characters. Goes on the Stripe charge and the Payments row. |
| `payment_id` | one of these | charge an existing open Payments row (preferred when the charge is already on the site) |
| `rental_id` | one of these | new charge on this rental (any status, so an ended rental works) |
| `lead_id` | one of these | new charge on this lead's one active rental |
| `stripe_customer_id` | one of these | new charge on this Stripe customer's one active rental |
| `our_fee` | new toll / ticket only | our fee in dollars (`0` allowed), or `"default"` for the agreement's fee ($4.95 per toll day capped at $35 per 30 days; $25 per ticket). Required so a total is never guessed. |
| `reference` | no | toll / ticket reference (e.g. FDOT invoice number). A repeat reference reuses the same row. |
| `occurred_at` | no | toll / ticket date, `YYYY-MM-DD` |
| `allow_repeat` | no | `true` only when a charge of the same type and amount was already paid on this rental in the last 7 days and this is a different charge |
| `environment` | no | `"live"` (default) or `"sandbox"` (Stripe test mode) |

## Rules

- **One attempt.** A decline is never retried. The row stays owed (`failed`). Trying again needs a new call with a NEW `idempotency_key`, and only when staff or Dolmar want it.
- **No double charges.** The same `idempotency_key` returns the first result with `duplicate: true`. A key that started but has no result answers `409 in_progress`: do not retry, check Payments or Stripe. A charge still Processing on the rental, an already paid row, or a recent paid charge of the same type and amount (without `allow_repeat`) is refused.
- **No per-call maximum.** Any amount of at least $0.50 can be charged in one call.
- **Stripe invoice rows are refused.** Stripe retries those itself.
- **Rent:** a new `rent` charge is refused when this week's rent is already billed; charge that row with its `payment_id`.
- **Tolls and tickets:** Payments shows the full amount the renter owes (pass-through + our fee); toll_charges keeps the split, so revenue counts only our fee.
- **Messages:** a paid charge sends the site's usual Payment Received email, except to anyone on the DNC List. A decline sends the renter **no text and no email** (the team still gets the usual failed-payment alert).
- Every call that gets as far as a write is in the audit log with actor FLEET (`payment.card_charge_fleet`).

## Examples

Charge an existing toll row:

```bash
curl -X POST https://drivereal.com/api/public/fleet/charge-card \
  -H "Authorization: Bearer $FLEET_API_KEY" -H "Content-Type: application/json" \
  -d '{"payment_id":"<payments row uuid>","type":"toll","amount":66.47,
       "description":"FDOT tolls, invoice 1759084663","idempotency_key":"fleet-toll-1759084663"}'
```

New toll with no usage fee:

```json
{ "rental_id": "<rental uuid>", "type": "toll", "amount": 66.47, "our_fee": 0,
  "reference": "FDOT-1759084663", "description": "FDOT tolls 12/2 to 12/20",
  "idempotency_key": "fleet-toll-FDOT-1759084663" }
```

New cleaning fee:

```json
{ "rental_id": "<rental uuid>", "type": "cleaning", "amount": 75,
  "description": "Interior cleaning after return", "idempotency_key": "fleet-clean-2027-01-02-EP57BA" }
```

## Replies

| HTTP | `status` | meaning |
|---|---|---|
| 200 | `paid` | collected. `charge_id`, `payment_intent_id`, `payment_id`, `amount`, `receipt` (`site_receipt_email` or `suppressed_dnc`) |
| 202 | `processing` | Stripe accepted it but has not confirmed. Do not charge again; the webhook settles it. |
| 402 | `declined` | card declined. `decline_code` (e.g. `insufficient_funds`, `authentication_required`), `error`. Still owed, not retried. |
| 502 | `unconfirmed` | Stripe outcome unknown; it may have gone through. Stays Processing. Do not charge again. |
| 409 | `switched_off`, `in_progress`, `busy`, `processing`, `already_paid`, `amount_mismatch`, `possible_duplicate`, `rent_already_billed`, `stripe_invoice`, `no_card`, `metadata_incomplete` | nothing was charged (`no_card` leaves the new charge recorded as owed) |
| 400 / 401 / 404 / 503 | | bad body / bad key / no such renter / not configured |

Every reply carries `ok`, `status`, `idempotency_key`, `rental_id`, `type` and `retried: false`.
