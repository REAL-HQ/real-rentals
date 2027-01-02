import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  FUEL_LEVELS,
  buildMileageReport,
  milesByYearRows,
  type MileageRental,
  type MileageReport,
  type MileageSwap,
  type OdometerReading,
} from "@/lib/mileage-log";
import { etToday } from "@/lib/money-rules";

export type MileageResponse = { status: "ready"; report: MileageReport; rentals: { id: string; renter: string | null; start: string | null; status: string | null }[] } | { status: "unavailable"; reason: string };

type Admin = any;

const isMissingColumn = (e: { message?: string; code?: string } | null | undefined) => !!e && (String(e.code) === "42703" || /column .* does not exist|schema cache/i.test(String(e.message ?? "")));

/** Everything the Mileage Log needs for one car. Read only. */
export async function loadVehicleMileage(admin: Admin, vehicleId: string, today = etToday()): Promise<MileageResponse> {
  let car = await admin.from("vehicles").select("id,current_odometer,odometer_updated_at,purchase_odometer").eq("id", vehicleId).maybeSingle();
  // Before the migration: no purchase_odometer column yet. Still show rentals.
  if (isMissingColumn(car.error)) car = await admin.from("vehicles").select("id,current_odometer,odometer_updated_at").eq("id", vehicleId).maybeSingle();
  if (car.error || !car.data) return { status: "unavailable", reason: "Mileage Could Not Be Loaded." };
  const [readingsRes, swapsRes, directRes, financeRes, purchaseRes] = await Promise.all([
    admin.from("odometer_readings").select("id,mileage,observed_on,source_type,status,rental_id,fuel_level").eq("vehicle_id", vehicleId).limit(5000),
    admin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,status,completed_at,return_reading_id,pickup_reading_id,return_mileage,pickup_mileage,return_fuel,pickup_fuel").or(`from_vehicle_id.eq.${vehicleId},to_vehicle_id.eq.${vehicleId}`).limit(500),
    admin.from("rentals").select("id").eq("vehicle_id", vehicleId).limit(2000),
    admin.from("vehicle_finance").select("purchase_date").eq("vehicle_id", vehicleId).maybeSingle(),
    admin.from("vehicle_expenses").select("incurred_on").eq("vehicle_id", vehicleId).eq("category", "purchase").order("incurred_on", { ascending: true }).limit(1),
  ]);
  let readings = readingsRes;
  if (isMissingColumn(readings.error)) readings = await admin.from("odometer_readings").select("id,mileage,observed_on,source_type,status,rental_id").eq("vehicle_id", vehicleId).limit(5000);
  if (readings.error || swapsRes.error || directRes.error) return { status: "unavailable", reason: "Mileage Could Not Be Loaded." };
  const swaps = (swapsRes.data ?? []) as MileageSwap[];
  const rentalIds = [...new Set([...(directRes.data ?? []).map((r: { id: string }) => r.id), ...swaps.map((s) => s.rental_id)])];
  let rentals: MileageRental[] = [];
  let allSwaps: MileageSwap[] = swaps;
  if (rentalIds.length) {
    const [rr, ss] = await Promise.all([
      admin.from("rentals").select("id,vehicle_id,start_date,end_date,status,weekly_rate,pickup_reading_id,return_reading_id,application_id").in("id", rentalIds),
      admin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,status,completed_at,return_reading_id,pickup_reading_id,return_mileage,pickup_mileage,return_fuel,pickup_fuel").in("rental_id", rentalIds),
    ]);
    if (rr.error || ss.error) return { status: "unavailable", reason: "Mileage Could Not Be Loaded." };
    allSwaps = (ss.data ?? []) as MileageSwap[];
    const appIds = [...new Set((rr.data ?? []).map((r: any) => r.application_id).filter(Boolean))];
    const apps = appIds.length ? await admin.from("applications").select("id,full_name").in("id", appIds) : { data: [] };
    const nameOf = new Map(((apps.data ?? []) as { id: string; full_name: string | null }[]).map((a) => [a.id, a.full_name]));
    rentals = ((rr.data ?? []) as any[])
      .filter((r) => r.status !== "cancelled")
      .map((r) => ({ ...r, renter: nameOf.get(r.application_id) ?? null }));
    // The swap's other car's readings are not this car's; only this car's readings count.
  }
  const v = car.data as { current_odometer: number | null; odometer_updated_at: string | null; purchase_odometer?: number | null };
  const purchaseDate = (financeRes.data?.purchase_date as string | null) ?? ((purchaseRes.data ?? [])[0]?.incurred_on as string | null) ?? null;
  const report = buildMileageReport({
    vehicleId,
    purchaseOdometer: v.purchase_odometer ?? null,
    purchaseDate,
    currentOdometer: v.current_odometer ?? null,
    currentOn: v.odometer_updated_at ? String(v.odometer_updated_at).slice(0, 10) : null,
    readings: (readings.data ?? []) as OdometerReading[],
    rentals,
    swaps: allSwaps,
    today,
  });
  return { status: "ready", report, rentals: rentals.map((r) => ({ id: r.id, renter: r.renter, start: r.start_date, status: r.status })) };
}

