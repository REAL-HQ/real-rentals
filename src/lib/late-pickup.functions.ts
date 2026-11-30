import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Late Pickup Review (Dolmar, Nov 30 2026: "ask me first before sending that text").
// The 5-minute job only flags a late reservation; a Manager or Owner decides here.
// See src/lib/late-pickup.server.ts and docs/late-pickup.md.

const RentalInput = z.object({ rentalId: z.string().uuid() }).strict();

/** Open or closed Late Pickup Review for one reservation (any staff can see it). */
export const getLatePickupReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RentalInput.parse(d))
  .handler(async ({ data, context }) => {
    const { requireStaff } = await import("@/lib/roles.server");
    await requireStaff(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { latePickupReview } = await import("@/lib/late-pickup.server");
    return { review: await latePickupReview(supabaseAdmin, data.rentalId) };
  });

/** Approve Release: Manager or Owner only. Releases the car, keeps the fee, optionally texts the renter. */
export const approveLatePickup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid(), notifyRenter: z.boolean() }).strict().parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { approveLatePickupRelease } = await import("@/lib/late-pickup.server");
    const { logAudit } = await import("@/lib/audit.server");
    const who = actor.email ?? actor.userId;
    const res = await approveLatePickupRelease(
      supabaseAdmin,
      { rentalId: data.rentalId, actor: { userId: actor.userId, email: actor.email ?? null, role: actor.tier }, approvedBy: `${who} (${actor.tier}, Bookings)`, notifyRenter: data.notifyRenter },
      { audit: (e) => logAudit(actor, e) },
    );
    if (res.status === "blocked") throw new Error(res.error);
    return res;
  });

/** Keep Reservation: Manager or Owner only. Closes the review with nothing changed. */
export const keepLatePickup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid(), note: z.string().max(200).optional() }).strict().parse(d))
  .handler(async ({ data, context }) => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { keepLatePickupReservation } = await import("@/lib/late-pickup.server");
    const { logAudit } = await import("@/lib/audit.server");
    const res = await keepLatePickupReservation(
      supabaseAdmin,
      { rentalId: data.rentalId, actor: { userId: actor.userId, email: actor.email ?? null, role: actor.tier }, decidedBy: `${actor.email ?? actor.userId} (${actor.tier}, Bookings)`, note: data.note ?? null },
      { audit: (e) => logAudit(actor, e) },
    );
    if (res.status === "blocked") throw new Error(res.error);
    return res;
  });
