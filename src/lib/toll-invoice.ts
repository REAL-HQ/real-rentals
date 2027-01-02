// A paid Stripe invoice for a toll is the toll's money, never rent (Schrita Thomas, Dec 16 2026).
//
// Why: staff bill a toll with a one-off Stripe invoice ("FDOT toll EC78YX (Nov 2-15)": billing reason
// manual, no subscription, no metadata). The invoice recorder wrote every paid invoice as a new Rent row,
// so her $32.62 toll showed as rent while the toll row and its toll charge stayed Due and she read as
// owing $32.62 she had paid.
//
// This module only decides: is the invoice a toll, and which open toll row does it pay. The writes are in
// toll-invoice.server.ts. Client-safe and pure: no database, no Stripe.
import { paymentCategory } from "@/lib/payment-category";
import { isOpenOneOffCharge, referenceNumbersOf, type SupersedeRow } from "@/lib/superseded-charges";

const s = (v: unknown) => (v == null ? "" : String(v).trim());
const cents = (v: unknown) => {
  const x = Number(v);
  return v == null || v === "" || !Number.isFinite(x) ? null : Math.round(x * 100);
};

/** What a Stripe invoice says about itself: its description and each line's description. */
export function invoiceText(invoice: any): string {
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : Array.isArray(invoice?.lines) ? invoice.lines : [];
  return [invoice?.description, ...lines.map((l) => l?.description)].map(s).filter(Boolean).join(" ");
}

/**
 * True for a one-off invoice staff made for a toll: not a subscription invoice, and its description or a
 * line names a toll. Rent invoices (subscription cycles, Payment Links for weeks) never match.
 */
export function isTollInvoice(invoice: any): boolean {
  if (!invoice) return false;
  const reason = s(invoice.billing_reason);
  if (reason.startsWith("subscription")) return false;
  const sub = invoice.subscription ?? invoice.parent?.subscription_details?.subscription ?? null;
  if (sub) return false;
  return /\btolls?\b/i.test(invoiceText(invoice));
}

/** Statuses an open toll row can be settled from. */
export const SETTLEABLE_TOLL_STATUSES: readonly string[] = ["upcoming", "current", "late", "overdue", "past_due", "failed", "unpaid"];

/**
 * The one open toll row of this rental a paid invoice settles: same rental, a toll, not already paid,
 * no Stripe invoice of its own yet, and the same amount to the cent. When several tie, the notice
 * number or plate named in the invoice text picks one; if that still leaves more than one, none is
 * picked (the caller records a Toll row instead, never Rent).
 */
export function pickOpenTollForInvoice(
  rows: readonly (SupersedeRow & { balance_due?: unknown; stripe_invoice_id?: unknown })[],
  input: { rentalId: string; amountCents: number; text: string },
): SupersedeRow | null {
  if (!(input.amountCents > 0)) return null;
  const candidates = rows.filter((r) => {
    if (!s(r.id) || s(r.rental_id) !== input.rentalId) return false;
    if (paymentCategory(r) !== "toll" || !isOpenOneOffCharge(r)) return false;
    if (s((r as any).stripe_invoice_id)) return false;
    const owed = cents((r as any).balance_due);
    return cents(r.amount) === input.amountCents || (owed != null && owed === input.amountCents);
  });
  if (candidates.length <= 1) return candidates[0] ?? null;
  const refs = referenceNumbersOf({ notes: input.text });
  const byRef = refs.length ? candidates.filter((r) => referenceNumbersOf(r).some((x) => refs.includes(x))) : [];
  if (byRef.length === 1) return byRef[0]!;
  const plates = (input.text.match(/\b[A-Z0-9]{5,8}\b/g) ?? []).filter((t) => /[A-Z]/.test(t) && /\d/.test(t));
  const byPlate = plates.length ? candidates.filter((r) => plates.some((pl) => `${s(r.reason)} ${s(r.notes)}`.toUpperCase().includes(pl))) : [];
  return byPlate.length === 1 ? byPlate[0]! : null;
}

/**
 * True for a toll invoice the app created itself (metadata reason toll_passthrough, e.g. the
 * $66.47 FDOT toll invoice for James Smith Jr, Jan 1 2027), whatever its description says.
 * Subscription invoices never match.
 */
export function isTollPassthroughInvoice(invoice: any): boolean {
  if (!invoice) return false;
  if (s(invoice.billing_reason).startsWith("subscription")) return false;
  if (invoice.subscription ?? invoice.parent?.subscription_details?.subscription ?? null) return false;
  const reasons = [invoice.metadata?.reason, invoice.parent?.subscription_details?.metadata?.reason].map((r) => s(r).toLowerCase());
  return reasons.includes("toll_passthrough");
}
