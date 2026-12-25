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
};

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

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
  if (!near(input.calendarCashCents, input.paymentsCollectedCents)) {
    out.push({ check: "Collected", detail: "Calendar cash does not match Payments Collected." });
  }
  if (!near(input.overviewUpcomingCents + (input.upcomingPassThroughCents ?? 0), input.paymentsUpcomingCents)) {
    out.push({ check: "Upcoming", detail: "Overview Upcoming plus pass-through principal does not equal Payments Upcoming." });
  }
  return out;
}
