/**
 * One Number (plan step 4, Dolmar t985u, Dec 4 2026). Pure. The money in for
 * any date range, on the same rules as the Earnings hub and Payments: the
 * shared collectedOn rule (paid and refunded rows, net of refunds, on the
 * Eastern paid day), Reservation Fees in, deposits out, bucketed exactly like
 * the hub (Rent, Reservations, Incidentals, Other).
 *
 * The Overview Revenue card always shows this figure. Stripe no longer swaps
 * in its own net (after fees), which is what made the card disagree with the
 * hub and Payments. Stripe is now a check on the figure: the recorded money
 * that went through Stripe should equal what Stripe collected.
 */
import { collectedOn } from "@/lib/money-rules";
import { paymentCategory } from "@/lib/payment-category";
import { revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";
import { EARNINGS_BUCKETS, earningsBucket, isOneDayRentFee, type EarningsBucketCents } from "@/lib/earnings-hub";

export type RangeRow = {
  id?: unknown;
  status?: unknown; type?: unknown; reason?: unknown; notes?: unknown;
  paid_date?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown; late_fees?: unknown;
  stripe_payment_intent_id?: unknown; stripe_invoice_id?: unknown;
};

export type RangeEarnings = {
  totalCents: number;
  buckets: EarningsBucketCents;
  /**
   * The part of the money collected recorded against a Stripe charge or invoice, as Stripe collected it
   * (toll and ticket bills included), so it can be checked against Stripe. It is not part of totalCents.
   */
  stripeLinkedCents: number;
  /** Toll and ticket money collected that is not revenue (only our fee on it is). Left out of totalCents. */
  passThroughCents: number;
  count: number;
};

export function earningsInRange(rows: readonly RangeRow[], from: string, through: string, passThrough?: PassThroughIndex | null): RangeEarnings {
  const buckets: EarningsBucketCents = { rent: 0, reservation: 0, reimbursements: 0, other: 0 };
  let totalCents = 0;
  let stripeLinkedCents = 0;
  let passThroughCents = 0;
  let count = 0;
  for (const row of rows) {
    const got = collectedOn(row);
    if (!got || got.day < from || got.day > through) continue;
    const category = isOneDayRentFee(row) ? "rent" : paymentCategory(row);
    if (category === "deposit") continue;
    const collected = Math.round(got.net * 100);
    // Toll and ticket money counts only our fee (lib/pass-through.ts).
    const amount = Math.round(Number(row.amount ?? 0) * 100);
    const cents = revenueCentsOfCollected({ id: row.id == null ? null : String(row.id), type: row.type == null ? null : String(row.type), notes: row.notes == null ? null : String(row.notes) }, Number.isFinite(amount) ? amount : collected, collected, passThrough);
    passThroughCents += collected - cents;
    buckets[earningsBucket(category)] += cents;
    totalCents += cents;
    if (row.stripe_payment_intent_id || row.stripe_invoice_id) stripeLinkedCents += collected;
    count += 1;
  }
  return { totalCents, buckets, stripeLinkedCents, passThroughCents, count };
}

/** "Rent $6,225 · Reservations $300 · Incidentals $135": non-zero buckets in hub order and labels. */
export function rangeBucketLine(buckets: EarningsBucketCents, format: (cents: number) => string): string {
  return EARNINGS_BUCKETS.filter((b) => buckets[b.id] !== 0).map((b) => `${b.label} ${format(buckets[b.id])}`).join(" · ");
}

export type StripeCheck =
  | { status: "unverified" }
  | { status: "match"; stripeCents: number }
  | { status: "differs"; stripeCents: number; diffCents: number };

type StripeTotals = { currency: string; gross: number; refunds: number };

/**
 * Compare the Stripe-linked part of the figure with what Stripe collected
 * (gross less refunds, before fees, USD only). Unverified when Stripe is
 * loading, failed, incomplete or not USD. Never changes the figure itself.
 */
export function stripeCheck(stripeLinkedCents: number | null, report: { collectionsComplete: boolean; totals: StripeTotals[] | null } | null | undefined): StripeCheck {
  if (stripeLinkedCents == null || !report || !report.collectionsComplete || !report.totals) return { status: "unverified" };
  if (report.totals.some((t) => t.currency.toLowerCase() !== "usd" || !Number.isFinite(t.gross) || !Number.isFinite(t.refunds))) return { status: "unverified" };
  const stripeCents = report.totals.reduce((s, t) => s + t.gross - t.refunds, 0);
  const diffCents = stripeLinkedCents - stripeCents;
  return Math.abs(diffCents) <= 1 ? { status: "match", stripeCents } : { status: "differs", stripeCents, diffCents };
}

export const STRIPE_CHECK_BADGE: Record<StripeCheck["status"], string> = { match: "Matches Stripe", differs: "Check Stripe", unverified: "Recorded" };
