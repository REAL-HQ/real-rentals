/**
 * Returning renters: server functions (rules in returning-renter.server.ts).
 * Staff reads are Coordinator+; New Rental and the Renewal link are Manager+.
 * The renter side authorizes on the same resume token as every renter link.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const token = z.string().min(20).max(200);

export const getNewRentalState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadNewRentalState } = await import("@/lib/returning-renter.server");
    return loadNewRentalState(supabaseAdmin as any, data.applicationId);
  });

export const startNewRental = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ applicationId: z.string().uuid(), overrideReason: z.string().max(500).nullable().optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { startNewRentalCore } = await import("@/lib/returning-renter.server");
    return startNewRentalCore({
      admin: supabaseAdmin as any,
      actor: actor as any,
      applicationId: data.applicationId,
      overrideReason: data.overrideReason ?? null,
    });
  });

/** Mint a Renewal link for staff to copy. Nothing is sent. */
export const copyRenewalLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { issueRenewalLink } = await import("@/lib/returning-renter.server");
    const out = await issueRenewalLink(supabaseAdmin as any, data.applicationId);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "application.renewal_link_copied",
      summary: "Copied a Renewal link (not sent)",
      entityType: "application",
      entityId: data.applicationId,
      metadata: {},
    });
    return out;
  });

export const getRenewal = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    const { renewalView } = await import("@/lib/returning-renter.server");
    return renewalView(supabaseAdmin as any, id);
  });

export const requestRenewalUpload = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ token, ext: z.enum(["jpg", "jpeg", "png", "webp", "heic", "heif", "pdf"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    const { renewalUploadGrant } = await import("@/lib/returning-renter.server");
    return renewalUploadGrant(supabaseAdmin as any, id, data.ext);
  });

export const submitRenewal = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        token,
        address: z.string().trim().max(200),
        city: z.string().trim().max(100),
        state: z.string().trim().max(2),
        zip: z.string().trim().max(10),
        licensePath: z.string().min(40).max(200).nullable(),
        // Affirmative, unchecked by default. The server stores its own text.
        insuranceConsent: z.boolean(),
        smsConsent: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    const { submitRenewalCore } = await import("@/lib/returning-renter.server");
    const { token: _t, ...input } = data;
    return submitRenewalCore(supabaseAdmin as any, id, input);
  });
