import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { DealForm, DealPreview } from "@/lib/deal-form";
import type { DealRecord } from "@/lib/deal-schedule";

// The Deal button, New Deal form and Deals tab (DESIGN.md section 3). Manager and above. Saving writes the
// deal record (migration 0033) and changes the site right away; nothing here calls Stripe (phase 7 adds the
// Stripe plan, which waits for the owner's approval). Missing tables refuse with a plain message.

export type DealEventRow = { id: string; dealId: string; action: string; actor: string; at: string };
export type ChargeOption = { value: string; label: string; date?: string };
export type RentalDeals = {
  ready: boolean;
  deals: (DealRecord & { createdAt: string | null; cancelReason: string | null })[];
  events: DealEventRow[];
  charges: ChargeOption[];
  approvers: string[];
  /** The resolver's next payment, for the Deal badge sentence. */
  nextDue: { date: string; amount: number } | null;
};


export const getRentalDeals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { rentalId: string }) => ({ rentalId: String(d?.rentalId ?? "") }))
  .handler(async ({ data, context }): Promise<RentalDeals> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { isMissingTable } = await import("@/lib/deal-records.server");
    const { dealsFromRows } = await import("@/lib/deal-schedule");
    const { resolveRentalSchedule } = await import("@/lib/deal-resolver");
    const { dealDateLabel } = await import("@/lib/deal-form");
    const approvers = [...new Set(["Dolmar", actor.email ?? ""].filter(Boolean))];
    const { rentalMoney, addDays } = await import("@/lib/deal-save.server");
    const m = await rentalMoney(admin, data.rentalId);
    const schedule = resolveRentalSchedule({ today: m.today, rental: m.rental, payments: m.payments, dailyPlan: m.plan, deals: m.deals, from: addDays(m.today, -60), through: addDays(m.today, 60) });
    const charges: ChargeOption[] = schedule.items
      .filter((i) => i.status !== "paid")
      .map((i) => ({ value: i.paymentId ? "pay:" + i.paymentId : "date:" + i.date, label: i.label + " " + dealDateLabel(i.date) + " $" + i.amount.toFixed(2), date: i.date }));
    const dealsRes = await admin.from("rental_deals").select("*").eq("rental_id", data.rentalId).order("created_at", { ascending: false }).limit(100);
    if (dealsRes.error) {
      if (isMissingTable(dealsRes.error, "rental_deals")) return { ready: false, deals: [], events: [], charges, approvers, nextDue: schedule.ledger.nextDue ?? null };
      throw new Error(dealsRes.error.message);
    }
    const ids = (dealsRes.data ?? []).map((d: any) => String(d.id));
    const [lines, events] = ids.length
      ? await Promise.all([
          admin.from("rental_deal_lines").select("*").in("deal_id", ids).limit(2000),
          admin.from("rental_deal_events").select("id,deal_id,action,actor_label,at").in("deal_id", ids).order("at", { ascending: false }).limit(500),
        ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (lines.error) throw new Error(lines.error.message);
    if (events.error) throw new Error(events.error.message);
    const byId = new Map((dealsRes.data ?? []).map((d: any) => [String(d.id), d]));
    const deals = dealsFromRows(dealsRes.data ?? [], lines.data ?? [], []).map((d) => ({
      ...d,
      createdAt: (byId.get(d.id) as any)?.created_at ?? null,
      cancelReason: (byId.get(d.id) as any)?.cancel_reason ?? null,
    }));
    const order = { active: 0, draft: 1, settled: 2, superseded: 3, cancelled: 4 } as Record<string, number>;
    deals.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || String(b.createdAt).localeCompare(String(a.createdAt)));
    return {
      ready: true,
      deals,
      events: (events.data ?? []).map((e: any) => ({ id: String(e.id), dealId: String(e.deal_id), action: String(e.action), actor: String(e.actor_label ?? ""), at: String(e.at) })),
      charges,
      approvers,
      nextDue: schedule.ledger.nextDue ?? null,
    };
  });

export type DealStripeView = { dealId: string; sync: string; plan: import("@/lib/deal-stripe-plan").StripePlan | null; canApprove: boolean; switchOn: boolean };

