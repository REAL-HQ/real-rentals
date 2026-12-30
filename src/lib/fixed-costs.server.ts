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
  const [overridesQ, goalQ, vehiclesQ, rentalsQ, itemsQ0] = await Promise.all([
    supabaseAdmin.from("app_settings").select("value").eq("key", CAR_OVERRIDES_SETTING).maybeSingle(),
    supabaseAdmin.from("app_settings").select("value").eq("key", NET_GOAL_SETTING).maybeSingle(),
    supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate,monthly_rate,created_at,gps_provider,gps_device_id,gps_serial,gps_imei,gps_status,gps_installed_on").limit(FETCH_LIMIT),
    supabaseAdmin.from("rentals").select("id,vehicle_id,status,application_id,weekly_rate").eq("status", "active").limit(FETCH_LIMIT),
    admin.from("fixed_cost_items").select("id,kind,scope,vehicle_id,rental_id,label,provider,amount,frequency,next_due_on,active,notes,quantity,updated_at").eq("active", true).limit(FETCH_LIMIT),
  ]);
  const itemsQ = itemsQ0.error && /quantity/i.test(itemsQ0.error.message)
    ? await admin.from("fixed_cost_items").select("id,kind,scope,vehicle_id,rental_id,label,provider,amount,frequency,next_due_on,active,notes,updated_at").eq("active", true).limit(FETCH_LIMIT)
    : itemsQ0;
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
    application_id: r.application_id ?? null,
  }));
  // Damage Waiver choices, for the Weekly Rate's "Incl. $35 Waiver" line. Display only: a failed read leaves it off.
  let waivers: import("./owner-pnl").AgreementWaiverLink[] = [];
  try {
    const { waiverFromAgreement } = await import("./by-vehicle-waiver");
    const wq = await supabaseAdmin.from("agreements").select("rental_id,application_id,signed_at,damage_waiver:merge_data->>damage_waiver,billing:merge_data->>_billing").eq("status", "signed").is("voided_at", null).limit(FETCH_LIMIT);
    if (!wq.error && wq.data) waivers = (wq.data as { rental_id: string | null; application_id: string | null; signed_at: string | null; damage_waiver: unknown; billing: unknown }[]).map((row) => waiverFromAgreement(row));
  } catch {
    waivers = [];
  }
  const report = buildFixedCosts({
    today: easternToday(),
    vehicles: ((vehiclesQ.data ?? []) as FixedCostVehicle[]).map((v) => ({ ...v, weekly_rate: v.weekly_rate == null ? null : Number(v.weekly_rate) })),
    rentals,
    items: items.map((i) => ({ ...i, amount: Number(i.amount) })),
    overrides,
    goal,
    waivers,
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
  const admin = supabaseAdmin as unknown as { from: (t: string) => any };
  const [vehiclesQ, rentalsQ, itemsQ, swapsQ] = await Promise.all([
    supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate,monthly_rate,created_at,gps_provider,gps_device_id,gps_serial,gps_imei,gps_status,gps_installed_on").limit(FETCH_LIMIT),
    supabaseAdmin.from("rentals").select("id,vehicle_id,status,start_date,end_date").limit(FETCH_LIMIT),
    admin.from("fixed_cost_items").select("id,kind,scope,vehicle_id,rental_id,label,provider,amount,frequency,next_due_on,active,notes,quantity,updated_at").eq("active", true).limit(FETCH_LIMIT),
    supabaseAdmin.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,status").eq("status", "completed").limit(FETCH_LIMIT),
  ]);
  const items = (itemsQ.data ?? []) as { kind: string; scope: string; rental_id: string | null; amount: number; frequency: "weekly" | "monthly" | "quarterly" | "semiannual" | "annual"; notes: string | null; active: boolean }[];
  const fleet = items.filter((i) => i.kind === "insurance" && i.scope === "fleet");
  const monthly = (amount: number, frequency: typeof items[number]["frequency"]) => {
    if (frequency === "weekly") return Math.round((amount * 52) / 12 * 100) / 100;
    if (frequency === "quarterly") return Math.round((amount / 3) * 100) / 100;
    if (frequency === "semiannual") return Math.round((amount / 6) * 100) / 100;
    if (frequency === "annual") return Math.round((amount / 12) * 100) / 100;
    return Math.round(amount * 100) / 100;
  };
  return {
    since,
    cars: loaded.report.cars,
    spareMonthly: loaded.report.totals.spareMonthly,
    netGoal: loaded.report.netGoal,
    vehicles: (vehiclesQ.data ?? []) as FixedCostVehicle[],
    fleetNotes: fleet.map((i) => i.notes).filter(Boolean).join(" ") || null,
    fleetMonthly: fleet.reduce((s, i) => s + monthly(Number(i.amount), i.frequency), 0),
    renterPolicies: items.filter((i) => i.kind === "insurance" && i.scope === "rental" && i.rental_id).map((i) => ({ rentalId: i.rental_id!, monthly: monthly(Number(i.amount), i.frequency), vehicleId: null })),
    rentals: (rentalsQ.data ?? []).map((r) => ({ id: r.id, vehicleId: r.vehicle_id, startDate: r.start_date, endDate: r.end_date, status: r.status })),
    swaps: (swapsQ.data ?? []).map((s) => ({ rentalId: s.rental_id, fromVehicleId: s.from_vehicle_id, toVehicleId: s.to_vehicle_id, completedAt: s.completed_at })),
  };
}
