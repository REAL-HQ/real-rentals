// One server-side guard for staff View As, shared by the Driver Portal and the
// Partner Portal. Only Owner or Manager staff (Owner covers the Admin role)
// may read another account's portal, and every start is audit logged with the
// staff user, the account viewed and the time. No session for the viewed
// account is ever created; portal writes keep acting on the caller's own id.
import type { Actor } from "@/lib/roles.server";

export type ViewAsTarget = "driver" | "partner";

/** Owner/Manager or throws "Forbidden". */
export async function requireViewAsStaff(userId: string): Promise<Actor> {
  const { requireManager } = await import("@/lib/roles.server");
  return requireManager(userId);
}

export async function logViewAs(
  actor: Actor,
  target: ViewAsTarget,
  targetId: string,
  event: "started" | "ended" | "access",
  extra: Record<string, unknown> = {},
): Promise<void> {
  const { logAudit } = await import("@/lib/audit");
  const label = target === "driver" ? "driver" : "partner";
  await logAudit(actor, {
    action: `${label}_preview.${event}`,
    summary:
      event === "started" ? `Started View As ${label} (view only)`
      : event === "ended" ? `Ended View As ${label}`
      : `Viewed ${label} portal in View As`,
    entityType: label,
    entityId: targetId,
    metadata: { context: "view_as", staff_user_id: actor.userId, [`${label}_id`]: targetId, at: new Date().toISOString(), ...extra },
  });
}
