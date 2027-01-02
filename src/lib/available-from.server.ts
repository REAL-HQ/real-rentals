/**
 * Server guard: a booking or agreement start date cannot be before the
 * car's available_from. Reads vehicles.available_from with the service role.
 * Before the migration adds the column the read fails, and nothing is blocked.
 */
import { availableFromRefusal, startBeforeAvailableFrom } from "@/lib/listing-availability";

export async function availableFromForVehicle(
  admin: any,
  vehicleId: string | null | undefined,
): Promise<string | null> {
  if (!vehicleId) return null;
  try {
    const { data, error } = await admin.from("vehicles").select("available_from").eq("id", vehicleId).maybeSingle();
    if (error || !data) return null;
    return (data as { available_from?: string | null }).available_from ?? null;
  } catch {
    return null;
  }
}

/** Refusal text when `start` is before the car's available_from, otherwise null. */
export async function availableFromStartRefusal(
  admin: any,
  vehicleId: string | null | undefined,
  start: string | null | undefined,
): Promise<string | null> {
  if (!vehicleId || !start) return null;
  const available_from = await availableFromForVehicle(admin, vehicleId);
  if (!available_from) return null;
  return startBeforeAvailableFrom(start, { available_from }) ? availableFromRefusal({ available_from }) : null;
}

/** Throws when `start` is before the car's available_from. */
export async function assertStartOnOrAfterAvailableFrom(
  admin: any,
  vehicleId: string | null | undefined,
  start: string | null | undefined,
): Promise<void> {
  const refusal = await availableFromStartRefusal(admin, vehicleId, start);
  if (refusal) throw new Error(`Start Date is before ${refusal}.`);
}
