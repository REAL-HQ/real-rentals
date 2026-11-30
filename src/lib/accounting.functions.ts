import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { OWNER_PNL_ENABLED } from "./owner-pnl-flag";
import { PNL_PRESETS, type PnlPreset } from "./owner-pnl-range";
import { OWNER_INCOME_SOURCES, type OwnerIncomeSource } from "./owner-pnl";
import { REVENUE_SORTS, pageRevenue, type RevenuePage } from "./accounting-revenue";

/**
 * Accounting > Revenue (t870u). Owner only, same flag and owner check as
 * getOwnerPnlView, and the same read-only Stripe and table reads (the 60s
 * Stripe cache makes the second read cheap). It returns ONE page of the
 * income lines the P&L decided, plus totals for the whole filtered set.
 * No writes, no Stripe imports, no new SQL.
 */

export type AccountingRevenueResponse =
  | { status: "disabled" }
  | { status: "unavailable"; reason: string }
  | { status: "ready"; page: RevenuePage; revenueCents: number | null; refundsCents: number | null };

const SOURCES = OWNER_INCOME_SOURCES.map((row) => row.source) as [OwnerIncomeSource, ...OwnerIncomeSource[]];

export const getAccountingRevenue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    preset: z.enum(PNL_PRESETS).default("this_month"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    vehicleId: z.string().uuid().nullable().optional(),
    driverId: z.string().uuid().nullable().optional(),
    source: z.enum(SOURCES).nullable().optional(),
    q: z.string().max(80).optional(),
    status: z.enum(["all", "counted", "unattributed", "deposit", "unmatched"]).optional(),
    sort: z.enum(REVENUE_SORTS).optional(),
    dir: z.enum(["asc", "desc"]).optional(),
    page: z.number().int().min(1).max(10_000).optional(),
    pageSize: z.number().int().min(5).max(100).optional(),
  }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<AccountingRevenueResponse> => {
    if (!OWNER_PNL_ENABLED) return { status: "disabled" };
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("./owner-pnl.server");
    const { readLivePartnerChargesTimed } = await import("./partner-statement-read.server");
    const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
    const { vehicleSearchText, VEHICLE_COMBOBOX_SELECT } = await import("./vehicle-label");
    const result = await runOwnerPnlView({
      enabled: true,
      userId: context.userId,
      tier: "owner",
      preset: data.preset as PnlPreset,
      from: data.from,
      through: data.through,
      // Revenue has no expense category, so the Category filter never narrows it.
      filter: { vehicleId: data.vehicleId, driverId: data.driverId, source: data.source, category: null },
      load: () => loadOwnerPnlDirectory(supabaseAdmin),
      readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
      readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
      loadFixed: async () => (await import("./fixed-costs.server")).loadFixedPnlBasis(),
      collectLines: true,
    });
    if (result.status === "disabled") return { status: "disabled" };
    if (result.status !== "ready") return { status: "unavailable", reason: result.reason };
    const vehicleText = new Map<string, string>();
    if (data.q?.trim() || data.sort === "vehicle") {
      const vehicles = await supabaseAdmin.from("vehicles").select(VEHICLE_COMBOBOX_SELECT).limit(5000);
      for (const row of vehicles.data ?? []) vehicleText.set(row.id, vehicleSearchText(row));
    }
    const page = pageRevenue(result.view.revenueLines ?? [], { ...data, vehicleText });
    return { status: "ready", page, revenueCents: result.view.current.revenueCents, refundsCents: result.view.current.refundsCents };
  });
