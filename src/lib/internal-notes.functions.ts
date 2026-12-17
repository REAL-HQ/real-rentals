/**
 * Staff side of Internal Notes (team-only notes on a Pickup / Return photo or a
 * driver profile document). Photos: Coordinator and above, like the Pickup /
 * Return tab itself. Documents: Manager and above, like the documents list; a
 * restricted or Owner Only document needs an Owner. Never reachable by a
 * renter. See src/lib/internal-notes.ts.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { INTERNAL_NOTE_MAX, parseInternalNote } from "@/lib/internal-notes";

const Input = z
  .object({
    photoId: z.string().uuid().optional(),
    documentId: z.string().uuid().optional(),
    // Text, or null / "" to clear. Length is checked by parseInternalNote.
    note: z.string().max(INTERNAL_NOTE_MAX * 3).nullable(),
  })
  .refine((d) => !!d.photoId !== !!d.documentId, { message: "Give a photo or a document." });

export const setInternalNote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Input.parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager, requireStaff } = await import("@/lib/roles.server");
    const isDoc = !!data.documentId;
    const actor = isDoc ? await requireManager(context.userId) : await requireStaff(context.userId);
    const note = parseInternalNote(data.note);
    if (note === "invalid") throw new Error(`A note can be up to ${INTERNAL_NOTE_MAX} characters.`);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { saveInternalNote, noteAuditEntry } = await import("@/lib/internal-notes.server");
    const res = await saveInternalNote(supabaseAdmin, {
      subject: isDoc ? "document" : "photo",
      id: (data.documentId ?? data.photoId) as string,
      note,
      actor: { userId: actor.userId, label: actor.email ?? "Team" },
      allowRestricted: actor.tier === "owner",
    });
    if (!res.ok) throw new Error(res.error);
    if (res.changed) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, noteAuditEntry(res, actor.email ?? "Team"));
    }
    return { ok: true as const, internal_notes: res.internal_notes };
  });
