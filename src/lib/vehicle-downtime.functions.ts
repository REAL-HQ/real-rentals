import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { auditStatusEvents, buildDowntime, mergeStatusEvents, type DowntimeReport, type StatusEvent } from "@/lib/vehicle-downtime";

export type DowntimeResponse = { status: "ready"; report: DowntimeReport; weeklyRate: number | null; historyTable: boolean } | { status: "unavailable"; reason: string };

type Admin = any;

export async function loadVehicleDowntime(admin: Admin, vehicleId: string, now = new Date()): Promise<DowntimeResponse> {
  const [car, rentals, audit, table] = await Promise.all([
    admin.from("vehicles").select("id,weekly_rate").eq("id", vehicleId).maybeSingle(),
    admin.from("rentals").select("id,start_date,end_date,status").eq("vehicle_id", vehicleId).limit(2000),
    admin.from("audit_log").select("created_at,metadata").eq("action", "vehicle.status.changed").eq("entity_id", vehicleId).order("created_at", { ascending: true }).limit(2000),
    admin.from("vehicle_status_events").select("changed_at,from_status,to_status").eq("vehicle_id", vehicleId).order("changed_at", { ascending: true }).limit(5000),
  ]);
  if (car.error || !car.data || rentals.error) return { status: "unavailable", reason: "Downtime Could Not Be Loaded." };
  // Swapped-in cars: time on a swap counts as on rent for that car too.
  const swaps = await admin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,status").or(`from_vehicle_id.eq.${vehicleId},to_vehicle_id.eq.${vehicleId}`).eq("status", "completed");
  // A car swapped in is on rent from the swap, not from the rental's start.
  const swappedInAt = new Map<string, string>();
  for (const s of (swaps.data ?? []) as { rental_id: string; to_vehicle_id: string; completed_at: string | null }[]) {
    if (s.to_vehicle_id === vehicleId && s.completed_at) swappedInAt.set(s.rental_id, String(s.completed_at).slice(0, 10));
  }
  const spans = ((rentals.data ?? []) as { id: string; start_date: string | null; end_date: string | null; status: string | null }[]).map((r) => ({ start: swappedInAt.get(r.id) ?? r.start_date, end: r.end_date, status: r.status }));
  // A car swapped out was on rent from the rental's start up to the swap;
  // rentals.vehicle_id already points at the new car, so add that span here.
  const out = ((swaps.data ?? []) as { rental_id: string; from_vehicle_id: string; completed_at: string | null }[]).filter((s) => s.from_vehicle_id === vehicleId && s.completed_at);
  if (out.length) {
    const rr = await admin.from("rentals").select("id,start_date").in("id", out.map((s) => s.rental_id));
    const startOf = new Map(((rr.data ?? []) as { id: string; start_date: string | null }[]).map((r) => [r.id, r.start_date]));
    for (const s of out) spans.push({ start: startOf.get(s.rental_id) ?? null, end: String(s.completed_at).slice(0, 10), status: "swap" });
  }
  const historyTable = !table.error;
  const trig: StatusEvent[] = historyTable ? ((table.data ?? []) as { changed_at: string; from_status: string | null; to_status: string }[]).map((e) => ({ at: e.changed_at, to: e.to_status, from: e.from_status })) : [];
  const events = mergeStatusEvents(trig, audit.error ? [] : auditStatusEvents((audit.data ?? []) as never));
  const weeklyRate = car.data.weekly_rate == null ? null : Number(car.data.weekly_rate);
  return { status: "ready", report: buildDowntime({ events, rentals: spans.filter((s) => s.start), weeklyRate, now }), weeklyRate, historyTable };
}

/** Downtime Days and estimated lost rent for one car. Manager+ (money), read only. */
export const getVehicleDowntime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<DowntimeResponse> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return loadVehicleDowntime(supabaseAdmin, data.vehicleId);
  });
