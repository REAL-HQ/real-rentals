/**
 * Staff resend of the standard Approval Confirmation.
 * Kept out of applications.functions.ts so existing applicant tests that mock
 * TanStack Start do not load the DNC contact middleware.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffContactMiddleware } from "@/lib/dnc-middleware";

export const resendApprovalEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; email?: string; error?: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resendApprovalConfirmation } = await import("@/lib/approval-resend.server");
    const result = await resendApprovalConfirmation(supabaseAdmin, {
      applicationId: data.id,
      actor,
      source: "staff",
    });
    if (!result.ok) return { ok: false, error: result.error ?? "Approval Confirmation Could Not Be Sent." };
    return { ok: true, email: result.email };
  });
