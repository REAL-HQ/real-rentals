/**
 * Assigning a car that is not available today but has a future
 * vehicles.available_from (dated availability, "Available: Tue, Jan 5").
 *
 * Staff may pick such a car for a renter anywhere a car is assigned (Move
 * Forward terms, the driver profile, Reserve Car, Switch Vehicle on a
 * reservation, the Available Cars board, FLEET assign, and a swap), as long as
 * the rental starts on or after available_from. The other rules stay:
 * never Sold, Retired, Archived, For Sale or Rented, never a car another
 * rental, reservation or open swap already holds, and Rental Ready
 * (public.vehicle_rental_ready_missing) must pass. Rental Ready reads only the
 * car's own facts (year, make, model, VIN, weekly rate), not its status, so the
 * result today is the result on the start date; it is checked now.
 *
 * Status when it is assigned: the same as any reservation. Reserving the car
 * (Reserve Car, a paid Reservation Fee, Switch Vehicle) sets it to Reserved
 * (or Pending Reservation), which takes it off the public listing and out of
 * every picker, and the available_from date stays on the row for reference.
 * The midnight flip never makes a held car Available: it flips to the held
 * status instead, or only clears the date when the car is already held.
 *
 * Pure functions only. Dates are YYYY-MM-DD compared as strings (Eastern).
 */
import { availableFromIso, availableFromRefusal, easternTodayIso, upcomingBadgeLabel, type ListingAvailabilityInput } from "@/lib/listing-availability";
import { dateOnly, fmtDateWeekday } from "@/lib/date-format";

export type FutureAssignVehicle = ListingAvailabilityInput & { archived_at?: string | null };

function key(status: string | null | undefined): string {
  return String(status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/**
 * Statuses a future-dated car may have and still be assigned. Reserved,
 * Pending Reservation and Rented mean someone already holds it; Sold,
 * Retired, Archived and For Sale are out of the fleet.
 */
export const FUTURE_ASSIGN_STATUSES = ["available", "ready", "onboarding", "needs_setup", "maintenance", "unavailable"] as const;

/** Statuses that are never assignable, dated or not. */
export const NEVER_ASSIGN_STATUSES = ["sold", "retired", "archived", "for_sale", "rented"] as const;

/** Statuses a reservation may move onto Reserved / Pending Reservation when the car is future-dated. */
export const FUTURE_HOLD_FROM_STATUSES = ["maintenance", "unavailable", "needs_setup"] as const;

/** True while the car's available_from is a day after today (Eastern). */
export function isFutureDated(v: FutureAssignVehicle, now: Date = new Date()): boolean {
  const from = availableFromIso(v);
  return !!from && from > easternTodayIso(now);
}

/** A future-dated car staff may pick now: dated ahead, in a status that is not held or gone. */
export function isFutureAssignable(v: FutureAssignVehicle, now: Date = new Date()): boolean {
  if (v.archived_at) return false;
  if (!isFutureDated(v, now)) return false;
  return (FUTURE_ASSIGN_STATUSES as readonly string[]).includes(key(v.status));
}

/** Yellow picker pill, "Available: Tue, Jan 5", for a future-assignable car, otherwise null. */
export function futureAssignPill(v: FutureAssignVehicle, now: Date = new Date()): string | null {
  if (!isFutureAssignable(v, now)) return null;
  return upcomingBadgeLabel({ status: "available", available_from: v.available_from }, now);
}

/** The start date to prefill: available_from when the current start is empty or earlier. */
export function defaultStartForVehicle(v: FutureAssignVehicle | null | undefined, currentStart: string | null | undefined, now: Date = new Date()): string {
  const cur = dateOnly(String(currentStart ?? "").trim().slice(0, 10)) ?? "";
  if (!v || !isFutureDated(v, now)) return cur;
  const from = availableFromIso(v)!;
  return !cur || cur < from ? from : cur;
}

export type FutureAssignCheck = { ok: true; future: boolean } | { ok: false; code: "status" | "start_required" | "start_before_available_from"; error: string };

/**
 * Whether the car may be assigned for a rental starting on `start`.
 * For a car that is not future-dated it only enforces start >= available_from
 * (when a past/present date is still set it never blocks) and leaves the
 * caller's existing status rule in place (future: false).
 */
export function futureAssignCheck(v: FutureAssignVehicle, start: string | null | undefined, now: Date = new Date()): FutureAssignCheck {
  const status = key(v.status);
  if (v.archived_at || (NEVER_ASSIGN_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, code: "status", error: "That Vehicle Is Not Free To Assign." };
  }
  const future = isFutureDated(v, now);
  if (future && !(FUTURE_ASSIGN_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, code: "status", error: "That Vehicle Is Not Free To Assign." };
  }
  const day = dateOnly(String(start ?? "").trim().slice(0, 10));
  const from = availableFromIso(v);
  if (future && !day) return { ok: false, code: "start_required", error: `Pick A Start Date On Or After ${fmtDateWeekday(from!)}.` };
  if (from && day && day < from) return { ok: false, code: "start_before_available_from", error: startBeforeAvailableFromError(v) };
  return { ok: true, future };
}

/** "Start Date is before Available From Tue, Jan 5." The same words the server uses. */
export function startBeforeAvailableFromError(v: ListingAvailabilityInput): string {
  return `Start Date is before ${availableFromRefusal(v)}.`;
}

/**
 * Editing available_from on a car that is already assigned: the new date may
 * not be after the assigned start. Clearing the date is always allowed.
 */
export function availableFromEditRefusal(next: string | null | undefined, assignedStart: string | null | undefined): string | null {
  const day = next ? dateOnly(String(next).trim().slice(0, 10)) : null;
  const start = assignedStart ? dateOnly(String(assignedStart).trim().slice(0, 10)) : null;
  if (!day || !start) return null;
  if (day <= start) return null;
  return `Available From can't be after the assigned Start Date, ${fmtDateWeekday(start)}.`;
}

/** The vehicle status a reservation puts a future-dated car in. Same as any car. */
export function heldStatusForRental(rentalStatus: string | null | undefined): "reserved" | "pending_reservation" {
  return key(rentalStatus) === "pending_reservation" ? "pending_reservation" : "reserved";
}

/**
 * A save that only sets or clears Available From. Coordinators (the whole
 * team) may make this edit; every other vehicle field stays Manager+.
 */
export function isAvailableFromOnlyEdit(section: string, values: Record<string, unknown>): boolean {
  const keys = Object.keys(values);
  return section === "identity" && keys.length === 1 && keys[0] === "available_from";
}
