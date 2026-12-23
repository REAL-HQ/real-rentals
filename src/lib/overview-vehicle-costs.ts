/**
 * Earnings Overview rules for cars that are not yet in service, and for cars
 * added mid-month (Dolmar, Dec 23 2026). Pure: no reads and no writes.
 *
 * Onboarding-status cars (Needs Setup) are not charged monthly fixed costs
 * and are not held to the $1,000/car net target. A car added mid-month is
 * charged that month's fixed costs and goal for the days from created_at
 * through month end, over the days in the month.
 */
import { etYmdOf } from "@/lib/money-rules";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isOnboardingVehicleStatus(status: string | null | undefined): boolean {
  return (status ?? "").trim().toLowerCase() === "onboarding";
}

/** Eastern calendar day of vehicles.created_at, or a YYYY-MM-DD already. */
export function vehicleCreatedDay(createdAt: string | null | undefined): string | null {
  const raw = (createdAt ?? "").trim();
  if (!raw) return null;
  if (DAY.test(raw)) return raw;
  const ymd = raw.slice(0, 10);
  if (DAY.test(ymd) && (raw.length === 10 || raw[10] === "T" || raw[10] === " ")) {
    if (raw.length === 10) return ymd;
    const at = new Date(raw);
    return etYmdOf(at) ?? ymd;
  }
  const at = new Date(raw);
  return etYmdOf(at);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Share of a calendar month a car is in service, from created_at through
 * month end. 1 when created_at is missing or before the month. 0 when
 * created_at is after the month.
 */
export function monthActiveShare(createdDay: string | null | undefined, month: string): number {
  if (!/^\d{4}-\d{2}$/.test(month)) return 1;
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  const dim = daysInMonth(year, mon);
  if (!dim) return 1;
  const created = vehicleCreatedDay(createdDay);
  if (!created) return 1;
  const monthFrom = `${month}-01`;
  const monthThrough = `${month}-${String(dim).padStart(2, "0")}`;
  if (created > monthThrough) return 0;
  if (created <= monthFrom) return 1;
  const startDay = Number(created.slice(8, 10));
  return (dim - startDay + 1) / dim;
}

/** First day this car's monthly fixed costs book in `month`: the 1st, `since`, or created_at. */
export function overviewFixedBookedOn(input: {
  month: string;
  since: string;
  createdDay: string | null | undefined;
}): string {
  const monthFrom = `${input.month}-01`;
  const sinceOn = input.since > monthFrom ? input.since : monthFrom;
  const created = vehicleCreatedDay(input.createdDay);
  if (created && created.slice(0, 7) === input.month && created > sinceOn) return created;
  return sinceOn;
}
