/**
 * Why a car is short of its monthly net goal: its rental started mid-month (Dolmar, Dec 17 2026).
 *
 * A car that went out on its first rental of the month on day 2 or later has no full month of
 * rental income, so Earnings > Month > By Vehicle says so under the "$X short" line and in the
 * Projected Net hover. Every rental of the car in the month counts, not just today's: a car that
 * was out Dec 1-14 with one renter and swapped to another on Dec 15 was earning from the 1st and
 * is never labeled a mid-month start. Pure, so it runs in tests and in the browser.
 */
import { formatDateUs } from "./fixed-costs";

/** Rentals that ran (the car was out). Same rule as Earnings days rented. */
export const RENTED_STATUSES = new Set(["active", "rented", "ended", "completed", "closed", "returned", "finished"]);
/** Never a day out on a rental: cancelled, void, drafts and reservations. */
export const NOT_RENTED_STATUSES = new Set(["cancelled", "canceled", "void", "pending", "reserved", "pending_reservation", "draft"]);

export type MonthRental = { vehicleId: string | null; status?: string | null; startDate?: string | null; endDate?: string | null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: string | null | undefined): string | null => {
  const ymd = (value ?? "").slice(0, 10);
  return DAY.test(ymd) ? ymd : null;
};

/** True when the rental's status means the car was out (an empty status counts, as in days rented). */
export function rentalRan(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toLowerCase();
  if (NOT_RENTED_STATUSES.has(s)) return false;
  return !s || RENTED_STATUSES.has(s);
}

/**
 * The first day from `from` through `through` this car was out on a rental, clamped to `from`.
 * Looks at every rental of the car that ran and overlaps the range. An active rental with no end
 * runs through the range end; a finished rental with no end date is skipped. Null when the car
 * was never out in the range.
 */
export function firstRentedDayInRange(rentals: readonly MonthRental[], vehicleId: string, from: string, through: string): string | null {
  let first: string | null = null;
  for (const rental of rentals) {
    if (rental.vehicleId !== vehicleId || !rentalRan(rental.status)) continue;
    const start = day(rental.startDate);
    if (!start) continue;
    let end = day(rental.endDate);
    if (!end) {
      const s = (rental.status ?? "").trim().toLowerCase();
      if (s === "active" || s === "rented") end = through;
      else continue;
    }
    const left = start > from ? start : from;
    const right = end < through ? end : through;
    if (left > right) continue;
    if (!first || left < first) first = left;
  }
  return first;
}

/** "Started Dec 15": the line under "$X short". */
export function partialMonthCellText(startedOn: string): string {
  const full = formatDateUs(startedOn);
  return `Started ${full.replace(/, \d{4}$/, "")}`;
}

/** The hover sentence. Plain words, no dollar figures. */
export function partialMonthTip(startedOn: string): string {
  return `Reason: Rental started mid-month on ${formatDateUs(startedOn)}, so this car does not have a full month of income.`;
}

export type PartialMonthGoalReason = { startedOn: string; cellText: string; tip: string };

/**
 * The mid-month start reason for a car short of its goal, else null. Only for a Month period, only
 * when Projected Net is below the goal, and only when the car's first day out in the month (from
 * firstRentedDayInRange over the whole month) is day 2 or later. A car out on the 1st, a car never
 * out in the month, or a car that still beats its goal gets no reason.
 */
export function partialMonthGoalReason(input: {
  period: { kind: string; from: string | null; end: string | null } | null | undefined;
  /** firstRentedDayInRange for the month. */
  firstRentedDay: string | null | undefined;
  netCents: number | null | undefined;
  goalCents: number | null | undefined;
}): PartialMonthGoalReason | null {
  const { period, netCents, goalCents } = input;
  if (!period || period.kind !== "month" || !period.from || !period.end) return null;
  if (netCents == null || goalCents == null || netCents >= goalCents) return null;
  const startedOn = day(input.firstRentedDay);
  if (!startedOn || startedOn <= period.from || startedOn > period.end) return null;
  return { startedOn, cellText: partialMonthCellText(startedOn), tip: partialMonthTip(startedOn) };
}
