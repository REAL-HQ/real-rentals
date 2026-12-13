import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireManager } from "@/lib/roles.server";
import { logAudit } from "@/lib/audit";
import type { LateFeeDealChip } from "@/lib/late-fee-deals";
import {
  DEFAULT_TEMPLATES,
  MANUAL_METHODS,
  RENT_REMINDER_STAGES,
  dayDiff,
  easternParts,
  lateFeeFor,
  weekLateFee,
  mergeTemplates,
  money,
  templateProblem,
  type RentReminderTemplates,
} from "@/lib/rent-reminders";

// Active Rentals → Late Fee column, Record Payment, Waive Late Fee; and
// Settings → Automations → Rent Reminder Templates. Nothing here sends a
// message or charges a card. Late fees are shown and requested, never charged.

export type RentalLateFeeStatus = {
  rentalId: string;
  mode: "stripe" | "manual";
  dueDate: string | null;
  owing: boolean;
  rentOwed: number;
  daysLate: number;
  lateFee: number;
  waived: boolean;
  /** Late fees staff forgave on the weeks still owed. */
  forgiven: number;
  balance: number;
  /** Due dates of the rent rows still owed past their date. This is what the Status column and the waive and cap tools work from (the Stripe-only view above misses a renter whose subscription invoice was replaced by a one-off one). */
  openWeeks: string[];
  /** Special late fee deals on those weeks, for the Status column: paused, waived or capped. */
  deals: LateFeeDealChip[];
  /** Set when a daily rent plan is in force: dollars per ET day. */
  dailyRate?: number | null;
};

export const getRentalLateFees = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: RentalLateFeeStatus[]; errors: number }> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadBillingStates } = await import("@/lib/rent-reminders.server");
    const today = easternParts(new Date()).date;
    const { states, errors } = await loadBillingStates(supabaseAdmin as any, {}, today);
    // Weeks still owed come from the rent rows themselves (the same rows the Due cell adds up), and the deal
    // notes from the same tables the daily sweep reads, so the Status column cannot disagree with either.
    // Deal chips are NOT built here (see getRentalLateFeeDeals): this request already walks Stripe per rental, and the
    // extra late fee context reads made it fail live (most likely the host's subrequest budget), and every chip vanished.
    const { ADJUSTABLE_STATUSES } = await import("@/lib/late-fee-forgiveness.server");
    const ids = states.map((s) => s.rentalId);
    const openWeeksBy = new Map<string, string[]>();
    if (ids.length) {
      try {
        const pay = await supabaseAdmin.from("payments").select("rental_id,due_date").in("rental_id", ids).eq("type", "rent").in("status", ADJUSTABLE_STATUSES).lt("due_date", today);
        for (const p of (pay.error ? [] : pay.data ?? []) as any[]) {
          const list = openWeeksBy.get(p.rental_id) ?? openWeeksBy.set(p.rental_id, []).get(p.rental_id)!;
          list.push(String(p.due_date).slice(0, 10));
        }
      } catch {
        // Open weeks are a nicety for the Waive window; Stripe's failed invoice date is the fallback.
      }
    }
    const rows = states.map((s) => {
      const openWeeks = [...new Set(openWeeksBy.get(s.rentalId) ?? [])].sort();
      const deals: LateFeeDealChip[] = [];
      // Every week still owed (a Stripe renter can have more than one failed invoice), read
      // through the same ledger as Manage Late Fees: waivers, deal days, cap and forgiveness.
      // Daily rent plans carry no late fee (rent-standing.ts); what is owed is the unpaid days.
      if (s.dailyPlan) {
        const daysLate = s.owing && s.dueDate ? Math.max(0, dayDiff(s.dueDate, today)) : 0;
        return {
          rentalId: s.rentalId, mode: s.mode, dueDate: s.dueDate, owing: s.owing, rentOwed: s.rentOwed,
          daysLate, lateFee: 0, forgiven: 0, waived: false, balance: Math.round(s.rentOwed * 100) / 100,
          openWeeks: [], deals: [], dailyRate: s.dailyPlan.rate,
        };
      }
      const dues = s.owing && s.dueDate ? [s.dueDate, ...(s.otherInvoices ?? []).map((o) => o.createdOn)] : [];
      const weeks = [...new Set(dues.filter(Boolean))].map((d) => weekLateFee(s, d, today));
      const lateFee = Math.round(weeks.reduce((t, w) => t + w.fee, 0) * 100) / 100;
      const forgiven = Math.round(weeks.reduce((t, w) => t + w.forgiven, 0) * 100) / 100;
      const primary = s.owing && s.dueDate ? lateFeeFor({ dueDate: s.dueDate, today, waivers: s.waivers }) : { daysLate: 0, fee: 0, waived: false };
      return {
        rentalId: s.rentalId, mode: s.mode, dueDate: s.dueDate, owing: s.owing, rentOwed: s.rentOwed,
        daysLate: primary.daysLate, lateFee, forgiven, openWeeks, deals,
        waived: s.owing && lateFee <= 0 && (primary.waived || forgiven > 0),
        balance: Math.round((s.rentOwed + lateFee) * 100) / 100,
      };
    });
    return { rows, errors };
  });

