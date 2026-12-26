/**
 * FLEET resends the standard Approval Confirmation email.
 *
 * POST /api/public/fleet/applicant-approval-resend
 *   { "lead_id": "<application uuid>" }
 *
 * Bearer FLEET_API_KEY. Same approved-status and email-on-file guard as staff.
 * Max 3 resends per applicant per hour. Audited as FLEET (automated).
 * See docs/fleet-approval-resend.md.
 */
import { FLEET_ACTOR_LABEL } from "@/lib/fleet-review";
import { fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";
import { resendApprovalConfirmation, type ApprovalResendDeps } from "@/lib/approval-resend.server";

export type FleetApprovalResendDeps = FleetDeps & ApprovalResendDeps;

export async function handleFleetApprovalResend(request: Request, deps: FleetApprovalResendDeps = {}): Promise<Response> {
  const parsed = await fleetRequestBody(request, deps);
  if ("response" in parsed) return parsed.response;
  const leadId = String(parsed.body.lead_id ?? "");
  if (!UUID_RE.test(leadId)) return fleetJson(400, { ok: false, error: "lead_id must be a UUID." });

  const admin = await fleetAdmin(deps);
  const now = (deps.now ?? (() => new Date()))();

  const { activeHandoff } = await import("@/lib/fleet-handoff.server");
  const handoff = await activeHandoff(admin, leadId).catch(() => "unavailable" as const);
  if (handoff === "unavailable") return fleetJson(503, { ok: false, error: "Could not check for a staff handoff; nothing sent." });
  if (handoff) return fleetJson(423, { ok: false, error: "This person is handed off to staff; bots are paused.", reason: "staff_handling" });

  const audit = fleetAudit(deps);
  const result = await resendApprovalConfirmation(
    admin,
    {
      applicationId: leadId,
      actor: null,
      actorLabel: { email: FLEET_ACTOR_LABEL, role: "fleet" },
      source: "fleet",
    },
    {
      send: deps.send,
      now: () => now,
      randomId: deps.randomId,
      audit: async (_actor, entry) => {
        await audit({
          action: entry.action,
          summary: entry.summary,
          entityType: entry.entityType,
          entityId: entry.entityId,
          metadata: entry.metadata,
          actorLabel: entry.actorLabel ?? { email: FLEET_ACTOR_LABEL, role: "fleet" },
        });
      },
    },
  );

  if (!result.ok) {
    const status =
      result.reason === "not_found" ? 404
        : result.reason === "rate_limited" ? 429
          : result.reason === "unreadable" ? 503
            : 409;
    return fleetJson(status, { ok: false, error: result.error, reason: result.reason, ...(result.email ? { email: result.email } : {}) });
  }
  return fleetJson(200, { ok: true, lead_id: leadId, email: result.email, approval_email: result.approvalEmail });
}
