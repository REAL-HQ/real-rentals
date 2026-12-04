import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildFleetCalendar, calendarWindow, type FleetCalendar } from "@/lib/vehicles-calendar";

// Fleet Calendar (plan step 9). Staff. Reads rental dates and statuses and
// vehicle downtime for the vehicles on screen; never renter details. Read-only.
export const getVehiclesCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleIds: z.array(z.string().min(1).max(64)).max(200), offsetWeeks: z.number().int().min(-52).max(52).default(0) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<FleetCalendar & { today: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const win = calendarWindow(today, data.offsetWeeks);
    if (!data.vehicleIds.length) return { today, ...buildFleetCalendar({ today, ...win, vehicleIds: [], rentals: [], downtime: [] }) };
    const [rentals, downtime] = await Promise.all([
      supabaseAdmin.from("rentals").select("vehicle_id,status,start_date,end_date").in("vehicle_id", data.vehicleIds).neq("status", "cancelled").limit(5000),
      supabaseAdmin.from("vehicle_downtime").select("vehicle_id,started_at,ended_at").in("vehicle_id", data.vehicleIds).limit(5000),
    ]);
    if (rentals.error) throw new Error(rentals.error.message);
    // Downtime is optional: a missing table or column leaves Service empty instead of failing the calendar.
    return { today, ...buildFleetCalendar({ today, ...win, vehicleIds: data.vehicleIds, rentals: rentals.data ?? [], downtime: downtime.error ? [] : downtime.data ?? [] }) };
  });
