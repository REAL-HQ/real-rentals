/**
 * Dated availability for public listings (vehicles.available_from).
 *
 * A car with available_from after today, counted on the Eastern calendar, is
 * "upcoming": its listing says "Available: Tue, Jan 5" and it is not counted
 * as available now. From that day on (or with no date) the normal status
 * rules apply, and an available car says "Available".
 *
 * Date-only values are compared as calendar strings, never parsed through
 * `new Date("YYYY-MM-DD")`, so nothing shifts a day around UTC midnight.
 */
import { dateOnly, fmtDateWeekday } from "@/lib/date-format";
import { isPublicHiddenVehicleStatus } from "@/lib/fleet-summary";

export type ListingAvailabilityInput = {
  status?: string | null;
  available_from?: string | null;
};

const ET = "America/New_York";

/** Today's calendar date in Eastern time, YYYY-MM-DD. */
export function easternTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ET,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function statusKey(status: string | null | undefined): string {
  return String(status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** Statuses that can be shown as upcoming. A rented car stays off this path. */
const UPCOMING_STATUSES = new Set([
  "available",
  "maintenance",
  "onboarding",
  "needs_setup",
  "unavailable",
  "out_of_service",
  "coming_soon",
  "available_soon",
]);

export function availableFromIso(row: ListingAvailabilityInput): string | null {
  const raw = row.available_from;
  if (typeof raw !== "string") return null;
  return dateOnly(raw.trim()) ?? dateOnly(raw.trim().slice(0, 10));
}

/** True while available_from is a day after today in Eastern time. */
export function isUpcomingListing(row: ListingAvailabilityInput, now: Date = new Date()): boolean {
  const from = availableFromIso(row);
  if (!from || from <= easternTodayIso(now)) return false;
  const key = statusKey(row.status);
  if (isPublicHiddenVehicleStatus(key)) return false;
  return UPCOMING_STATUSES.has(key);
}

/** Available now: the back office says available and no future available_from. */
export function isAvailableNowListing(row: ListingAvailabilityInput, now: Date = new Date()): boolean {
  return statusKey(row.status) === "available" && !isUpcomingListing(row, now);
}

/** "Available: Tue, Jan 5" for an upcoming car, otherwise null. */
export function upcomingBadgeLabel(row: ListingAvailabilityInput, now: Date = new Date()): string | null {
  if (!isUpcomingListing(row, now)) return null;
  const from = availableFromIso(row)!;
  const day = fmtDateWeekday(from);
  return day ? `Available: ${day}` : null;
}

/**
 * The public card badge. Upcoming cars get the dated badge, available-now
 * cars get "Available", everything else gets no badge (as before).
 */
export function listingBadgeLabel(row: ListingAvailabilityInput, now: Date = new Date()): string | null {
  const upcoming = upcomingBadgeLabel(row, now);
  if (upcoming) return upcoming;
  return isAvailableNowListing(row, now) ? "Available" : null;
}

/** Shown on the default "Available Now Only" fleet list: available now or upcoming. */
export function isListedByDefault(row: ListingAvailabilityInput, now: Date = new Date()): boolean {
  return isAvailableNowListing(row, now) || isUpcomingListing(row, now);
}

/** schema.org availability for the detail page Offer, or null to claim none. */
export function schemaAvailability(
  row: ListingAvailabilityInput,
  now: Date = new Date(),
): { availability: string; availabilityStarts?: string } | null {
  if (isUpcomingListing(row, now)) {
    return { availability: "https://schema.org/PreOrder", availabilityStarts: availableFromIso(row)! };
  }
  if (statusKey(row.status) === "available") return { availability: "https://schema.org/InStock" };
  return null;
}

/** The car's available_from as YYYY-MM-DD, or null when unset. */
export function earliestStartIso(row: ListingAvailabilityInput): string | null {
  return availableFromIso(row);
}

/** True when `start` is a calendar day before the car's available_from. */
export function startBeforeAvailableFrom(
  start: string | null | undefined,
  row: ListingAvailabilityInput,
): boolean {
  const earliest = earliestStartIso(row);
  if (!earliest || !start) return false;
  const day = dateOnly(String(start).trim().slice(0, 10));
  if (!day) return false;
  return day < earliest;
}

/** Short refusal, e.g. "Available From Tue, Jan 5". */
export function availableFromRefusal(row: ListingAvailabilityInput): string {
  const from = availableFromIso(row);
  return from ? `Available From ${fmtDateWeekday(from)}` : "Available From";
}

/**
 * The number the fleet page prints in "Showing N ...". With the default
 * "Available Now Only" filter and upcoming cars in the list, it counts only
 * cars available now; otherwise it counts every card shown.
 */
export function fleetShownCount<T extends ListingAvailabilityInput>(
  filtered: T[],
  availableOnly: boolean,
  now: Date = new Date(),
): number {
  if (availableOnly && filtered.some((v) => isUpcomingListing(v, now))) {
    return filtered.filter((v) => isAvailableNowListing(v, now)).length;
  }
  return filtered.length;
}

/** "Vehicle" for exactly one, otherwise "Vehicles". */
export function vehicleWord(count: number): "Vehicle" | "Vehicles" {
  return count === 1 ? "Vehicle" : "Vehicles";
}

/**
 * Admin Vehicles list pill (list and cards views). While available_from is
 * ahead (Eastern time) the status pill reads "Available: Tue, Jan 5" in the
 * yellow pending style. Otherwise null, and the normal status pill shows.
 * Display only: the caret and its dropdown are unchanged.
 */
export function adminUpcomingPill(
  row: ListingAvailabilityInput & { on_rent?: boolean | null; archived_at?: string | null },
  now: Date = new Date(),
): { label: string; variant: "pending" } | null {
  if (row.on_rent || row.archived_at) return null;
  const label = upcomingBadgeLabel(row, now);
  return label ? { label, variant: "pending" } : null;
}
