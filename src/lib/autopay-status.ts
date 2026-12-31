// Autopay On / Off and the next autopay charge date: one rule for every page
// that shows them (Bookings row and detail, renter profile, Payments, Overview,
// Driver Portal).
//
// The next charge is when Stripe will next charge the card. It is not the Due
// date: a renter can owe Nov 30 (Due / Overdue) while autopay first charges
// Dec 2 (Regina, Dec 1 2026: a subscription in trial until Dec 2 read as
// "Next Charge Nov 30" because next_payment_due was shown as the charge date).
//
// Order:
//  1. rentals.autopay_next_charge_on, which the payments webhook keeps on the
//     subscription's trial_end / current_period_end (customer.subscription.*,
//     invoice.paid). Used while it is today or later.
//  2. Otherwise computed from the plan: the first rent date not already paid,
//     never in the past. Autopay does not charge days already owed, so an owed
//     past day moves to the next date not yet charged (tomorrow on a daily plan,
//     the next week on a weekly one).
import { easternDateOf } from "@/lib/rent-reminders";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = String(v).slice(0, 10);
  return ISO_DAY.test(d) ? d : null;
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Autopay is On when Stripe has a live subscription linked to the rental (autopay_active and stripe_subscription_id). */
export function isAutopayOn(r: { autopayActive?: boolean | null; stripeSubscriptionId?: string | null } | null | undefined): boolean {
  return Boolean(r?.autopayActive && r?.stripeSubscriptionId);
}

export type NextChargeInput = {
  autopay: boolean;
  today: string;
  cadence: "weekly" | "daily";
  /** rentals.autopay_next_charge_on (webhook-synced from Stripe). */
  storedNextChargeOn?: string | null;
  /** The ledger's next rent date (first unpaid day or week). */
  nextRentDue: string | null;
  /** The ledger's next rent not charged yet (date after today). */
  upcomingDate?: string | null;
  /** Last day of a daily plan, when it ends. */
  dailyEndsOn?: string | null;
};

/** The next date autopay will charge, YYYY-MM-DD (ET), or null when autopay is off or nothing is scheduled. */
export function autopayNextCharge(input: NextChargeInput): string | null {
  if (!input.autopay) return null;
  const today = day(input.today);
  if (!today) return null;
  const stored = day(input.storedNextChargeOn);
  if (stored && stored >= today) return stored;
  const next = day(input.nextRentDue);
  const upcoming = day(input.upcomingDate);
  let date: string | null;
  if (input.cadence === "daily") {
    date = next && next > today ? next : upcoming ?? addDays(today, 1);
    const ends = day(input.dailyEndsOn);
    if (ends && date > ends) return null;
  } else {
    date = next && next >= today ? next : upcoming && upcoming >= today ? upcoming : null;
  }
  return date;
}

/** "Dec 2, 2026". */
export function formatChargeDate(value: string | null | undefined): string {
  const d = day(value);
  if (!d) return "Not Set";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
}

/** "Dec 2": the short form for a table row. */
export function formatChargeDateShort(value: string | null | undefined): string {
  const d = day(value);
  if (!d) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
}

/** Bookings row indicator: "Autopay On · Dec 2", "Autopay On", or null when autopay is off. */
export function autopayRowLabel(autopay: boolean, nextCharge: string | null | undefined): string | null {
  if (!autopay) return null;
  const short = formatChargeDateShort(nextCharge);
  return short ? `Autopay On · ${short}` : "Autopay On";
}

const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Booking detail and renter profile: "Autopay On · Next Charge Dec 2, 2026 · $50.00/Day",
 * "Autopay On · Next Charge Dec 7, 2026 · $350.00", or "Autopay Off".
 */
export function autopayDetailLabel(input: { autopay: boolean; nextCharge: string | null | undefined; weeklyRate?: number | null; dailyRate?: number | null }): string {
  if (!input.autopay) return "Autopay Off";
  const date = formatChargeDate(input.nextCharge);
  if (input.dailyRate != null && Number(input.dailyRate) > 0) return `Autopay On · Next Charge ${date} · ${usd(Number(input.dailyRate))}/Day`;
  const rate = input.weeklyRate == null || !Number.isFinite(Number(input.weeklyRate)) ? "" : ` · ${usd(Number(input.weeklyRate))}`;
  return `Autopay On · Next Charge ${date}${rate}`;
}

type AutopaySubLike = {
  status?: string | null;
  collection_method?: string | null;
  pause_collection?: unknown;
};

