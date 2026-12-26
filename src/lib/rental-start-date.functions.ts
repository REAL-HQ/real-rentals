import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireManager } from "@/lib/roles.server";
import { logAudit } from "@/lib/audit";
import { fmtDate } from "@/lib/date-format";

/** Staff set Start Date before the agreement is sent. Manager+. Logged. */
export const updateRentalStartDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        applicationId: z.string().uuid(),
        rentalId: z.string().uuid().nullable().optional(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasOpenOrSignedAgreement } = await import("@/lib/agreements.functions");
    if (await hasOpenOrSignedAgreement(supabaseAdmin, data.applicationId)) {
      throw new Error("Start Date can be changed only before the agreement is sent.");
    }
    const { applyRentalStartDate } = await import("@/lib/rental-start-date.server");
    const applied = await applyRentalStartDate(supabaseAdmin, {
      applicationId: data.applicationId,
      startDate: data.startDate,
      rentalId: data.rentalId ?? null,
    });
    if (!applied.ok) throw new Error(applied.error);
    if (applied.changed) {
      await logAudit(actor, {
        action: "rental.start_date_updated",
        summary: `Start Date set to ${fmtDate(applied.startDate)}${applied.previous ? ` (was ${fmtDate(applied.previous)})` : ""}`,
        entityType: applied.rentalId ? "rental" : "application",
        entityId: applied.rentalId ?? data.applicationId,
        metadata: {
          application_id: data.applicationId,
          rental_id: applied.rentalId,
          previous: applied.previous,
          start_date: applied.startDate,
        },
      });
    }
    return { ok: true as const, startDate: applied.startDate, previous: applied.previous, rentalId: applied.rentalId };
  });
