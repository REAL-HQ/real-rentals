import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Parts = z.object({
  line1: z.string().max(300).nullable(),
  line2: z.string().max(300).nullable().optional(),
  city: z.string().max(120).nullable(),
  state: z.string().max(60).nullable(),
  zip: z.string().max(20).nullable(),
});

/**
 * Manager+: make an address the driver's primary (addressId) or save new text
 * for the primary address (parts). Throws a readable error when nothing saved.
 */
export const setDriverPrimaryAddress = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ applicationId: z.string().uuid(), addressId: z.string().uuid().optional(), parts: Parts.optional() })
      .refine((v) => !!v.addressId || !!v.parts, "Choose an address")
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { requireTier } = await import("@/lib/roles.server");
    const actor = await requireTier(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { setPrimaryAddressCore } = await import("@/lib/driver-address-primary.server");
    const res = await setPrimaryAddressCore(supabaseAdmin, { applicationId: data.applicationId, addressId: data.addressId ?? null, parts: data.parts ?? null });
    if (res.changed) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "application.primary_address_changed",
        summary: "Primary address changed",
        entityType: "application",
        entityId: data.applicationId,
        metadata: { address_id: res.addressId, city: res.application.city, state: res.application.state },
      }).catch(() => {});
    }
    return res;
  });
