import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { DealForm, DealPreview } from "@/lib/deal-form";
import type { DealRecord } from "@/lib/deal-schedule";

// The Deal button, New Deal form and Deals tab (DESIGN.md section 3). Manager and above. Saving writes the
// deal record (migration 0033) and changes the site right away; nothing here calls Stripe (phase 7 adds the
// Stripe plan, which waits for the owner's approval). Missing tables refuse with a plain message.

export type DealEventRow = { id: string; dealId: string; action: string; actor: string; at: string };
export type ChargeOption = { value: string; label: string };
export type RentalDeals = {
  ready: boolean;
  deals: (DealRecord & { createdAt: string | null; cancelReason: string | null })[];
  events: DealEventRow[];
  charges: ChargeOption[];
  approvers: string[];
  /** The resolver's next payment, for the Deal badge sentence. */
  nextDue: { date: string; amount: number } | null;
};

const NOT_READY = "Deals are not turned on yet. The deal tables need to be added first.";

async function rentalMoney(admin: any, rentalId: string) {
  const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday } = await import("@/lib/rental-ledger");
  const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
  const { rentalDeals } = await import("@/lib/deal-records.server");
  const [{ data: lr, error }, { data: lp, error: pe }, plans, deals] = await Promise.all([
    admin.from("rentals").select(LEDGER_RENTAL_COLUMNS + ",application_id").eq("id", rentalId).maybeSingle(),
    admin.from("payments").select(LEDGER_PAYMENT_COLUMNS).eq("rental_id", rentalId).limit(1000),
    loadDailyRentPlans(admin),
    rentalDeals(admin, [rentalId]),
  ]);
  if (error || pe) throw new Error((error ?? pe).message);
  if (!lr) throw new Error("Booking not found.");
  return {
    today: ledgerToday(),
    rental: ledgerRentalFromRow(lr),
    applicationId: lr.application_id ? String(lr.application_id) : null,
    payments: ((lp ?? []) as any[]).map(ledgerPaymentFromRow),
    plan: plans.get(rentalId) ?? null,
    deals,
  };
}

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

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
    const m = await rentalMoney(admin, data.rentalId);
    const schedule = resolveRentalSchedule({ today: m.today, rental: m.rental, payments: m.payments, dailyPlan: m.plan, deals: m.deals, from: addDays(m.today, -60), through: addDays(m.today, 60) });
    const charges: ChargeOption[] = schedule.items
      .filter((i) => i.status !== "paid")
      .map((i) => ({ value: i.paymentId ? "pay:" + i.paymentId : "date:" + i.date, label: i.label + " " + dealDateLabel(i.date) + " $" + i.amount.toFixed(2) }));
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

async function preview(admin: any, form: DealForm) {
  const { resolveRentalSchedule } = await import("@/lib/deal-resolver");
  const { dealFromForm, dealPreview } = await import("@/lib/deal-form");
  const m = await rentalMoney(admin, form.rentalId);
  const deal = dealFromForm(form, { dealId: "new-deal", lineId: (i) => "new-" + (i + 1) });
  const dates = deal.lines.flatMap((l) => [l.appliesFrom, l.appliesThrough, l.dueOn, l.targetDueDate]).filter(Boolean) as string[];
  const from = [addDays(m.today, -14), ...dates].sort()[0]!;
  const through = [addDays(m.today, 35), ...dates.map((d) => addDays(d, 7))].sort().at(-1)!;
  const args = { today: m.today, rental: m.rental, payments: m.payments, dailyPlan: m.plan, from, through };
  const before = resolveRentalSchedule({ ...args, deals: m.deals });
  const after = resolveRentalSchedule({ ...args, deals: [...m.deals, deal] });
  return { m, deal, preview: dealPreview(before, after, deal) };
}

async function stripePlanFor(admin: any, m: Awaited<ReturnType<typeof rentalMoney>>, deal: DealRecord) {
  const { scheduledItemsForRental } = await import("@/lib/week-calendar");
  const { planStripeActions } = await import("@/lib/deal-stripe-plan");
  const dates = deal.lines.flatMap((l) => [l.appliesFrom, l.appliesThrough, l.dueOn, l.targetDueDate]).filter(Boolean) as string[];
  const from = [addDays(m.today, -14), ...dates].sort()[0]!;
  const through = [addDays(m.today, 35), ...dates.map((d) => addDays(d, 7))].sort().at(-1)!;
  const others = m.deals.filter((d) => d.id !== deal.id);
  const { overlay } = scheduledItemsForRental({ today: m.today, from, through, rental: m.rental, payments: m.payments, dailyPlan: m.plan, deals: [...others, { ...deal, status: "active" }] });
  const targets = deal.lines.map((l) => l.targetPaymentId).filter(Boolean) as string[];
  const inv = targets.length ? await admin.from("payments").select("id,stripe_invoice_id,status").in("id", targets) : { data: [] };
  const invoiceByPayment = new Map<string, string>(((inv.data ?? []) as any[]).filter((r) => r.stripe_invoice_id && !["paid", "void", "refunded"].includes(String(r.status))).map((r) => [String(r.id), String(r.stripe_invoice_id)]));
  return planStripeActions({
    deal,
    items: (overlay?.items ?? []).filter((i) => i.date >= m.today),
    removed: overlay?.removed ?? [],
    subscriptionId: m.rental.stripeSubscriptionId ?? null,
    invoiceByPayment,
  });
}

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
    const p = await preview(supabaseAdmin as any, data.form);
    return { ...p.preview, problems: [] };
  });

