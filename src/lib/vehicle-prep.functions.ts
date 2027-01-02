/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here */
/**
 * Vehicle Prep Checklist, staff side. Any staff member reads it; any staff member
 * ticks Cleaned, Photos Taken and Tires & Fluids. Warning only: nothing here
 * changes vehicles.status, the rental-ready check or availability.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { PREP_MANUAL_ITEMS, PREP_TABLE, PREP_VEHICLE_COLUMNS, buildPrepChecklist, type PrepChecklist } from "@/lib/vehicle-prep";

export const PREP_NOT_ON = "Prep ticks are not turned on yet. Nothing was saved.";

export const getVehiclePrep = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ enabled: boolean; checklist: PrepChecklist } | { error: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const admin = supabaseAdmin as any;
    const { data: v, error } = await admin.from("vehicles").select(PREP_VEHICLE_COLUMNS).eq("id", data.vehicleId).maybeSingle();
    if (error || !v) return { error: "Vehicle not found." };
    const { lastEndedOn, loadPrepTicks } = await import("@/lib/vehicle-prep.server");
    const [since, t] = await Promise.all([lastEndedOn(admin, data.vehicleId), loadPrepTicks(admin, [data.vehicleId])]);
    return { enabled: t.enabled, checklist: buildPrepChecklist(v, t.ticks, { today: etToday(), now: new Date(), since }) };
  });

export const setVehiclePrepItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid(), item: z.enum(PREP_MANUAL_ITEMS), checked: z.boolean() }).strict().parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any).from(PREP_TABLE).insert({
      vehicle_id: data.vehicleId,
      item: data.item,
      checked: data.checked,
      checked_by: actor.userId,
      checked_by_label: actor.email ?? "Team",
    });
    if (error) {
      const { tableMissing } = await import("@/lib/fleet-api.server");
      return { error: tableMissing(error, PREP_TABLE) ? PREP_NOT_ON : "Could not save. Nothing was changed." };
    }
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: data.checked ? "vehicle.prep_checked" : "vehicle.prep_unchecked",
      summary: `Prep ${data.checked ? "checked" : "unchecked"}: ${data.item}`,
      entityType: "vehicle",
      entityId: data.vehicleId,
      metadata: { item: data.item, checked: data.checked },
    });
    return { ok: true };
  });
