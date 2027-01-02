/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here, as in payment-status.functions.ts */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { QUICK_PAYMENT_METHODS, QUICK_PAYMENT_METHOD_LABEL, QUICK_PAYMENT_TYPES, quickPaymentReason } from "@/lib/quick-payment";

// Quick Payment: record money received outside Stripe against one open charge.
// Same rules as Payments -> Mark Paid (requiredTier, expected status, audit_log,
// undo when the audit row can't be written), through markPaymentPaid. Never
// charges a card. Never texts or emails anyone.
export const recordQuickPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        paymentId: z.string().uuid(),
        type: z.enum(QUICK_PAYMENT_TYPES),
        method: z.enum(QUICK_PAYMENT_METHODS),
        amount: z.number().positive().max(10_000_000),
        paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        expectedStatus: z.string().min(1).max(40),
        expectedBalance: z.number().nonnegative(),
        reference: z.string().trim().max(120).nullable().optional(),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: true; status: string; amount: number } | { error: string }> => {
    const { requireTier } = await import("@/lib/roles.server");
    const { requiredTier } = await import("@/lib/payment-status-rules");
    const need = requiredTier("mark_paid", data.expectedStatus);
    if (!need) return { error: `A ${data.expectedStatus} charge can't be recorded this way.` };
    let actor;
    try {
      actor = await requireTier(context.userId, need);
    } catch {
      return { error: need === "owner" ? "Only the Admin can do this." : "Only a Manager or the Admin can do this." };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { markPaymentPaid } = await import("@/lib/payment-mark-paid.server");
    const res = await markPaymentPaid(
      supabaseAdmin as any,
      {
        paymentId: data.paymentId,
        method: QUICK_PAYMENT_METHOD_LABEL[data.method],
        reason: quickPaymentReason(data.method, data.reference),
        amount: data.amount,
        reference: data.reference ?? null,
        expectedStatus: data.expectedStatus,
        expectedBalance: data.expectedBalance,
        paidOn: data.paidOn,
        source: "quick_payment",
      },
      { userId: actor.userId, email: actor.email ?? null, role: actor.role },
    );
    if (!res.ok) return { error: res.error };
    if (res.already) return { error: "This charge was already paid, so nothing was recorded." };
    return { ok: true, status: res.status, amount: res.amount };
  });
