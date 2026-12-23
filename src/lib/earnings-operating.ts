/**
 * Earnings Overview operating figures: the Owner P&L view with vehicle
 * purchase expenses taken out. The Expenses ledger and the raw P&L keep those
 * rows. Pure: no reads and no writes.
 */
import type { OwnerPnlMonth } from "@/lib/owner-pnl";
import type { OwnerPnlView, PnlCarRow, PnlExpenseMonth, PnlTrendPoint } from "@/lib/owner-pnl-range";
import { isVehiclePurchaseExpense, purchaseCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";

function stripMonth(month: OwnerPnlMonth): OwnerPnlMonth {
  const purchase = purchaseCentsFromExpenseGroups(month.expenses);
  if (!purchase) return month;
  return {
    ...month,
    expenseCents: month.expenseCents == null ? null : month.expenseCents - purchase,
    netCents: month.netCents == null ? null : month.netCents + purchase,
    expenses: month.expenses.filter((row) => !isVehiclePurchaseExpense(row.category)),
  };
}

function stripCar(car: PnlCarRow): PnlCarRow {
  const purchase = purchaseCentsFromExpenseGroups(car.expenseParts);
  if (!purchase) return car;
  return {
    ...car,
    expenseCents: car.expenseCents - purchase,
    netCents: car.netCents + purchase,
    expenseParts: (car.expenseParts ?? []).filter((row) => !isVehiclePurchaseExpense(row.category)),
  };
}

function stripPoint<T extends PnlTrendPoint>(point: T): T {
  const purchase = point.purchaseCents ?? 0;
  if (!purchase) return point;
  return {
    ...point,
    expenseCents: point.expenseCents == null ? null : point.expenseCents - purchase,
    netCents: point.netCents == null ? null : point.netCents + purchase,
    purchaseCents: 0,
  };
}

function stripExpenseMonth(row: PnlExpenseMonth): PnlExpenseMonth {
  const purchase = row.purchaseCents ?? 0;
  if (!purchase) return row;
  return {
    ...row,
    operatingCents: row.operatingCents == null ? null : row.operatingCents - purchase,
    expensesCents: row.expensesCents == null ? null : row.expensesCents - purchase,
    purchaseCents: 0,
  };
}

/** Owner P&L view with purchase expenses removed from every Overview total. */
export function withoutVehiclePurchaseExpenses(view: OwnerPnlView): OwnerPnlView {
  const current = stripMonth(view.current);
  const previous = view.previous ? stripMonth(view.previous) : null;
  const allTimePurchase = view.allTime.purchaseCents ?? purchaseCentsFromExpenseGroups(view.current.expenses);
  const cars = view.cars.map(stripCar);
  // Period purchase on current.vehicles: take each car's purchase from expenseParts.
  const purchaseByVehicle = new Map(view.cars.map((car) => [car.id, purchaseCentsFromExpenseGroups(car.expenseParts)]));
  const vehicles = current.vehicles.map((row) => {
    const take = purchaseByVehicle.get(row.id) ?? 0;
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
      expenseCents: view.allTime.expenseCents == null ? null : view.allTime.expenseCents - allTimePurchase,
      netCents: view.allTime.netCents == null ? null : view.allTime.netCents + allTimePurchase,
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
