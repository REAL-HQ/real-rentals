// Writes for a paid toll invoice (toll-invoice.ts decides): settle the open toll row it pays and mark the
// toll charge behind that row paid. Never inserts. Returns null when no single open toll row matches, and
// the caller records the money as a Toll row (never Rent).
import { pickOpenTollForInvoice, SETTLEABLE_TOLL_STATUSES } from "@/lib/toll-invoice";

type Admin = any;

export type PaidTollInvoice = {
  invoiceId: string;
  amountCents: number;
  text: string;
  /** ET day the invoice was paid (YYYY-MM-DD). */
  paidDate: string;
  paymentMethod: string | null;
  /** The invoice's Stripe columns (stripe_invoice_id, receipt urls, charge and intent ids, stripe_paid_at). */
  stripeFields: Record<string, unknown>;
};

export type SettledToll = { paymentId: string; tollChargeIds: string[] };

/**
 * Settle the open toll row this paid invoice pays. The update is guarded on the status that was read and on the
 * row having no invoice yet, so a replayed event, a staff edit in between or the nightly import never writes twice. A database error throws, so the webhook answers Stripe with a failure and the event is retried.
 */
export async function settleTollInvoice(admin: Admin, rentalId: string, paid: PaidTollInvoice): Promise<SettledToll | null> {
  const found = await admin.from("payments")
    .select("id, type, reason, notes, status, amount, balance_due, rental_id, driver_id, due_date, created_at, stripe_invoice_id")
    .eq("rental_id", rentalId).eq("type", "toll").in("status", [...SETTLEABLE_TOLL_STATUSES]);
  if (found?.error) throw new Error(found.error.message ?? "toll rows");
  const pick = pickOpenTollForInvoice((found?.data ?? []) as any[], { rentalId, amountCents: paid.amountCents, text: paid.text }) as any;
  if (!pick) return null;
  const stripe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(paid.stripeFields)) if (k.startsWith("stripe_") && v != null && v !== "") stripe[k] = v;
  const note = `${String(pick.notes ?? "").trim()} Paid ${paid.paidDate} on Stripe invoice ${paid.invoiceId}; settled on this toll, not recorded as rent.`.trim().slice(0, 2000);
  const u = await admin.from("payments").update({
    ...stripe,
    status: "paid",
    balance_due: 0,
    paid_date: paid.paidDate,
    payment_method: paid.paymentMethod,
    failure_reason: null,
    notified_status: "paid",
    notes: note,
  }).eq("id", pick.id).eq("status", pick.status).is("stripe_invoice_id", null).select("id");
  if (u?.error) throw new Error(u.error.message ?? "toll row update");
  const paymentId = u?.data?.[0]?.id as string | undefined;
  if (!paymentId) return null;
  // The toll charge behind the row (toll_charges.payment_id): Paid with it.
  const charge = await admin.from("toll_charges").update({ status: "paid" }).eq("payment_id", paymentId).neq("status", "paid").neq("status", "void").select("id");
  if (charge?.error) console.error("[toll-invoice] toll charge not marked paid", charge.error.message ?? charge.error);
  return { paymentId, tollChargeIds: ((charge?.data ?? []) as any[]).map((c) => String(c.id)) };
}
