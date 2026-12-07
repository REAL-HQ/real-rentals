import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RenterTags } from "@/lib/renter-history";

/**
 * Staff read: returning ("2nd Rental") and swapped renter tags, keyed by
 * application id, for the Drivers list and the driver profile. Only renters
 * who carry a tag are returned. Dollar amounts are attached for Manager and
 * Owner only; a Coordinator gets cars and dates.
 */
export const listRenterTags = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ tags: Record<string, RenterTags> }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadRenterHistory } = await import("@/lib/renter-history.server");
    const { etToday } = await import("@/lib/money-rules");
    const history = await loadRenterHistory(supabaseAdmin, { today: etToday(), money: actor.tier !== "coordinator" });
    return { tags: history.byApplication };
  });
