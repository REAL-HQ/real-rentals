import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { InsuranceDecision } from "@/lib/insurance-decision";

const UUID = z.string().uuid();

/** Staff read: the Insurance Declined decision in force for a renter, if any. */
export const getInsuranceDecision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: UUID }).parse(d))
  .handler(async ({ context, data }): Promise<{ decision: InsuranceDecision | null }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadInsuranceDecision } = await import("@/lib/insurance-decision.server");
    return { decision: await loadInsuranceDecision(supabaseAdmin, data.applicationId) };
  });

/** Manager+: record Insurance Declined (renter or company decision) with a reason. Audit row only. */
export const setInsuranceDeclined = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      applicationId: UUID,
      rentalId: UUID.nullable().optional(),
      decidedBy: z.enum(["renter", "company"]),
      reason: z.string().trim().min(3).max(300),
    }).parse(d),
  )
  .handler(async ({ context, data }): Promise<{ decision: InsuranceDecision }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { recordInsuranceDeclined } = await import("@/lib/insurance-decision.server");
    return { decision: await recordInsuranceDeclined(supabaseAdmin, actor, data) };
  });

/** Manager+: remove a decision recorded by mistake. The earlier audit row is kept. */
export const clearInsuranceDecision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: UUID, reason: z.string().trim().min(3).max(300) }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { clearInsuranceDeclined } = await import("@/lib/insurance-decision.server");
    await clearInsuranceDeclined(supabaseAdmin, actor, data);
    return { ok: true };
  });
