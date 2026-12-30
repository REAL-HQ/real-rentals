/**
 * Why a car's month is partial: it did not start on the 1st (Dolmar, Dec 17 and Dec 24 2026).
 *
 * Earnings > Month > By Vehicle shows "Started <Mon D>" under the Projected Net goal gap when
 * the car was added mid-month, first went out mid-month, or received a renter by swap mid-month.
 * The date is the earlier of the fleet start (vehicles.created_at, Eastern day) and the first
 * day this car was actually on a rental in the month, including swap arrival. A car that beat
 * its prorated goal still shows the date, so the partial month is visible at a glance.
 * Pure, so it runs in tests and in the browser.
 */
import { formatDateUs } from "./fixed-costs";
import { etDay, addDays, etToday } from "./money-rules";
import { vehicleCreatedDay } from "./overview-car-share";

/** Rentals that ran (the car was out). Same rule as Earnings days rented. */
export const RENTED_STATUSES = new Set([
  "active",
  "rented",
  "ended",
  "completed",
  "closed",
  "returned",
  "finished",
]);
/** Never a day out on a rental: cancelled, void, drafts and reservations. */
export const NOT_RENTED_STATUSES = new Set([
  "cancelled",
  "canceled",
  "void",
  "pending",
  "reserved",
  "pending_reservation",
  "draft",
]);

export type MonthRental = {
  id?: string | null;
  vehicleId: string | null;
  status?: string | null;
  startDate?: string | null;
  endDate?: string | null;
};
export type MonthSwap = {
  rentalId: string;
  fromVehicleId: string | null;
  toVehicleId: string | null;
  completedAt: string | null;
};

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

/** The car this rental had on an Eastern day, from completed swaps. */
export function rentalVehicleOnMonthDay(
  rental: MonthRental,
  onDay: string,
  swaps: readonly MonthSwap[] = [],
): string | null {
  if (!rental.id) return rental.vehicleId;
  const mine = swaps
    .filter((swap) => swap.rentalId === rental.id && swap.completedAt)
    .slice()
    .sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  if (!mine.length) return rental.vehicleId;
  const done = mine.filter(
    (swap) => (etDay(swap.completedAt) ?? String(swap.completedAt).slice(0, 10)) <= onDay,
  );
  if (!done.length) return mine[0]!.fromVehicleId ?? rental.vehicleId;
  return done[done.length - 1]!.toVehicleId ?? rental.vehicleId;
}

/**
 * The first day from `from` through `through` this car was out on a rental, clamped to `from`.
 * Looks at every rental that ran and overlaps the range, and follows completed swaps so a car
 * that received a renter mid-month starts on the swap day, not the rental's original start.
 * An active rental with no end runs through the range end; a finished rental with no end date
 * is skipped. Null when the car was never out in the range.
 */
export function firstRentedDayInRange(
  rentals: readonly MonthRental[],
  vehicleId: string,
  from: string,
  through: string,
  swaps: readonly MonthSwap[] = [],
): string | null {
  let first: string | null = null;
  for (const rental of rentals) {
    if (!rentalRan(rental.status)) continue;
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
    if (!swaps.length || !rental.id) {
      if (rental.vehicleId !== vehicleId) continue;
      if (!first || left < first) first = left;
      continue;
    }
    for (let cursor = left; cursor && cursor <= right; ) {
      if (rentalVehicleOnMonthDay(rental, cursor, swaps) === vehicleId) {
        if (!first || cursor < first) first = cursor;
        break;
      }
      if (cursor === right) break;
      const next = addDays(cursor, 1);
      if (!next || next <= cursor) break;
      cursor = next;
    }
  }
  return first;
}

/**
 * The day this car's month actually started: the earlier of a mid-month fleet add
 * (vehicles.created_at) and the first day it was on a rental. Null when both fall
 * on or before `from`, or neither is known.
 */
export function carPartialMonthStart(input: {
  createdAt?: string | null;
  firstRentedDay?: string | null;
  from: string;
  through: string;
}): string | null {
  const created = vehicleCreatedDay(input.createdAt);
  const rented = day(input.firstRentedDay);
  const candidates: string[] = [];
  if (created && created > input.from && created <= input.through) candidates.push(created);
  if (rented && rented > input.from && rented <= input.through) candidates.push(rented);
  if (!candidates.length) return null;
  return candidates.sort()[0] ?? null;
}

/** "Started Dec 15": the line under the goal gap. "Starts Dec 30" while that day is still ahead. */
export function partialMonthCellText(startedOn: string, today?: string | null): string {
  const full = formatDateUs(startedOn);
  return `${startsLater(startedOn, today) ? "Starts" : "Started"} ${full.replace(/, \d{4}$/, "")}`;
}

/** The hover sentence. Plain words, no dollar figures. */
export function partialMonthTip(startedOn: string, today?: string | null): string {
  return `Reason: ${startsLater(startedOn, today) ? "Starts" : "Started"} mid-month on ${formatDateUs(startedOn)}, so this car does not have a full month of income.`;
}

function startsLater(startedOn: string, today?: string | null): boolean {
  return startedOn > (today || etToday());
}

export type PartialMonthGoalReason = { startedOn: string; cellText: string; tip: string };

/**
 * The mid-month start line for a car, else null. Only for a Month period, and only when the
 * car's start in the month (fleet add or first day on a rental) is day 2 or later. Shown
 * whether the car is short of its goal or ahead of it. A car in the fleet and out on the 1st
 * gets no reason.
 */
export function partialMonthGoalReason(input: {
  period: { kind: string; from: string | null; end: string | null } | null | undefined;
  /** firstRentedDayInRange for the month. */
  firstRentedDay: string | null | undefined;
  /** vehicles.created_at. A mid-month add starts the car on that Eastern day. */
  createdAt?: string | null | undefined;
  netCents: number | null | undefined;
  goalCents: number | null | undefined;
  /** Eastern today. A start after today reads "Starts". Defaults to now. */
  today?: string | null | undefined;
}): PartialMonthGoalReason | null {
  const { period, netCents, goalCents } = input;
  if (!period || period.kind !== "month" || !period.from || !period.end) return null;
  if (netCents == null || goalCents == null) return null;
  const startedOn = carPartialMonthStart({
    createdAt: input.createdAt,
    firstRentedDay: input.firstRentedDay,
    from: period.from,
    through: period.end,
  });
  if (!startedOn) return null;
  return { startedOn, cellText: partialMonthCellText(startedOn, input.today), tip: partialMonthTip(startedOn, input.today) };
}
