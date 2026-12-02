// Admin Documents templates server functions (Dolmar t959u). Manager+ to
// preview and send; Staff+ to read a record's prefill. Send creates the link;
// it is emailed only when staff tick Email Link. Nothing here texts.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffContactMiddleware } from "@/lib/dnc-middleware";
import { DocumentRecipientSchema } from "@/lib/document-templates";
import { SEND_DOCUMENT_FOR_SIGNATURE_ENABLED } from "@/lib/send-document-flag";
import { TEMPLATE_DOC_IDS } from "@/lib/template-docs";
import type { TemplatePrefill } from "@/lib/template-docs";

const Values = z.record(z.string(), z.string().max(4000)).refine((v) => Object.keys(v).length <= 40, "Too many fields");
const TemplateId = z.enum(TEMPLATE_DOC_IDS);

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

export const templateDocPrefill = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ kind: z.enum(["driver", "owner", "rental"]), id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<TemplatePrefill> => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { templatePrefill } = await import("@/lib/template-docs.server");
    return templatePrefill(await admin(), data);
  });

export const previewTemplateDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ templateId: TemplateId, values: Values, recipientName: z.string().trim().max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { templatePreview } = await import("@/lib/template-docs.server");
    return templatePreview(await admin(), { id: data.templateId, values: data.values, recipientName: data.recipientName });
  });

export const sendTemplateDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) =>
    z.object({
      templateId: TemplateId,
      values: Values,
      fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
      recipient: DocumentRecipientSchema,
      signedCopyTo: z.string().trim().max(254).optional(),
      emailNow: z.boolean(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    if (!SEND_DOCUMENT_FOR_SIGNATURE_ENABLED) throw new Error("Send Document For Signature is turned off.");
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { sendTemplateDocument } = await import("@/lib/template-docs.server");
    return sendTemplateDocument(await admin(), {
      id: data.templateId,
      values: data.values,
      fingerprint: data.fingerprint,
      recipient: { name: data.recipient.name, email: data.recipient.email, phone: data.recipient.phone, link: { kind: data.recipient.link.kind, id: data.recipient.link.id ?? null } },
      signedCopyTo: data.signedCopyTo || null,
      emailNow: data.emailNow,
      actor,
    });
  });
