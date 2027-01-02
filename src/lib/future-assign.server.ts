/**
 * Server checks for assigning a future-dated car (see src/lib/future-assign.ts).
 * Reads with the service role. Before the available_from migration the column
 * read fails and the car is treated as not dated, so nothing new is allowed.
 */
import { futureAssignCheck, isFutureDated, type FutureAssignVehicle } from "@/lib/future-assign";

type Admin = any;

/** Rentals that hold a car. */
export const HOLDING_RENTAL_STATUSES = ["active", "reserved", "on_hold", "pending_reservation"] as const;

export type AssignVehicleRow = FutureAssignVehicle & { id: string; weekly_rate?: number | null };

export async function loadAssignVehicle(admin: Admin, vehicleId: string): Promise<AssignVehicleRow | null> {
  const full = await admin.from("vehicles").select("id,status,archived_at,available_from,weekly_rate").eq("id", vehicleId).maybeSingle();
  if (!full.error) return (full.data as AssignVehicleRow | null) ?? null;
  const base = await admin.from("vehicles").select("id,status,archived_at,weekly_rate").eq("id", vehicleId).maybeSingle();
  if (base.error) throw new Error(base.error.message);
  return base.data ? ({ ...(base.data as AssignVehicleRow), available_from: null }) : null;
}

/** Cars some rental or open swap already holds, out of `ids`. */
export async function heldVehicleIds(
  admin: Admin,
  ids: string[],
  opts: { ignoreRentalId?: string | null; ignoreSwapId?: string | null } = {},
): Promise<Set<string>> {
  const held = new Set<string>();
  if (!ids.length) return held;
  const rs = await admin.from("rentals").select("id,vehicle_id").in("vehicle_id", ids).in("status", [...HOLDING_RENTAL_STATUSES]);
  if (rs.error) throw new Error(rs.error.message);
  for (const r of (rs.data ?? []) as Array<{ id: string; vehicle_id: string | null }>) {
    if (r.vehicle_id && r.id !== opts.ignoreRentalId) held.add(r.vehicle_id);
  }
  try {
    const { VEHICLE_SWAPS_TABLE, OPEN_SWAP_STATUSES } = await import("@/lib/vehicle-swap");
    const sw = await admin.from(VEHICLE_SWAPS_TABLE).select("id,to_vehicle_id").in("to_vehicle_id", ids).in("status", OPEN_SWAP_STATUSES as string[]);
    if (!sw.error) for (const s of (sw.data ?? []) as Array<{ id: string; to_vehicle_id: string | null }>) {
      if (s.to_vehicle_id && s.id !== opts.ignoreSwapId) held.add(s.to_vehicle_id);
    }
  } catch { /* swaps table missing: rentals still checked */ }
  return held;
}

export async function rentalReadyMissingFor(admin: Admin, vehicleId: string): Promise<string[]> {
  const ready = await admin.rpc("vehicle_rental_ready_missing", { _vehicle_id: vehicleId });
  if (ready.error) throw new Error("Could not check whether the car is Rental Ready.");
  return Array.isArray(ready.data) ? (ready.data as unknown[]).map(String) : [];
}

export type FutureAssignResult = { vehicle: AssignVehicleRow | null; future: boolean; error: string | null };

/**
 * Refusal for giving `vehicleId` to a rental that starts on `start`.
 * Every car: start on or after available_from (when set).
 * A future-dated car, in addition: an assignable status, a start date, Rental
 * Ready, and no other rental, reservation or open swap on it. Callers keep
 * their own status rule for a car that is not future-dated (future: false).
 */
export async function futureAssignRefusal(
  admin: Admin,
  input: { vehicleId: string; start: string | null | undefined; ignoreRentalId?: string | null; ignoreSwapId?: string | null; skipHeldCheck?: boolean },
  now: Date = new Date(),
): Promise<FutureAssignResult> {
  const vehicle = await loadAssignVehicle(admin, input.vehicleId);
  if (!vehicle) return { vehicle: null, future: false, error: "Vehicle Not Found." };
  const check = futureAssignCheck(vehicle, input.start, now);
  if (!check.ok) {
    // A car that is not future-dated keeps the caller's status rule; only the date refusal applies here.
    const future = isFutureDated(vehicle, now);
    if (check.code === "status" && !future) return { vehicle, future: false, error: null };
    return { vehicle, future, error: check.error };
  }
  if (!check.future) return { vehicle, future: false, error: null };
  const missing = await rentalReadyMissingFor(admin, vehicle.id);
  if (missing.length) return { vehicle, future: true, error: `That Vehicle Is Not Rental Ready (Missing: ${missing.join(", ")}).` };
  if (!input.skipHeldCheck) {
    const held = await heldVehicleIds(admin, [vehicle.id], { ignoreRentalId: input.ignoreRentalId, ignoreSwapId: input.ignoreSwapId });
    if (held.has(vehicle.id)) return { vehicle, future: true, error: "That Vehicle Already Has A Rental Or Reservation." };
  }
  return { vehicle, future: true, error: null };
}

/**
 * The earliest start date this car is already assigned for: a reservation or
 * hold on it, or an Approved applicant with it on their terms. Null when none.
 * Editing available_from may not move past this day.
 */
export async function earliestAssignedStart(admin: Admin, vehicleId: string): Promise<string | null> {
  const starts: string[] = [];
  const rs = await admin.from("rentals").select("start_date").eq("vehicle_id", vehicleId).in("status", ["reserved", "on_hold", "pending_reservation"]);
  if (!rs.error) for (const r of (rs.data ?? []) as Array<{ start_date: string | null }>) if (r.start_date) starts.push(String(r.start_date).slice(0, 10));
  const apps = await admin.from("applications").select("contract_start_date").eq("vehicle_id", vehicleId).eq("status", "approved").is("deleted_at", null);
  if (!apps.error) for (const a of (apps.data ?? []) as Array<{ contract_start_date: string | null }>) if (a.contract_start_date) starts.push(String(a.contract_start_date).slice(0, 10));
  starts.sort();
  return starts[0] ?? null;
}
