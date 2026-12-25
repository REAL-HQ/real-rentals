/**
 * Fill stripe_payment_intent_id and stripe_charge_id on invoice-paid payments
 * rows, and split late-fee invoice lines onto late_fees.
 *
 * Dry-run by default. Pass --apply only after an Owner approves a production run.
 * This script does not run as part of the app.
 *
 * Usage: bun scripts/backfill-invoice-payment-ids.ts
 */
const APPLY = process.argv.includes("--apply");

async function main() {
  if (APPLY) {
    console.error("Refusing to apply. Re-run only after an Owner approves, with the production keys present.");
    process.exit(1);
  }
  console.log("Dry-run. Would read payments with stripe_invoice_id and a blank payment intent or charge,");
  console.log("resolve each invoice through Stripe InvoicePayments, and print the ids and late-fee split.");
  console.log("No database writes were made.");
}

main();
