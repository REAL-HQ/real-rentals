/**
 * Earnings self-check. Pure. Each mismatch is one short sentence.
 */
export type ConsistencyMismatch = { check: string; detail: string };

export type ConsistencyInput = {
  revenueCents: number;
  passThroughCents: number;
  paymentsCollectedCents: number;
  stripeGrossCents: number;
  manualPaymentsCents: number;
  overviewRevenueCents: number;
  overviewExpensesCents: number;
  overviewNetCents: number;
  carTotalRevenueCents: number;
  carTotalExpensesCents: number;
  carTotalNetCents: number;
  expensesPageRevenueCents: number;
  expensesPageExpensesCents: number;
  expensesPageNetCents: number;
  calendarProjectedCents: number;
  calendarCollectedCents: number;
  calendarRemainingCents: number;
  calendarCashCents: number;
  overviewUpcomingCents: number;
  paymentsUpcomingCents: number;
  /** Pass-through principal inside Payments Upcoming. Overview Upcoming counts only our fee. */
  upcomingPassThroughCents?: number;
  /**
   * Payments Upcoming is always today's month, from today to month end. Overview Upcoming is the period in view.
   * They describe the same money only when the period runs from today (or earlier) through the end of today's month.
   * False for a past month or year, a future period, and a week: then the Upcoming check is skipped.
   */
  upcomingComparable?: boolean;
  /**
   * Payments calendar, header vs day cells. Header Collected is cash by paid date; day "Paid" pills are by due date.
   * The Week Totals bridge the two (Incl./Excl. month-boundary notes), so the Week Totals must add up to header Collected.
   * Header Projected is header Collected plus Remaining, and Remaining is the sum of the day Due/Overdue amounts.
   */
  calendarWeekTotalsCollectedCents?: number;
  calendarDaysRemainingCents?: number;
  /** Unpaid "Late Fee" items on the calendar in the period, and the late fees the ledger (Bookings, Overview, profiles) owes for due dates in the period. */
  calendarLateFeeUnpaidCents?: number;
  ledgerLateFeeUnpaidCents?: number;
};

/** True when the period in view holds all of Payments Upcoming: it starts on or before today and ends on or after today's month end. */
export function upcomingComparable(from: string, through: string, today: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(from) || !day.test(through) || !day.test(today)) return false;
  const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const monthEnd = today.slice(0, 7) + "-" + String(lastDay).padStart(2, "0");
  return from <= today && through >= monthEnd;
}

import { paymentPassThrough, type PassThroughIndex } from "./pass-through";

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/** Pass-through principal on collected toll and ticket payments. Extra rent is not pass-through. */
export function collectedPassThroughCents(
  payments: readonly { id?: string | null; type?: unknown; notes?: unknown; amount?: number | string | null; status?: string | null; paidDate?: string | null; paid_date?: string | null; netCollected?: number | string | null; net_collected?: number | string | null }[],
  from: string,
  through: string,
  index: PassThroughIndex | null | undefined,
): number {
  let cents = 0;
  for (const payment of payments) {
    const status = String(payment.status ?? "").toLowerCase();
    if (status !== "paid" && status !== "refunded" && status !== "partially_refunded") continue;
    const day = String(payment.paidDate ?? payment.paid_date ?? "").slice(0, 10);
    if (!day || day < from || day > through) continue;
    const collected = Math.round(Number(payment.netCollected ?? payment.net_collected ?? payment.amount ?? 0) * 100);
    const amount = Math.round(Number(payment.amount ?? 0) * 100);
    const pass = paymentPassThrough({ id: payment.id ?? null, type: payment.type == null ? null : String(payment.type), notes: payment.notes == null ? null : String(payment.notes) }, amount || collected, index);
    if (!pass || collected <= 0) continue;
    const full = amount || collected;
    cents += Math.round((pass.principalCents * collected) / full);
  }
  return cents;
}

export function earningsConsistency(input: ConsistencyInput): ConsistencyMismatch[] {
  const out: ConsistencyMismatch[] = [];
  if (!near(input.revenueCents + input.passThroughCents, input.paymentsCollectedCents)) {
    out.push({ check: "Revenue", detail: "Revenue plus pass-through principal does not equal Payments Collected." });
  }
  if (input.revenueCents > input.stripeGrossCents + input.manualPaymentsCents + 1) {
    out.push({ check: "Revenue", detail: "Revenue is higher than Stripe gross plus manual payments." });
  }
  if (!near(input.overviewRevenueCents, input.carTotalRevenueCents) || !near(input.overviewExpensesCents, input.carTotalExpensesCents) || !near(input.overviewNetCents, input.carTotalNetCents)) {
    out.push({ check: "Overview", detail: "Overview cards do not match the per-car Total row." });
  }
  if (!near(input.overviewRevenueCents, input.expensesPageRevenueCents) || !near(input.overviewExpensesCents, input.expensesPageExpensesCents) || !near(input.overviewNetCents, input.expensesPageNetCents)) {
    out.push({ check: "Expenses", detail: "Overview cards do not match the Expenses page cards." });
  }
  if (!near(input.calendarProjectedCents, input.calendarCollectedCents + input.calendarRemainingCents)) {
    out.push({ check: "Calendar", detail: "Projected does not equal Collected plus Remaining." });
  }
  if (input.calendarWeekTotalsCollectedCents != null && !near(input.calendarWeekTotalsCollectedCents, input.calendarCollectedCents)) {
    out.push({ check: "Calendar", detail: "Calendar Week Totals do not add up to the header Collected." });
  }
  if (input.calendarDaysRemainingCents != null && !near(input.calendarDaysRemainingCents, input.calendarRemainingCents)) {
    out.push({ check: "Calendar", detail: "Calendar day amounts still due do not add up to the header Remaining." });
  }
  if (input.calendarLateFeeUnpaidCents != null && input.ledgerLateFeeUnpaidCents != null && !near(input.calendarLateFeeUnpaidCents, input.ledgerLateFeeUnpaidCents)) {
    out.push({ check: "Late Fees", detail: "Calendar late fees do not match the late fees Bookings and Overview owe." });
  }
  if (!near(input.calendarCashCents, input.paymentsCollectedCents)) {
    out.push({ check: "Collected", detail: "Calendar cash does not match Payments Collected." });
  }
  if (input.upcomingComparable !== false && !near(input.overviewUpcomingCents + (input.upcomingPassThroughCents ?? 0), input.paymentsUpcomingCents)) {
    out.push({ check: "Upcoming", detail: "Overview Upcoming plus pass-through principal does not equal Payments Upcoming." });
  }
  return out;
}
