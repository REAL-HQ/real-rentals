// Mark an open rent/fee row paid for money received outside Stripe.
// Shared by Admin changePaymentStatus and the Fleet mark-paid endpoint.
import { requiredTier, targetStatus } from "@/lib/payment-status-rules";
import { etToday } from "@/lib/money-rules";
import { paidOnProblem } from "@/lib/quick-payment";

type Admin = any;

export type MarkPaidInput = {
  paymentId: string;
  method: string;
  reason: string;
  amount?: number | null;
  reference?: string | null;
  expectedStatus?: string | null;
  /** Eastern date the money was received (YYYY-MM-DD). Defaults to today. Quick Payment may back-date up to 90 days. */
  paidOn?: string | null;
  /** The open balance the screen showed. When given and the row changed since, nothing is saved (no double record). */
  expectedBalance?: number | null;
  /** Where the record came from, kept in the audit row ("quick_payment", "fleet", ...). */
  source?: string | null;
};

export type MarkPaidActor = { userId: string | null; email: string | null; role: string };

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function markPaymentPaid(
  admin: Admin,
  input: MarkPaidInput,
  actor: MarkPaidActor,
): Promise<{ ok: true; status: string; payment_id: string; amount: number; already?: boolean } | { ok: false; error: string }> {
  const method = String(input.method ?? "").trim();
  const reason = String(input.reason ?? "").trim();
  if (!method) return { ok: false, error: "Say how the money was received." };
  if (reason.length < 3) return { ok: false, error: "A reason of at least 3 characters is required." };

  const { data: row } = await admin
    .from("payments")
    .select("id, status, amount, balance_due, paid_date, payment_method, notes, driver_id, rental_id, type")
    .eq("id", input.paymentId)
    .maybeSingle();
  if (!row) return { ok: false, error: "Payment not found." };

  const status = String(row.status ?? "");
  if (status === "paid") {
    return { ok: true, status: "paid", payment_id: row.id, amount: Number(row.amount ?? 0), already: true };
  }
  if (input.expectedStatus && status !== input.expectedStatus) {
    return { ok: false, error: "This charge changed since the list loaded, so nothing was changed. Reload Payments and check it." };
  }
  if (!requiredTier("mark_paid", status)) return { ok: false, error: `A ${status} charge can't be changed this way.` };
  const to = targetStatus("mark_paid", status);
  if (!to) return { ok: false, error: "This charge can't be marked paid." };

  const paidOnError = paidOnProblem(input.paidOn ?? null, etToday());
  if (paidOnError) return { ok: false, error: paidOnError };

  const owed = row.balance_due == null || row.balance_due === "" ? Number(row.amount ?? 0) : Number(row.balance_due);
  if (input.expectedBalance != null && Math.abs(Number(input.expectedBalance) - owed) > 0.009) {
    return { ok: false, error: "This charge changed since the list loaded, so nothing was changed. Reload Payments and check it." };
  }
  const amount = input.amount == null || input.amount === ("" as any) ? owed : Number(input.amount);
  if (!(amount > 0) || !Number.isFinite(amount)) return { ok: false, error: "Amount must be greater than zero." };
  if (amount - owed > 0.009) return { ok: false, error: "Amount cannot be more than the open balance." };

  const today = input.paidOn || etToday();
  const ref = String(input.reference ?? "").trim();
  const noteBits = [`Marked paid (${method}): ${reason}`, ref ? `Reference: ${ref}` : null, amount + 0.009 < owed ? `Partial: ${r2(amount).toFixed(2)} of ${r2(owed).toFixed(2)}` : null, input.paidOn && input.paidOn !== etToday() ? `Received: ${input.paidOn}` : null];
  const fullyPaid = amount + 0.009 >= owed;
  const patch: Record<string, unknown> = fullyPaid
    ? { status: to, paid_date: today, balance_due: 0, payment_method: method, notes: [row.notes, ...noteBits.filter(Boolean)].filter(Boolean).join("\n") }
    : { balance_due: r2(owed - amount), payment_method: method, notes: [row.notes, ...noteBits.filter(Boolean)].filter(Boolean).join("\n") };

  const { data: changed, error: upErr } = await admin.from("payments").update(patch).eq("id", row.id).eq("status", row.status).select("id");
  if (upErr) return { ok: false, error: "Could not save the change. Nothing was changed." };
  if (!changed?.length) return { ok: false, error: "This charge changed since the list loaded, so nothing was changed. Reload Payments and check it." };

  const { error: auditErr } = await admin.from("audit_log").insert({
    actor_user_id: actor.userId,
    actor_email: actor.email ?? null,
    actor_role: actor.role,
    action: "payment.mark_paid",
    summary: `Marked paid (${method}): $${r2(amount).toFixed(2)}`,
    metadata: {
      from: row.status,
      to: fullyPaid ? to : row.status,
      reason,
      method,
      reference: ref || null,
      amount,
      balance_due_before: row.balance_due,
      paid_date_before: row.paid_date,
      driver_id: row.driver_id,
      rental_id: row.rental_id,
      partial: !fullyPaid,
      paid_on: fullyPaid ? today : null,
      received_on: today,
      source: input.source ?? null,
    },
    entity_type: "payment",
    entity_id: row.id,
  });
  if (auditErr) {
    await admin
      .from("payments")
      .update({ status: row.status, notes: row.notes, paid_date: row.paid_date, balance_due: row.balance_due, payment_method: row.payment_method })
      .eq("id", row.id);
    return { ok: false, error: "Could not record the change in the audit log, so it was undone." };
  }
  return { ok: true, status: fullyPaid ? to : String(row.status), payment_id: row.id, amount: r2(amount) };
}
