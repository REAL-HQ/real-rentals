import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Renter profile: Autopay On and the next charge date for one rental, from the
// shared ledger (autopay-status.ts), so the profile agrees with Bookings,
// Payments and Overview. Manager and above (money). Read-only.
export const getRentalAutopayStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ autopay: boolean; nextCharge: string | null } | null> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { rentalAutopayStatus } = await import("@/lib/autopay-status.server");
    const status = await rentalAutopayStatus(supabaseAdmin, data.rentalId);
    return status ? { autopay: status.autopay, nextCharge: status.nextCharge } : null;
  });
