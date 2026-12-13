import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { CardPending } from "@/lib/insurance-card-pending";

const UUID = z.string().uuid();

/** Staff read: the Card Pending flag in force for a renter, and whether an issued card is on file. */
export const getInsuranceCardPending = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: UUID }).parse(d))
  .handler(async ({ context, data }): Promise<{ pending: CardPending | null; hasCard: boolean }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadCardPending } = await import("@/lib/insurance-card-pending.server");
    return loadCardPending(supabaseAdmin, data.applicationId);
  });

/** Staff: mark Updated Card Pending (needs a card already on file). Audit row only. */
export const markInsuranceCardPending = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: UUID, note: z.string().trim().max(120).optional() }).parse(d))
  .handler(async ({ context, data }): Promise<{ pending: CardPending }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { markCardPending } = await import("@/lib/insurance-card-pending.server");
    return { pending: await markCardPending(supabaseAdmin, actor, data) };
  });

/** Staff: clear it by hand. A newer card also clears it on its own. */
export const clearInsuranceCardPending = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: UUID }).parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { clearCardPending } = await import("@/lib/insurance-card-pending.server");
    await clearCardPending(supabaseAdmin, actor, data);
    return { ok: true };
  });
