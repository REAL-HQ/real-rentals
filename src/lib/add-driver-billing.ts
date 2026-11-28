/**
 * Add Driver weekly billing rules (Dolmar, Nov 28 2026). Client-safe: copy,
 * statuses and the start-date rule. No database, no Stripe.
 *
 * Design: approving a request copies the driver into rental_additional_drivers
 * and adds a $100/Week line to the rental's weekly Stripe subscription with
 * proration off. The renter already paid the first week by Checkout, so the
 * weekly line must not bill again inside that week:
 *
 *   prepaidThrough = paid_at + 7 days
 *   next renewal at or after prepaidThrough  -> add the line now (it bills on
 *                                               that renewal)
 *   next renewal before prepaidThrough       -> wait (status Scheduled). The
 *                                               first invoice paid after the
 *                                               approval adds the line, so the
 *                                               first $100 bills on the renewal
 *                                               after that, which is at or after
 *                                               prepaidThrough.
 *
 * So the first weekly $100 is always on the first renewal on or after the end of
 * the prepaid week. No staff step. Stop Billing removes the line (no proration).
 * Copy rules: Title Case labels, no em dashes, never "deposit", never an insurer.
 */

export const ADD_DRIVER_BILLING_STATUSES = ["none", "billed", "scheduled", "failed", "stopped"] as const;
export type AddDriverBillingStatus = (typeof ADD_DRIVER_BILLING_STATUSES)[number];

export const ADD_DRIVER_BILLING_LABEL: Record<AddDriverBillingStatus, string> = {
  none: "Not Billed",
  billed: "Billed",
  scheduled: "Starts Later",
  failed: "Needs Retry",
  stopped: "Stopped",
};

export const ADD_DRIVER_PREPAID_DAYS = 7;
export const ADD_DRIVER_PREPAID_MS = ADD_DRIVER_PREPAID_DAYS * 24 * 60 * 60 * 1000;
/** Subscription item and invoice line name. */
export const ADD_DRIVER_LINE_NAME = "Add Driver $100/Week";

export function isAddDriverBillingStatus(v: unknown): v is AddDriverBillingStatus {
  return typeof v === "string" && (ADD_DRIVER_BILLING_STATUSES as readonly string[]).includes(v);
}

/** When the prepaid first week ends. Null when the request was never paid. */
export function prepaidThrough(paidAtIso: string | null | undefined): number | null {
  const t = Date.parse(String(paidAtIso ?? ""));
  return Number.isFinite(t) ? t + ADD_DRIVER_PREPAID_MS : null;
}

export type StartDecision =
  | { when: "now"; firstChargeMs: number }
  | { when: "scheduled"; firstChargeMs: number | null };

/**
 * nextRenewalMs: when the subscription next renews (null when unknown).
 * A line added now bills on that renewal, so it may only be added now when that
 * renewal is not inside the prepaid week. Unknown renewal waits, never double bills.
 */
export function decideBillingStart(input: { prepaidThroughMs: number; nextRenewalMs: number | null }): StartDecision {
  const { prepaidThroughMs, nextRenewalMs } = input;
  if (nextRenewalMs == null) return { when: "scheduled", firstChargeMs: null };
  if (nextRenewalMs >= prepaidThroughMs) return { when: "now", firstChargeMs: nextRenewalMs };
  return { when: "scheduled", firstChargeMs: nextRenewalMs + 7 * 24 * 60 * 60 * 1000 };
}

function dateLabel(ms: number | null): string | null {
  if (ms == null || !Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date(ms));
}

export function usd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export type BillingOutcome = {
  status: AddDriverBillingStatus;
  cents: number;
  /** First weekly charge, epoch ms. Null when unknown or not billed. */
  firstChargeMs: number | null;
  /** Staff-facing reason when status is failed. */
  note: string | null;
};

/** What staff see after Approve or Bill Now. Replaces the old "add it by hand" reminder. */
export function billingConfirmation(o: BillingOutcome): string {
  const amount = `${usd(o.cents)}/Week`;
  const first = dateLabel(o.firstChargeMs);
  switch (o.status) {
    case "billed":
      return first
        ? `Driver Approved. ${amount} added to weekly billing, first charge ${first}.`
        : `Driver Approved. ${amount} added to weekly billing.`;
    case "scheduled":
      return first
        ? `Driver Approved. ${amount} starts with the first charge after the prepaid week, ${first}.`
        : `Driver Approved. ${amount} starts with the first charge after the prepaid week.`;
    case "stopped":
      return `${amount} billing stopped. The driver is removed from weekly billing.`;
    case "failed":
      return `Driver Approved. ${amount} was not added to weekly billing. ${o.note ?? "Press Bill Weekly to retry."}`;
    default:
      return "Driver Approved. Nothing was billed.";
  }
}

/** One line under a request on the staff list. */
export function billingLine(o: { status: AddDriverBillingStatus; cents: number; note: string | null; startAtMs?: number | null }): string {
  const amount = `${usd(o.cents)}/Week`;
  if (o.status === "billed") return `${amount} on weekly billing.`;
  if (o.status === "scheduled") {
    const d = dateLabel(o.startAtMs ?? null);
    return d ? `${amount} starts after the prepaid week ends ${d}.` : `${amount} starts after the prepaid week.`;
  }
  if (o.status === "stopped") return `${amount} billing stopped.`;
  if (o.status === "failed") return o.note ? `${amount} not billed. ${o.note}` : `${amount} not billed.`;
  return "";
}
