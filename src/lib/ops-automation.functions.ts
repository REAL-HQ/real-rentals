import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const UUID = z.string().uuid();
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function manager(userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  const actor = await requireManager(userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return { actor, admin: supabaseAdmin as any };
}

async function stripeLive() {
  try {
    const { createStripeClient } = await import("@/lib/stripe.server");
    return createStripeClient("live", { timeout: 10000 });
  } catch {
    return null;
  }
}

export const pauseArrangement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    rentalId: UUID,
    resumeOn: DAY,
    reason: z.string().trim().max(200).nullish(),
    notes: z.string().trim().max(1000).nullish(),
  }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { actor, admin } = await manager(context.userId);
    const { pauseRentalArrangement } = await import("@/lib/rental-pause.server");
    const result = await pauseRentalArrangement(admin, await stripeLive(), data);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "rental.arrangement_paused",
        summary: `Paused rental until ${data.resumeOn}`,
        entityType: "rental",
        entityId: data.rentalId,
        metadata: { resume_on: data.resumeOn, reason: data.reason ?? null, notes: data.notes ?? null, stripe: result.stripe },
      });
    }
    return result;
  });

export const resumeArrangement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: UUID }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { actor, admin } = await manager(context.userId);
    const { resumeRentalArrangement } = await import("@/lib/rental-pause.server");
    const result = await resumeRentalArrangement(admin, await stripeLive(), data);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "rental.arrangement_resumed",
        summary: "Resumed rental pause",
        entityType: "rental",
        entityId: data.rentalId,
        metadata: { stripe: result.stripe, next_payment_due: result.nextPaymentDue },
      });
    }
    return result;
  });

export const oneClickRepo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    rentalId: UUID,
    repoDate: DAY.nullish(),
    note: z.string().trim().max(500).nullish(),
    vehicleStatus: z.enum(["available", "maintenance"]).optional(),
  }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { actor, admin } = await manager(context.userId);
    const { runOneClickRepo } = await import("@/lib/one-click-repo.server");
    const result = await runOneClickRepo(admin, await stripeLive(), { userId: actor.userId, email: actor.email, tier: actor.tier }, data);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "rental.one_click_repo",
        summary: `Repo recorded; recovery fee $${result.recoveryFee.amount.toFixed(2)}`,
        entityType: "rental",
        entityId: data.rentalId,
        metadata: { ...result, note: data.note ?? null },
      });
    }
    return result;
  });

export const saveRentalDailyPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    rentalId: UUID,
    dailyRate: z.number().positive(),
    startsOn: DAY,
    endsOn: DAY.nullish(),
    note: z.string().trim().max(500).nullish(),
  }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { actor, admin } = await manager(context.userId);
    const { saveDailyPlan } = await import("@/lib/daily-plan.server");
    const result = await saveDailyPlan(admin, await stripeLive(), data);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "rental.daily_plan_saved",
        summary: `Daily plan $${result.plan.dailyRate.toFixed(2)} from ${result.plan.startsOn}`,
        entityType: "rental",
        entityId: data.rentalId,
        metadata: result.plan,
      });
    }
    return result;
  });

export const clearRentalDailyPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: UUID }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { actor, admin } = await manager(context.userId);
    const { clearDailyPlan } = await import("@/lib/daily-plan.server");
    const result = await clearDailyPlan(admin, await stripeLive(), data.rentalId);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "rental.daily_plan_cleared",
        summary: "Daily plan cleared; weekly billing restored",
        entityType: "rental",
        entityId: data.rentalId,
      });
    }
    return result;
  });

export const getOpsAutomationState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: UUID }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const { pauseFromRental } = await import("@/lib/rental-pause");
    const { dailyPlanFromRental } = await import("@/lib/daily-plan");
    const today = etToday();
    const res = await (supabaseAdmin as any).from("rentals").select(
      "id,pause_resume_on,pause_started_on,pause_reason,pause_notes,billing_cadence,daily_rate,daily_plan_starts_on,daily_plan_ends_on,daily_plan_note",
    ).eq("id", data.rentalId).maybeSingle();
    if (res?.error || !res?.data) {
      return { paused: false, resumeOn: null as string | null, dailyRate: null as number | null, startsOn: null as string | null };
    }
    const pause = pauseFromRental(res.data, today);
    const plan = dailyPlanFromRental(res.data);
    return {
      paused: !!pause,
      resumeOn: pause?.resumeOn ?? null,
      dailyRate: plan?.dailyRate ?? null,
      startsOn: plan?.startsOn ?? null,
    };
  });

export const getRecoveryFeeSetting = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadRecoveryFeeAmount } = await import("@/lib/vehicle-recovery-fee.server");
    return { amount: await loadRecoveryFeeAmount(supabaseAdmin) };
  });

export const saveRecoveryFeeSetting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ amount: z.number().positive() }).strict().parse(d))
  .handler(async ({ context, data }) => {
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { saveRecoveryFeeAmount } = await import("@/lib/vehicle-recovery-fee.server");
    const result = await saveRecoveryFeeAmount(supabaseAdmin, data.amount);
    if (result.ok) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "settings.recovery_fee_saved",
        summary: `Vehicle Recovery Fee set to $${result.amount.toFixed(2)}`,
        entityType: "app_settings",
        entityId: "vehicle_recovery_fee",
        metadata: { amount: result.amount },
      });
    }
    return result;
  });
