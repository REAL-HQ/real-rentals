/**
 * Earnings look-ahead (Dolmar, Dec 30 2026: "how can i look ahead so i can see projected for the month(s) ahead").
 * A month or a year that has not started holds projections only, from the same shared rules as the month now
 * running (earnings-metrics.ts):
 *   Revenue, Actual Net   $0: nothing is collected or spent in a month that has not started.
 *   Upcoming              the rent schedule of the rentals on record (earnings-outlook buildEarningsOutlookAhead):
 *                         each booking's weekly rate, daily plans, deals and known end dates, plus scheduled charges
 *                         and reservations; toll and ticket principal is never revenue.
 *   Expenses (projected)  the fixed costs booked on each month's 1st (renter policies, the fleet policy, GPS,
 *                         Spare Trackers): remainingFixedCents. Purchase and onboarding costs never count.
 *   Projected Net         Upcoming - projected fixed costs.
 * The page reads the current month for its cars and fixed-cost setup and zeroes everything it actually recorded
 * (lookaheadView), so a look-ahead figure is never mixed with this month's money. Pure.
 */
import type { OwnerPnlView, PnlCarRow } from "./owner-pnl-range";
import { ZERO_FIXED_LINE } from "./owner-pnl-fixed";
import type { EarningsMetrics, MetricParts } from "./earnings-metrics";

/** The current month's read with every recorded amount at $0: cars (each with its current renter and rate), the fixed-cost setup and the reserve balance stay. */
export function lookaheadView(view: OwnerPnlView): OwnerPnlView {
  const cars = view.cars.map((car): PnlCarRow => {
    const current = (car.bookings ?? []).find((b) => b.current) ?? null;
    const { bookings: _bookings, ...rest } = car;
    return {
      ...rest,
      revenueCents: 0,
      expenseCents: 0,
      feesCents: car.feesCents == null ? car.feesCents : 0,
      netCents: 0,
      refundsCents: 0,
      ...(car.fixedCents !== undefined ? { fixedCents: 0 } : {}),
      ...(car.fixedParts ? { fixedParts: { gpsCents: 0, commercialCents: 0, renterCents: 0, reserveCents: 0 } } : {}),
      expenseParts: [],
      daysRented: 0,
      rentedInRange: false,
      firstRentedDayInRange: null,
      periodSwap: null,
      // The renter and rate the car carries into the months ahead: its current booking, else none.
      periodRenter: current ? current.renter : car.currentRenter ? car.periodRenter ?? null : null,
      ...(current ? { weeklyRate: current.weeklyRate, weeklyRateSource: current.weeklyRateSource, weeklyRateCount: current.weeklyRateCount, waiverWeekly: current.waiverWeekly } : {}),
    };
  });
  return {
    ...view,
    current: { ...view.current, revenueCents: 0, refundsCents: 0, expenseCents: 0, feesCents: 0, netCents: 0, unattributedRevenueCents: 0, expenses: [], sources: [], vehicles: [], unmatched: [] },
    previous: null,
    change: null,
    fixed: view.fixed ? { ...view.fixed, current: view.fixed.current ? ZERO_FIXED_LINE : null } : view.fixed,
    cars,
    trend: [],
    expenseMonths: [],
    breakdown: null,
    chartWeeks: null,
    unattributed: [],
    renters: [],
    companyFeesCents: 0,
    revenueLines: [],
  };
}

/** The Earnings cards for a look-ahead period: Revenue $0, Expenses = the fixed costs ahead, Actual Net $0, Projected Net from the statement. */
export function aheadKpiFigures(period: EarningsMetrics): { revenueCents: number; expensesCents: number; profitCents: number; projectedNetCents: number } {
  return { revenueCents: period.revenueCents, expensesCents: period.projectedExpensesCents, profitCents: period.actualNetCents, projectedNetCents: period.projectedNetCents };
}

/** Fixed costs of a look-ahead row: booked ($0) plus ahead. */
export function aheadFixedCents(parts: Pick<MetricParts, "fixedCents" | "remainingFixedCents">): number {
  return parts.fixedCents + parts.remainingFixedCents;
}

/**
 * A By Vehicle row for a look-ahead period: the Revenue column reads Upcoming (projected revenue) and Fixed Costs
 * the fixed costs ahead, split GPS / Commercial / Renter in the car's monthly proportions. Actual Net stays $0.
 */
export function aheadCarRow<T extends Pick<PnlCarRow, "revenueCents" | "fixedCents" | "fixedParts" | "fixedMonthly"> & { parts: MetricParts; metrics: EarningsMetrics }>(row: T): T {
  const fixed = aheadFixedCents(row.parts);
  const m = row.fixedMonthly;
  const monthly = m ? m.gpsCents + m.commercialCents + m.renterCents : 0;
  let fixedParts = row.fixedParts;
  if (m && monthly > 0) {
    const gps = Math.round((fixed * m.gpsCents) / monthly);
    const commercial = Math.round((fixed * m.commercialCents) / monthly);
    fixedParts = { gpsCents: gps, commercialCents: commercial, renterCents: fixed - gps - commercial, reserveCents: 0 };
  }
  return { ...row, revenueCents: row.metrics.projectedRevenueCents, fixedCents: fixed, ...(fixedParts ? { fixedParts } : {}) };
}
