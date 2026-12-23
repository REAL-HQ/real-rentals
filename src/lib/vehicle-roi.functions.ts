import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OWNER_PNL_ENABLED } from "@/lib/owner-pnl-flag";
import { decimalSourceCents } from "@/lib/unified-finance-live-mapping";
import { isCapitalOrOnboardingExpense } from "@/lib/vehicle-purchase-expense";
import { buildManagerVehicleRoi, buildVehicleRoi, type VehicleRoiReport } from "@/lib/vehicle-roi";
import { etToday } from "@/lib/money-rules";

export type VehicleRoiResponse =
  | { status: "ready"; report: VehicleRoiReport }
  | { status: "unavailable"; reason: string; report: null };

/**
 * Earnings > Vehicle ROI. Manager+, read only. Owners use the all-time Owner
 * P&L so Lifetime Revenue matches Overview All Time. Managers use vehicle_pl
 * plus purchase and onboarding expenses. Those investment rows stay in this report.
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
        return { status: "unavailable", reason: pnl.status === "unavailable" ? pnl.reason : "Vehicle ROI Could Not Be Loaded.", report: null };
      }
      let tollsCents = 0;
      try {
        const page = await readExpensePage(supabaseAdmin as never, { from: null, through: today, vehicleId: null, page: 1, pageSize: 1 }, {
          readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
        });
        tollsCents = page.tollsCents ?? 0;
      } catch {
        tollsCents = 0;
      }
      return { status: "ready", report: buildVehicleRoi(pnl.view, tollsCents) };
    }

    const [{ data: plRows, error: plError }, expenses] = await Promise.all([
      supabaseAdmin.rpc("vehicle_pl", {}),
      supabaseAdmin.from("vehicle_expenses").select("vehicle_id,category,amount"),
    ]);
    if (plError) return { status: "unavailable", reason: "Vehicle ROI Could Not Be Loaded.", report: null };
    if (expenses.error) return { status: "unavailable", reason: "Invested Costs Could Not Be Loaded.", report: null };
    const purchaseByCar = new Map<string, number>();
    for (const row of expenses.data ?? []) {
      if (!isCapitalOrOnboardingExpense(row.category) || !row.vehicle_id) continue;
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
    }));
    return { status: "ready", report: buildManagerVehicleRoi({ cars }) };
  });
