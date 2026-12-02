import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireManager } from "@/lib/roles.server";
import { shouldSendApprovalInvite } from "@/lib/partner-invite";

export const setPartnerStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: z.string().uuid(), status: z.enum(["prospect", "active", "paused", "closed"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin.from("partners").select("id,name,email,status,user_id").eq("id", data.partnerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Partner not found");
    const previous = String(row.status ?? "");
    if (previous !== data.status) {
      const up = await supabaseAdmin.from("partners").update({ status: data.status }).eq("id", data.partnerId);
      if (up.error) throw new Error(up.error.message);
    }
    let invite: { ok: boolean; status: string; error?: string } | null = null;
    if (shouldSendApprovalInvite(previous, data.status)) {
      const { sendPartnerPortalInvite, productionPartnerMailer } = await import("@/lib/partner-invite.server");
      invite = await sendPartnerPortalInvite({
        admin: supabaseAdmin as any,
        partner: { ...row, status: data.status },
        reason: "approval",
        send: productionPartnerMailer(),
      });
    }
    const { logAudit } = await import("@/lib/audit");
    await logAudit(actor, {
      action: "partner.status.set",
      summary: `Set partner status to ${data.status}`,
      entityType: "partner",
      entityId: data.partnerId,
      metadata: { previous, status: data.status, invite: invite?.status ?? null },
    });
    return { ok: true, previous, status: data.status, invite };
  });

export const resendPartnerInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin.from("partners").select("id,name,email,status,user_id").eq("id", data.partnerId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Partner not found");
    const { sendPartnerPortalInvite, productionPartnerMailer } = await import("@/lib/partner-invite.server");
    const invite = await sendPartnerPortalInvite({
      admin: supabaseAdmin as any,
      partner: row,
      reason: "resend",
      send: productionPartnerMailer(),
    });
    const { logAudit } = await import("@/lib/audit");
    await logAudit(actor, {
      action: "partner.invite.resent",
      summary: "Resent the partner portal setup invite",
      entityType: "partner",
      entityId: data.partnerId,
      metadata: { invite: invite.status },
    });
    if (!invite.ok) throw new Error(invite.error ?? "The invite email could not be sent.");
    return { ok: true, invite };
  });
