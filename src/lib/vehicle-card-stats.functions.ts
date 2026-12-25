import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { passThroughByPayment, TOLL_LINK_COLUMNS, tollLinkFromRow } from "@/lib/pass-through";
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
    const swaps = await supabaseAdmin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,weekly_rate,status").eq("status", "completed").limit(2000);
    const swapRentalIds = [...new Set(((swaps.data ?? []) as { rental_id: string; from_vehicle_id: string | null; to_vehicle_id: string | null }[]).filter((s) => ids.includes(String(s.from_vehicle_id)) || ids.includes(String(s.to_vehicle_id))).map((s) => s.rental_id))];
    const swapped = swapRentalIds.length ? await supabaseAdmin.from("rentals").select("id,vehicle_id,status,start_date,end_date,next_payment_due").in("id", swapRentalIds).limit(5000) : { data: [], error: null };
    if (swapped.error) throw new Error(swapped.error.message);
    const rentalById = new Map<string, Record<string, unknown>>();
    for (const r of [...(rentals.data ?? []), ...(swapped.data ?? [])] as Record<string, unknown>[]) rentalById.set(String(r.id), r);
    const rentalRows = [...rentalById.values()];
    const vehicles = await supabaseAdmin.from("vehicles").select("id,created_at").in("id", ids).limit(500);
    const rentalIds = rentalRows.map((r) => String(r.id));
    const payments = showMoney
      ? await supabaseAdmin.from("payments").select("id,type,notes,vehicle_id,rental_id,status,paid_date,due_date,net_collected,amount,refunded_amount")
        .in("status", ["paid", "refunded"]).gte("paid_date", `${today.slice(0, 4)}-01-01`).limit(5000)
      : { data: [], error: null };
    if (payments.error) throw new Error(payments.error.message);
    // Toll and ticket money counts only our fee (lib/pass-through.ts). A failed read fails the card rather than overstating it.
    const tolls = showMoney ? await supabaseAdmin.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).limit(10000) : { data: [], error: null };
    if (tolls.error) throw new Error(tolls.error.message);
    const passThrough = passThroughByPayment((tolls.data ?? []).map((row: Record<string, unknown>) => tollLinkFromRow(row)), (payments.data ?? []) as { id?: string | null; notes?: string | null }[]);
    const wanted = new Set(ids);
    const mine = (payments.data ?? []).filter((p: { vehicle_id?: string | null; rental_id?: string | null }) => (p.vehicle_id && wanted.has(p.vehicle_id)) || (p.rental_id && rentalIds.includes(p.rental_id)));
    return { today, stats: buildVehicleCardStats({ today, vehicleIds: ids, payments: mine, rentals: rentalRows, showMoney, passThrough, swaps: swaps.data ?? [], createdAt: Object.fromEntries(((vehicles.data ?? []) as { id: string; created_at: string | null }[]).map((v) => [v.id, v.created_at])) }) };
  });
