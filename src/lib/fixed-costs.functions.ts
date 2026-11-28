import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";
import { buildVehiclePnl, vehiclePnlWindow } from "./vehicle-pnl";
import {
  buildCarNet,
  buildFixedCosts,
  CAR_OVERRIDES_SETTING,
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

const FETCH_LIMIT = 2000;

/** PostgREST / Postgres "relation does not exist" (migration not applied yet). */
export function isMissingTable(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /fixed_cost_items/.test(String(error.message ?? "")) && /(does not exist|could not find)/i.test(String(error.message ?? ""));
}

function easternToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Read the stored per-car overrides, dropping anything that is not a non-negative number. */
export function cleanOverrides(value: unknown): Record<string, CarOverride> {
  const out: Record<string, CarOverride> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as { reserve?: unknown; goal?: unknown };
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100000 ? Math.round(x * 100) / 100 : null);
    const reserve = num(r.reserve);
    const goal = num(r.goal);
    if (reserve != null || goal != null) out[id] = { reserve, goal };
  }
  return out;
}

async function loadReport(): Promise<FixedCostsResponse> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // fixed_cost_items is new (migration 20261128170000); typed loosely until generated types include it.
  const admin = supabaseAdmin as unknown as { from: (t: string) => any };

  const overridesQ = await supabaseAdmin.from("app_settings").select("value").eq("key", CAR_OVERRIDES_SETTING).maybeSingle();
  const overrides = cleanOverrides(overridesQ.data?.value);
  const [vehiclesQ, rentalsQ, itemsQ] = await Promise.all([
    supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at").limit(FETCH_LIMIT),
    supabaseAdmin.from("rentals").select("id,vehicle_id,status,application_id").eq("status", "active").limit(FETCH_LIMIT),
    admin.from("fixed_cost_items").select("id,kind,scope,vehicle_id,rental_id,label,provider,amount,frequency,next_due_on,active,notes").eq("active", true).limit(FETCH_LIMIT),
  ]);
  if (vehiclesQ.error) throw new Error(vehiclesQ.error.message);
  if (rentalsQ.error) throw new Error(rentalsQ.error.message);
  const setupNeeded = isMissingTable(itemsQ.error);
  if (itemsQ.error && !setupNeeded) throw new Error(itemsQ.error.message);
  const items = (setupNeeded ? [] : (itemsQ.data ?? [])) as FixedCostItem[];

  // Rentals referenced by cost lines (an ended rental whose policy still bills, or a reserved rental with a bound policy).
  const extraRentalIds = [...new Set(items.map((i) => i.rental_id).filter((id): id is string => !!id))]
    .filter((id) => !(rentalsQ.data ?? []).some((r) => r.id === id));
  const extraQ = extraRentalIds.length
    ? await supabaseAdmin.from("rentals").select("id,vehicle_id,status,application_id").in("id", extraRentalIds.slice(0, 500))
    : { data: [], error: null };
  if (extraQ.error) throw new Error(extraQ.error.message);
  const allRentals = [...(rentalsQ.data ?? []), ...(extraQ.data ?? [])];

  const appIds = [...new Set(allRentals.map((r) => r.application_id).filter((id): id is string => !!id))];
  const names = new Map<string, string | null>();
  for (let i = 0; i < appIds.length; i += 200) {
    const q = await supabaseAdmin.from("applications").select("id,full_name").in("id", appIds.slice(i, i + 200));
    if (q.error) throw new Error(q.error.message);
    for (const a of q.data ?? []) names.set(a.id, a.full_name);
  }
  const rentals: FixedCostRental[] = allRentals.map((r) => ({
    id: r.id,
    vehicle_id: r.vehicle_id,
    status: r.status,
    renter: r.application_id ? names.get(r.application_id) ?? null : null,
  }));
  const report = buildFixedCosts({
    today: easternToday(),
    vehicles: (vehiclesQ.data ?? []) as FixedCostVehicle[],
    rentals,
    items: items.map((i) => ({ ...i, amount: Number(i.amount) })),
    overrides,
  });
  return setupNeeded ? { status: "setup_needed", report } : { status: "ok", report };
}

export const getFixedCosts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FixedCostsResponse> => {
    if (!FIXED_COSTS_ENABLED) return { status: "disabled", report: null };
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    return loadReport();
  });

export type FixedCostsNetMonth = {
  month: string;
  rows: CarNetRow[];
  totals: ReturnType<typeof buildCarNet>["totals"];
  note: string | null;
};

export type FixedCostsNetResponse = { status: "disabled" } | { status: "ok"; months: FixedCostsNetMonth[] };

/** Expense categories already counted in Monthly Cost (insurance, GPS), so they are not subtracted twice. */
const COUNTED_IN_FIXED = new Set(["insurance", "gps"]);

/**
 * Net per car for each of the given Eastern Time months: verified revenue (the
 * same read the Vehicle Profit report uses, so Stripe net after refunds and
 * fees plus recorded payments) minus each car's Monthly Cost from Fixed Costs
 * and the car's other expenses and maintenance that month. Read only. When a
 * month cannot be read its rows come back Unknown instead of failing.
 */
export const getFixedCostsNet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ months: z.array(z.string().regex(/^\d{4}-\d{2}$/)).min(1).max(6) }).parse(d))
  .handler(async ({ data, context }): Promise<FixedCostsNetResponse> => {
    if (!FIXED_COSTS_ENABLED) return { status: "disabled" };
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const loaded = await loadReport();
    const cars = loaded.report?.cars ?? [];
    const overheadMonthly = loaded.report?.totals.spareMonthly ?? 0;
    const { loadVehiclePnl } = await import("./vehicle-pnl.server");
    const { readVehiclePnlStripe } = await import("./vehicle-pnl-stripe.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const months: FixedCostsNetMonth[] = [];
    for (const month of data.months) {
      const window = vehiclePnlWindow(month);
      if (!window) throw new Error("Invalid Month");
      const revenueByVehicle: Record<string, number | null> = {};
      const expensesByVehicle: Record<string, number | null> = {};
      let note: string | null = null;
      try {
        const dir = await loadVehiclePnl(supabaseAdmin as unknown as Parameters<typeof loadVehiclePnl>[0], readVehiclePnlStripe, month);
        if (!dir) {
          note = "Revenue records were incomplete";
        } else {
          const pnl = buildVehiclePnl({ window, ...dir });
          for (const row of pnl.rows) {
            revenueByVehicle[row.vehicleId] = row.revenueCents == null ? null : row.revenueCents / 100;
            const counted = row.expenses.filter((l) => COUNTED_IN_FIXED.has(l.category)).reduce((sum, l) => sum + (l.cents ?? 0), 0);
            expensesByVehicle[row.vehicleId] =
              row.expenseCents == null || row.maintenanceCents == null ? null : (row.expenseCents - counted + row.maintenanceCents) / 100;
          }
          if (pnl.truncated) note = "Read was cut short";
        }
      } catch {
        note = "Revenue could not be read";
      }
      const net = buildCarNet({ cars, revenueByVehicle, expensesByVehicle, overheadMonthly });
      months.push({ month, rows: net.rows, totals: net.totals, note });
    }
    return { status: "ok", months };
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
