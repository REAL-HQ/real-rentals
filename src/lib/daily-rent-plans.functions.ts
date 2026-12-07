import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Staff-only health check for the daily rent plans read. Never returns plan contents. */
export const checkDailyRentPlans = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; checkedAt: string }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadDailyRentPlansWithStatus } = await import("@/lib/daily-rent-plans.server");
    const { ok } = await loadDailyRentPlansWithStatus(supabaseAdmin);
    return { ok, checkedAt: new Date().toISOString() };
  });
