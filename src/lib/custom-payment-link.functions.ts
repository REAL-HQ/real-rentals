import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { StripeEnv } from "@/lib/stripe.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const listCustomPaymentLinkRows = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string }) => {
    if (!UUID.test(data?.rentalId ?? "")) throw new Error("Invalid rental");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listOpenBalanceRows } = await import("@/lib/custom-payment-link.server");
    const { owedOn } = await import("@/lib/custom-payment-link");
    const rental = await supabaseAdmin.from("rentals").select("id, application_id, status, applications:application_id(full_name)").eq("id", data.rentalId).maybeSingle();
    if (rental.error) throw new Error(rental.error.message);
    if (!rental.data) throw new Error("Rental not found");
    const rows = await listOpenBalanceRows(supabaseAdmin, data.rentalId);
    return {
      rentalId: data.rentalId,
      renter: (rental.data as any).applications?.full_name ?? null,
      rows: rows.map((r) => ({
        id: r.id,
        type: r.type ?? "rent",
        status: r.status ?? null,
        dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
        owed: owedOn(r),
        amount: Number(r.amount ?? 0),
        lateFees: Number(r.late_fees ?? 0),
        invoiceId: r.stripe_invoice_id ?? null,
      })),
    };
  });

export const listCustomPaymentLinkRentals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const rentals = await supabaseAdmin.from("rentals").select("id, application_id, status, applications:application_id(full_name)").eq("status", "active").limit(500);
    if (rentals.error) throw new Error(rentals.error.message);
    return ((rentals.data ?? []) as any[]).map((r) => ({
      id: r.id as string,
      name: (r.applications?.full_name as string | null) ?? "Renter",
    }));
  });

export const createCustomPaymentLinkAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string; paymentRowIds: string[]; amount?: number | null; environment: StripeEnv }) => {
    if (!UUID.test(data?.rentalId ?? "")) throw new Error("Invalid rental");
    if (!Array.isArray(data.paymentRowIds) || !data.paymentRowIds.length) throw new Error("Select at least one open row");
    if (data.environment !== "live" && data.environment !== "sandbox") throw new Error("Invalid environment");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createStripeClient } = await import("@/lib/stripe.server");
    const { createCustomPaymentLink } = await import("@/lib/custom-payment-link.server");
    const stripe = createStripeClient(data.environment);
    const result = await createCustomPaymentLink(supabaseAdmin, stripe, {
      rentalId: data.rentalId,
      paymentRowIds: data.paymentRowIds,
      amount: data.amount ?? null,
    });
    if (!result.ok) throw new Error(result.error);
    try {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "payment.custom_link_created",
        summary: `Created a Payment Link for $${result.amount.toFixed(2)} covering ${result.paymentRowIds.length} open row(s)`,
        entityType: "rental",
        entityId: data.rentalId,
        metadata: { link_id: result.linkId, amount: result.amount, payment_row_ids: result.paymentRowIds, stripe_invoice_ids: result.stripeInvoiceIds },
      });
    } catch { /* audit never blocks the link */ }
    return result;
  });
