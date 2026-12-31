// Prepaid rent weeks (see prepaid-cycle.ts for the rule). Called after a one-time
// rent payment is recorded (one-off-payment.server.ts). Behind Automations →
// Prepaid Week Skips Autopay (prepaid_link_autopay_shift), Off by default.
// Never throws: a Stripe or database error leaves the payment recorded and
// sends staff one bell to hold the week by hand.
import { PREPAID_SHIFT_SWITCH_KEY, pendingRenewal, prepaidCyclePlan, prepaidShiftParams, spreadMultiWeekRows, type PendingRenewal, type PrepaidPlan } from "@/lib/prepaid-cycle";
import { payEarlyDate, type PayEarlySub } from "@/lib/pay-early";
import { isRentPeriodCovered } from "@/lib/rent-period-covered";
import { easternDateOf } from "@/lib/rent-reminders";

export type PrepaidCycleDeps = {
  /** Automations gate: "send" when on. Defaults to the saved switch. */
  gate?: () => Promise<"send" | "off" | "held">;
  nowSeconds?: () => number;
};

export type PrepaidCycleResult =
  | { status: "off" }
  | { status: "skipped"; reason: string }
  | { status: "applied"; plan: Extract<PrepaidPlan, { action: "apply" }>; moved: boolean; settled: boolean }
  | { status: "error"; error: string };

async function bell(admin: any, title: string, body: string) {
  await admin.from("notifications").insert({ title, body, kind: "payment", read: false }).then(() => {}, () => {});
}

export async function applyPrepaidCycle(
  admin: any,
  stripe: any,
  input: { rentalId: string; paymentId: string | null },
  deps: PrepaidCycleDeps = {},
): Promise<PrepaidCycleResult> {
  try {
    const gate = deps.gate
      ? await deps.gate()
      : await (async () => {
          const { gateFor, loadAutomationControls } = await import("@/lib/automation-controls.server");
          return gateFor(await loadAutomationControls(admin), PREPAID_SHIFT_SWITCH_KEY);
        })();
    if (gate !== "send") return { status: "off" };
    const r = await admin.from("rentals").select("id, status, weekly_rate, stripe_subscription_id").eq("id", input.rentalId).maybeSingle();
    const rental = r?.data ?? null;
    if (!rental || rental.status !== "active" || !rental.stripe_subscription_id) return { status: "skipped", reason: "no_subscription" };
    const weeklyRate = Number(rental.weekly_rate ?? 0);
    if (!(weeklyRate > 0)) return { status: "skipped", reason: "no_rate" };

    const sub: PayEarlySub = await stripe.subscriptions.retrieve(rental.stripe_subscription_id);
    const invoices: PendingRenewal[] = [];
    for (const status of ["draft", "open"]) {
      const list = await stripe.invoices.list({ subscription: rental.stripe_subscription_id, status, limit: 5 });
      for (const i of (list?.data ?? []) as any[]) {
        invoices.push({ id: String(i.id), status: String(i.status), amountDue: Number(i.amount_due ?? 0), amountPaid: Number(i.amount_paid ?? 0), createdAt: Number(i.created ?? 0), billingReason: i.billing_reason ?? null });
      }
    }
    const pays = await admin.from("payments").select("id, amount, status, type, due_date, stripe_invoice_id, refunded_amount").eq("rental_id", rental.id);
    if (pays?.error) return { status: "error", error: "payments read failed" };
    // A multi-week link is one row; count it toward every week it pays.
    const rows: any[] = spreadMultiWeekRows(pays?.data ?? [], weeklyRate);
    const pending = pendingRenewal(invoices);
    const plan = prepaidCyclePlan({
      sub,
      // A pending renewal's own row never covers its week.
      coveredFor: (dueDate) => isRentPeriodCovered({ dueDate, weeklyRate, stage: "upcoming", rows, excludeInvoiceId: pending?.id ?? null }).covered,
      easternDate: easternDateOf,
      pending,
      nowSeconds: (deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000)))(),
    });
    if (plan.action === "none") {
      if (plan.reason === "too_close" || plan.reason === "paused") {
        await bell(admin, "Prepaid Week: Check Autopay", `A prepaid rent week could not be skipped automatically (${plan.reason === "paused" ? "autopay is already paused" : "the renewal is about to bill"}). Check the next renewal in Stripe so the renter is not charged twice.`);
      }
      return { status: "skipped", reason: plan.reason };
    }

    let settled = false;
    if (plan.settleInvoiceId) {
      try {
        // Draft or open: Stripe finalizes it and marks it paid with no charge. The webhook's
        // out-of-band path closes the invoice's row as void (the money is on the link's row).
        await stripe.invoices.pay(plan.settleInvoiceId, { paid_out_of_band: true }, { idempotencyKey: `prepaid-settle:${plan.settleInvoiceId}` });
        settled = true;
      } catch (e) {
        console.error("[prepaid-cycle] out-of-band mark failed", e);
      }
    }
    let moved = false;
    if (plan.trialEnd && plan.shiftWeeks > 0) {
      try {
        const params = prepaidShiftParams(sub, plan.trialEnd, plan.skippedWeeks, input.paymentId ?? "stripe");
        await stripe.subscriptions.update(sub.id, params, { idempotencyKey: `prepaid-shift:${sub.id}:${plan.trialEnd}` });
        moved = true;
      } catch (e) {
        console.error("[prepaid-cycle] subscription move failed", e);
      }
    }
    const ok = (!plan.settleInvoiceId || settled) && (!plan.trialEnd || moved);
    if (moved && plan.nextChargeOn) {
      // Forward only; customer.subscription.updated writes the same values.
      await admin.from("rentals").update({ autopay_active: true, autopay_next_charge_on: plan.nextChargeOn })
        .eq("id", rental.id).or(`autopay_next_charge_on.is.null,autopay_next_charge_on.lt.${plan.nextChargeOn}`).then(() => {}, () => {});
    }
    const weeks = [plan.settleWeek, ...plan.skippedWeeks].filter(Boolean).map((w) => payEarlyDate(w as string)).join(", ");
    await admin.from("audit_log").insert({
      actor_user_id: null, actor_email: null, actor_role: "system", action: "payment.prepaid_week_autopay",
      entity_type: "rental", entity_id: rental.id,
      summary: ok ? `Prepaid week(s) ${weeks}: autopay skips them${plan.nextChargeOn ? `; next charge ${payEarlyDate(plan.nextChargeOn)}` : ""}` : `Prepaid week(s) ${weeks}: autopay NOT moved`,
      metadata: { payment_id: input.paymentId, subscription: sub.id, settled_invoice: plan.settleInvoiceId, settled, moved, skipped_weeks: plan.skippedWeeks, next_charge_on: plan.nextChargeOn },
    }).then(() => {}, () => {});
    if (ok) {
      await bell(admin, "Prepaid Week Skipped", `Rent for the week of ${weeks} was paid by link. Autopay skips it${plan.nextChargeOn ? ` and next charges ${payEarlyDate(plan.nextChargeOn)}` : ""}.`);
    } else {
      await bell(admin, "Prepaid Week: Move Autopay", `Rent for the week of ${weeks} was paid by link, but autopay could not be moved. Move the next charge out or hold that invoice so the renter is not charged twice.`);
    }
    return { status: "applied", plan, moved, settled };
  } catch (e) {
    console.error("[prepaid-cycle] failed", e);
    await bell(admin, "Prepaid Week: Move Autopay", "A rent week was paid by link, but autopay could not be checked. Check the next renewal in Stripe so the renter is not charged twice.");
    return { status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}
