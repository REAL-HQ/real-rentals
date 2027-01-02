import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildFleetPerformance, performanceWindow, isPerformanceVehicle } from "@/lib/fleet-performance";
import { buildPricingSuggestions, dailyPremium, type PricingRow } from "@/lib/pricing-suggestions";
import { vinLast6 } from "@/lib/vehicle-label";

export type PricingVehicle = { id: string; year: number | null; make: string | null; model: string | null; plate: string | null; vinLast6: string | null; thumbnailPath: string | null };

// Pricing suggestions (Dolmar t993u). Owner tier staff only. Read only: no
// insert, update or upsert anywhere, and no price is ever changed from here.
export const getPricingSuggestions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ today: string; from: string; through: string; premium: number; fleetMedianWeekly: number | null; rows: PricingRow[]; vehicles: PricingVehicle[] }> => {
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const win = performanceWindow(today, "last_90");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(win.from)) throw new Error("Invalid pricing window");
    const { loadPaymentCovers, rentalDeals } = await import("@/lib/deal-records.server");
    // Payment covers, then the rentals' deals and the thumbnails, join the reads they do not depend on
    // instead of running one after another (same queries and figures: Earnings speed, Dolmar t1527u).
    const [veh, rentals, swaps, payments, plans, covers] = await Promise.all([
      supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate,created_at").neq("status", "sold").limit(1000),
      supabaseAdmin.from("rentals").select("id,vehicle_id,status,start_date,end_date,weekly_rate").neq("status", "cancelled").limit(5000),
      supabaseAdmin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,weekly_rate,status").eq("status", "completed").limit(2000),
      supabaseAdmin.from("payments").select("id,vehicle_id,rental_id,status,type,reason,notes,due_date,paid_date,stripe_paid_at,net_collected,amount,balance_due,late_fees,refunded_amount")
        .or(`due_date.gte.${win.from},paid_date.gte.${win.from}`).limit(10000),
      loadDailyRentPlans(supabaseAdmin),
      loadPaymentCovers(supabaseAdmin),
    ]);
    for (const r of [veh, rentals, payments]) if (r.error) throw new Error(r.error.message);
    const rows = ((veh.data ?? []) as any[]).filter(isPerformanceVehicle);
    const ids = rows.map((v) => String(v.id));
    const weekly = new Map(rows.map((v) => [String(v.id), v.weekly_rate == null ? null : Number(v.weekly_rate)]));
    const rentalVehicle = new Map(((rentals.data ?? []) as any[]).map((r) => [String(r.id), String(r.vehicle_id ?? "")]));
    const activeRental = new Map(((rentals.data ?? []) as any[]).filter((r) => r.status === "active").map((r) => [String(r.vehicle_id ?? ""), String(r.id)]));
    const planList = [...plans.entries()].map(([rentalId, p]) => ({ dailyRate: Number(p.dailyRate), weeklyRate: weekly.get(rentalVehicle.get(rentalId) ?? "") ?? null }));
    const premium = dailyPremium(planList);
    const { coverDueByPayment, movedDueByPayment } = await import("@/lib/deal-schedule");
    const weekCovers = coverDueByPayment(covers);
    const rentalIds = ((rentals.data ?? []) as any[]).map((r) => String(r.id));
    const [deals, thumbs] = await Promise.all([
      rentalIds.length ? rentalDeals(supabaseAdmin, rentalIds) : Promise.resolve(null),
      loadVehicleThumbnailPaths(supabaseAdmin, ids),
    ]);
    const movedDue = deals ? movedDueByPayment(deals) : null;
    const perf = buildFleetPerformance({ today, period: "last_90", vehicleIds: ids, rentals: rentals.data ?? [], payments: payments.data ?? [], dailyPlans: plans, weekCovers, movedDue, swaps: swaps.data ?? [], createdAt: Object.fromEntries(rows.map((v) => [String(v.id), v.created_at ?? null])), listedWeeklyRates: Object.fromEntries(rows.map((v) => [String(v.id), v.weekly_rate ?? null])) });
    const out = buildPricingSuggestions({
      vehicles: ids.map((id) => {
        const rid = activeRental.get(id);
        const plan = rid ? plans.get(rid) : undefined;
        return { id, weeklyRate: weekly.get(id) ?? null, dailyPlanRate: plan && !plan.endsOn ? Number(plan.dailyRate) : null };
      }),
      performance: perf.rows,
      premium,
    });
    const vehicles: PricingVehicle[] = rows.map((v) => ({ id: String(v.id), year: v.year ?? null, make: v.make ?? null, model: v.model ?? null, plate: v.license_plate ?? null, vinLast6: vinLast6(v.vin) || null, thumbnailPath: thumbs.get(String(v.id)) ?? null }));
    return { today, from: win.from, through: win.through, premium, fleetMedianWeekly: out.fleetMedianWeekly, rows: out.rows, vehicles };
  });
