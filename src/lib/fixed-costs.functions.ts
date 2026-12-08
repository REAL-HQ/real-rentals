import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";
import {
  buildCarNet,
  buildFixedCosts,
  CAR_OVERRIDES_SETTING,
  NET_GOAL_MAX,
  NET_GOAL_SETTING,
  type CarOverride,
  type CarNetRow,
  FIXED_COST_FREQUENCIES,
  FIXED_COST_KINDS,
  fixedCostInputError,
  type FixedCostItem,
  type FixedCostRental,
  type FixedCostsReport,
  type FixedCostVehicle,
} from "./fixed-costs";

/**
 * Fixed Costs (Accounting, Owner only). Every call checks the owner tier on
 * the server; RLS on fixed_cost_items is owner-only as well. Reads vehicles,
 * active rentals and renter names live, so new cars and renters show up at
 * once. Writes touch only fixed_cost_items and are audit logged.
 */

export type FixedCostsResponse =
  | { status: "disabled"; report: null }
  | { status: "setup_needed"; report: FixedCostsReport }
  | { status: "ok"; report: FixedCostsReport };

import { cleanOverrides, easternToday, FETCH_LIMIT, isMissingTable } from "./fixed-costs-util";
export { cleanOverrides, isMissingTable };

export const getFixedCosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FixedCostsResponse> => {
    if (!FIXED_COSTS_ENABLED) return { status: "disabled", report: null };
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const { loadFixedCostsReport } = await import("./fixed-costs.server");
    return loadFixedCostsReport();
  });

export type FixedCostsNetMonth = {
  month: string;
  rows: CarNetRow[];
  totals: ReturnType<typeof buildCarNet>["totals"];
  /** Share of the month counted (a month still running counts the days so far). */
  fraction: number;
  note: string | null;
};

export type FixedCostsNetResponse = { status: "disabled" } | { status: "ok"; since: string; months: FixedCostsNetMonth[] };

/**
 * Net per car for each of the given Eastern Time months. It reads the Owner
 * P&L, so revenue (Stripe net plus recorded payments, after refunds), the
 * expenses, and the Fixed Costs proration are exactly what the P&L shows. A
 * recorded Insurance or GPS expense that Fixed Costs already charge is not
 * counted twice. Months before the start date, or ones that cannot be read,
 * come back Unknown. Read only.
 */
export const getFixedCostsNet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ months: z.array(z.string().regex(/^\d{4}-\d{2}$/)).min(1).max(6) }).parse(d))
  .handler(async ({ data, context }): Promise<FixedCostsNetResponse> => {
    if (!FIXED_COSTS_ENABLED) return { status: "disabled" };
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const { loadFixedCostsReport, loadFixedPnlBasis } = await import("./fixed-costs.server");
    const loaded = await loadFixedCostsReport();
    const cars = loaded.report?.cars ?? [];
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("./owner-pnl.server");
    const { readLivePartnerChargesTimed } = await import("./partner-statement-read.server");
    const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
    let since = "";
    let byMonth = new Map<string, import("./owner-pnl-fixed").FixedMonth>();
    let spareMonthly = 0;
    let failure: string | null = null;
    try {
      const res = await runOwnerPnlView({
        enabled: true,
        userId: context.userId,
        tier: "owner",
        preset: "all_time",
        filter: {},
        load: () => loadOwnerPnlDirectory(supabaseAdmin),
        readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
        readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
        loadFixed: loadFixedPnlBasis,
      });
      if (res.status !== "ready" || !res.view.fixed) failure = res.status === "ready" ? "Fixed Costs are not set up" : res.status === "unavailable" ? res.reason : "The P&L is off";
      else {
        since = res.view.fixed.since;
        spareMonthly = res.view.fixed.spareMonthly;
        byMonth = new Map(res.view.fixed.months.map((m) => [m.month, m]));
      }
    } catch {
      failure = "Revenue could not be read";
    }
    const months: FixedCostsNetMonth[] = data.months.map((month) => {
      const seg = byMonth.get(month);
      const revenueByVehicle: Record<string, number | null> = {};
      const expensesByVehicle: Record<string, number | null> = {};
      let note: string | null = failure;
      if (seg) {
        for (const c of seg.cars) {
          revenueByVehicle[c.vehicleId] = c.revenue;
          expensesByVehicle[c.vehicleId] = c.expenses;
        }
      } else if (!failure) note = "Before Fixed Costs start";
      const net = buildCarNet({ cars, revenueByVehicle, expensesByVehicle, overheadMonthly: spareMonthly, fraction: seg?.fraction ?? 1, costFraction: seg?.costFraction ?? 1 });
      return { month, rows: net.rows, totals: net.totals, fraction: seg?.fraction ?? 1, note };
    });
    return { status: "ok", since, months };
  });


const saveSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  kind: z.enum(FIXED_COST_KINDS as unknown as ["insurance", "gps"]),
  scope: z.enum(["vehicle", "rental", "fleet", "default"]),
  vehicleId: z.string().uuid().nullable().optional(),
  rentalId: z.string().uuid().nullable().optional(),
  label: z.string().trim().max(80).nullable().optional(),
  provider: z.string().trim().max(120).nullable().optional(),
  amount: z.number().min(0).max(100000),
  frequency: z.enum(FIXED_COST_FREQUENCIES as unknown as ["weekly", "monthly", "quarterly", "semiannual", "annual"]),
  nextDueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const saveFixedCost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    if (!FIXED_COSTS_ENABLED) throw new Error("Fixed Costs is off");
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const problem = fixedCostInputError({
      kind: data.kind,
      scope: data.scope,
      vehicleId: data.vehicleId ?? null,
      rentalId: data.rentalId ?? null,
      amount: data.amount,
      frequency: data.frequency,
    });
    if (problem) throw new Error(problem);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as { from: (t: string) => any };
    const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);
    const row = {
      kind: data.kind,
      scope: data.scope,
      vehicle_id: data.scope === "fleet" || data.scope === "default" ? null : data.vehicleId ?? null,
      rental_id: data.scope === "rental" ? data.rentalId ?? null : null,
      label: blank(data.label),
      provider: blank(data.provider),
      amount: Math.round(data.amount * 100) / 100,
      frequency: data.frequency,
      next_due_on: data.nextDueOn ?? null,
      notes: blank(data.notes),
      updated_by: context.userId,
    };
    let id = data.id ?? null;
    if (id) {
      const q = await admin.from("fixed_cost_items").update(row).eq("id", id).eq("active", true).select("id").maybeSingle();
      if (q.error) throw new Error(isMissingTable(q.error) ? "Setup Needed" : q.error.message);
      if (!q.data) throw new Error("Cost Not Found");
    } else {
      const q = await admin.from("fixed_cost_items").insert({ ...row, created_by: context.userId }).select("id").single();
      if (q.error) {
        if (isMissingTable(q.error)) throw new Error("Setup Needed");
        if (q.error.code === "23505") throw new Error("A Cost Is Already Set Here");
        throw new Error(q.error.message);
      }
      id = q.data.id as string;
    }
    if (data.kind === "insurance" && row.rental_id) {
      // Adding the cost resolves any Skip reminder for this rental. Best effort.
      try {
        const { updateReminder } = await import("./insurance-cost-sync.server");
        await updateReminder(admin, row.rental_id, { type: "resolve" }, context.userId);
      } catch {
        // Check Policy clears on its own: the row's updated_at is newer than the change.
      }
    }
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: data.id ? "fixed_cost.updated" : "fixed_cost.created",
      summary: `${data.id ? "Updated" : "Added"} ${data.kind} fixed cost (${data.scope}) ${row.amount} ${data.frequency}`,
      entityType: "fixed_cost_item",
      entityId: id,
      metadata: { kind: data.kind, scope: data.scope, vehicle_id: row.vehicle_id, rental_id: row.rental_id, amount: row.amount, frequency: data.frequency },
    });
    return { id: id as string };
  });

