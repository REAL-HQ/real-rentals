// Saving, previewing and cancelling a deal, shared by the admin form (deals.functions.ts) and the FLEET and
// VIBE deals API (fleet-deals.server.ts), so every path writes the same record. Server only. Saving changes
// the site right away; the Stripe plan is stored and waits for the owner's approval (phase 7).
import type { DealForm } from "@/lib/deal-form";
import type { DealRecord } from "@/lib/deal-schedule";

export const NOT_READY = "Deals are not turned on yet. The deal tables need to be added first.";
export type DealActor = { label: string; userId: string | null; kind: "admin" | "fleet" | "vibe" };
const SOURCE = { admin: "admin_ui", fleet: "fleet_api", vibe: "vibe_api" } as const;

export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export async function rentalMoney(admin: any, rentalId: string) {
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

export async function previewDealForm(admin: any, form: DealForm) {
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

export async function stripePlanFor(admin: any, m: Awaited<ReturnType<typeof rentalMoney>>, deal: DealRecord) {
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

export async function createDealRecord(admin: any, opts: { form: DealForm; idempotencyKey: string; supersedesDealId?: string | null; actor: DealActor }): Promise<{ dealId: string; created: boolean }> {
    const { validateDealForm, dealFromForm, dealInsertRows } = await import("@/lib/deal-form");
    const problems = validateDealForm(opts.form);
    if (problems.length) throw new Error(problems[0]);
    if (!/^[\w:-]{8,120}$/.test(opts.idempotencyKey ?? "")) throw new Error("Missing save key. Try again.");
    const { isMissingTable } = await import("@/lib/deal-records.server");
    // Saving twice with the same key returns the first deal.
    const prior = await admin.from("rental_deals").select("id").eq("idempotency_key", opts.idempotencyKey).maybeSingle();
    if (prior.error) throw new Error(isMissingTable(prior.error, "rental_deals") ? NOT_READY : prior.error.message);
    if (prior.data) return { dealId: String(prior.data.id), created: false };
    const p = await previewDealForm(admin, opts.form);
    const conflict = p.preview.warnings.find((w) => /add up|not found/i.test(w));
    if (conflict) throw new Error(conflict);
    const dealId = crypto.randomUUID();
    const deal = { ...dealFromForm(opts.form, { dealId, lineId: () => crypto.randomUUID() }), createdByActor: opts.actor.kind, source: SOURCE[opts.actor.kind], approvalRef: opts.form.approvalRef?.trim() || null };
    for (const line of deal.lines) {
      if (line.kind !== "fee_waiver" || line.waiverScope !== "charge" || line.dueOn || !line.targetPaymentId) continue;
      const pay = p.m.payments.find((x) => x.id === line.targetPaymentId);
      if (pay?.dueDate) line.dueOn = pay.dueDate;
    }
    const rows = dealInsertRows(deal, { createdByUser: opts.actor.userId, idempotencyKey: opts.idempotencyKey, applicationId: p.m.applicationId, supersedesDealId: opts.supersedesDealId ?? null });
    const ins = await admin.from("rental_deals").insert(rows.deal);
    if (ins.error) throw new Error(ins.error.message);
    const li = await admin.from("rental_deal_lines").insert(rows.lines);
    if (li.error) {
      await admin.from("rental_deals").delete().eq("id", dealId);
      throw new Error(li.error.message);
    }
    await admin.from("rental_deal_events").insert({ deal_id: dealId, action: "created", actor_user: opts.actor.userId, actor_label: opts.actor.label, after: { deal: rows.deal, lines: rows.lines } });
    // The Stripe plan (deal-stripe-plan.ts): listed now, run only after the owner approves.
    const plan = await stripePlanFor(admin, p.m, deal);
    if (plan.actions.length || plan.warnings.length) {
      await admin.from("rental_deals").update({ stripe_plan: plan, stripe_sync: plan.actions.length ? "pending_approval" : "not_needed" }).eq("id", dealId);
      if (plan.actions.length) await admin.from("rental_deal_events").insert({ deal_id: dealId, action: "stripe_planned", actor_user: opts.actor.userId, actor_label: opts.actor.label, after: plan });
    }
    if (deal.lines.some((l) => l.kind === "fee_waiver")) {
      const { applyWaiverToOpenCharges } = await import("@/lib/fee-waiver.server");
      await applyWaiverToOpenCharges(admin, { rentalId: opts.form.rentalId, dealId, lines: deal.lines, today: p.m.today, actorLabel: opts.actor.label });
    }
    if (opts.supersedesDealId) {
      // Editing makes a new version: the old one is superseded.
      await admin.from("rental_deals").update({ status: "superseded" }).eq("id", opts.supersedesDealId).eq("rental_id", opts.form.rentalId).eq("status", "active");
      await admin.from("rental_deal_events").insert({ deal_id: opts.supersedesDealId, action: "superseded", actor_user: opts.actor.userId, actor_label: opts.actor.label, after: { by: dealId } });
    }
    return { dealId, created: true };
}

export async function cancelDealRecord(admin: any, opts: { dealId: string; reason: string; actor: DealActor }): Promise<void> {
    if (!opts.reason) throw new Error("Give a reason to cancel this deal.");
    const { isMissingTable } = await import("@/lib/deal-records.server");
    const up = await admin.from("rental_deals").update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: opts.reason }).eq("id", opts.dealId).in("status", ["active", "draft"]).select("id");
    if (up.error) throw new Error(isMissingTable(up.error, "rental_deals") ? NOT_READY : up.error.message);
    if (!(up.data ?? []).length) throw new Error("This deal is not active.");
    await admin.from("rental_deal_events").insert({ deal_id: opts.dealId, action: "cancelled", actor_user: opts.actor.userId, actor_label: opts.actor.label, after: { reason: opts.reason } });
}