/** pause_collection.resumes_at (Unix seconds) when the pause ends on its own, else null. */
export function pauseResumesAt(sub: { pause_collection?: unknown } | null | undefined): number | null {
  const pc = sub?.pause_collection as { resumes_at?: unknown } | null | undefined;
  if (!pc || typeof pc !== "object") return null;
  const at = Number(pc.resumes_at ?? 0);
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** Seconds in one billing interval (day / week, times interval_count), or null for anything else. */
export function billingIntervalSeconds(sub: { items?: { data?: Array<{ price?: { recurring?: { interval?: string | null; interval_count?: number | null } | null } | null; plan?: { interval?: string | null; interval_count?: number | null } | null }> } | null } | null | undefined): number | null {
  const item = sub?.items?.data?.[0];
  const r = item?.price?.recurring ?? item?.plan ?? null;
  const count = Math.max(1, Number(r?.interval_count ?? 1) || 1);
  if (r?.interval === "week") return 7 * 86400 * count;
  if (r?.interval === "day") return 86400 * count;
  return null;
}

/**
 * While collection is paused until resumes_at, every renewal before then is voided
 * (or held as a draft) and not charged. The next real charge is the first period
 * boundary at or after the resume time (Lisette, Dec 31 2026: period end Jan 1, resumes
 * Jan 1 12 PM ET, so the Jan 1 renewal is voided and Jan 8 charges). Null when the pause
 * has no resume date or the interval is unknown.
 */
export function nextChargeAtAfterPause(periodEnd: number | null | undefined, resumesAt: number | null, intervalSeconds: number | null): number | null {
  if (!resumesAt || !intervalSeconds || typeof periodEnd !== "number" || !(periodEnd > 0)) return null;
  let at = periodEnd;
  for (let i = 0; i < 520 && at < resumesAt; i++) at += intervalSeconds;
  return at >= resumesAt ? at : null;
}

/**
 * Autopay stays On while Stripe is still auto-collecting, including past_due
 * (a failed charge Stripe will retry) and a pause_collection that resumes on its
 * own (a prepaid or held week). Off only when the subscription is canceled,
 * expired, paused with no resume date, or no longer collecting.
 *
 * unpaid is On only when collection_method is charge_automatically and
 * pause_collection is not set. incomplete and any other status default Off.
 */
export function autopayActiveFromSubscription(sub: AutopaySubLike | null | undefined): boolean {
  if (!sub) return false;
  const status = String(sub.status ?? "");
  if (status === "canceled" || status === "incomplete_expired" || status === "paused") return false;
  // A pause with a resume date holds a cycle or two (a prepaid week, an arrangement) and
  // then Stripe charges again on its own: Autopay stays On. An open-ended pause is Off.
  if (sub.pause_collection && !pauseResumesAt(sub)) return false;
  if (status === "active" || status === "trialing" || status === "past_due") return true;
  if (status === "unpaid") return sub.collection_method === "charge_automatically";
  return false;
}

type SubLike = {
  status?: string | null;
  trial_end?: number | null;
  current_period_end?: number | null;
  cancel_at_period_end?: boolean | null;
  pause_collection?: unknown;
  items?: { data?: Array<{ current_period_end?: number | null; price?: { recurring?: { interval?: string | null; interval_count?: number | null } | null } | null; plan?: { interval?: string | null; interval_count?: number | null } | null }> } | null;
};

/**
 * The ET date a Stripe subscription will next charge, for rentals.autopay_next_charge_on.
 * Trialing: trial_end. Active or past due: the current period end. Paused until a resume
 * date: the first renewal on or after it. Null when it will not charge again (canceled,
 * ending at period end, paused with no resume date, incomplete).
 */
export function nextChargeOnFromSubscription(sub: SubLike | null | undefined): string | null {
  if (!sub) return null;
  const status = String(sub.status ?? "");
  if (!["trialing", "active", "past_due"].includes(status)) return null;
  if (sub.cancel_at_period_end) return null;
  const at = status === "trialing" && sub.trial_end
    ? sub.trial_end
    : sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
  if (sub.pause_collection) {
    // Paused for a cycle or two: the first renewal Stripe will actually charge. Open-ended: none.
    const after = nextChargeAtAfterPause(typeof at === "number" ? at : null, pauseResumesAt(sub), billingIntervalSeconds(sub));
    return after ? easternDateOf(after) : null;
  }
  return typeof at === "number" && at > 0 ? easternDateOf(at) : null;
}
