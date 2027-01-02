import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isVehicleCapitalExpense } from "@/lib/vehicle-purchase-expense";
import { decimalSourceCents } from "@/lib/unified-finance-live-mapping";
import {
  DEPRECIATION_METHODS,
  DEPRECIATION_SETTINGS_KEY,
  readDepreciationSettings,
  readMethod,
  type DepreciationSettings,
  type TaxCarInput,
} from "@/lib/depreciation";

export type TaxCar = TaxCarInput & { year: number | null; make: string | null; model: string | null; vinLast6: string | null; thumbnailPath: string | null };

export type DepreciationResponse =
  | { status: "ready"; cars: TaxCar[]; settings: DepreciationSettings; canEditSettings: boolean; migrated: boolean }
  | { status: "unavailable"; reason: string };

type Admin = any;

const isMissingColumn = (e: { message?: string; code?: string } | null | undefined) => !!e && (String(e.code) === "42703" || /column .* does not exist|schema cache/i.test(String(e.message ?? "")));
const OUT = new Set(["sold", "totaled"]);

export async function loadDepreciation(admin: Admin): Promise<Omit<Extract<DepreciationResponse, { status: "ready" }>, "canEditSettings"> | { status: "unavailable"; reason: string }> {
  const base = "id,unit_number,year,make,model,license_plate,vin,status,archived_at";
  let migrated = true;
  let cars = await admin.from("vehicles").select(base + ",in_service_on,depreciation_method").limit(2000);
  if (isMissingColumn(cars.error)) {
    migrated = false;
    cars = await admin.from("vehicles").select(base).limit(2000);
  }
  const [expenses, rentals, swaps, setting] = await Promise.all([
    admin.from("vehicle_expenses").select("vehicle_id,category,amount").limit(20000),
    admin.from("rentals").select("vehicle_id,start_date,status").neq("status", "cancelled").limit(5000),
    admin.from("rental_vehicle_swaps").select("from_vehicle_id,to_vehicle_id,completed_at,status,rental_id").eq("status", "completed").limit(2000),
    admin.from("app_settings").select("value").eq("key", DEPRECIATION_SETTINGS_KEY).maybeSingle(),
  ]);
  if (cars.error || expenses.error || rentals.error) return { status: "unavailable", reason: "Tax Figures Could Not Be Loaded." };
  const purchase = new Map<string, number>();
  const onboarding = new Map<string, number>();
  for (const e of (expenses.data ?? []) as { vehicle_id: string | null; category: string | null; amount: unknown }[]) {
    if (!e.vehicle_id || !isVehicleCapitalExpense(e.category)) continue;
    const cents = decimalSourceCents(e.amount as never);
    if (cents == null) continue;
    const m = String(e.category ?? "").toLowerCase().includes("onboard") ? onboarding : purchase;
    m.set(e.vehicle_id, (m.get(e.vehicle_id) ?? 0) + cents);
  }
  // First rental start per car: a rental on the car, or the day a swap put a renter in it.
  const firstRental = new Map<string, string>();
  const see = (id: string | null, d: string | null) => {
    if (!id || !d) return;
    const day = d.slice(0, 10);
    const cur = firstRental.get(id);
    if (!cur || day < cur) firstRental.set(id, day);
  };
  // rentals.vehicle_id is the current car; the swapped-out car's start is the rental's start.
  const rentalStart = new Map<string, string>();
  for (const r of (rentals.data ?? []) as { vehicle_id: string | null; start_date: string | null }[]) see(r.vehicle_id, r.start_date);
  const rentalsById = await admin.from("rentals").select("id,start_date").in("id", ((swaps.data ?? []) as { rental_id: string }[]).map((s) => s.rental_id).concat(["00000000-0000-0000-0000-000000000000"]));
  for (const r of (rentalsById.data ?? []) as { id: string; start_date: string | null }[]) if (r.start_date) rentalStart.set(r.id, r.start_date);
  for (const s of (swaps.data ?? []) as { from_vehicle_id: string | null; to_vehicle_id: string | null; completed_at: string | null; rental_id: string }[]) {
    see(s.from_vehicle_id, rentalStart.get(s.rental_id) ?? null);
    see(s.to_vehicle_id, s.completed_at);
  }
  const list = ((cars.data ?? []) as any[]).filter((c) => (purchase.get(c.id) ?? 0) + (onboarding.get(c.id) ?? 0) > 0 || c.in_service_on);
  const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
  const thumbs = list.length ? await loadVehicleThumbnailPaths(admin, list.map((c) => c.id)) : new Map<string, string>();
  const out: TaxCar[] = list.map((c) => {
    const set = c.in_service_on ? String(c.in_service_on).slice(0, 10) : null;
    const first = firstRental.get(c.id) ?? null;
    const vin = c.vin ? String(c.vin) : null;
    return {
      vehicleId: c.id,
      label: [c.year, c.make, c.model].filter(Boolean).join(" "),
      year: c.year ?? null, make: c.make ?? null, model: c.model ?? null,
      plate: c.license_plate ?? null, vin, vinLast6: vin ? vin.slice(-6) : null,
      thumbnailPath: thumbs.get(c.id) ?? null,
      purchase: (purchase.get(c.id) ?? 0) / 100,
      onboarding: (onboarding.get(c.id) ?? 0) / 100,
      inServiceOn: set ?? first,
      inServiceSource: set ? "set" : first ? "first_rental" : null,
      method: readMethod(c.depreciation_method),
      disposedOn: OUT.has(String(c.status)) ? String(c.archived_at ?? "").slice(0, 10) || null : null,
    };
  });
  out.sort((a, b) => String(a.inServiceOn ?? "9999").localeCompare(String(b.inServiceOn ?? "9999")) || a.label.localeCompare(b.label));
  return { status: "ready", cars: out, settings: readDepreciationSettings(setting.data?.value), migrated };
}

