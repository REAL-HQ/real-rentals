import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireManager } from "@/lib/roles.server";
import { logAudit } from "@/lib/audit";
import {
  DEFAULT_WAITLIST_TEXT_TEMPLATES,
  MAX_WAITLIST_TEXT,
  WAITLIST_TEXT_LABELS,
  WAITLIST_TEXT_TEMPLATES_KEY,
  waitlistTextProblem,
  type WaitlistTextKind,
  type WaitlistTextTemplates,
} from "@/lib/waitlist-texts";

export const getWaitlistTextTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ templates: WaitlistTextTemplates; defaults: WaitlistTextTemplates }> => {
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadWaitlistTextTemplates } = await import("@/lib/waitlist-texts.server");
    return { templates: await loadWaitlistTextTemplates(supabaseAdmin as any), defaults: DEFAULT_WAITLIST_TEXT_TEMPLATES };
  });

export const saveWaitlistTextTemplates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ carTaken: z.string().max(MAX_WAITLIST_TEXT * 2), carAvailable: z.string().max(MAX_WAITLIST_TEXT * 2) }).strict().parse(d),
  )
  .handler(async ({ data, context }) => {
    const { requireOwner } = await import("@/lib/roles.server");
    const actor = await requireOwner(context.userId);
    const value: WaitlistTextTemplates = { carTaken: data.carTaken.trim(), carAvailable: data.carAvailable.trim() };
    for (const k of ["carTaken", "carAvailable"] as WaitlistTextKind[]) {
      const problem = waitlistTextProblem(value[k]);
      if (problem) throw new Error(`${WAITLIST_TEXT_LABELS[k]}: ${problem}`);
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const at = new Date().toISOString();
    const { error } = await (supabaseAdmin as any).from("app_settings").upsert({ key: WAITLIST_TEXT_TEMPLATES_KEY, value, updated_at: at });
    if (error) throw new Error("Could not save. Nothing was changed.");
    await logAudit(actor, {
      action: "waitlist_text_templates.saved",
      summary: "Saved waitlist text templates",
      entityType: "app_settings",
      entityId: WAITLIST_TEXT_TEMPLATES_KEY,
      metadata: {},
    });
    return { ok: true };
  });
