/**
 * Public server function for the pickup payment confirmation page. No login:
 * the Checkout Session id from Stripe's return URL is the only key, and
 * payment-success.server.ts returns only what the page shows.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CHECKOUT_SESSION_ID_RE } from "@/lib/payment-received";
import type { PaymentSuccessView } from "@/lib/payment-success";

export const getPaymentSuccess = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ sessionId: z.string().regex(CHECKOUT_SESSION_ID_RE) }).parse(d),
  )
  .handler(async ({ data }): Promise<PaymentSuccessView> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { lookupPaymentSuccess } = await import("@/lib/payment-success.server");
    return lookupPaymentSuccess(supabaseAdmin, data.sessionId);
  });
