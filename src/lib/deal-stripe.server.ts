// Runs an approved Stripe plan (deal-stripe-plan.ts) and keeps the payment link registry
// (rental_payment_links). Only the owner's Approve (deals.functions.ts approveDealStripe) calls applyStripePlan,
// and only while app_settings deal_stripe_apply is true (default off). Every call carries the action's
// idempotency key, writes a rental_deal_events row, and a failure sets stripe_sync = failed with the error.
//
// Links: creating a link for a rental, purpose and deal line first turns off the older live ones in the same
// step (Payment Links active false, Checkout Sessions expired, hosted invoices voided), so only the link the
// renter was sent works. listStrayLinks is the read-only check for Stripe links that are live but unregistered.
import type { StripeAction, StripePlan } from "@/lib/deal-stripe-plan";
import { withCheckoutChargeMetadata, withOffSessionCardSave } from "@/lib/stripe-charge-metadata";

/** The required charge metadata (rental_id, lead_id, reason, for_date, renter, plate) for a deal link. */
export type DealChargeMeta = (reason: string, forDate: string | null) => Promise<Record<string, string>>;

/** The Stripe calls this file makes, so tests can pass a fake. */
export type DealStripe = {
  subscriptions: {
    retrieve(id: string): Promise<{ items: { data: { id: string; price: { product: string | { id: string } } }[] } }>;
    update(id: string, params: Record<string, unknown>, opts?: { idempotencyKey?: string }): Promise<unknown>;
  };
  invoices: { voidInvoice(id: string, params?: Record<string, unknown>, opts?: { idempotencyKey?: string }): Promise<unknown> };
  prices: { create(params: Record<string, unknown>, opts?: { idempotencyKey?: string }): Promise<{ id: string }> };
  paymentLinks: {
    create(params: Record<string, unknown>, opts?: { idempotencyKey?: string }): Promise<{ id: string; url: string }>;
    update(id: string, params: Record<string, unknown>): Promise<unknown>;
    list(params: Record<string, unknown>): Promise<{ data: { id: string; url?: string; active: boolean; metadata?: Record<string, string> | null }[] }>;
  };
  checkout: { sessions: {
    expire(id: string): Promise<unknown>;
    list(params: Record<string, unknown>): Promise<{ data: { id: string; url?: string | null; status?: string | null; metadata?: Record<string, string> | null }[] }>;
  } };
};

export const DEAL_STRIPE_SWITCH = "deal_stripe_apply";

export async function dealStripeEnabled(admin: any): Promise<boolean> {
  const r = await admin.from("app_settings").select("value").eq("key", DEAL_STRIPE_SWITCH).maybeSingle();
  if (r?.error) return false;
  const v = r?.data?.value;
  return v === true || v === "true" || (typeof v === "object" && v !== null && (v as { enabled?: unknown }).enabled === true);
}

type Ctx = { admin: any; stripe: DealStripe; dealId: string; rentalId: string; subscriptionId: string | null; actor: string; actorUser: string | null; chargeMeta: DealChargeMeta };

const unix = (ymd: string) => Math.floor(Date.parse(ymd + "T05:00:00Z") / 1000); // midnight ET (EST)

async function event(ctx: Ctx, action: string, after: Record<string, unknown>) {
  await ctx.admin.from("rental_deal_events").insert({ deal_id: ctx.dealId, action, actor_user: ctx.actorUser, actor_label: ctx.actor, after });
}

/** Turns off every live registered link for this rental, purpose and deal line. */
export async function deactivateOlderLinks(ctx: Ctx, purpose: string, lineId: string | null, reason: string): Promise<number> {
  let q = ctx.admin.from("rental_payment_links").select("id,provider_kind,stripe_id").eq("rental_id", ctx.rentalId).eq("purpose", purpose).in("state", ["active", "sent"]);
  q = lineId ? q.eq("deal_line_id", lineId) : q.is("deal_line_id", null);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const l of (data ?? []) as { id: string; provider_kind: string; stripe_id: string }[]) {
    if (l.provider_kind === "payment_link") await ctx.stripe.paymentLinks.update(l.stripe_id, { active: false });
    else if (l.provider_kind === "checkout_session") await ctx.stripe.checkout.sessions.expire(l.stripe_id).catch(() => undefined);
    else if (l.provider_kind === "hosted_invoice") await ctx.stripe.invoices.voidInvoice(l.stripe_id).catch(() => undefined);
    await ctx.admin.from("rental_payment_links").update({ state: "deactivated", deactivated_at: new Date().toISOString(), deactivate_reason: reason }).eq("id", l.id);
    await event(ctx, "link_deactivated", { link_id: l.id, stripe_id: l.stripe_id, reason });
  }
  return (data ?? []).length;
}

