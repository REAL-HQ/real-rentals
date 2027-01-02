import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildFleetCalendar, buildOpsEvents, calendarWindow, type FleetCalendar, type OpsEvent } from "@/lib/vehicles-calendar";

// Fleet Calendar (plan step 9). Staff. Reads rental dates and statuses,
// vehicle downtime, and the Ops Calendar sources (rent schedule, registration
// expiry, available_from, service due) for the vehicles on screen; never
// renter details. Read-only.
export const getVehiclesCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleIds: z.array(z.string().min(1).max(64)).max(200), offsetWeeks: z.number().int().min(-52).max(52).default(0) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<FleetCalendar & { today: string; events: OpsEvent[] }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const win = calendarWindow(today, data.offsetWeeks);
    if (!data.vehicleIds.length) return { today, events: [], ...buildFleetCalendar({ today, ...win, vehicleIds: [], rentals: [], downtime: [] }) };
    const [rentals, downtime, vehicles, schedules] = await Promise.all([
      supabaseAdmin.from("rentals").select("vehicle_id,status,start_date,end_date,next_payment_due,weekly_rate,billing_cadence,pause_started_on,pause_resume_on").in("vehicle_id", data.vehicleIds).neq("status", "cancelled").limit(5000),
      supabaseAdmin.from("vehicle_downtime").select("vehicle_id,started_at,ended_at").in("vehicle_id", data.vehicleIds).limit(5000),
      supabaseAdmin.from("vehicles").select("id,registration_expires_on,available_from").in("id", data.vehicleIds).limit(500),
      supabaseAdmin.from("maintenance_schedules").select("vehicle_id,next_due_on,item,is_active").in("vehicle_id", data.vehicleIds).eq("is_active", true).not("next_due_on", "is", null).limit(5000),
    ]);
    if (rentals.error) throw new Error(rentals.error.message);
    // Downtime and the Ops sources are optional: a missing table or column
    // leaves that type empty instead of failing the calendar.
    const cal = buildFleetCalendar({ today, ...win, vehicleIds: data.vehicleIds, rentals: rentals.data ?? [], downtime: downtime.error ? [] : downtime.data ?? [] });
    const events = buildOpsEvents({
      today,
      days: cal.days,
      vehicleIds: data.vehicleIds,
      rentals: rentals.data ?? [],
      vehicles: vehicles.error ? [] : vehicles.data ?? [],
      schedules: schedules.error ? [] : schedules.data ?? [],
    });
    return { today, events, ...cal };
  });
