import { buildFixedCosts, CAR_OVERRIDES_SETTING, cleanNetGoal, NET_GOAL_SETTING, type FixedCostItem, type FixedCostRental, type FixedCostVehicle } from "./fixed-costs";
import { cleanOverrides, easternToday, FETCH_LIMIT, isMissingTable } from "./fixed-costs-util";
import type { FixedCostsResponse } from "./fixed-costs.functions";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";
import { FIXED_COSTS_SINCE, type FixedPnlBasis } from "./owner-pnl-fixed";

/** Server only: reads the live tables and builds the Fixed Costs report. */
export async function loadFixedCostsReport(options: { skipInsuranceFollowUps?: boolean } = {}): Promise<FixedCostsResponse> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // fixed_cost_items is new (migration 20261128170000); typed loosely until generated types include it.
  const admin = supabaseAdmin as unknown as { from: (t: string) => any };

  // One round trip, not five in a row: the two settings, vehicles, active rentals and cost items are independent reads.
  // The Owner's fleet-wide net goal (By Vehicle > Goal): no row, or a read that fails, is the $1,000 default.
  const [overridesQ, goalQ, vehiclesQ, rentalsQ, itemsQ] = await Promise.all([
    supabaseAdmin.from("app_settings").select("value").eq("key", CAR_OVERRIDES_SETTING).maybeSingle(),
    supabaseAdmin.from("app_settings").select("value").eq("key", NET_GOAL_SETTING).maybeSingle(),
    supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate,monthly_rate,created_at").limit(FETCH_LIMIT),
    supabaseAdmin.from("rentals").select("id,vehicle_id,status,application_id,weekly_rate").eq("status", "active").limit(FETCH_LIMIT),
    admin.from("fixed_cost_items").select("id,kind,scope,vehicle_id,rental_id,label,provider,amount,frequency,next_due_on,active,notes,updated_at").eq("active", true).limit(FETCH_LIMIT),
  ]);
  const overrides = cleanOverrides(overridesQ.data?.value);
  const goal = cleanNetGoal(goalQ.data?.value);
  if (vehiclesQ.error) throw new Error(vehiclesQ.error.message);
  if (rentalsQ.error) throw new Error(rentalsQ.error.message);
  const setupNeeded = isMissingTable(itemsQ.error);
  if (itemsQ.error && !setupNeeded) throw new Error(itemsQ.error.message);
  const items = (setupNeeded ? [] : (itemsQ.data ?? [])) as FixedCostItem[];

  // Rentals referenced by cost lines (an ended rental whose policy still bills, or a reserved rental with a bound policy).
  const extraRentalIds = [...new Set(items.map((i) => i.rental_id).filter((id): id is string => !!id))]
    .filter((id) => !(rentalsQ.data ?? []).some((r) => r.id === id));
  const extraQ = extraRentalIds.length
    ? await supabaseAdmin.from("rentals").select("id,vehicle_id,status,application_id,weekly_rate").in("id", extraRentalIds.slice(0, 500))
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
    weekly_rate: r.weekly_rate == null ? null : Number(r.weekly_rate),
  }));
  const report = buildFixedCosts({
    today: easternToday(),
    vehicles: ((vehiclesQ.data ?? []) as FixedCostVehicle[]).map((v) => ({ ...v, weekly_rate: v.weekly_rate == null ? null : Number(v.weekly_rate) })),
    rentals,
    items: items.map((i) => ({ ...i, amount: Number(i.amount) })),
    overrides,
    goal,
  });
  // The Owner P&L only needs the cost totals, so it skips the advisory Check Policy follow-ups.
  if (!setupNeeded && !options.skipInsuranceFollowUps) {
    const { attachInsuranceFollowUps } = await import("./insurance-cost-sync.server");
    await attachInsuranceFollowUps(admin, report, allRentals.filter((r) => r.status === "active").map((r) => ({ ...r, renter: r.application_id ? names.get(r.application_id) ?? null : null })), items);
  }
  return setupNeeded ? { status: "setup_needed", report } : { status: "ok", report };
}


export const FIXED_COSTS_SINCE_SETTING = "fixed_costs_since";

/**
 * What the Owner P&L charges: every fleet car's costs and the Spare Trackers
 * overhead, from the first day Fixed Costs count. Null when Fixed Costs are off
 * or not set up. Throws when the live read fails, so the P&L never quietly
 * drops Fixed Costs.
 */
export async function loadFixedPnlBasis(): Promise<FixedPnlBasis | null> {
  if (!FIXED_COSTS_ENABLED) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [loaded, q] = await Promise.all([
    loadFixedCostsReport({ skipInsuranceFollowUps: true }),
    supabaseAdmin.from("app_settings").select("value").eq("key", FIXED_COSTS_SINCE_SETTING).maybeSingle(),
  ]);
  if (loaded.status !== "ok" || !loaded.report) return null;
  const raw = typeof q.data?.value === "string" ? q.data.value : null;
  const since = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : FIXED_COSTS_SINCE;
  return { since, cars: loaded.report.cars, spareMonthly: loaded.report.totals.spareMonthly, netGoal: loaded.report.netGoal };
}
