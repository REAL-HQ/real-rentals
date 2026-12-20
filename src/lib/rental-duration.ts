const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function dateOnly(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1]! : null;
}

function daysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = dateOnly(from);
  const b = dateOnly(to);
  if (!a || !b) return null;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function halfMonthsFromDays(days: number): number {
  return Math.max(1, Math.round((days / 30.4375) * 2) / 2);
}

function monthPhrase(months: number): string {
  const text = Number.isInteger(months) ? String(months) : months.toFixed(1);
  return `${text} ${months === 1 ? "mo" : "mos"}`;
}

/**
 * Shared rental duration beside a renter name.
 * Under 7 days stays in days. 1–4 weeks stays in weeks.
 * 5–51 weeks adds half-month-rounded months in parentheses. 52+ weeks becomes years, plus leftover months.
 */
export function formatRentalDurationDays(days: number | null | undefined): string | null {
  if (days == null || !Number.isFinite(days) || days < 0) return null;
  if (days < 7) return plural(days, "day", "days");
  const weeks = Math.floor(days / 7);
  if (weeks <= 4) return plural(weeks, "wk", "wks");
  if (weeks <= 51) {
    return `${plural(weeks, "wk", "wks")} (${monthPhrase(halfMonthsFromDays(days))})`;
  }
  const years = Math.floor(weeks / 52);
  const remainWeeks = weeks % 52;
  let months = Math.round((remainWeeks * 12) / 52);
  let yearCount = years;
  if (months >= 12) {
    yearCount += 1;
    months = 0;
  }
  const yearLabel = plural(yearCount, "yr", "yrs");
  if (months <= 0) return yearLabel;
  return `${yearLabel} ${plural(months, "mo", "mos")}`;
}

/** Duration from a start date through an end date (or today). */
export function formatRentalDuration(
  start?: string | null,
  end?: string | null,
  today?: string | null,
): string | null {
  const through = end || today || start;
  return formatRentalDurationDays(daysBetween(start, through));
}

/** Statuses end_rental_tx and Bookings already treat as a finished rental. */
export const ENDED_RENTAL_STATUSES = ["ended", "completed", "closed", "returned", "finished", "terminated"] as const;

const ENDED_STATUS_SET = new Set<string>(ENDED_RENTAL_STATUSES);

export type RentalDurationSource = {
  status?: string | null;
  start_date?: string | null;
  startDate?: string | null;
  end_date?: string | null;
  endDate?: string | null;
  repossessed_on?: string | null;
  repossessedOn?: string | null;
};

export function rentalStatusOf(status: string | null | undefined): string {
  return String(status ?? "").trim().toLowerCase();
}

export function isActiveRentalStatus(status: string | null | undefined): boolean {
  const value = rentalStatusOf(status);
  return value === "active" || value === "rented";
}

export function isEndedRentalStatus(status: string | null | undefined): boolean {
  return ENDED_STATUS_SET.has(rentalStatusOf(status));
}

/** Active or ended rentals can show a duration. Cancelled and reserved rows cannot. */
export function rentalShowsDuration(status: string | null | undefined): boolean {
  const value = rentalStatusOf(status);
  return !value || isActiveRentalStatus(value) || isEndedRentalStatus(value);
}

function rentalStart(rental: RentalDurationSource | null | undefined): string | null {
  return dateOnly(rental?.start_date ?? rental?.startDate);
}

/** Actual return / close date. Scheduled end dates on still-active rentals are ignored by callers. */
export function rentalActualEndDate(rental: RentalDurationSource | null | undefined): string | null {
  return dateOnly(rental?.end_date ?? rental?.endDate) ?? dateOnly(rental?.repossessed_on ?? rental?.repossessedOn);
}

/**
 * Day the duration counts through.
 * Active rentals run to today. Ended rentals freeze on the actual end/return date.
 */
export function rentalDurationThrough(
  rental: RentalDurationSource | null | undefined,
  today?: string | null,
): string | null {
  if (!rental) return null;
  if (isActiveRentalStatus(rental.status) || !rentalStatusOf(rental.status)) {
    return dateOnly(today) ?? rentalActualEndDate(rental) ?? rentalStart(rental);
  }
  if (!isEndedRentalStatus(rental.status) && rentalStatusOf(rental.status)) return null;
  return rentalActualEndDate(rental);
}

/** Shared duration for one rental: start → today while active, start → actual end once finished. */
export function formatRentalDurationForRental(
  rental: RentalDurationSource | null | undefined,
  today?: string | null,
): string | null {
  if (!rental || !rentalShowsDuration(rental.status)) return null;
  return formatRentalDurationDays(daysBetween(rentalStart(rental), rentalDurationThrough(rental, today)));
}
