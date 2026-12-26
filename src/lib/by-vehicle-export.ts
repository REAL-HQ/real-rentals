/**
 * Export CSV for Earnings > Overview > By Vehicle: the rows on screen, in the order on screen,
 * with the Archived Vehicles row, the Company Costs row and the Total row, from the same figures
 * (lib/earnings-metrics.ts). Pure. Dollars with cents, no symbols.
 */
import type { EarningsMetrics } from "./earnings-metrics";

export type ExportCar = {
  label: string;
  plate?: string | null | undefined;
  renter?: string | null | undefined;
  /** Dollars. */
  weeklyRate?: number | null | undefined;
  /** Dollars of Damage Waiver inside weeklyRate (the "Incl. $35 Waiver" line), or null. */
  waiverWeekly?: number | null | undefined;
  metrics: EarningsMetrics;
  goalCents?: number | null | undefined;
  reserveCents?: number | null | undefined;
};

const d = (cents: number | null | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));

export const BY_VEHICLE_EXPORT_HEAD = ["Vehicle", "Plate", "Current Renter", "Weekly Rate", "Damage Waiver", "Revenue", "Expenses", "Fixed Costs", "Fees", "Actual Net", "Projected Revenue", "Projected Expenses", "Projected Net", "Net Goal", "Reserve"] as const;

function line(label: string, plate: string, renter: string, rate: string, waiver: string, m: EarningsMetrics, goal: string, reserve: string): (string | number)[] {
  // The Expenses column on screen holds vehicle expenses and, on the Company Costs and Total rows, company costs.
  // Fees: each car's Stripe fees; account-level fees on Company Costs. Revenue - Expenses - Fixed Costs - Fees = Actual Net.
  return [label, plate, renter, rate, waiver, d(m.revenueCents), d(m.vehicleExpenseCents + m.companyCents), d(m.fixedCents), d(m.feesCents), d(m.actualNetCents), d(m.projectedRevenueCents), d(m.projectedExpensesCents), d(m.projectedNetCents), goal, reserve];
}

export function byVehicleExportRows(input: {
  cars: readonly ExportCar[];
  archived?: { metrics: EarningsMetrics; cars: readonly { label: string }[] } | null | undefined;
  company?: { metrics: EarningsMetrics } | null | undefined;
  totals: EarningsMetrics;
  totalGoalCents?: number | null | undefined;
  totalReserveCents?: number | null | undefined;
}): (string | number)[][] {
  const rows: (string | number)[][] = [[...BY_VEHICLE_EXPORT_HEAD]];
  for (const car of input.cars) {
    rows.push(line(car.label, car.plate ?? "", car.renter ?? "", car.weeklyRate == null ? "" : car.weeklyRate.toFixed(2), car.waiverWeekly != null && car.waiverWeekly > 0 ? car.waiverWeekly.toFixed(2) : "", car.metrics, d(car.goalCents), d(car.reserveCents)));
  }
  if (input.archived) rows.push(line(`Archived Vehicles (${input.archived.cars.map((car) => car.label).join("; ")})`, "", "", "", "", input.archived.metrics, "", ""));
  if (input.company) rows.push(line("Company Costs", "", "", "", "", input.company.metrics, "", ""));
  rows.push(line("Total", "", "", "", "", input.totals, d(input.totalGoalCents), d(input.totalReserveCents)));
  return rows;
}
