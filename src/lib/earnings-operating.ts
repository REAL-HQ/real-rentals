/**
 * Earnings Overview operating figures: the Owner P&L view with vehicle
 * purchase and onboarding expenses taken out. The Expenses ledger and the raw
 * P&L keep those rows. Pure: no reads and no writes.
 */
import type { OwnerPnlMonth } from "@/lib/owner-pnl";
import type { OwnerPnlView, PnlCarRow, PnlExpenseMonth, PnlTrendPoint } from "@/lib/owner-pnl-range";
import { capitalCentsFromExpenseGroups, isVehicleCapitalExpense } from "@/lib/vehicle-purchase-expense";

function stripMonth(month: OwnerPnlMonth): OwnerPnlMonth {
  const capital = capitalCentsFromExpenseGroups(month.expenses);
  if (!capital) return month;
  return {
    ...month,
    expenseCents: month.expenseCents == null ? null : month.expenseCents - capital,
    netCents: month.netCents == null ? null : month.netCents + capital,
    expenses: month.expenses.filter((row) => !isVehicleCapitalExpense(row.category)),
  };
}

function stripCar(car: PnlCarRow): PnlCarRow {
  const capital = capitalCentsFromExpenseGroups(car.expenseParts);
  if (!capital) return car;
  return {
    ...car,
    expenseCents: car.expenseCents - capital,
    netCents: car.netCents + capital,
    expenseParts: (car.expenseParts ?? []).filter((row) => !isVehicleCapitalExpense(row.category)),
    ...(car.bookings ? { bookings: car.bookings.map((b) => (b.ownExpenseParts ? { ...b, ownExpenseParts: b.ownExpenseParts.filter((row) => !isVehicleCapitalExpense(row.category)) } : b)) } : {}),
  };
}

function stripPoint<T extends PnlTrendPoint>(point: T): T {
  const capital = point.purchaseCents ?? 0;
  if (!capital) return point;
  return {
    ...point,
    expenseCents: point.expenseCents == null ? null : point.expenseCents - capital,
    netCents: point.netCents == null ? null : point.netCents + capital,
    purchaseCents: 0,
  };
}

function stripExpenseMonth(row: PnlExpenseMonth): PnlExpenseMonth {
  const capital = row.purchaseCents ?? 0;
  if (!capital) return row;
  return {
    ...row,
    operatingCents: row.operatingCents == null ? null : row.operatingCents - capital,
    expensesCents: row.expensesCents == null ? null : row.expensesCents - capital,
    purchaseCents: 0,
  };
}

/** Owner P&L view with purchase and onboarding expenses removed from every Overview total. */
export function withoutVehiclePurchaseExpenses(view: OwnerPnlView): OwnerPnlView {
  const current = stripMonth(view.current);
  const previous = view.previous ? stripMonth(view.previous) : null;
  const allTimeCapital = view.allTime.purchaseCents ?? capitalCentsFromExpenseGroups(view.current.expenses);
  const cars = view.cars.map(stripCar);
  // Period capital on current.vehicles: take each car's purchase and onboarding from expenseParts.
  const capitalByVehicle = new Map(view.cars.map((car) => [car.id, capitalCentsFromExpenseGroups(car.expenseParts)]));
  const vehicles = current.vehicles.map((row) => {
    const take = capitalByVehicle.get(row.id) ?? 0;
    if (!take) return row;
    return { ...row, expenseCents: row.expenseCents - take, netCents: row.netCents + take };
  });
  return {
    ...view,
    current: { ...current, vehicles },
    previous,
    change: view.change && previous
      ? {
        ...view.change,
        expenseCents: current.expenseCents !== null && previous.expenseCents !== null ? current.expenseCents - previous.expenseCents : view.change.expenseCents,
        netCents: current.netCents !== null && previous.netCents !== null ? current.netCents - previous.netCents : view.change.netCents,
      }
      : view.change,
    allTime: {
      ...view.allTime,
      expenseCents: view.allTime.expenseCents == null ? null : view.allTime.expenseCents - allTimeCapital,
      netCents: view.allTime.netCents == null ? null : view.allTime.netCents + allTimeCapital,
      purchaseCents: 0,
    },
    cars,
    trend: view.trend.map(stripPoint),
    expenseMonths: view.expenseMonths?.map(stripExpenseMonth),
    breakdown: view.breakdown
      ? { days: view.breakdown.days.map(stripPoint), weeks: view.breakdown.weeks.map(stripPoint) }
      : view.breakdown,
    chartWeeks: view.chartWeeks ? view.chartWeeks.map(stripPoint) : view.chartWeeks,
  };
}
