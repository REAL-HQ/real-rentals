// A vehicle was saved (price, status, details). Pages that show vehicle data
// and stay open, like Fixed Costs, listen and reload so they never show a stale price.
export const VEHICLE_SAVED_EVENT = "vehicle-saved";

export function notifyVehicleSaved(vehicleId?: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(VEHICLE_SAVED_EVENT, { detail: { vehicleId: vehicleId ?? null } }));
}
