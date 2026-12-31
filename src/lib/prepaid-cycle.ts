// Prepaid rent weeks from a one-time Payment Link: let the weekly subscription skip
// them on its own (Lisette Ponce, Dec 2026: she pays the next week early by link,
// and staff had to hold each renewal by hand with pause_collection).
//
// Rule: after a rent payment is recorded, count the weeks starting at the
// subscription's next charge that the site already shows paid in full
// (rent-period-covered.ts, the same check the reminders use). Move the next
// charge out that many weeks with trial_end and no proration, the same Stripe
// move Pay Early makes (pay-early.ts). If Stripe already drafted (or opened)
// the renewal for a covered week, that invoice is marked paid out of band
// instead, and the webhook closes its row as void so the money counts once.
//
// Never a customer credit (it could sit unused, or be eaten by a late-fee or
// toll invoice), never a refund, never a pause. Re-running is safe: once moved,
// the next charge lands on a week that is not covered, so nothing moves again.
//
// Pure and client-safe.
import { addDaysIso, isWeekly, nextChargeAt, WEEK_SECONDS, type PayEarlySub } from "@/lib/pay-early";

export const PREPAID_SHIFT_SWITCH_KEY = "prepaid_link_autopay_shift";
/** Most weeks one payment may move autopay. */
export const PREPAID_MAX_WEEKS = 8;
/** Stripe drafts a renewal at the period end; closer than this, the draft path decides. */
export const PREPAID_MIN_LEAD_SECONDS = 15 * 60;

export type PendingRenewal = { id: string; status: string; amountDue: number; amountPaid: number; createdAt: number; billingReason?: string | null };

export type PrepaidSkip =
  | "no_subscription" | "not_collecting" | "paused" | "canceling" | "not_weekly"
  | "no_next_charge" | "not_covered" | "too_close";

export type PrepaidPlan =
  | {
      action: "apply";
      /** Draft or open renewal for a covered week: mark it paid out of band. */
      settleInvoiceId: string | null;
      settleWeek: string | null;
      /** Weeks the next charge moves out (0 when only the invoice is settled). */
      shiftWeeks: number;
      /** The covered weeks the move skips, oldest first. */
      skippedWeeks: string[];
      /** Unix seconds of the new next charge (trial_end), or null when not moved. */
      trialEnd: number | null;
      /** ET date autopay will next charge after this. */
      nextChargeOn: string | null;
    }
  | { action: "none"; reason: PrepaidSkip };

/** An unpaid renewal Stripe has drafted or opened for this subscription (not a late-fee or one-off invoice). */
export function pendingRenewal(invoices: readonly PendingRenewal[]): PendingRenewal | null {
  const open = invoices
    .filter((i) => (i.status === "draft" || i.status === "open") && i.amountDue > 0 && !(i.amountPaid > 0))
    .filter((i) => !i.billingReason || i.billingReason === "subscription_cycle")
    .sort((a, b) => b.createdAt - a.createdAt);
  return open[0] ?? null;
}

export function prepaidCyclePlan(args: {
  sub: PayEarlySub | null;
  /** Is the rent week starting on this ET date already paid in full on the site? */
  coveredFor: (dueDate: string) => boolean;
  easternDate: (unixSeconds: number) => string;
  /** pendingRenewal(...) for the subscription, or null. */
  pending?: PendingRenewal | null;
  nowSeconds: number;
  maxWeeks?: number;
}): PrepaidPlan {
  const sub = args.sub;
  if (!sub?.id) return { action: "none", reason: "no_subscription" };
  if (!["active", "trialing", "past_due"].includes(String(sub.status ?? ""))) return { action: "none", reason: "not_collecting" };
  // Staff already hold this cycle by hand; never stack a move on a pause.
  if (sub.pause_collection) return { action: "none", reason: "paused" };
  if (sub.cancel_at_period_end || sub.cancel_at) return { action: "none", reason: "canceling" };
  if (!isWeekly(sub)) return { action: "none", reason: "not_weekly" };
  const maxWeeks = Math.max(1, Math.min(args.maxWeeks ?? PREPAID_MAX_WEEKS, PREPAID_MAX_WEEKS));

  let settleInvoiceId: string | null = null;
  let settleWeek: string | null = null;
  const pending = args.pending ?? null;
  if (pending) {
    const week = args.easternDate(pending.createdAt);
    if (args.coveredFor(week)) { settleInvoiceId = pending.id; settleWeek = week; }
  }

  const at = nextChargeAt(sub);
  if (!at) return settleInvoiceId ? apply(settleInvoiceId, settleWeek, [], null, null) : { action: "none", reason: "no_next_charge" };
  const first = args.easternDate(at);
  const skipped: string[] = [];
  for (let w = first; skipped.length < maxWeeks && w !== settleWeek && args.coveredFor(w); w = addDaysIso(w, 7)) skipped.push(w);
  if (!skipped.length) {
    return settleInvoiceId ? apply(settleInvoiceId, settleWeek, [], null, args.easternDate(at)) : { action: "none", reason: "not_covered" };
  }
  // Too close to the renewal: Stripe may be drafting it now; the draft path (invoice.created) settles it.
  if (at - args.nowSeconds < PREPAID_MIN_LEAD_SECONDS) {
    return settleInvoiceId ? apply(settleInvoiceId, settleWeek, [], null, null) : { action: "none", reason: "too_close" };
  }
  const trialEnd = at + skipped.length * WEEK_SECONDS;
  return apply(settleInvoiceId, settleWeek, skipped, trialEnd, args.easternDate(trialEnd));
}

function apply(settleInvoiceId: string | null, settleWeek: string | null, skippedWeeks: string[], trialEnd: number | null, nextChargeOn: string | null): PrepaidPlan {
  return { action: "apply", settleInvoiceId, settleWeek, shiftWeeks: skippedWeeks.length, skippedWeeks, trialEnd, nextChargeOn };
}

/** The Stripe update that moves the next charge past the prepaid weeks. Never prorates, never credits. */
export function prepaidShiftParams(sub: PayEarlySub, trialEnd: number, weeks: string[], paymentId: string): { trial_end: number; proration_behavior: "none"; metadata: Record<string, string> } {
  return {
    trial_end: trialEnd,
    proration_behavior: "none",
    metadata: { ...(sub.metadata ?? {}), prepaid_weeks: weeks.join(",").slice(0, 450), prepaid_payment: paymentId },
  };
}
