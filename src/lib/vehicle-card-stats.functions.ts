import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildVehicleCardStats, type VehicleCardStat } from "@/lib/vehicle-card-stats";

// Vehicle card stats (plan step 6). Staff may read utilization and next
// rental; Earned (money) is sent to Owners only. Read-only.
export const getVehicleCardStats = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleIds: z.array(z.string().min(1).max(64)).max(200) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ today: string; stats: VehicleCardStat[] }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { tierAllows } = await import("@/lib/roles");
    const showMoney = tierAllows(actor.tier, "owner");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const ids = data.vehicleIds;
    if (!ids.length) return { today, stats: [] };
    const rentals = await supabaseAdmin.from("rentals").select("id,vehicle_id,status,start_date,end_date,next_payment_due").in("vehicle_id", ids).limit(5000);
    if (rentals.error) throw new Error(rentals.error.message);
    const rentalIds = (rentals.data ?? []).map((r: { id: string }) => r.id);
    const payments = showMoney
      ? await supabaseAdmin.from("payments").select("vehicle_id,rental_id,status,paid_date,net_collected,amount,refunded_amount")
        .in("status", ["paid", "refunded"]).gte("paid_date", `${today.slice(0, 4)}-01-01`).limit(5000)
      : { data: [], error: null };
    if (payments.error) throw new Error(payments.error.message);
    const wanted = new Set(ids);
    const mine = (payments.data ?? []).filter((p: { vehicle_id?: string | null; rental_id?: string | null }) => (p.vehicle_id && wanted.has(p.vehicle_id)) || (p.rental_id && rentalIds.includes(p.rental_id)));
    return { today, stats: buildVehicleCardStats({ today, vehicleIds: ids, payments: mine, rentals: rentals.data ?? [], showMoney }) };
  });
