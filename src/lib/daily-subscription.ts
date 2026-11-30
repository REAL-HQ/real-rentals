// Daily autopay subscriptions (Regina, Nov 30 2026: a $50/day Stripe
// subscription replaced her paused weekly $350 one). A subscription invoice
// whose price bills every day is daily rent: the next payment is due the next
// ET day, not the invoice's period end + 7 days, and every notice says
// "daily rent". Pure; no database or Stripe access.
import { easternDateOf } from "@/lib/rent-reminders";
import { addDaysISO } from "@/lib/rent-standing";

export type InvoiceCadence = "daily" | "weekly";

const DAY_SECONDS = 86400;

function intervalOf(line: any): string | null {
  const raw =
    line?.price?.recurring?.interval ??
    line?.plan?.interval ??
    line?.pricing?.price_details?.price?.recurring?.interval ??
    null;
  return typeof raw === "string" ? raw.toLowerCase() : null;
}

function metadataOf(invoice: any): Record<string, unknown> {
  return {
    ...(invoice?.subscription_details?.metadata ?? {}),
    ...(invoice?.parent?.subscription_details?.metadata ?? {}),
    ...(invoice?.metadata ?? {}),
  };
}

/**
 * "daily" when the invoice bills a daily-interval price. Checked in order:
 * a line's recurring interval (older API versions expand it), the
 * subscription metadata reason (our daily links set reason daily_rent_autopay),
 * then a subscription line whose period is one day (newer API versions send
 * no interval on lines). Anything else is weekly, the old behavior.
 */
export function invoiceCadence(invoice: any): InvoiceCadence {
  if (!invoice || typeof invoice !== "object") return "weekly";
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  const intervals = lines.map(intervalOf).filter((x): x is string => !!x);
  if (intervals.length) return intervals.includes("day") ? "daily" : "weekly";
  const reason = String(metadataOf(invoice).reason ?? "").toLowerCase();
  if (/\bdaily/.test(reason)) return "daily";
  for (const line of lines) {
    const start = Number(line?.period?.start), end = Number(line?.period?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const span = end - start;
    if (span >= DAY_SECONDS * 0.5 && span <= DAY_SECONDS * 1.5) return "daily";
  }
  return "weekly";
}

/** The ET day a subscription invoice bills (when Stripe created it), the payments row's due_date. */
export function invoiceBillDay(invoice: any): string | null {
  const created = Number(invoice?.created);
  if (Number.isFinite(created) && created > 0) return easternDateOf(created);
  const start = Number(invoice?.period_start);
  if (Number.isFinite(start) && start > 0) return easternDateOf(start);
  return null;
}

/** next_payment_due after a paid daily invoice: the next ET day after the day it billed. */
export function nextDailyDue(invoice: any): string | null {
  const d = invoiceBillDay(invoice);
  return d ? addDaysISO(d, 1) : null;
}

/** "daily rent" / "weekly rent" for receipts, failure emails and staff alerts. */
export function rentReasonFor(cadence: InvoiceCadence): string {
  return cadence === "daily" ? "daily rent" : "weekly rent";
}

/** Staff bell titles: "Daily Rent Paid" / "Weekly Rent Failed". */
export function rentBellTitle(cadence: InvoiceCadence, status: "paid" | "failed"): string {
  return `${cadence === "daily" ? "Daily" : "Weekly"} Rent ${status === "paid" ? "Paid" : "Failed"}`;
}

/** Dollars one day of a daily invoice bills (its line unit amount, else what it collected). */
export function dailyRateOf(invoice: any): number | null {
  const lines: any[] = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  for (const line of lines) {
    const unit = Number(line?.price?.unit_amount ?? line?.plan?.amount ?? line?.pricing?.unit_amount_decimal);
    if (Number.isFinite(unit) && unit > 0) return Math.round(unit) / 100;
  }
  const paid = Number(invoice?.amount_paid ?? invoice?.amount_due ?? 0);
  return Number.isFinite(paid) && paid > 0 ? Math.round(paid) / 100 : null;
}

export type DailyPlanEntry = { dailyRate: number; startsOn: string; endsOn: string | null; note: string };

/**
 * The daily plan to save after a paid daily charge, or null to leave plans alone.
 * A plan already in force on `day` is kept as staff set it. Otherwise (no plan,
 * or one that ended, like Regina's Nov 16-28 plan) a new plan starts on `day`,
 * so days before it are never charged twice and the Due column, balances, late
 * fees and rent reminders all read the rental as daily.
 */
export function planAfterDailyCharge(
  existing: { dailyRate?: unknown; startsOn?: unknown; endsOn?: unknown } | null | undefined,
  rate: number | null,
  day: string | null,
  subscriptionId: string | null,
): DailyPlanEntry | null {
  if (!day || !(rate != null && rate > 0)) return null;
  const startsOn = typeof existing?.startsOn === "string" ? existing.startsOn.slice(0, 10) : null;
  const endsOn = typeof existing?.endsOn === "string" && existing.endsOn ? existing.endsOn.slice(0, 10) : null;
  const existingRate = Number(existing?.dailyRate);
  if (startsOn && startsOn <= day && (!endsOn || endsOn >= day) && Number.isFinite(existingRate) && existingRate > 0) return null;
  return {
    dailyRate: rate,
    startsOn: day,
    endsOn: null,
    note: `Daily autopay${subscriptionId ? ` ${subscriptionId}` : ""}: started by the first daily charge on ${day}.`,
  };
}