export const getVehicleMileage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<MileageResponse> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return loadVehicleMileage(supabaseAdmin, data.vehicleId);
  });

/**
 * Log a pickup or return odometer (and fuel) for a rental on this car. A
 * second reading of the same kind supersedes the first (kept, marked
 * superseded) so the history stays. Staff only.
 */
export const recordRentalOdometer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      rentalId: z.string().uuid(),
      vehicleId: z.string().uuid(),
      kind: z.enum(["pickup", "return"]),
      mileage: z.number().int().min(0).max(1_999_999),
      fuelLevel: z.enum(FUEL_LEVELS).nullable(),
      observedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; readingId: string } | { ok: false; error: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (data.observedOn > etToday()) return { ok: false, error: "The date cannot be in the future." };
    const rental = await supabaseAdmin.from("rentals").select("id,vehicle_id,driver_id,pickup_reading_id,return_reading_id").eq("id", data.rentalId).maybeSingle();
    if (rental.error || !rental.data) return { ok: false, error: "Rental Not Found." };
    const col = data.kind === "pickup" ? "pickup_reading_id" : "return_reading_id";
    const prior = (rental.data as Record<string, string | null>)[col];
    const ins = await supabaseAdmin
      .from("odometer_readings")
      .insert({
        vehicle_id: data.vehicleId,
        mileage: data.mileage,
        observed_on: data.observedOn,
        source_type: data.kind === "pickup" ? "rental_checkout" : "rental_return",
        source_id: data.rentalId,
        rental_id: data.rentalId,
        driver_id: (rental.data as { driver_id: string | null }).driver_id ?? null,
        fuel_level: data.fuelLevel,
        entered_by: context.userId,
        supersedes_id: prior ?? null,
        note: `Mileage Log by ${actor.email ?? "staff"}`,
      } as never)
      .select("id")
      .single();
    if (ins.error || !ins.data) return { ok: false, error: "The Reading Could Not Be Saved." };
    const id = (ins.data as { id: string }).id;
    if (prior) await supabaseAdmin.from("odometer_readings").update({ status: "superseded" }).eq("id", prior);
    // Only the rental's current car gets linked on the rental; a swapped-out car keeps its swap reading.
    if ((rental.data as { vehicle_id: string | null }).vehicle_id === data.vehicleId) {
      await supabaseAdmin.from("rentals").update({ [col]: id } as never).eq("id", data.rentalId);
    }
    await supabaseAdmin.from("audit_log").insert({
      actor_user_id: context.userId, actor_email: actor.email, action: "vehicle.mileage_logged", entity_type: "vehicle", entity_id: data.vehicleId,
      summary: `${data.kind === "pickup" ? "Pickup" : "Return"} odometer ${data.mileage.toLocaleString("en-US")}`, metadata: { rental_id: data.rentalId, reading_id: id, fuel_level: data.fuelLevel, superseded: prior ?? null },
    } as never);
    return { ok: true, readingId: id };
  });

/** Year-end "Miles By Year" export for every working car. Staff only, read only. */
export const getMilesByYear = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ year: z.number().int().min(2020).max(2100) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; rows: string[][] } | { ok: false; error: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cars = await supabaseAdmin.from("vehicles").select("id,unit_number,year,make,model,license_plate,vin,status,archived_at").limit(2000);
    if (cars.error) return { ok: false, error: "Vehicles Could Not Be Loaded." };
    const list = ((cars.data ?? []) as any[]).filter((c) => !c.archived_at || String(c.archived_at).slice(0, 4) >= String(data.year));
    const out: { label: string; plate: string | null; vin: string | null; report: MileageReport }[] = [];
    for (const c of list) {
      const res = await loadVehicleMileage(supabaseAdmin, c.id);
      if (res.status !== "ready") continue;
      out.push({ label: [c.unit_number, c.year, c.make, c.model].filter(Boolean).join(" "), plate: c.license_plate ?? null, vin: c.vin ?? null, report: res.report });
    }
    return { ok: true, rows: milesByYearRows(out, data.year) };
  });
