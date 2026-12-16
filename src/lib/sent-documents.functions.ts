// Admin Documents server functions (Dolmar t957u). Manager+ for anything that
// creates, emails, voids or downloads; Staff+ to read the list and search.
// Every email is a staff click; nothing here texts.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffContactMiddleware } from "@/lib/dnc-middleware";
import { DocumentRecipientSchema } from "@/lib/document-templates";
import { StandaloneFieldSchema } from "@/lib/standalone-doc";
import { SigningAdoptionSchema } from "@/lib/signature-adoption";
import { SEND_DOCUMENT_FOR_SIGNATURE_ENABLED } from "@/lib/send-document-flag";
import { publicAppOrigin } from "@/lib/public-app-url";
import type { RecordOption, SentDocumentRow } from "@/lib/sent-documents.server";

export type { RecordOption, SentDocumentRow };

const Id = z.object({ agreementId: z.string().uuid() });

async function sendRequestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    const { requestMeta } = await import("@/lib/esign.server");
    return requestMeta(getRequest());
  } catch {
    return { ip: null, userAgent: null };
  }
}

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

export const searchDocumentRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ kind: z.enum(["driver", "owner", "rental"]), q: z.string().max(80).default(""), activeOnly: z.boolean().optional() }).parse(d))
  .handler(async ({ data, context }): Promise<RecordOption[]> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { searchRecords } = await import("@/lib/sent-documents.server");
    return searchRecords(await admin(), data.kind, data.q, { activeOnly: data.activeOnly });
  });

export const listSentDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(500).optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<SentDocumentRow[]> => {
    const { requireStaff } = await import("@/lib/roles.server");
    const actor = await requireStaff(context.userId);
    const { listSent } = await import("@/lib/sent-documents.server");
    return listSent(await admin(), data.limit ?? 200, actor.tier);
  });

/** Uploaded PDF to anyone. Send creates the link; it is emailed only when staff tick Email Link. */
export const sendDocumentToRecipient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) =>
    z.object({
      title: z.string().trim().min(1).max(160),
      pdfBase64: z.string().min(20).max(28_000_000),
      fields: z.array(StandaloneFieldSchema).max(30),
      recipient: DocumentRecipientSchema,
      signedCopyTo: z.string().trim().max(254).optional(),
      emailNow: z.boolean(),
      // Owner Only (Owner tier only, checked in createStandaloneForRecipient).
      ownerOnly: z.boolean().optional(),
      companySigner: z.enum(["default", "owner"]).optional(),
      companySignature: z.object({ signerName: z.string().trim().min(1).max(120), title: z.string().trim().max(80).optional(), adoption: SigningAdoptionSchema }).optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    if (!SEND_DOCUMENT_FOR_SIGNATURE_ENABLED) throw new Error("Send Document For Signature is turned off.");
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const a = await admin();
    const { resolveLink } = await import("@/lib/sent-documents.server");
    const resolved = await resolveLink(a, data.recipient.link);
    const { createStandaloneForRecipient } = await import("@/lib/standalone-doc.server");
    return createStandaloneForRecipient(a, {
      title: data.title,
      pdfBase64: data.pdfBase64,
      fields: data.fields,
      recipient: { name: data.recipient.name, email: data.recipient.email, phone: data.recipient.phone },
      applicationId: resolved.applicationId,
      link: resolved.link,
      signedCopyTo: data.signedCopyTo || null,
      emailNow: data.emailNow,
      actor,
      ownerOnly: data.ownerOnly === true,
      companySigner: data.companySigner ?? "default",
      companySignature: data.companySignature ?? null,
      request: await sendRequestMeta(),
    });
  });

export const getDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { documentLink } = await import("@/lib/sent-documents.server");
    return documentLink(await admin(), data.agreementId, publicAppOrigin());
  });

export const emailSentDocumentLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { emailDocumentLink } = await import("@/lib/sent-documents.server");
    return emailDocumentLink(await admin(), data.agreementId, actor, publicAppOrigin());
  });

export const resendSentDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { resendDocument } = await import("@/lib/sent-documents.server");
    return resendDocument(await admin(), data.agreementId, actor, publicAppOrigin());
  });

export const voidSentDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { voidSentDocument } = await import("@/lib/sent-documents.server");
    return voidSentDocument(await admin(), data.agreementId, actor);
  });

export const getSentDocumentPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { signedDocumentPdf } = await import("@/lib/sent-documents.server");
    return signedDocumentPdf(await admin(), data.agreementId);
  });

export const retrySentDocumentPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Id.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    await (await import("@/lib/sent-documents.server")).assertDocumentAccess(await admin(), data.agreementId, actor.tier);
    const { retryArchive } = await import("@/lib/esign.server");
    if (!(await retryArchive(await admin(), data.agreementId, actor))) throw new Error("Saving the PDF failed again. The error is recorded on the document.");
    return { ok: true };
  });
