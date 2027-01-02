/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here */
// Vehicle Prep Checklist reads (service role). Warning only.
import { PREP_TABLE, type PrepTick } from "@/lib/vehicle-prep";
import { ENDED_RENTAL_STATUSES } from "@/lib/vehicle-turnaround";
import { tableMissing } from "@/lib/fleet-api.server";

/** Day the car's last rental ended (Eastern date), or null. */
export async function lastEndedOn(admin: any, vehicleId: string): Promise<string | null> {
  const { data } = await admin
    .from("rentals")
    .select("end_date,status")
    .eq("vehicle_id", vehicleId)
    .in("status", [...ENDED_RENTAL_STATUSES])
    .order("end_date", { ascending: false })
    .limit(1);
  const d = (data ?? [])[0]?.end_date;
  return d ? String(d).slice(0, 10) : null;
}

/** Ticks for these cars. Before the migration is applied: enabled false and no ticks. */
export async function loadPrepTicks(admin: any, vehicleIds: string[]): Promise<{ enabled: boolean; ticks: (PrepTick & { vehicle_id: string })[] }> {
  if (!vehicleIds.length) return { enabled: true, ticks: [] };
  const { data, error } = await admin.from(PREP_TABLE).select("vehicle_id,item,checked,checked_at,checked_by_label").in("vehicle_id", vehicleIds).order("checked_at", { ascending: true }).limit(5000);
  if (error) {
    if (tableMissing(error, PREP_TABLE)) return { enabled: false, ticks: [] };
    throw new Error("Could not load prep ticks.");
  }
  return { enabled: true, ticks: data ?? [] };
}
