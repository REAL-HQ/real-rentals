// An invoice staff marked "paid out of band" in Stripe for a week the renter already paid
// another way (a Payment Link, cash). The money was recorded once, on the paid row for
// that week; the invoice's own paid event must not record it a second time.
//
// Why: Real Rentals marks the old subscription invoice paid out of band (never void) after a
// renter pays a separate link. Without this check the invoice.paid event wrote a second
// paid rent row for the same week (Damon, Nov 22 2026 and Dec 4 2026), doubling revenue and
// emailing a receipt nobody approved.
//
// Pure and client-safe: no database, no Stripe.

const s = (v: unknown) => (v == null ? "" : String(v).trim());
const day = (v: unknown) => (/^(\d{4}-\d{2}-\d{2})/.exec(s(v)) ?? [])[1] ?? null;
const SPAN = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Rent statuses that mean the money was collected (a fully refunded row collected nothing). */
export const COLLECTED_RENT_STATUSES: readonly string[] = ["paid", "partially_refunded"];

/**
 * What the invoice payload itself says. true: marked paid out of band. false: a card
 * or bank payment is named on it. null: the payload does not say (Stripe's 2026 events
 * leave the payments list out), so ask Stripe.
 */
export function outOfBandFromPayload(invoice: any): boolean | null {
  if (invoice?.paid_out_of_band === true) return true;
  const list = invoice?.payments?.data ?? invoice?.invoice_payments?.data;
  if (Array.isArray(list) && list.length) return outOfBandFromInvoicePayments(list);
  return null;
}

/**
 * Invoice payments (GET /v1/invoice_payments?invoice=in_...). Out of band means every
 * payment on the invoice is a payment record (money recorded outside Stripe), and none is a
 * charge or a payment intent. An empty list says nothing, so it is not out of band.
 */
export function outOfBandFromInvoicePayments(list: readonly any[] | null | undefined): boolean {
  if (!Array.isArray(list) || !list.length) return false;
  return list.every((row) => {
    const p = row?.payment ?? row;
    const type = s(p?.type);
    const hasCard = !!(p?.charge || p?.payment_intent);
    return type === "payment_record" && !hasCard;
  });
}

/**
 * Does a paid rent row belong to the week (weekly) or day (daily) the invoice bills?
 * A weekly invoice's due date is the day Stripe created it; the paid row for the same
 * week is dated within two days of it (week-calendar.ts uses the same window).
 */
export function sameBilledPeriod(rowDue: unknown, invoiceDue: unknown, cadence: "weekly" | "daily"): boolean {
  const a = day(rowDue);
  const b = day(invoiceDue);
  if (!a || !b) return false;
  return Math.abs(SPAN(a, b)) <= (cadence === "daily" ? 0 : 2);
}

export type PaidWeekRow = { id?: unknown; type?: unknown; status?: unknown; due_date?: unknown; stripe_invoice_id?: unknown };

/** The paid rent row, from another payment, that already covers what this invoice bills. */
export function paidRowCoveringInvoice(
  rows: readonly PaidWeekRow[],
  args: { invoiceId: string; invoiceDue: string | null; cadence: "weekly" | "daily" },
): PaidWeekRow | null {
  for (const r of rows) {
    if (s(r.type || "rent").toLowerCase() !== "rent") continue;
    if (!COLLECTED_RENT_STATUSES.includes(s(r.status).toLowerCase())) continue;
    if (s(r.stripe_invoice_id) === args.invoiceId) continue;
    if (sameBilledPeriod(r.due_date, args.invoiceDue, args.cadence)) return r;
  }
  return null;
}
