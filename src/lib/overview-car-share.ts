/**
 * Earnings Overview: which cars carry monthly fixed costs and the $1,000 goal,
 * and how a mid-month addition is prorated (Dolmar, Dec 23 2026).
 *
 * Onboarding cars are not yet in service, so Overview charges them no monthly
 * fixed costs and does not hold them to the per-car net target. An active car
 * added mid-month is charged only for the days from created_at through the
 * month end: daysInMonthFromCreatedAt / daysInMonth. Later months stay full.
 * Pure: no reads and no writes.
 */
import { etDay } from "@/lib/money-rules";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

export function isOnboardingVehicle(status: string | null | undefined): boolean {
  return (status ?? "").trim().toLowerCase() === "onboarding";
}

/** Eastern calendar day of vehicles.created_at, or null when unreadable. */
export function vehicleCreatedDay(createdAt: string | null | undefined): string | null {
  return etDay(createdAt);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Share of one calendar month's Overview fixed costs and $1,000 target.
 * 0 for an onboarding car, or a car created after the month. 1 when the car
 * existed on the 1st. Otherwise days from created_at through month end over
 * days in the month.
 */
export function overviewMonthShare(input: {
  month: string;
  createdAt?: string | null;
  status?: string | null;
}): number {
  if (isOnboardingVehicle(input.status)) return 0;
  if (!MONTH.test(input.month)) return 0;
  const created = vehicleCreatedDay(input.createdAt);
  if (!created) return 1;
  const createdMonth = created.slice(0, 7);
  if (createdMonth > input.month) return 0;
  if (createdMonth < input.month) return 1;
  const year = Number(input.month.slice(0, 4));
  const month = Number(input.month.slice(5, 7));
  const dim = daysInMonth(year, month);
  const createdDay = Number(created.slice(8, 10));
  if (!Number.isInteger(createdDay) || createdDay < 1 || createdDay > dim) return 1;
  return (dim - createdDay + 1) / dim;
}

/**
 * Share of a period's Overview goal and remaining fixed costs. Month, day and
 * week use the month that holds the period start. Year and All Time add each
 * month's share.
 */
export function overviewPeriodShare(input: {
  from: string | null | undefined;
  through: string | null | undefined;
  createdAt?: string | null;
  status?: string | null;
}): number {
  if (isOnboardingVehicle(input.status)) return 0;
  const from = input.from && DAY.test(input.from) ? input.from : null;
  const through = input.through && DAY.test(input.through) ? input.through : null;
  if (!from || !through || from > through) return isOnboardingVehicle(input.status) ? 0 : 1;
  let total = 0;
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  for (let guard = 0; guard < 240; guard++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const monthFrom = `${key}-01`;
    if (monthFrom > through) break;
    total += overviewMonthShare({ month: key, createdAt: input.createdAt, status: input.status });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return total;
}
