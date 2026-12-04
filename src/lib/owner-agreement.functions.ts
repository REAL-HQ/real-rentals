import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OwnerAgreementFormSchema } from "@/lib/owner-agreement";
import { SigningAdoptionSchema } from "@/lib/signature-adoption";
import { publicAppOrigin } from "@/lib/public-app-url";
import type { OwnerAgreementRow, OwnerSigningView } from "@/lib/owner-agreement.server";

export type { OwnerAgreementRow, OwnerSigningView };

const UUID = z.string().uuid();

/** Staff: the rendered body and its fingerprint, for review before Send. */
export const previewOwnerAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => OwnerAgreementFormSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { ownerPreviewPdf } = await import("@/lib/owner-agreement.server");
    const { bytes, fingerprint } = await ownerPreviewPdf(data);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { fingerprint, pdfBase64: btoa(bin) };
  });

/** Staff Send: creates the agreement and its link. Emails nothing. */
export const sendOwnerAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ form: OwnerAgreementFormSchema, fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { issueOwnerAgreement } = await import("@/lib/owner-agreement.server");
    return issueOwnerAgreement(supabaseAdmin, { form: data.form, fingerprint: data.fingerprint, actor, createdBy: context.userId, siteUrl: publicAppOrigin() });
  });

/** Staff: the current signing link (Copy Link). */
export const getOwnerAgreementLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ownerSigningLink } = await import("@/lib/owner-agreement.server");
    const l = await ownerSigningLink(supabaseAdmin, data.agreementId, publicAppOrigin());
    return { url: l.url };
  });

/** Staff click only: emails the signing link to the owner on the agreement. */
export const emailOwnerAgreementLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ownerSigningLink, ownerLinkEmail } = await import("@/lib/owner-agreement.server");
    const l = await ownerSigningLink(supabaseAdmin, data.agreementId, publicAppOrigin());
    if (!l.email) throw new Error("This agreement has no email");
    const { sendEmail } = await import("@/lib/email.server");
    const copy = ownerLinkEmail({ name: l.name, url: l.url });
    const r: any = await sendEmail({ to: l.email, subject: copy.subject, html: copy.html, replyTo: "team@drivereal.com" });
    const ok = Boolean(r?.ok);
    await supabaseAdmin.from("agreements").update({ email_status: ok ? "sent" : "failed", email_error: ok ? null : String(r?.error ?? "Email send failed").slice(0, 300), email_attempted_at: new Date().toISOString() }).eq("id", data.agreementId);
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, { action: ok ? "document.sent" : "document.delivery_failed", summary: ok ? "Owner agreement link emailed by staff" : "Owner agreement link email failed", entityType: "esign_document", entityId: data.agreementId });
    if (!ok) throw new Error(String(r?.error ?? "The email could not be sent"));
    return { ok: true };
  });

export const listOwnerAgreementsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ partnerId: UUID.optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<OwnerAgreementRow[]> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listOwnerAgreements } = await import("@/lib/owner-agreement.server");
    return listOwnerAgreements(supabaseAdmin, data.partnerId ?? null);
  });

export const voidOwnerAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ag } = await supabaseAdmin.from("agreements").select("source").eq("id", data.agreementId).maybeSingle();
    if (!ag || (ag as any).source !== "owner") throw new Error("Owner agreement not found");
    const { voidDocument } = await import("@/lib/esign.server");
    const res = await voidDocument(supabaseAdmin, data.agreementId, actor);
    if (res === "signed" || res === "signing") throw new Error("This agreement has already been signed and cannot be voided");
    return { ok: true };
  });

export const retryOwnerAgreementArchive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { retryArchive } = await import("@/lib/esign.server");
    if (!(await retryArchive(supabaseAdmin, data.agreementId, actor))) throw new Error("Saving the PDF failed again. The error is recorded on the agreement.");
    return { ok: true };
  });

export const getOwnerAgreementPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID }).parse(d))
  .handler(async ({ data, context }) => {
    const { getActor } = await import("@/lib/roles.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ownerAgreementPdf } = await import("@/lib/owner-agreement.server");
    if (await getActor(context.userId)) return ownerAgreementPdf(supabaseAdmin, data.agreementId, null);
    const { loadPartnerByUser } = await import("@/lib/partner-portal.server");
    const partner = await loadPartnerByUser(supabaseAdmin, context.userId);
    if (!partner) throw new Error("Agreement not found");
    return ownerAgreementPdf(supabaseAdmin, data.agreementId, partner.id);
  });

/** Public signing page read. Same null for every link it cannot open. */
export const getOwnerAgreementByToken = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).parse(d))
  .handler(async ({ data }): Promise<OwnerSigningView> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ownerAgreementByToken } = await import("@/lib/owner-agreement.server");
    try {
      return await ownerAgreementByToken(supabaseAdmin, data.token);
    } catch {
      return null;
    }
  });

export const signOwnerAgreement = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().regex(/^[0-9a-f]{64}$/), signerName: z.string().trim().min(2).max(160), agree: z.literal(true), adoption: SigningAdoptionSchema }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { requestMeta } = await import("@/lib/esign.server");
    const { signOwnerByToken } = await import("@/lib/owner-agreement.server");
    const meta = requestMeta(getRequest());
    return signOwnerByToken(supabaseAdmin, { token: data.token, signerName: data.signerName, adoption: data.adoption, ...meta });
  });

/** Owner portal: this owner's agreements (unsigned ones carry their body for signing). */
export const getMyOwnerAgreements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadPartnerByUser } = await import("@/lib/partner-portal.server");
    const partner = await loadPartnerByUser(supabaseAdmin, context.userId);
    if (!partner) return [];
    const { data } = await supabaseAdmin.from("agreements")
      .select("id,title,status,body,sent_at,signed_at,archive_status,company_signer_name,token_expires_at,metadata")
      .eq("source", "owner").contains("metadata", { owner_agreement: { partner_id: partner.id } })
      .in("status", ["sent", "viewed", "signed"]).order("created_at", { ascending: false }).limit(20);
    return (data ?? []).map((r: any) => ({
      id: r.id as string,
      title: r.title as string,
      status: r.status as string,
      sentAt: r.sent_at as string | null,
      signedAt: r.signed_at as string | null,
      archived: r.archive_status === "archived",
      companySigner: r.company_signer_name as string,
      agreementNumber: (r.metadata as any)?.owner_agreement?.agreement_number ?? null,
      signerName: (r.metadata as any)?.owner_agreement?.owner?.name ?? null,
      expired: Boolean(r.token_expires_at && new Date(r.token_expires_at).getTime() < Date.now()),
      body: r.status === "signed" ? null : (r.body as string),
    }));
  });

export const signMyOwnerAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: UUID, signerName: z.string().trim().min(2).max(160), agree: z.literal(true), adoption: SigningAdoptionSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadPartnerByUser } = await import("@/lib/partner-portal.server");
    const partner = await loadPartnerByUser(supabaseAdmin, context.userId);
    if (!partner) throw new Error("Agreement not found");
    const { requestMeta } = await import("@/lib/esign.server");
    const { signOwnerInPortal } = await import("@/lib/owner-agreement.server");
    return signOwnerInPortal(supabaseAdmin, { partnerId: partner.id, agreementId: data.agreementId, signerName: data.signerName, adoption: data.adoption, ...requestMeta(getRequest()) });
  });
