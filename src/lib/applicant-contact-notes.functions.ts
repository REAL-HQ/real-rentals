import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { APPLICANT_CONTACT_NOTE_MAX, type ApplicantContactNote, type ApplicantContactNoteList } from "@/lib/applicant-contact-notes";

/**
 * Staff contact history for one applicant.
 *
 * requireStaff runs before any read or write. supabaseAdmin bypasses RLS,
 * so the database policies are not the check that protects this path.
 * The policies still refuse anon and renters if a browser session queries
 * the table directly. Coordinators can add a note; that is the same staff
 * gate as Contact Status, not a new role.
 */

async function gate(userId: string) {
  const { requireStaff } = await import("@/lib/roles.server");
  const actor = await requireStaff(userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { logAudit } = await import("@/lib/audit");
  const core = await import("@/lib/applicant-contact-notes.server");
  return { actor, admin: supabaseAdmin as any, audit: logAudit, core };
}

export const listApplicantContactNotes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<ApplicantContactNoteList> => {
    const { admin, core } = await gate(context.userId);
    return core.listApplicantContactNotes(admin, data.applicationId);
  });

export const addApplicantContactNote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        applicationId: z.string().uuid(),
        body: z.string().trim().min(1).max(APPLICANT_CONTACT_NOTE_MAX),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ApplicantContactNote> => {
    const { actor, admin, audit, core } = await gate(context.userId);
    return core.addApplicantContactNote(admin, actor, data.applicationId, data.body, audit);
  });
