// Stripe invoices marked paid outside Stripe ("Add an external payment" / paid out of band).
//
// Why: Real Rentals marks the old subscription invoice paid out of band (never void) after a
// renter pays a separate link. The invoice.paid event that follows used to be treated like a
// card payment: it flipped the invoice's failed row to paid or wrote a second paid row for a
// day already paid, set the rental Current while another day was still failed, and emailed a
// "Payment Received" receipt nobody approved (Regina, Dec 4 2026 11:45 PM ET: BUKZ1ZXD-0009 and
// BUKZ1ZXD-0011, already covered by the $100 row for Dec 2 and Dec 3; Damon, Nov 22 2026).
//
// Real Stripe shape (read Dec 5 2026, API 2026-09-30.preview, both of Regina's invoices):
//   invoice.status "paid", amount_paid 5000, no paid_out_of_band field, no top-level charge or
//   payment_intent. invoice.payments (only when expanded; GET /v1/invoice_payments?invoice=...)
//   holds TWO rows: { status: "paid", payment: { type: "payment_record", payment_record: "pr_..." } }
//   and the earlier card attempt { status: "canceled", payment: { type: "payment_intent", ... } }.
// So out of band = at least one paid invoice payment, and every PAID one is a payment record.
// Canceled card attempts are ignored.
//
// Pure and client-safe: no database, no Stripe.
import { isRentRowCovered, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";

const s = (v: unknown) => (v == null ? "" : String(v).trim());

/**
 * What the invoice payload itself says. true: marked paid out of band. false: a paid card or
 * bank payment is on it. null: the payload does not say (Stripe's events leave the payments
 * list out unless expanded), so ask Stripe.
 */
export function outOfBandFromPayload(invoice: any): boolean | null {
  if (invoice?.paid_out_of_band === true) return true;
  const list = invoice?.payments?.data ?? invoice?.invoice_payments?.data;
  if (Array.isArray(list) && list.some((r) => s(r?.status).toLowerCase() === "paid")) return outOfBandFromInvoicePayments(list);
  return null;
}

/**
 * Invoice payments (GET /v1/invoice_payments?invoice=in_...). Out of band when at least one
 * payment is paid and every paid one is a payment record with no charge or payment intent.
 * Canceled or open attempts (the card retry Stripe cancels when the invoice is marked paid)
 * do not count. An empty list, or no paid row, is not out of band.
 */
export function outOfBandFromInvoicePayments(list: readonly any[] | null | undefined): boolean {
  if (!Array.isArray(list) || !list.length) return false;
  const paid = list.filter((row) => {
    const st = s(row?.status).toLowerCase();
    // Older shapes carry no status on the row: treat it as paid.
    return st === "" || st === "paid";
  });
  if (!paid.length) return false;
  return paid.every((row) => {
    const p = row?.payment ?? row;
    return s(p?.type) === "payment_record" && !p?.charge && !p?.payment_intent;
  });
}

/**
 * Is the day (daily plan) or week the invoice bills already paid by OTHER rows? Read with the
 * shared ledger rule (rent-standing.ts isRentRowCovered), so a multi-day row counts for every
 * day it pays: Regina's $100 due Dec 2 at $50/day covers Dec 2 and Dec 3, and rows that name
 * their days ("for days: ...") cover exactly those days. Rows that carry this invoice are
 * left out, so the invoice never covers itself.
 */
export function invoiceDayCovered(args: {
  invoiceId: string;
  invoiceDue: string;
  amount: number;
  payments: readonly (StandingPayment & { stripeInvoiceId?: string | null })[];
  dailyPlan?: DailyRentPlan | null;
}): boolean {
  if (!(args.amount > 0) || !args.invoiceDue) return false;
  const others = args.payments.filter((p) => s(p.stripeInvoiceId) !== args.invoiceId);
  const asOpen: StandingPayment = { type: "rent", status: "failed", amount: args.amount, dueDate: args.invoiceDue, balanceDue: args.amount, lateFees: 0 } as StandingPayment;
  return isRentRowCovered(asOpen, others as StandingPayment[], { dailyPlan: args.dailyPlan ?? null });
}
