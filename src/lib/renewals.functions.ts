// Renewals page server functions. Manager and Owner only.
// Reads go through loadRenewals (no writes). The two edits are small and
// audited: a car's registration expiry date and the fleet-wide Registration
// Estimate used when a car has no past renewal expense.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { logAudit } from "@/lib/audit";
import { parseIsoDate, readRenewalSettings, RENEWAL_SETTINGS_KEY, type RenewalsReport } from "@/lib/renewals";

export const getRenewals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RenewalsReport> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadRenewals } = await import("@/lib/renewals.server");
    return loadRenewals(supabaseAdmin);
  });

export const setVehicleRegistrationDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid(), date: z.string().nullable() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const date = data.date === null || data.date === "" ? null : parseIsoDate(data.date);
    if (data.date && !date) return { ok: false, error: "Enter a real date." };
    if (date && (date < "2000-01-01" || date > "2099-12-31")) return { ok: false, error: "Enter a real date." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: before, error: readErr } = await supabaseAdmin
      .from("vehicles")
      .select("id,unit_number,year,make,model,license_plate,registration_expires_on")
      .eq("id", data.vehicleId)
      .is("archived_at", null)
      .maybeSingle();
    if (readErr) return { ok: false, error: readErr.message };
    if (!before) return { ok: false, error: "Vehicle not found." };
    const from = (before as any).registration_expires_on ?? null;
    if (from === date) return { ok: true };
    const { data: rows, error } = await supabaseAdmin
      .from("vehicles")
      .update({ registration_expires_on: date } as any)
      .eq("id", data.vehicleId)
      .select("id");
    if (error) return { ok: false, error: error.message };
    if (!rows?.length) return { ok: false, error: "Vehicle not found." };
    const b = before as any;
    await logAudit(actor, {
      action: "vehicle.registration_expires_on_set",
      summary: (b.unit_number ?? [b.year, b.make, b.model].filter(Boolean).join(" ")) + " registration expiry " + (date ?? "cleared"),
      entityType: "vehicle",
      entityId: data.vehicleId,
      metadata: { registration_expires_on: { from, to: date }, source: "renewals" },
    });
    return { ok: true };
  });

export const setRegistrationEstimate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cents: z.number().int().positive().max(9_999_999).nullable() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error: readErr } = await supabaseAdmin.from("app_settings").select("value").eq("key", RENEWAL_SETTINGS_KEY).maybeSingle();
    if (readErr) return { ok: false, error: readErr.message };
    const before = readRenewalSettings((row as any)?.value ?? null);
    if (before.registrationEstimateCents === data.cents) return { ok: true };
    const current = (row as any)?.value && typeof (row as any).value === "object" ? (row as any).value : {};
    const { error } = await supabaseAdmin
      .from("app_settings")
      .upsert({ key: RENEWAL_SETTINGS_KEY, value: { ...current, registrationEstimateCents: data.cents }, updated_at: new Date().toISOString() } as any, { onConflict: "key" });
    if (error) return { ok: false, error: error.message };
    await logAudit(actor, {
      action: "renewals.registration_estimate_set",
      summary: "Registration Estimate " + (data.cents == null ? "cleared" : "$" + (data.cents / 100).toFixed(2)),
      entityType: "app_settings",
      entityId: RENEWAL_SETTINGS_KEY,
      metadata: { registrationEstimateCents: { from: before.registrationEstimateCents, to: data.cents } },
    });
    return { ok: true };
  });
