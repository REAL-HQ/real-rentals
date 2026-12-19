# FLEET: custom Payment Link

`POST /api/public/fleet/custom-payment-link`

Bearer `FLEET_API_KEY`. Creates a Stripe Payment Link for selected open payment rows on one rental. Sends nothing.

## Body

```json
{
  "rental_id": "83668a8d-1868-45c5-bb20-38f54491ab6c",
  "payment_row_ids": ["row-uuid-1", "row-uuid-2"],
  "amount": 650,
  "stripe_invoice_ids": ["in_..."]
}
```

- `payment_row_ids` is required. Every id must be an open charge on that rental.
- `amount` is optional. Omit it to charge the selected rows' open balance. A lower negotiated amount is allowed. The amount cannot exceed the selected balance.
- `stripe_invoice_ids` is optional. Open invoices on the selected rows are detected automatically.

The link always sets `payment_intent_data.setup_future_usage` to `off_session` and `customer_creation` to `always`. Metadata carries `rental_id`, `lead_id`, `payment_row_ids` (chunked at Stripe's 500 character limit) and `stripe_invoice_id`.

When the renter pays, the payments webhook marks those rows paid, records the PaymentIntent, and marks covered subscription invoices paid out of band. It never voids an invoice.

## Reply

`{ ok, url, link_id, amount, rental_id, payment_row_ids, stripe_invoice_ids, sent: false }`
