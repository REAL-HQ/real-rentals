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