/** The Stripe Changes list for a deal, and whether this user may approve it (owner, switch on). */
export const getDealStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dealId: string }) => ({ dealId: String(d?.dealId ?? "") }))
  .handler(async ({ data, context }): Promise<DealStripeView> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { dealStripeEnabled } = await import("@/lib/deal-stripe.server");
    const r = await admin.from("rental_deals").select("id,stripe_sync,stripe_plan").eq("id", data.dealId).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    const switchOn = await dealStripeEnabled(admin);
    return { dealId: data.dealId, sync: String(r.data?.stripe_sync ?? "not_needed"), plan: r.data?.stripe_plan ?? null, canApprove: actor.tier === "owner" && switchOn && r.data?.stripe_sync === "pending_approval", switchOn };
  });

/** The owner's Approve: runs the stored Stripe plan (deal-stripe.server.ts). The click is the approval. */
export const approveDealStripe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dealId: string }) => ({ dealId: String(d?.dealId ?? "") }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; done: number; error?: string }> => {
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { applyStripePlan, dealStripeEnabled } = await import("@/lib/deal-stripe.server");
    if (!(await dealStripeEnabled(admin))) throw new Error("Stripe changes for deals are turned off.");
    const r = await admin.from("rental_deals").select("id,rental_id,status,stripe_sync,stripe_plan").eq("id", data.dealId).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    if (!r.data || r.data.status !== "active") throw new Error("This deal is not active.");
    if (r.data.stripe_sync !== "pending_approval" && r.data.stripe_sync !== "failed") throw new Error("Nothing is waiting for approval.");
    const rental = await admin.from("rentals").select("stripe_subscription_id").eq("id", r.data.rental_id).maybeSingle();
    const { createStripeClient } = await import("@/lib/stripe.server");
    return applyStripePlan({
      admin,
      stripe: createStripeClient("live") as any,
      dealId: data.dealId,
      rentalId: String(r.data.rental_id),
      subscriptionId: rental.data?.stripe_subscription_id ? String(rental.data.stripe_subscription_id) : null,
      plan: r.data.stripe_plan ?? { actions: [], warnings: [] },
      actor: actor.email ?? "owner",
      actorUser: actor.userId,
    });
  });

/** Read only: live Stripe links naming a rental that are not in the registry. */
export const getStrayPaymentLinks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listStrayLinks } = await import("@/lib/deal-stripe.server");
    const { createStripeClient } = await import("@/lib/stripe.server");
    return listStrayLinks(supabaseAdmin as any, createStripeClient("live") as any);
  });

export const previewDeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { form: DealForm }) => d)
  .handler(async ({ data, context }): Promise<DealPreview & { problems: string[] }> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { validateDealForm } = await import("@/lib/deal-form");
    const problems = validateDealForm(data.form);
    if (problems.length) return { rows: [], owesBefore: 0, owesAfter: 0, nextBefore: null, nextAfter: null, warnings: [], problems };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { previewDealForm } = await import("@/lib/deal-save.server");
    const p = await previewDealForm(supabaseAdmin as any, data.form);
    return { ...p.preview, problems: [] };
  });

export const saveDeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { form: DealForm; idempotencyKey: string; supersedesDealId?: string | null }) => d)
  .handler(async ({ data, context }): Promise<{ dealId: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createDealRecord } = await import("@/lib/deal-save.server");
    return createDealRecord(supabaseAdmin as any, { form: data.form, idempotencyKey: data.idempotencyKey, supersedesDealId: data.supersedesDealId ?? null, actor: { label: actor.email ?? "staff", userId: actor.userId, kind: "admin" } });
  });

export const cancelDeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dealId: string; reason: string }) => ({ dealId: String(d?.dealId ?? ""), reason: String(d?.reason ?? "").trim().slice(0, 1000) }))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { cancelDealRecord } = await import("@/lib/deal-save.server");
    await cancelDealRecord(supabaseAdmin as any, { dealId: data.dealId, reason: data.reason, actor: { label: actor.email ?? "staff", userId: actor.userId, kind: "admin" } });
    return { ok: true };
  });

export const endDealWaiver = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dealId: string }) => ({ dealId: String(d?.dealId ?? "") }))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    const { endStandingWaiver } = await import("@/lib/fee-waiver.server");
    await endStandingWaiver(supabaseAdmin as any, { dealId: data.dealId, today: etToday(), actor: { label: actor.email ?? "staff", userId: actor.userId } });
    return { ok: true };
  });