export const saveDeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { form: DealForm; idempotencyKey: string; supersedesDealId?: string | null }) => d)
  .handler(async ({ data, context }): Promise<{ dealId: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { validateDealForm, dealFromForm, dealInsertRows } = await import("@/lib/deal-form");
    const problems = validateDealForm(data.form);
    if (problems.length) throw new Error(problems[0]);
    if (!/^[\w:-]{8,120}$/.test(data.idempotencyKey ?? "")) throw new Error("Missing save key. Try again.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { isMissingTable } = await import("@/lib/deal-records.server");
    // Saving twice with the same key returns the first deal.
    const prior = await admin.from("rental_deals").select("id").eq("idempotency_key", data.idempotencyKey).maybeSingle();
    if (prior.error) throw new Error(isMissingTable(prior.error, "rental_deals") ? NOT_READY : prior.error.message);
    if (prior.data) return { dealId: String(prior.data.id) };
    const p = await preview(admin, data.form);
    const conflict = p.preview.warnings.find((w) => /add up|not found/i.test(w));
    if (conflict) throw new Error(conflict);
    const dealId = crypto.randomUUID();
    const deal = dealFromForm(data.form, { dealId, lineId: () => crypto.randomUUID() });
    const rows = dealInsertRows(deal, { createdByUser: actor.userId, idempotencyKey: data.idempotencyKey, applicationId: p.m.applicationId, supersedesDealId: data.supersedesDealId ?? null });
    const ins = await admin.from("rental_deals").insert(rows.deal);
    if (ins.error) throw new Error(ins.error.message);
    const li = await admin.from("rental_deal_lines").insert(rows.lines);
    if (li.error) {
      await admin.from("rental_deals").delete().eq("id", dealId);
      throw new Error(li.error.message);
    }
    await admin.from("rental_deal_events").insert({ deal_id: dealId, action: "created", actor_user: actor.userId, actor_label: actor.email ?? "staff", after: { deal: rows.deal, lines: rows.lines } });
    // The Stripe plan (deal-stripe-plan.ts): listed now, run only after the owner approves.
    const plan = await stripePlanFor(admin, p.m, deal);
    if (plan.actions.length || plan.warnings.length) {
      await admin.from("rental_deals").update({ stripe_plan: plan, stripe_sync: plan.actions.length ? "pending_approval" : "not_needed" }).eq("id", dealId);
      if (plan.actions.length) await admin.from("rental_deal_events").insert({ deal_id: dealId, action: "stripe_planned", actor_user: actor.userId, actor_label: actor.email ?? "staff", after: plan });
    }
    if (data.supersedesDealId) {
      // Editing makes a new version: the old one is superseded.
      await admin.from("rental_deals").update({ status: "superseded" }).eq("id", data.supersedesDealId).eq("rental_id", data.form.rentalId).eq("status", "active");
      await admin.from("rental_deal_events").insert({ deal_id: data.supersedesDealId, action: "superseded", actor_user: actor.userId, actor_label: actor.email ?? "staff", after: { by: dealId } });
    }
    return { dealId };
  });

export const cancelDeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dealId: string; reason: string }) => ({ dealId: String(d?.dealId ?? ""), reason: String(d?.reason ?? "").trim().slice(0, 1000) }))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    if (!data.reason) throw new Error("Give a reason to cancel this deal.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { isMissingTable } = await import("@/lib/deal-records.server");
    const up = await admin.from("rental_deals").update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: data.reason }).eq("id", data.dealId).in("status", ["active", "draft"]).select("id");
    if (up.error) throw new Error(isMissingTable(up.error, "rental_deals") ? NOT_READY : up.error.message);
    if (!(up.data ?? []).length) throw new Error("This deal is not active.");
    await admin.from("rental_deal_events").insert({ deal_id: data.dealId, action: "cancelled", actor_user: actor.userId, actor_label: actor.email ?? "staff", after: { reason: data.reason } });
    return { ok: true };
  });
