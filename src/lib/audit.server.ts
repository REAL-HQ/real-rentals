// Append-only record of who did what.
//
// The moment a second person has back-office access, "who approved this
// applicant?" and "who changed that rate?" stop being answerable from the data
// itself — the row just shows its current state. This writes the answer down.
//
// Writes go through the service role because audit_log has neither an INSERT
// policy nor an INSERT grant for `authenticated`: no browser session can forge
// or erase an entry, whatever role it holds.
//
// Logging must never break the thing being logged. Every call here swallows
// its own errors: a failed audit write is worth a console line, not a failed
// rental activation.

import { createServerOnlyFn } from "@tanstack/react-start";
import type { Actor } from "@/lib/roles.server";

// Server-only: stripped from browser bundles so the request-helper import
// never enters the client graph (it would fail the browser build).
const currentRequest = createServerOnlyFn(async () => {
  const { getRequest } = await import("@tanstack/react-start/server");
  return getRequest();
});

export async function requestNetworkMetadata(): Promise<{ ip: string | null; user_agent: string | null }> {
  try {
    const req = await currentRequest();
    return {
      ip:
        req?.headers?.get("cf-connecting-ip") ??
        req?.headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        null,
      user_agent: req?.headers?.get("user-agent") ?? null,
    };
  } catch {
    return { ip: null, user_agent: null };
  }
}

export type AuditEntry = {
  /** Past-tense, dotted: 'application.approved', 'role.granted'. */
  action: string;
  /** One line a human can read without opening the metadata. */
  summary: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  /**
   * For a service (not a signed-in user) such as FLEET: stored as actor_email
   * and actor_role when no Actor is passed. actor_user_id stays null, because
   * it is a foreign key to auth.users.
   */
  actorLabel?: { email: string; role: string };
};

/**
 * Record an action. Pass the Actor returned by requireTier so the entry
 * carries who did it without a second lookup.
 */
export async function logAudit(actor: Actor | null, entry: AuditEntry): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { ip, user_agent: userAgent } = await requestNetworkMetadata();

    await supabaseAdmin.from("audit_log").insert({
      actor_user_id: actor?.userId ?? null,
      actor_email: actor?.email ?? entry.actorLabel?.email ?? null,
      actor_role: actor?.role ?? entry.actorLabel?.role ?? null,
      action: entry.action,
      entity_type: entry.entityType ?? null,
      entity_id: entry.entityId ?? null,
      summary: entry.summary,
      metadata: (entry.metadata ?? {}) as any,
      ip,
      user_agent: userAgent,
    });
  } catch (err) {
    console.error("[audit] failed to record", entry.action, err);
  }
}

// diffFields lives in ./audit so a client-reachable module can use it without
// dragging this file — and its server-only imports — into the client graph.
export { diffFields } from "@/lib/audit";
