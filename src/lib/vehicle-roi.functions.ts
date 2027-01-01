import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OWNER_PNL_ENABLED } from "@/lib/owner-pnl-flag";
import { decimalSourceCents } from "@/lib/unified-finance-live-mapping";
import { isVehicleCapitalExpense } from "@/lib/vehicle-purchase-expense";
import { buildManagerVehicleRoi, buildVehicleRoi, type VehicleRoiReport } from "@/lib/vehicle-roi";
import { etToday } from "@/lib/money-rules";

export type VehicleRoiResponse =
  | { status: "ready"; report: VehicleRoiReport }
  | { status: "unavailable"; reason: string; report: null };

/**
 * Earnings > ROI. Manager+, read only. Owners use the all-time Owner
 * P&L so Lifetime Revenue matches Overview All Time. Managers use vehicle_pl
 * plus purchase and onboarding expenses. Those rows stay in this report.
 */
export const getVehicleRoi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<VehicleRoiResponse> => {
    const { requireManager, getActor } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const actor = await getActor(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const today = etToday();

    if (actor?.tier === "owner" && OWNER_PNL_ENABLED) {
      const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("./owner-pnl.server");
      const { readLivePartnerChargesTimed } = await import("./partner-statement-read.server");
      const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
      const { readExpensePage } = await import("./accounting-expenses.functions");
      // The toll total read runs alongside the P&L instead of after it (same reads and figures).
      const tollsRead = readExpensePage(supabaseAdmin as never, { from: null, through: today, vehicleId: null, page: 1, pageSize: 1 }, {
        readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
      }).then((page) => page.tollsCents ?? 0, () => 0);
      const pnl = await runOwnerPnlView({
        enabled: true,
        userId: context.userId,
        tier: "owner",
        preset: "all_time",
        filter: {},
        load: () => loadOwnerPnlDirectory(supabaseAdmin),
        readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
        readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
        loadFixed: async () => (await import("./fixed-costs.server")).loadFixedPnlBasis(),
      });
      if (pnl.status !== "ready" || !pnl.view) {
        return { status: "unavailable", reason: pnl.status === "unavailable" ? pnl.reason : "ROI Could Not Be Loaded.", report: null };
      }
      const tollsCents = await tollsRead;
      return { status: "ready", report: buildVehicleRoi(pnl.view, tollsCents) };
    }

    const [{ data: plRows, error: plError }, expenses, vehicles] = await Promise.all([
      supabaseAdmin.rpc("vehicle_pl", {}),
      supabaseAdmin.from("vehicle_expenses").select("vehicle_id,category,amount"),
      supabaseAdmin.from("vehicles").select("id,status,archived_at,weekly_rate"),
    ]);
    if (plError) return { status: "unavailable", reason: "ROI Could Not Be Loaded.", report: null };
    if (expenses.error) return { status: "unavailable", reason: "Invested Costs Could Not Be Loaded.", report: null };
    const fleet = new Map((vehicles.data ?? []).map((row) => [row.id, !row.archived_at && !["sold", "retired", "totaled", "archived"].includes(String(row.status ?? ""))]));
    const weekly = new Map((vehicles.data ?? []).map((row) => [row.id, row.weekly_rate == null ? null : Number(row.weekly_rate)]));
    const purchaseByCar = new Map<string, number>();
    for (const row of expenses.data ?? []) {
      if (!isVehicleCapitalExpense(row.category) || !row.vehicle_id) continue;
      const cents = decimalSourceCents(row.amount);
      if (cents == null) continue;
      purchaseByCar.set(row.vehicle_id, (purchaseByCar.get(row.vehicle_id) ?? 0) + cents);
    }
    const ids = ((plRows ?? []) as { vehicle_id: string }[]).map((row) => row.vehicle_id);
    const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
    const photos = ids.length ? await loadVehicleThumbnailPaths(supabaseAdmin, ids) : new Map<string, string>();
    const cars = ((plRows ?? []) as {
      vehicle_id: string; year: number | null; make: string | null; model: string | null; license_plate: string | null;
      revenue: number; expenses: number; maintenance: number;
    }[]).map((row) => ({
      id: row.vehicle_id,
      label: [row.year, row.make, row.model].filter(Boolean).join(" ") || "Vehicle",
      year: row.year,
      make: row.make,
      model: row.model,
      plate: row.license_plate,
      thumbnailPath: photos.get(row.vehicle_id) ?? null,
      revenueCents: Math.round(Number(row.revenue ?? 0) * 100),
      expenseCents: Math.round(Number(row.expenses ?? 0) * 100),
      maintenanceCents: Math.round(Number(row.maintenance ?? 0) * 100),
      purchaseCostCents: purchaseByCar.get(row.vehicle_id) ?? 0,
      inFleet: fleet.get(row.vehicle_id) ?? true,
      weeklyRate: weekly.get(row.vehicle_id) ?? null,
    }));
    return { status: "ready", report: buildManagerVehicleRoi({ cars }) };
  });
