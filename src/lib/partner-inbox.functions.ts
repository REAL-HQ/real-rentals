import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { partnerScope } from "@/lib/partner-portal.functions";
import {
  PARTNER_MESSAGE_COLUMNS,
  PARTNER_NOTIFICATION_COLUMNS,
  toPartnerMessage,
  toPartnerNotification,
  type PartnerInbox,
} from "@/lib/partner-inbox";

export type { PartnerInbox };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The signed-in owner's own inbox. A read only: it never marks anything read
 * and never writes. In staff View As the owner is named by previewPartnerId,
 * which partnerScope checks (Owner/Manager only) and audit logs.
 */
export const getMyPartnerInbox = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ previewPartnerId: z.string().regex(UUID, "Invalid partner").optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<PartnerInbox> => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "inbox");
    const [msgs, notifs] = await Promise.all([
      admin
        .from("messages")
        .select(PARTNER_MESSAGE_COLUMNS)
        .eq("partner_id", partner.id)
        .in("direction", ["outbound", "inbound"])
        .in("channel", ["email", "sms", "system"])
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("notifications")
        .select(PARTNER_NOTIFICATION_COLUMNS)
        .eq("partner_id", partner.id)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);
    return {
      messages: ((msgs.data ?? []) as Array<Record<string, unknown>>).map(toPartnerMessage).filter((m): m is NonNullable<typeof m> => m !== null),
      notifications: ((notifs.data ?? []) as Array<Record<string, unknown>>).map(toPartnerNotification).filter((n): n is NonNullable<typeof n> => n !== null),
      unavailable: Boolean(msgs.error && notifs.error),
    };
  });
