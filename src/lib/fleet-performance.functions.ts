import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildFleetPerformance, isPerformanceVehicle, performanceWindow, type FleetPerformance } from "@/lib/fleet-performance";
import { vinLast6 } from "@/lib/vehicle-label";

export type PerformanceVehicle = { id: string; year: number | null; make: string | null; model: string | null; plate: string | null; vinLast6: string | null; thumbnailPath: string | null };

// Fleet Performance (plan step 8). Manager tier, like Accounting itself.
// Read-only: vehicles, rental dates and rent payment rows. No renter details.
export const getFleetPerformance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ period: z.enum(["last_30", "last_90", "year"]).default("last_90") }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<FleetPerformance & { today: string; vehicles: PerformanceVehicle[] }> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const win = performanceWindow(today, data.period);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(win.from)) throw new Error("Invalid performance window");
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const { loadPaymentCovers, rentalDeals } = await import("@/lib/deal-records.server");
    // Payment covers, then the rentals' deals and the thumbnails, join the reads they do not depend on
    // instead of running one after another (same queries and figures: Earnings speed, Dolmar t1527u).
    const [veh, rentals, swaps, payments, dailyPlans, covers] = await Promise.all([
      supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate,created_at").neq("status", "sold").limit(1000),
      supabaseAdmin.from("rentals").select("id,vehicle_id,status,start_date,end_date,weekly_rate").neq("status", "cancelled").limit(5000),
      supabaseAdmin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,weekly_rate,status").eq("status", "completed").limit(2000),
      supabaseAdmin.from("payments").select("id,vehicle_id,rental_id,status,type,reason,notes,due_date,paid_date,stripe_paid_at,net_collected,amount,balance_due,late_fees,refunded_amount")
        .or(`due_date.gte.${win.from},paid_date.gte.${win.from}`).limit(10000),
      loadDailyRentPlans(supabaseAdmin),
      loadPaymentCovers(supabaseAdmin),
    ]);
    for (const r of [veh, rentals, payments]) if (r.error) throw new Error(r.error.message);
    const { coverDueByPayment, movedDueByPayment } = await import("@/lib/deal-schedule");
    const weekCovers = coverDueByPayment(covers);
    const rentalIds = ((rentals.data ?? []) as any[]).map((r) => String(r.id));
    const rows = ((veh.data ?? []) as any[]).filter(isPerformanceVehicle);
    const ids = rows.map((v) => String(v.id));
    const [deals, thumbs] = await Promise.all([
      rentalIds.length ? rentalDeals(supabaseAdmin, rentalIds) : Promise.resolve(null),
      loadVehicleThumbnailPaths(supabaseAdmin, ids),
    ]);
    const movedDue = deals ? movedDueByPayment(deals) : null;
    const vehicles: PerformanceVehicle[] = rows.map((v) => ({
      id: String(v.id), year: v.year ?? null, make: v.make ?? null, model: v.model ?? null,
      plate: v.license_plate ?? null, vinLast6: vinLast6(v.vin) || null, thumbnailPath: thumbs.get(String(v.id)) ?? null,
    }));
    return { today, vehicles, ...buildFleetPerformance({ today, period: data.period, vehicleIds: ids, rentals: rentals.data ?? [], payments: payments.data ?? [], dailyPlans, weekCovers, movedDue, swaps: swaps.data ?? [], createdAt: Object.fromEntries(rows.map((v) => [String(v.id), v.created_at ?? null])), listedWeeklyRates: Object.fromEntries(rows.map((v) => [String(v.id), v.weekly_rate ?? null])) }) };
  });
