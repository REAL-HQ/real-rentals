/**
 * Overview projected vs collected rent for the current ET week and month.
 *
 * Projected is the full expected rent for that period: the current weekly_rate
 * on every charge date inside the window. Charge dates sit on the rental's
 * 7-day cadence, anchored to next_payment_due, and they run back through the
 * period as well as forward. Paying a week moves next_payment_due ahead; those
 * weeks already due still count. Nothing is counted before start_date or after
 * end_date.
 *
 * Charge dates and amounts come from the shared ledger (rental-ledger.ts
 * scheduledRent), so a daily rent plan's days are charged by the day here too,
 * the same as Payments > Collected vs Expected.
 *
 * Collected is rent paid in the window (net_collected, paid_date in the window),
 * like for like with Payments: a Reservation Fee counts as rent, because it is
 * credited to the first week. Deposits and late fees are not included. No database access.
 */
import { expectedInRange, scheduledRent, type LedgerPayment } from "./rental-ledger";
import { businessWeek, collectedOn, monthRange as sharedMonthRange } from "./money-rules";
import type { DailyRentPlan } from "./rent-standing";
import { activeDeals, type DealRecord } from "./deal-schedule";
import { expectedFromItems } from "./deal-resolver";
import { scheduledItemsForRental } from "./week-calendar";
import {
  dollarsToCents,
  etToday,
  type ForecastRental,
} from "./revenue-forecast";

/** Active rental plus the date its weekly schedule began. */
export type PeriodRental = ForecastRental & {
  startDate?: string | null;
};

export type PeriodSummary = {
  from: string;
  through: string;
  label: string;
  projectedCents: number;
  collectedCents: number;
  excludedMissingDue: number;
};

export type ProjectedRevenueSummary = {
  today: string;
  week: PeriodSummary;
  month: PeriodSummary;
};

export type CollectedRentRow = {
  paidDate: string | null;
  netCollected: number | null;
  type: string | null;
  /** Paid or Refunded. The read filters on it, so a row without it counts as Paid. */
  status?: string | null;
  amount?: number | null;
  refundedAmount?: number | null;
};

/** Sunday through Saturday containing today (America/New_York calendar date, money-rules.ts). */
export function weekRange(today: string): { from: string; through: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  return businessWeek(today);
}

/** Calendar month containing today (America/New_York calendar date). */
export function monthRange(today: string): { from: string; through: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  return sharedMonthRange(today);
}

/**
 * Expected rent charges falling in [from, through], from active rentals'
 * weekly schedule. Includes weeks already due in the window, not only dates
 * from next_payment_due forward. A missing next_payment_due is counted and skipped.
 */
export function projectedRentCents(
  rentals: PeriodRental[],
  from: string,
  through: string,
  plans?: ReadonlyMap<string, DailyRentPlan> | null,
  rows?: readonly LedgerPayment[] | null,
  deals?: readonly DealRecord[] | null,
  today?: string,
): { cents: number; excludedMissingDue: number } {
  let cents = 0;
  let excludedMissingDue = 0;
  for (const rental of rentals) {
    if (rental.status.trim().toLowerCase() !== "active") continue;
    const due = dateOnly(rental.nextPaymentDue);
    if (!due) {
      excludedMissingDue += 1;
      continue;
    }
    const amount = dollarsToCents(rental.weeklyRate);
    if (amount === null) continue;
    const end = dateOnly(rental.endDate);
    if (rental.endDate && !end) continue;
    const plan = plans?.get(rental.id) ?? null;
    const ledgerRental = { id: rental.id, status: rental.status, weeklyRate: rental.weeklyRate, nextPaymentDue: due, startDate: rental.startDate ?? null, endDate: end };
    if (rows) {
      // With the rental's payments rows: the same expected rent as Payments and the week calendar
      // (skipped weeks, moved deal balances, prorated rows).
      const mine = rows.filter((p) => p.rentalId === rental.id);
      // Active rental_deals reshape expected rent the same way Payments and the week calendar do.
      const rent = today && activeDeals(deals, rental.id).length
        ? expectedFromItems(scheduledItemsForRental({ today, from, through, rental: ledgerRental, payments: mine, dailyPlan: plan, deals }).items).rent
        : expectedInRange({ rental: ledgerRental, payments: mine, from, through, dailyPlan: plan }).rent;
      cents += dollarsToCents(rent) ?? 0;
      continue;
    }
    const scheduled = scheduledRent(ledgerRental, from, through, plan);
    cents += dollarsToCents(scheduled.amount) ?? 0;
  }
  return { cents, excludedMissingDue };
}

const RENT_LIKE = new Set(["rent", "reservation"]);

/** Sum of rent and Reservation Fee net_collected with paid_date in the window. */
export function collectedRentCents(rows: CollectedRentRow[], from: string, through: string): number {
  let cents = 0;
  for (const row of rows) {
    if (!RENT_LIKE.has(String(row.type ?? "").trim().toLowerCase())) continue;
    // The shared collected rule (money-rules.ts collectedOn), like Payments and the week calendar.
    const got = collectedOn({ ...row, status: row.status ?? "paid" });
    if (!got || got.day < from || got.day > through) continue;
    const amount = dollarsToCents(got.net);
    if (amount === null) continue;
    cents += amount;
  }
  return cents;
}

export function buildProjectedRevenueSummary(input: {
  today?: string;
  rentals: PeriodRental[];
  collected: CollectedRentRow[];
  plans?: ReadonlyMap<string, DailyRentPlan> | null;
  /** Payments rows for the active rentals; when given, Projected follows the ledger. */
  rentRows?: readonly LedgerPayment[] | null;
  deals?: readonly DealRecord[] | null;
}): ProjectedRevenueSummary | null {
  const today = input.today ?? etToday();
  const week = weekRange(today);
  const month = monthRange(today);
  if (!week || !month) return null;
  const weekProj = projectedRentCents(input.rentals, week.from, week.through, input.plans, input.rentRows, input.deals, today);
  const monthProj = projectedRentCents(input.rentals, month.from, month.through, input.plans, input.rentRows, input.deals, today);
  return {
    today,
    week: {
      ...week,
      label: "This Week",
      projectedCents: weekProj.cents,
      collectedCents: collectedRentCents(input.collected, week.from, week.through),
      excludedMissingDue: weekProj.excludedMissingDue,
    },
    month: {
      ...month,
      label: "This Month",
      projectedCents: monthProj.cents,
      collectedCents: collectedRentCents(input.collected, month.from, month.through),
      excludedMissingDue: monthProj.excludedMissingDue,
    },
  };
}

export function centsToDollars(cents: number): number {
  return cents / 100;
}


function dateOnly(value: string | null): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1]! : null;
}
