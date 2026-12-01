import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";
import type { FixedCostFrequency } from "./fixed-costs";
import { REASON_LABELS, type InsuranceChangeReason, type InsuranceFollowUp } from "./insurance-cost-sync";

/**
 * Insurance cost sync (Dolmar t904u, t905u). The prompt after a swap, a car
 * switch or an insurance upload is optional: Skip opens a reminder, and
 * nothing here can stop the change it follows. Amounts are Owner only (the
 * same as Fixed Costs). Any staff member can Skip; Manager and up can
 * Dismiss or mark No Insurance. Never marks anyone insured or verified.
 */

const REASONS = ["vehicle_swap", "vehicle_switch", "insurance_upload"] as const;
const PROMPT_RENTAL_STATUSES = ["active", "reserved"];

type Admin = { from: (t: string) => any };

async function resolveRental(admin: Admin, input: { rentalId?: string | null; applicationId?: string | null }) {
  const cols = "id,vehicle_id,status,application_id,created_at";
  const q = input.rentalId
    ? await admin.from("rentals").select(cols).eq("id", input.rentalId).maybeSingle()
    : await admin.from("rentals").select(cols).eq("application_id", input.applicationId).in("status", PROMPT_RENTAL_STATUSES).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (q.error) throw new Error(q.error.message);
  const r = q.data as { id: string; vehicle_id: string | null; status: string; application_id: string | null } | null;
  if (!r || !PROMPT_RENTAL_STATUSES.includes(r.status)) return null;
  const [app, veh] = await Promise.all([
    r.application_id ? admin.from("applications").select("full_name").eq("id", r.application_id).maybeSingle() : Promise.resolve({ data: null }),
    r.vehicle_id ? admin.from("vehicles").select("year,make,model,license_plate,vin").eq("id", r.vehicle_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    id: r.id,
    applicationId: r.application_id,
    vehicleId: r.vehicle_id,
    status: r.status,
    renter: (app.data?.full_name as string | undefined) ?? null,
    vehicle: veh.data ? { year: veh.data.year ?? null, make: veh.data.make ?? null, model: veh.data.model ?? null, plate: veh.data.license_plate ?? null, vin: veh.data.vin ?? null } : null,
  };
}

export type InsurancePromptResponse =
  | { status: "none" }
  | {
      status: "ok";
      /** Owner: may enter the amount. Others: Skip only (a reminder is opened). */
      canEdit: boolean;
      /** No Insurance: the team chose not to track insurance here; no prompt. */
      notTracked: boolean;
      rental: { id: string; renter: string | null; vehicleId: string | null; vehicle: { year: number | null; make: string | null; model: string | null; plate: string | null; vin: string | null } | null };
      current: { itemId: string; amount: number; frequency: FixedCostFrequency; nextDueOn: string | null; provider: string | null; label: string | null; notes: string | null } | null;
    };

export const getInsuranceCostPrompt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid().nullable().optional(), applicationId: z.string().uuid().nullable().optional() }).refine((v) => !!v.rentalId || !!v.applicationId).parse(d))
  .handler(async ({ data, context }): Promise<InsurancePromptResponse> => {
    if (!FIXED_COSTS_ENABLED) return { status: "none" };
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as Admin;
    const rental = await resolveRental(admin, data);
    if (!rental) return { status: "none" };
    const { loadReminders } = await import("./insurance-cost-sync.server");
    const reminders = await loadReminders(admin);
    const canEdit = actor.tier === "owner";
    let current: Extract<InsurancePromptResponse, { status: "ok" }>["current"] = null;
    if (canEdit) {
      const q = await admin.from("fixed_cost_items").select("id,amount,frequency,next_due_on,provider,label,notes").eq("active", true).eq("kind", "insurance").eq("scope", "rental").eq("rental_id", rental.id).maybeSingle();
      if (!q.error && q.data) current = { itemId: q.data.id, amount: Number(q.data.amount), frequency: q.data.frequency, nextDueOn: q.data.next_due_on, provider: q.data.provider, label: q.data.label, notes: q.data.notes };
    }
    return {
      status: "ok",
      canEdit,
      notTracked: reminders[rental.id]?.status === "no_insurance",
      rental: { id: rental.id, renter: rental.renter, vehicleId: rental.vehicleId, vehicle: rental.vehicle },
      current,
    };
  });

/** Skip: open a reminder to add the cost later. Any staff member. */
export const skipInsuranceCost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid(), reason: z.enum(REASONS) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; status: string }> => {
    if (!FIXED_COSTS_ENABLED) return { ok: true, status: "off" };
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { updateReminder } = await import("./insurance-cost-sync.server");
    const next = await updateReminder(supabaseAdmin as unknown as Admin, data.rentalId, { type: "skip", reason: data.reason as InsuranceChangeReason }, context.userId);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "fixed_cost.insurance_reminder_opened",
      summary: `Insurance cost skipped after ${REASON_LABELS[data.reason as InsuranceChangeReason]}; reminder opened`,
      entityType: "rental",
      entityId: data.rentalId,
      metadata: { reason: data.reason, status: next[data.rentalId]?.status ?? null },
    });
    return { ok: true, status: next[data.rentalId]?.status ?? "none" };
  });

/** Dismiss, No Insurance, or Track Again. Manager and up. */
export const closeInsuranceReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid(), action: z.enum(["dismiss", "no_insurance", "track"]) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    if (!FIXED_COSTS_ENABLED) throw new Error("Fixed Costs is off");
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { updateReminder } = await import("./insurance-cost-sync.server");
    await updateReminder(supabaseAdmin as unknown as Admin, data.rentalId, { type: data.action }, context.userId);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: `fixed_cost.insurance_reminder_${data.action}`,
      summary: data.action === "dismiss" ? "Insurance cost reminder dismissed" : data.action === "no_insurance" ? "Insurance not tracked for this rental (No Insurance)" : "Insurance tracked again for this rental",
      entityType: "rental",
      entityId: data.rentalId,
      metadata: { action: data.action },
    });
    return { ok: true };
  });

export type RenterInsuranceReminder = { status: "none" } | { status: "ok"; followUp: InsuranceFollowUp; plate: string | null };

/** The renter profile banner: this renter's active or reserved rental's follow-up. Staff; no amounts. */
export const getRenterInsuranceReminder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<RenterInsuranceReminder> => {
    if (!FIXED_COSTS_ENABLED) return { status: "none" };
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as Admin;
    const rental = await resolveRental(admin, { applicationId: data.applicationId });
    if (!rental) return { status: "none" };
    const items = await admin.from("fixed_cost_items").select("id,rental_id,updated_at").eq("active", true).eq("kind", "insurance").eq("scope", "rental").eq("rental_id", rental.id);
    const { loadFollowUps } = await import("./insurance-cost-sync.server");
    const { followUps } = await loadFollowUps(admin, {
      rentals: [{ id: rental.id, application_id: rental.applicationId, vehicle_id: rental.vehicleId, renter: rental.renter }],
      items: items.error ? [] : items.data ?? [],
    });
    const f = followUps[0];
    if (!f || !f.checkPolicy) return { status: "none" };
    return { status: "ok", followUp: f, plate: rental.vehicle?.plate ?? null };
  });