async function runAction(ctx: Ctx, a: StripeAction): Promise<Record<string, unknown>> {
  const opts = { idempotencyKey: a.idempotencyKey };
  switch (a.kind) {
    case "pause_collection": {
      if (!ctx.subscriptionId) throw new Error("No subscription to pause.");
      await ctx.stripe.subscriptions.update(ctx.subscriptionId, { pause_collection: { behavior: "void", resumes_at: unix(a.date!) } }, opts);
      return { resumes: a.date };
    }
    case "void_invoice": {
      await ctx.stripe.invoices.voidInvoice(a.invoiceId!, {}, opts);
      return { invoice: a.invoiceId };
    }
    case "price_update": {
      if (!ctx.subscriptionId) throw new Error("No subscription to change.");
      const sub = await ctx.stripe.subscriptions.retrieve(ctx.subscriptionId);
      const item = sub.items.data[0];
      if (!item) throw new Error("The subscription has no price to change.");
      const product = typeof item.price.product === "string" ? item.price.product : item.price.product.id;
      await ctx.stripe.subscriptions.update(ctx.subscriptionId, {
        items: [{ id: item.id, price_data: { currency: "usd", product, unit_amount: a.amountCents, recurring: { interval: "week" } } }],
        proration_behavior: "none",
        ...(a.date ? { billing_cycle_anchor: "unchanged" } : {}),
      }, opts);
      return { weekly_cents: a.amountCents, from: a.date };
    }
    case "payment_link": {
      const purpose = a.purpose ?? "deal";
      await deactivateOlderLinks(ctx, purpose, a.lineId, "Replaced by a new deal link");
      const price = await ctx.stripe.prices.create({ currency: "usd", unit_amount: a.amountCents, product_data: { name: "Real Rentals " + (purpose === "rent" ? "Rent" : purpose === "toll" ? "Toll" : "Payment") } }, { idempotencyKey: a.idempotencyKey + ":price" });
      const metadata = { rentalId: ctx.rentalId, dealId: ctx.dealId, dealLineId: a.lineId, ...(a.date ? { forDate: a.date } : {}), reason: purpose === "rent" ? "rent" : "deal" };
      // Every Stripe charge carries the shared charge metadata (stripe-charge-metadata.ts) plus the deal line ids the webhook settles by.
      const charge = await ctx.chargeMeta(purpose === "rent" ? "rent" : "deal", a.date ?? null);
      // Payment Links cannot take an existing customer id. customer_creation
      // always plus setup_future_usage saves the card on the Customer Checkout
      // creates; the webhook then stores it on the renter when it can.
      const params = withOffSessionCardSave(withCheckoutChargeMetadata({ line_items: [{ price: price.id, quantity: 1 }], metadata, payment_intent_data: { metadata } }, charge, { kind: "rental" }));
      const link = await ctx.stripe.paymentLinks.create(params, opts);
      const ins = await ctx.admin.from("rental_payment_links").insert({ rental_id: ctx.rentalId, deal_id: ctx.dealId, deal_line_id: a.lineId, provider_kind: "payment_link", stripe_id: link.id, url: link.url, amount_cents: a.amountCents, purpose, state: "active" });
      if (ins.error) throw new Error(ins.error.message);
      await event(ctx, "link_created", { stripe_id: link.id, amount_cents: a.amountCents, for_date: a.date ?? null });
      return { link: link.id };
    }
  }
}

/** Runs every action in order. Stops at the first failure and records it on the deal. */
export async function applyStripePlan(input: { admin: any; stripe: DealStripe; dealId: string; rentalId: string; subscriptionId: string | null; plan: StripePlan; actor: string; actorUser: string | null; chargeMeta?: DealChargeMeta }): Promise<{ ok: boolean; done: number; error?: string }> {
  const ctx: Ctx = { admin: input.admin, stripe: input.stripe, dealId: input.dealId, rentalId: input.rentalId, subscriptionId: input.subscriptionId, actor: input.actor, actorUser: input.actorUser,
    chargeMeta: input.chargeMeta ?? (async (reason, forDate) => (await import("@/lib/stripe-charge-metadata.server")).chargeMetadataForRental(input.admin, input.rentalId, reason, forDate)) };
  await input.admin.from("rental_deals").update({ stripe_sync: "approved" }).eq("id", input.dealId);
  await event(ctx, "stripe_approved", { actions: input.plan.actions.length });
  let done = 0;
  for (const a of input.plan.actions) {
    try {
      const result = await runAction(ctx, a);
      done += 1;
      await event(ctx, "stripe_applied", { kind: a.kind, line_id: a.lineId, key: a.idempotencyKey, ...result });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await input.admin.from("rental_deals").update({ stripe_sync: "failed" }).eq("id", input.dealId);
      await event(ctx, "stripe_failed", { kind: a.kind, line_id: a.lineId, key: a.idempotencyKey, error: message.slice(0, 500) });
      return { ok: false, done, error: message };
    }
  }
  await input.admin.from("rental_deals").update({ stripe_sync: "applied" }).eq("id", input.dealId);
  return { ok: true, done };
}

export type StrayLink = { stripeId: string; kind: "payment_link" | "checkout_session"; rentalId: string; url: string | null };

/** Read only: live Stripe links and open sessions that name a rental but are not in the registry. */
export async function listStrayLinks(admin: any, stripe: DealStripe): Promise<StrayLink[]> {
  const [links, sessions, reg] = await Promise.all([
    stripe.paymentLinks.list({ active: true, limit: 100 }),
    stripe.checkout.sessions.list({ status: "open", limit: 100 }),
    admin.from("rental_payment_links").select("stripe_id").in("state", ["active", "sent"]).limit(5000),
  ]);
  if (reg.error) throw new Error(reg.error.message);
  const known = new Set(((reg.data ?? []) as { stripe_id: string }[]).map((r) => r.stripe_id));
  const out: StrayLink[] = [];
  for (const l of links.data) if (l.active && l.metadata?.rentalId && !known.has(l.id)) out.push({ stripeId: l.id, kind: "payment_link", rentalId: l.metadata.rentalId, url: l.url ?? null });
  for (const s of sessions.data) if (s.metadata?.rentalId && !known.has(s.id)) out.push({ stripeId: s.id, kind: "checkout_session", rentalId: s.metadata.rentalId, url: s.url ?? null });
  return out;
}
