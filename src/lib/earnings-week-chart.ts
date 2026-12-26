/**
 * The Earnings weekly chart's figures (Week mode, Dolmar Dec 16 2026): for each of the chart's twelve
 * weeks, the hover overlay's numbers and the red Expenses segment, from the SAME formulas as the cards
 * (earnings-metrics.ts earningsMetrics), fed from the server's per-week P&L points
 * (OwnerPnlView.chartWeeks: each week built exactly like a breakdown week) and the dated outlook.
 * Pure: no React, no database.
 */
import type { EarningsOutlook } from "@/lib/earnings-outlook";
import { earningsMetrics, fleetMonthlyFixedCents, metricsScope, remainingFixedCents, scopedOutlook, scopeTollCents, ZERO_PARTS, type EarningsMetrics } from "@/lib/earnings-metrics";
import { sumByWeek } from "@/lib/earnings-week";
import type { OwnerPnlView, PnlBreakdownPoint } from "@/lib/owner-pnl-range";

export type WeekChartOutlook = {
  upcomingByMonth: number[];
  overdueByMonth: number[];
  reimbursableByMonth: number[];
  upcomingCents: number;
  overdueCents: number;
};

export type WeekChartFigures = {
  /** Each week's Expenses (the shared metrics' expensesCents), cents. Null for a week that did not load. */
  expensesByWeek: (number | null)[];
  metricsByWeek: (EarningsMetrics | null)[];
  /** Upcoming and Overdue per week. The chart reads the same field names as for months; each slot is a week. */
  outlook: WeekChartOutlook | null;
};

/** A week point's refunds: what is left of Revenue after expenses, fixed costs, fees and the P&L net. 0 when a part did not load. */
export function weekPointRefundsCents(point: Pick<PnlBreakdownPoint, "revenueCents" | "expenseCents" | "fixedCents" | "feesCents" | "netCents">): number {
  if (point.revenueCents === null || point.expenseCents === null || point.netCents === null || point.feesCents == null) return 0;
  return point.revenueCents - point.expenseCents - (point.fixedCents ?? 0) - point.feesCents - point.netCents;
}

export function weekChartFigures(input: {
  starts: readonly string[];
  today: string;
  view: Pick<OwnerPnlView, "chartWeeks" | "fixed" | "cars"> | null | undefined;
  /** Toll and ticket cents by day for the chart's days (the Expenses ledger). */
  tollsByDay: Readonly<Record<string, number>> | null | undefined;
  outlook: Pick<EarningsOutlook, "entries"> | null | undefined;
  filters: { vehicleId: string; driverId: string; source: string; category: string };
}): WeekChartFigures | null {
  const { view } = input;
  if (!view) return null;
  const points = new Map((view.chartWeeks ?? []).map((point) => [point.from, point]));
  const tolls = sumByWeek(input.tollsByDay, input.starts);
  const upcomingByMonth: number[] = [];
  const overdueByMonth: number[] = [];
  const reimbursableByMonth: number[] = [];
  const metricsByWeek: (EarningsMetrics | null)[] = [];
  const expensesByWeek: (number | null)[] = [];
  input.starts.forEach((start, index) => {
    const scope = metricsScope({ year: null, month: null, week: start, today: input.today, ...input.filters });
    const owed = scopedOutlook(input.outlook, scope);
    const upcomingCents = owed?.upcomingCents ?? 0;
    const overdueCents = owed?.overdueCents ?? 0;
    const reimbursableCents = owed?.reimbursableCents ?? 0;
    upcomingByMonth.push(upcomingCents);
    overdueByMonth.push(overdueCents);
    reimbursableByMonth.push(reimbursableCents);
    const point = points.get(start);
    const known = !!point && point.revenueCents !== null && point.expenseCents !== null && point.feesCents != null;
    if (!point || !known) {
      // A week with no read (none yet, or it did not load): only what is owed.
      metricsByWeek.push(point ? null : earningsMetrics({ ...ZERO_PARTS, upcomingCents, overdueCents, reimbursableCents }));
      expensesByWeek.push(point ? null : 0);
      return;
    }
    const monthly = fleetMonthlyFixedCents({ fixed: view.fixed, cars: view.cars }, scope);
    const metrics = earningsMetrics({
      collectedCents: point.revenueCents ?? 0,
      refundsCents: weekPointRefundsCents(point),
      vehicleExpenseCents: point.expenseCents ?? 0,
      fixedCents: point.fixedCents ?? 0,
      companyCents: scopeTollCents(scope, tolls[index] ?? 0),
      feesCents: point.feesCents ?? 0,
      upcomingCents,
      overdueCents,
      remainingFixedCents: monthly.reduce((sum, cents) => sum + remainingFixedCents(cents, scope), 0),
      reimbursableCents,
    });
    metricsByWeek.push(metrics);
    expensesByWeek.push(metrics.expensesCents);
  });
  const sum = (list: number[]) => list.reduce((total, value) => total + value, 0);
  return {
    expensesByWeek,
    metricsByWeek,
    outlook: input.outlook ? { upcomingByMonth, overdueByMonth, reimbursableByMonth, upcomingCents: sum(upcomingByMonth), overdueCents: sum(overdueByMonth) } : null,
  };
}
