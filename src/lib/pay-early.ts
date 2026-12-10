// Pay Early: a renter on weekly autopay pays their next week now from the Driver
// Portal (Dolmar, Dec 10 2026, approved 10:51 AM ET via FLEET MANAGER).
//
// How the week is covered, so autopay never charges it twice:
//   1. the rent row for the next autopay week is written first (payments rule:
//      a charge exists before collection), due on the next charge date;
//   2. the saved card is charged once (collectRows: one attempt at a time);
//   3. the weekly subscription is moved out exactly one week with
//      trial_end = current period end + 7 days and proration none. Stripe bills
//      a $0 trial invoice at the old date (the webhook ignores $0 invoices) and
//      the next real charge is a week later, on the same weekday;
//   4. next_payment_due moves a week, an audit row and a staff bell are written.
// No customer credit is ever created (a credit could sit unused and lower later
// weekly charges), and no invoice needs marking paid outside Stripe.
// If the charge succeeded but Stripe refused the move, the row stays paid and
// staff get a bell to move autopay by hand; the reminders already skip the week
// (rent-period-covered.ts) and the draft hold can stop the renewal charge.
//
// Switch: Automations → Pay Early (Portal), key renter_pay_early. Off by default:
// Off hides the button and the server refuses.
//
// Pure and client-safe.

export const PAY_EARLY_SWITCH_KEY = "renter_pay_early";
export const PAY_EARLY_LABEL = "Pay Early";
/** The "?" popover: one short plain sentence, no dollar figures. */
export const PAY_EARLY_HELP = "Pay next week now and autopay skips that week.";
export const WEEK_SECONDS = 7 * 24 * 60 * 60;

/** "Dec 18, 2026" from an ISO date (YYYY-MM-DD). */
export function payEarlyDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function addDaysIso(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export type PayEarlyOffer =
  | { show: true; dueDate: string; nextChargeAfter: string; amountCents: number }
  | { show: false; reason: PayEarlyBlock };

export type PayEarlyBlock =
  | "off" | "no_rental" | "no_autopay" | "not_weekly" | "paused" | "no_card" | "processing"
  | "invoice_open" | "already_paid" | "no_rate" | "unavailable";

export const PAY_EARLY_BLOCK_MESSAGE: Record<PayEarlyBlock, string> = {
  off: "Pay Early is not available.",
  no_rental: "No active rental found.",
  no_autopay: "Pay Early needs weekly autopay.",
  not_weekly: "Pay Early is for weekly rent only.",
  paused: "Autopay is paused, so Pay Early is not available right now.",
  no_card: "No card on file.",
  processing: "A payment is still being confirmed. Please don't pay again.",
  invoice_open: "This week's charge has already started. Use Pay Now instead.",
  already_paid: "Next week is already paid.",
  no_rate: "Your weekly rate is not set. Please contact us.",
  unavailable: "Pay Early is not available right now. Please try again later.",
};

/** Subscription fields Pay Early reads (Stripe shape). */
export type PayEarlySub = {
  id: string;
  status?: string | null;
  pause_collection?: unknown;
  cancel_at_period_end?: boolean | null;
  cancel_at?: number | null;
  trial_end?: number | null;
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null; price?: { recurring?: { interval?: string | null; interval_count?: number | null } | null } | null; plan?: { interval?: string | null; interval_count?: number | null } | null }> } | null;
  metadata?: Record<string, string> | null;
};

/** When the subscription next charges (Unix seconds): trial end while trialing, else the period end. */
export function nextChargeAt(sub: PayEarlySub): number | null {
  const status = String(sub.status ?? "");
  const at = status === "trialing" && sub.trial_end ? sub.trial_end : sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
  return typeof at === "number" && at > 0 ? at : null;
}

export function isWeekly(sub: PayEarlySub): boolean {
  const item = sub.items?.data?.[0];
  const r = item?.price?.recurring ?? item?.plan ?? null;
  return (r?.interval ?? null) === "week" && Number(r?.interval_count ?? 1) === 1;
}

/** The Stripe update that moves the next charge out one week. Never prorates, never credits. */
export function shiftParams(sub: PayEarlySub, paidWeek: string, paymentId: string): { trial_end: number; proration_behavior: "none"; metadata: Record<string, string> } | null {
  const at = nextChargeAt(sub);
  if (!at) return null;
  return {
    trial_end: at + WEEK_SECONDS,
    proration_behavior: "none",
    metadata: { ...(sub.metadata ?? {}), pay_early_week: paidWeek, pay_early_payment: paymentId },
  };
}

/**
 * Whether the renter may Pay Early now, and for which week. `easternDate` turns
 * Unix seconds into an ET date. Pure: the caller reads the switch, the rental,
 * the subscription, its open/draft invoices and the paid rows.
 */
export function payEarlyOffer(args: {
  enabled: boolean;
  hasRental: boolean;
  weeklyRate: number;
  hasCard: boolean;
  processing: boolean;
  sub: PayEarlySub | null;
  /** The subscription has an open or draft invoice (this week's charge already started). */
  invoiceStarted: boolean;
  /** The week starting the next charge date is already paid (rent-period-covered.ts). */
  coveredFor: (dueDate: string) => boolean;
  easternDate: (unixSeconds: number) => string;
}): PayEarlyOffer {
  if (!args.enabled) return { show: false, reason: "off" };
  if (!args.hasRental) return { show: false, reason: "no_rental" };
  const sub = args.sub;
  if (!sub || !["active", "trialing"].includes(String(sub.status ?? ""))) return { show: false, reason: "no_autopay" };
  if (sub.pause_collection) return { show: false, reason: "paused" };
  if (sub.cancel_at_period_end || sub.cancel_at) return { show: false, reason: "no_autopay" };
  if (!isWeekly(sub)) return { show: false, reason: "not_weekly" };
  if (!(args.weeklyRate > 0)) return { show: false, reason: "no_rate" };
  if (!args.hasCard) return { show: false, reason: "no_card" };
  if (args.processing) return { show: false, reason: "processing" };
  if (args.invoiceStarted) return { show: false, reason: "invoice_open" };
  const at = nextChargeAt(sub);
  if (!at) return { show: false, reason: "no_autopay" };
  const dueDate = args.easternDate(at);
  if (args.coveredFor(dueDate)) return { show: false, reason: "already_paid" };
  return { show: true, dueDate, nextChargeAfter: addDaysIso(dueDate, 7), amountCents: Math.round(args.weeklyRate * 100) };
}

export function payEarlyConfirmText(o: { dueDate: string; nextChargeAfter: string }): string {
  return `Pay for the week of ${payEarlyDate(o.dueDate)} now. Your card on file is charged today, and autopay moves to ${payEarlyDate(o.nextChargeAfter)}.`;
}
