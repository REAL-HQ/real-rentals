// Pay Early server flow (see pay-early.ts for the why). Tested by behavior in
// scripts/pay-early.test.ts with fake Stripe and a fake database: nothing is
// charged, moved or sent by the tests.
import {
  PAY_EARLY_BLOCK_MESSAGE,
  PAY_EARLY_SWITCH_KEY,
  addDaysIso,
  payEarlyDate,
  payEarlyOffer,
  shiftParams,
  type PayEarlyOffer,
  type PayEarlySub,
} from "@/lib/pay-early";
import { isRentPeriodCovered } from "@/lib/rent-period-covered";
import { easternDateOf } from "@/lib/rent-reminders";

export type PayEarlyDeps = {
  admin: any;
  stripe: () => any;
  /** payment-collection.server.ts collectRows (one attempt at a time, idempotent). */
  collectRows: (admin: any, stripe: any, rows: any[], opts: any) => Promise<{ ok: true; paymentIntentId: string; status: string } | { error: string; outcome?: string }>;
  /** Automations gate for renter_pay_early: "send" when on. */
  gate?: () => Promise<"send" | "off" | "held">;
  errorMessage?: (e: unknown) => string;
};

export type PayEarlyResult =
  | { ok: true; paymentId: string; dueDate: string; nextChargeOn: string | null; autopayMoved: boolean; status: "paid" | "pending" }
  | { error: string; paymentId?: string };

/**
 * The Stripe mode Pay Early uses, decided on the server only (never from the browser):
 * the same setting the rent reminders use to read subscriptions (RENT_REMINDER_STRIPE_ENV).
 * The offer and the payment both call this, so they always read the same account.
 */
export function payEarlyStripeEnv(): "live" | "sandbox" {
  return process.env.RENT_REMINDER_STRIPE_ENV === "sandbox" ? "sandbox" : "live";
}

const RENTAL_COLS = "id, driver_id, application_id, vehicle_id, status, weekly_rate, next_payment_due, stripe_subscription_id, stripe_customer_id, stripe_payment_method_id";

async function defaultGate(admin: any): Promise<"send" | "off" | "held"> {
  const { loadAutomationControls, gateFor } = await import("@/lib/automation-controls.server");
  return gateFor(await loadAutomationControls(admin), PAY_EARLY_SWITCH_KEY);
}

type Context = { rental: any; sub: PayEarlySub | null; offer: PayEarlyOffer };

/** Everything the offer and the payment both decide on, read fresh. */
async function readContext(d: PayEarlyDeps, userId: string): Promise<Context | { error: string }> {
  const gate = await (d.gate ? d.gate() : defaultGate(d.admin));
  const enabled = gate === "send";
  if (!enabled) return { rental: null, sub: null, offer: { show: false, reason: "off" } };
  const r = await d.admin.from("rentals").select(RENTAL_COLS).eq("driver_id", userId).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (r.error) return { error: PAY_EARLY_BLOCK_MESSAGE.unavailable };
  const rental = r.data ?? null;
  if (!rental) return { rental: null, sub: null, offer: { show: false, reason: "no_rental" } };
  let sub: PayEarlySub | null = null;
  let invoiceStarted = false;
  if (rental.stripe_subscription_id) {
    try {
      const stripe = d.stripe();
      sub = await stripe.subscriptions.retrieve(rental.stripe_subscription_id);
      for (const status of ["open", "draft"]) {
        const inv = await stripe.invoices.list({ subscription: rental.stripe_subscription_id, status, limit: 3 });
        if ((inv?.data ?? []).some((i: any) => Number(i.amount_due ?? 0) > 0)) invoiceStarted = true;
      }
    } catch {
      return { error: PAY_EARLY_BLOCK_MESSAGE.unavailable };
    }
  }
  const pays = await d.admin.from("payments").select("id, amount, status, type, due_date, stripe_invoice_id, refunded_amount").eq("rental_id", rental.id);
  if (pays.error) return { error: PAY_EARLY_BLOCK_MESSAGE.unavailable };
  const rows: any[] = pays.data ?? [];
  const weeklyRate = Number(rental.weekly_rate ?? 0);
  const offer = payEarlyOffer({
    enabled, hasRental: true, weeklyRate,
    hasCard: Boolean(rental.stripe_customer_id && rental.stripe_payment_method_id),
    processing: rows.some((p) => p.status === "pending"),
    sub, invoiceStarted,
    coveredFor: (dueDate) => isRentPeriodCovered({ dueDate, weeklyRate, stage: "upcoming", rows }).covered,
    easternDate: easternDateOf,
  });
  return { rental, sub, offer };
}

/** What the portal shows: the button only when Pay Early is allowed right now. */
export async function payEarlyOfferFor(userId: string, d: PayEarlyDeps): Promise<PayEarlyOffer> {
  const ctx = await readContext(d, userId);
  if ("error" in ctx) return { show: false, reason: "unavailable" };
  return ctx.offer;
}

async function bell(admin: any, title: string, body: string) {
  await admin.from("notifications").insert({ title, body, kind: "payment", read: false }).then(() => {}, () => {});
}

/**
 * Pay the next autopay week now. The client sends the week and amount it showed;
 * the server re-reads everything and refuses on any difference.
 */