/** Earnings > Tax. Manager+, read only. */
export const getDepreciation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DepreciationResponse> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const res = await loadDepreciation(supabaseAdmin);
    if (res.status !== "ready") return res;
    return { ...res, canEditSettings: actor.tier === "owner" };
  });

/** Per car: the method and an entered in-service date (empty = first rental). Manager+. */
export const saveCarDepreciation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    vehicleId: z.string().uuid(),
    method: z.enum(DEPRECIATION_METHODS),
    inServiceOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const res = await supabaseAdmin.from("vehicles").update({ depreciation_method: data.method, in_service_on: data.inServiceOn } as never).eq("id", data.vehicleId);
    if (res.error) return { ok: false, error: isMissingColumn(res.error) ? "Needs The Tax Migration." : "Could Not Save." };
    await supabaseAdmin.from("audit_log").insert({ actor_user_id: context.userId, actor_email: actor.email, action: "vehicle.depreciation_updated", entity_type: "vehicle", entity_id: data.vehicleId, summary: `Tax method ${data.method}, in service ${data.inServiceOn ?? "first rental"}`, metadata: data } as never);
    return { ok: true };
  });

/** Bonus % and yearly caps. Owner only. Empty values mean not set. */
export const saveDepreciationSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    bonusPct: z.number().min(0).max(100).nullable(),
    caps: z.object({ year1: z.number().min(0).nullable(), year2: z.number().min(0).nullable(), year3: z.number().min(0).nullable(), later: z.number().min(0).nullable() }),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const res = await supabaseAdmin.from("app_settings").upsert({ key: DEPRECIATION_SETTINGS_KEY, value: data as never, updated_at: new Date().toISOString() });
    if (res.error) return { ok: false, error: "Could Not Save." };
    await supabaseAdmin.from("audit_log").insert({ actor_user_id: context.userId, actor_email: actor.email, action: "settings.depreciation_updated", entity_type: "app_settings", entity_id: DEPRECIATION_SETTINGS_KEY, summary: "Tax settings updated", metadata: data } as never);
    return { ok: true };
  });
