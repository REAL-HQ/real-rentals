// Admin Documents full-screen viewer (Dolmar t1081u). Manager+ only, same as
// Download. Read-only: these return a PDF to look at and write nothing.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { DocumentView } from "@/lib/document-view.server";

export type { DocumentView };

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

export const viewSentDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<DocumentView> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { sentDocumentView } = await import("@/lib/document-view.server");
    return sentDocumentView(await admin(), data.agreementId, actor.tier);
  });

export const viewTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ templateId: z.string().regex(/^[a-z0-9_]{3,40}$/) }).parse(d))
  .handler(async ({ data, context }): Promise<DocumentView> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { templateView } = await import("@/lib/document-view.server");
    return templateView(await admin(), data.templateId);
  });