export async function payRentEarlyCore(
  input: { dueDate: string; amountCents: number },
  userId: string,
  d: PayEarlyDeps,
): Promise<PayEarlyResult> {
  const errorMessage = d.errorMessage ?? ((e: unknown) => (e instanceof Error ? e.message : "Payment failed"));
  const ctx = await readContext(d, userId);
  if ("error" in ctx) return { error: ctx.error };
  const { rental, sub, offer } = ctx;
  if (!offer.show) return { error: PAY_EARLY_BLOCK_MESSAGE[offer.reason] };
  if (offer.dueDate !== input.dueDate || offer.amountCents !== Math.round(input.amountCents)) {
    return { error: "Your next week changed. Refresh and try again." };
  }
  const amount = offer.amountCents / 100;
  const weekLabel = payEarlyDate(offer.dueDate);

  // 1. The row first: a charge exists before any collection attempt.
  const ins = await d.admin.from("payments").insert({
    rental_id: rental.id,
    driver_id: rental.application_id ?? null,
    vehicle_id: rental.vehicle_id ?? null,
    amount,
    balance_due: amount,
    type: "rent",
    reason: `Rent week of ${weekLabel} (paid early)`,
    status: "current",
    due_date: offer.dueDate,
    stripe_subscription_id: rental.stripe_subscription_id,
    stripe_customer_id: rental.stripe_customer_id,
    notes: `pay_early: renter paid the week of ${weekLabel} from the Driver Portal.`,
  }).select("id, status, amount, balance_due, attempt_count").single();
  if (ins.error || !ins.data) return { error: "Could not start the payment. Nothing was charged." };
  const row = ins.data;
  const paymentId = String(row.id);

  // 2. Charge the saved card once.
  let res: Awaited<ReturnType<PayEarlyDeps["collectRows"]>>;
  try {
    res = await d.collectRows(d.admin, d.stripe(), [row], {
      rentalId: rental.id,
      customerId: rental.stripe_customer_id,
      paymentMethodId: rental.stripe_payment_method_id,
      description: `Rent week of ${weekLabel} (paid early)`,
      metadata: { rentalId: rental.id, rental_id: rental.id, reason: "rent", source: "driver_portal_pay_early", for_date: offer.dueDate, weeks: offer.dueDate, subscription: String(rental.stripe_subscription_id) },
    });
  } catch (e) {
    return { error: errorMessage(e), paymentId };
  }
  if ("error" in res) {
    // Not owed yet: a declined or refused early payment is closed, never left as a debt.
    if (res.outcome === "failed" || res.outcome === "busy") {
      await d.admin.from("payments").update({ status: "void", balance_due: 0, notes: `pay_early: not charged (${res.error.slice(0, 200)}). Week of ${weekLabel} stays on autopay.` })
        .eq("id", paymentId).in("status", ["current", "failed"]);
      return { error: res.outcome === "busy" ? res.error : `${res.error} Nothing was charged. Autopay still charges this week as usual.`, paymentId };
    }
    // Unknown outcome: stays Processing; staff check Stripe before anything else.
    await bell(d.admin, "Pay Early Processing", `A Pay Early charge for the week of ${weekLabel} is waiting for Stripe. Autopay was not moved. Check Stripe before moving it.`);
    return { error: `${res.error} Stripe has not confirmed it yet. Please don't pay again.`, paymentId };
  }
  if (res.status !== "paid") {
    await bell(d.admin, "Pay Early Processing", `A Pay Early charge for the week of ${weekLabel} is waiting for Stripe. Autopay was not moved. Move it once Stripe confirms the payment.`);
    return { ok: true, paymentId, dueDate: offer.dueDate, nextChargeOn: null, autopayMoved: false, status: "pending" };
  }

  // 3. Move autopay out one week (no proration, no credit).
  let autopayMoved = false;
  let nextChargeOn: string | null = null;
  const params = sub ? shiftParams(sub, offer.dueDate, paymentId) : null;
  if (sub && params) {
    try {
      const updated = await d.stripe().subscriptions.update(sub.id, params, { idempotencyKey: `pay-early-shift:${paymentId}` });
      const at = (updated?.status === "trialing" && updated?.trial_end) ? updated.trial_end : params.trial_end;
      nextChargeOn = easternDateOf(at);
      autopayMoved = true;
    } catch (e) {
      console.error("[pay-early] subscription move failed", e);
    }
  }
  if (!autopayMoved) {
    await d.admin.from("payments").update({ notes: `pay_early: paid; autopay NOT moved. Staff must move the next charge out one week or hold the ${weekLabel} invoice.` }).eq("id", paymentId);
    await bell(d.admin, "Pay Early: Move Autopay", `Rent for the week of ${weekLabel} was paid early, but autopay could not be moved. Move the next charge out one week in Stripe, or hold that invoice, so the renter is not charged twice.`);
  }

  // 4. Settle the week on the site, audit, bell.
  const nextDue = addDaysIso(offer.dueDate, 7);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDue)) throw new Error("Invalid next due date");
  await d.admin.from("rentals").update({ next_payment_due: nextDue, payment_status: "current" })
    .eq("id", rental.id).or(`next_payment_due.is.null,next_payment_due.lt.${nextDue}`).then(() => {}, () => {});
  await d.admin.from("audit_log").insert({
    actor_user_id: userId, actor_email: null, actor_role: "driver", action: "payment.pay_early",
    entity_type: "payment", entity_id: paymentId,
    summary: `Paid early: $${amount.toFixed(2)} for the week of ${weekLabel}${autopayMoved ? `; autopay moved to ${payEarlyDate(nextChargeOn)}` : "; autopay NOT moved"}`,
    metadata: { rental_id: rental.id, due_date: offer.dueDate, subscription: rental.stripe_subscription_id, autopay_moved: autopayMoved, next_charge_on: nextChargeOn },
  }).then(() => {}, () => {});
  if (autopayMoved) {
    await bell(d.admin, "Paid Early", `$${amount.toFixed(2)} rent for the week of ${weekLabel} was paid early from the Driver Portal. Autopay moved to ${payEarlyDate(nextChargeOn)}.`);
  }
  return { ok: true, paymentId, dueDate: offer.dueDate, nextChargeOn, autopayMoved, status: "paid" };
}
