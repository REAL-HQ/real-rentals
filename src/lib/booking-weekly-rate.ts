import { weeklyRateOf, type WeeklyRateFact, type WeeklyRateSlot } from "@/lib/fleet-performance";

/**
 * The Weekly Rate on a By Vehicle row, one rule for car rows and booking rows (Dolmar, Dec 29 2026):
 * the day-weighted rate the renter had on this car in the period (rentedDaysAndRates keeps a car a
 * renter swapped off on its own rate), else the rate of the booking that holds the car but has not
 * had a day yet, else the car's listed rate. fromRental: the rate came from a rental, so it can hold
 * a waiver. Expenses > Fixed > Vehicles reads the same rule for the car's current booking.
 */
export function bookingWeeklyRate(
  slot: WeeklyRateSlot | undefined,
  rental: { weeklyRate?: unknown } | null | undefined,
  listedRate: unknown,
): WeeklyRateFact & { fromRental: boolean } {
  const rated = weeklyRateOf(slot, undefined);
  if (rated.weeklyRate != null) return { ...rated, fromRental: true };
  const own = Number(rental?.weeklyRate);
  if (rental && Number.isFinite(own) && own > 0) return { weeklyRate: own, weeklyRateSource: "rental", weeklyRateCount: 1, fromRental: true };
  return { ...weeklyRateOf(undefined, listedRate), fromRental: false };
}
