// Available cars board — pure rules.
import { isFutureAssignable } from "@/lib/future-assign";
export const ASSIGNABLE_DRIVER_STATUSES = new Set(["approved", "active"]);
export const BOARD_VEHICLE_STATUSES = ["available", "onboarding", "reserved"] as const;

export type AssignCheck = { ok: true } | { ok: false; error: string };

export function canAssign(
  driver: { status: string | null; vehicle_id: string | null } | null,
  vehicle: { status: string | null; archived_at?: string | null; assignedTo?: string | null; available_from?: string | null } | null,
  driverId: string,
): AssignCheck {
  if (!driver) return { ok: false, error: "Driver not found." };
  if (!ASSIGNABLE_DRIVER_STATUSES.has(String(driver.status))) return { ok: false, error: "Only approved drivers can be assigned a car." };
  if (!vehicle || vehicle.archived_at) return { ok: false, error: "Car not found." };
  // A future-dated car (Available: Tue, Jan 5) can be assigned now; its start is held to that day.
  if (String(vehicle.status).toLowerCase() !== "available" && !isFutureAssignable(vehicle)) return { ok: false, error: "This car is not available." };
  // First To Pay (docs/first-to-pay.md): another applicant with this car on an
  // agreement does not block it. Whoever pays the Reservation Fee first gets it.
  void driverId;
  if (driver.vehicle_id && driver.vehicle_id !== null) return { ok: false, error: "This driver already has a car. Unassign it first." };
  return { ok: true };
}
