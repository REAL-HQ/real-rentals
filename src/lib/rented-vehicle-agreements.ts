// A vehicle that is already actively rented cannot take a new rental
// agreement for a different renter. Addenda and swaps for the current
// renter stay allowed. Pure: no database.

export const VEHICLE_ALREADY_RENTED =
  "This vehicle is already rented to another renter. A new rental agreement cannot be sent. Use a swap or addendum for the current renter.";

export type ActiveRentalOnVehicle = {
  id?: string | null;
  application_id?: string | null;
  vehicle_id?: string | null;
  status?: string | null;
};

export const VEHICLE_ALREADY_RESERVED =
  "This vehicle is already reserved by another renter who paid the Reservation Fee. A new rental agreement cannot be sent. Assign another car.";

/** Assignment refusals (driver profile picker, Available Cars board). */
export const ASSIGN_VEHICLE_RENTED = "This car is already rented to another renter. Assign another car.";
export const ASSIGN_VEHICLE_RESERVED = "This car is already reserved by another renter who paid the Reservation Fee. Assign another car.";

/** Rentals that mean a renter paid to claim the car but it is not out on rent yet. */
export const RESERVED_RENTAL_STATUSES = ["pending_reservation", "reserved", "on_hold"] as const;

/** True when this send is a new rental agreement (not an addendum or swap). */
export function isNewRentalAgreementSend(amendment: unknown): boolean {
  return amendment == null;
}

/**
 * Refuse a new rental agreement when the car already has an active rental
 * for someone else. The current renter may still receive an addendum or swap.
 */
export function rentedVehicleSendBlocker(input: {
  applicationId: string;
  vehicleId: string | null | undefined;
  activeRentals: readonly ActiveRentalOnVehicle[];
  amendment?: unknown;
}): string | null {
  if (!isNewRentalAgreementSend(input.amendment)) return null;
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return null;
  const other = input.activeRentals.find((r) => {
    if (String(r.status ?? "").toLowerCase() !== "active") return false;
    if (String(r.vehicle_id ?? "") !== vehicleId) return false;
    const holder = String(r.application_id ?? "").trim();
    return holder !== "" && holder !== input.applicationId;
  });
  return other ? VEHICLE_ALREADY_RENTED : null;
}

function heldByOther(rows: readonly ActiveRentalOnVehicle[], vehicleId: string, applicationId: string, statuses: readonly string[]): ActiveRentalOnVehicle | undefined {
  return rows.find((r) => {
    if (!statuses.includes(String(r.status ?? "").toLowerCase())) return false;
    if (String(r.vehicle_id ?? "") !== vehicleId) return false;
    const holder = String(r.application_id ?? "").trim();
    return holder !== "" && holder !== applicationId;
  });
}

/**
 * Multi-assign until paid (docs/first-to-pay.md): several approved applicants
 * may hold agreements on one car until the first one signs AND pays the
 * Reservation Fee. After that the car is reserved (Pending Reservation,
 * Reserved or On Hold) for that renter and no new rental agreement may be sent
 * to anyone else. Addenda and swaps for the holder stay allowed.
 */
export function reservedVehicleSendBlocker(input: {
  applicationId: string;
  vehicleId: string | null | undefined;
  holdingRentals: readonly ActiveRentalOnVehicle[];
  amendment?: unknown;
}): string | null {
  if (!isNewRentalAgreementSend(input.amendment)) return null;
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return null;
  return heldByOther(input.holdingRentals, vehicleId, input.applicationId, RESERVED_RENTAL_STATUSES) ? VEHICLE_ALREADY_RESERVED : null;
}

/**
 * Staff assigning a car (driver profile picker, Available Cars board). Other
 * applicants with the same car on an unpaid agreement never block it; a car
 * already paid-reserved or rented by someone else does.
 */
export function vehicleAssignBlocker(input: {
  applicationId: string;
  vehicleId: string | null | undefined;
  holdingRentals: readonly ActiveRentalOnVehicle[];
}): string | null {
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return null;
  if (heldByOther(input.holdingRentals, vehicleId, input.applicationId, ["active"])) return ASSIGN_VEHICLE_RENTED;
  if (heldByOther(input.holdingRentals, vehicleId, input.applicationId, RESERVED_RENTAL_STATUSES)) return ASSIGN_VEHICLE_RESERVED;
  return null;
}