export const endFixedCost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    if (!FIXED_COSTS_ENABLED) throw new Error("Fixed Costs is off");
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as { from: (t: string) => any };
    const today = easternToday();
    const q = await admin.from("fixed_cost_items").update({ active: false, ended_on: today, updated_by: context.userId }).eq("id", data.id).eq("active", true).select("id,kind,scope").maybeSingle();
    if (q.error) throw new Error(isMissingTable(q.error) ? "Setup Needed" : q.error.message);
    if (!q.data) throw new Error("Cost Not Found");
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "fixed_cost.ended",
      summary: `Ended ${q.data.kind} fixed cost (${q.data.scope})`,
      entityType: "fixed_cost_item",
      entityId: data.id,
      metadata: { ended_on: today },
    });
    return { ok: true };
  });

/**
 * Owner override for one car: a fixed monthly reserve and/or its own monthly
 * net goal. Both blank clears the override and the car follows the rule again.
 * Stored in app_settings (no migration) and audit logged.
 */
export const saveCarOverride = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      vehicleId: z.string().uuid(),
      reserve: z.number().min(0).max(100000).nullable(),
      goal: z.number().min(0).max(100000).nullable(),
    }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    if (!FIXED_COSTS_ENABLED) throw new Error("Fixed Costs is off");
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cur = await supabaseAdmin.from("app_settings").select("value").eq("key", CAR_OVERRIDES_SETTING).maybeSingle();
    if (cur.error) throw new Error(cur.error.message);
    const all = cleanOverrides(cur.data?.value);
    const reserve = data.reserve == null ? null : Math.round(data.reserve * 100) / 100;
    const goal = data.goal == null ? null : Math.round(data.goal * 100) / 100;
    if (reserve == null && goal == null) delete all[data.vehicleId];
    else all[data.vehicleId] = { reserve, goal };
    const up = await supabaseAdmin.from("app_settings").upsert({ key: CAR_OVERRIDES_SETTING, value: all } as never, { onConflict: "key" });
    if (up.error) throw new Error(up.error.message);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "fixed_cost.car_override",
      summary: reserve == null && goal == null ? "Cleared car reserve and goal override" : `Set car override (reserve ${reserve ?? "rule"}, goal ${goal ?? "default"})`,
      entityType: "vehicle",
      entityId: data.vehicleId,
      metadata: { reserve, goal },
    });
    return { ok: true };
  });

/**
 * The fleet-wide monthly net goal per car (Earnings > Overview > By Vehicle > Goal). Owner only.
 * One value in app_settings (no migration), read back by loadFixedCostsReport, so By Vehicle,
 * Fixed > Vehicles and the P&L reserve rule all use it. Audit logged.
 */
export const saveNetGoal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ goal: z.number().min(0).max(NET_GOAL_MAX) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; goal: number }> => {
    if (!FIXED_COSTS_ENABLED) throw new Error("Fixed Costs is off");
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const goal = Math.round(data.goal * 100) / 100;
    const cur = await supabaseAdmin.from("app_settings").select("value").eq("key", NET_GOAL_SETTING).maybeSingle();
    if (cur.error) throw new Error(cur.error.message);
    const up = await supabaseAdmin.from("app_settings").upsert({ key: NET_GOAL_SETTING, value: goal } as never, { onConflict: "key" });
    if (up.error) throw new Error(up.error.message);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "fixed_cost.net_goal",
      summary: `Set the monthly net goal per car to ${goal}`,
      entityType: "app_setting",
      entityId: NET_GOAL_SETTING,
      metadata: { goal, previous: cur.data?.value ?? null },
    });
    return { ok: true, goal };
  });