/**
 * Status column deal chips for every active rental (Paused Until, Waived, Capped, Deal $X). Database only, a fixed
 * number of queries, no Stripe, so it cannot fail for the reason getRentalLateFees did. Manager and above.
 */
export const getRentalLateFeeDeals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: { rentalId: string; openWeeks: string[]; deals: LateFeeDealChip[] }[] }> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadDealChips } = await import("@/lib/late-fee-forgiveness.server");
    return { rows: await loadDealChips(supabaseAdmin as any, easternParts(new Date()).date) };
  });

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const recordRentPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    rentalId: z.string().uuid(),
    amount: z.number().positive().max(10000),
    method: z.enum(MANUAL_METHODS.map((m) => m.value) as [string, ...string[]]),
    reference: z.string().max(200).nullable(),
    paidOn: isoDate,
  }).strict().parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { recordManualRentPayment } = await import("@/lib/rent-reminders.server");
    const res = await recordManualRentPayment(supabaseAdmin as any, data);
    await logAudit(actor, {
      action: "rent_payment.recorded",
      summary: `Recorded ${money(data.amount)} ${data.method} rent payment${res.covered ? `; next due ${res.nextDue}` : ""}`,
      entityType: "rental",
      entityId: data.rentalId,
      metadata: { ...data, payment_id: res.paymentId, covered: res.covered, next_due: res.nextDue },
    });
    return { ok: true, ...res };
  });

export const waiveLateFee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    rentalId: z.string().uuid(),
    dueDate: isoDate,
    wholeWeek: z.boolean(),
    /** Waive the days up to this date (today or later). Absent = through today. Ignored for a whole week. */
    throughDate: isoDate.optional(),
    reason: z.string().min(1).max(500),
    amountWaived: z.number().min(0).max(100000).nullable(),
  }).strict().parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { waiveLateFeeAndSync } = await import("@/lib/late-fee-forgiveness.server");
    const today = easternParts(new Date()).date;
    const waivedThrough = data.wholeWeek ? null : (data.throughDate ?? (today < data.dueDate ? data.dueDate : today));
    const res = await waiveLateFeeAndSync(supabaseAdmin as any, {
      rentalId: data.rentalId, dueDate: data.dueDate, waivedThrough, reason: data.reason, amountWaived: data.amountWaived,
    }, { userId: actor.userId, email: actor.email ?? null });
    await logAudit(actor, {
      action: "rent_late_fee.waived",
      summary: `Waived late fee for week due ${data.dueDate}${waivedThrough ? ` through ${waivedThrough}` : " (whole week)"}`,
      entityType: "rental",
      entityId: data.rentalId,
      metadata: { ...data, waived_through: waivedThrough, waiver_id: res.id },
    });
    return { ok: true, id: res.id, waivedThrough };
  });

export const getRentReminderTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ templates: RentReminderTemplates; defaults: RentReminderTemplates }> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadReminderTemplates } = await import("@/lib/rent-reminders.server");
    return { templates: await loadReminderTemplates(supabaseAdmin as any), defaults: DEFAULT_TEMPLATES };
  });

const stageT = z.object({ sms: z.string(), subject: z.string(), email: z.string() }).strict();
const modeT = z.object(Object.fromEntries(RENT_REMINDER_STAGES.map((s) => [s, stageT])) as Record<string, typeof stageT>).strict();

export const saveRentReminderTemplates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ stripe: modeT, manual: modeT, manualInstructions: z.string().max(600) }).strict().parse(d))
  .handler(async ({ data, context }) => {
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const t = data as unknown as RentReminderTemplates;
    for (const mode of ["stripe", "manual"] as const) {
      for (const stage of RENT_REMINDER_STAGES) {
        const problem = templateProblem(mode, stage, t[mode][stage]);
        if (problem) throw new Error(`${mode === "stripe" ? "Autopay" : "Manual"} ${stage.replace("_", " ")}: ${problem}`);
      }
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { RENT_REMINDER_TEMPLATES_KEY } = await import("@/lib/rent-reminders.server");
    const value = mergeTemplates(t);
    const at = new Date().toISOString();
    const { error } = await (supabaseAdmin as any).from("app_settings").upsert({ key: RENT_REMINDER_TEMPLATES_KEY, value, updated_at: at });
    if (error) throw new Error("Could not save. Nothing was changed.");
    await logAudit(actor, {
      action: "rent_reminder_templates.saved",
      summary: "Saved rent reminder templates",
      entityType: "app_settings",
      entityId: RENT_REMINDER_TEMPLATES_KEY,
      metadata: {},
    });
    return { ok: true };
  });
