/**
 * Resend the standard Approval Confirmation to the email currently on file.
 * Reuses sendApprovalConfirmationEmail. A unique resend key is used so the
 * original one-time idempotency key does not swallow the new send. The
 * original approval email has no link or token.
 */
import {
  APPROVAL_RESEND_ACTION,
  APPROVAL_RESEND_WINDOW_MS,
  approvalResendGuard,
  approvalResendRateLimited,
  approvalResendSummary,
} from "@/lib/approval-resend";
import type { Actor } from "@/lib/roles.server";
import type { ApprovalEmailStatus } from "@/lib/approval-email";

type Admin = any;

export type ApprovalResendResult = {
  ok: boolean;
  email?: string;
  approvalEmail?: ApprovalEmailStatus;
  error?: string;
  reason?: string;
};

export type ApprovalResendDeps = {
  send?: (args: {
    to: string;
    firstName: string | null;
    applicationId: string;
    resendKey?: string;
  }) => Promise<{ ok: boolean; blocked?: string; error?: string }>;
  audit?: (
    actor: Actor | null,
    entry: {
      action: string;
      summary: string;
      entityType?: string | null;
      entityId?: string | null;
      metadata?: Record<string, unknown>;
      actorLabel?: { email: string; role: string };
    },
  ) => Promise<void>;
  now?: () => Date;
  randomId?: () => string;
};

function statusFromSend(result: { ok: boolean; blocked?: string }): ApprovalEmailStatus {
  if (result.ok) return "sent";
  if (result.blocked === "blacklisted" || result.blocked === "dnc" || result.blocked === "test") return "not_sent";
  if (result.blocked === "bounced") return "bad_email";
  if (result.blocked === "off" || result.blocked === "held") return result.blocked;
  return "failed";
}

export async function resendApprovalConfirmation(
  admin: Admin,
  args: {
    applicationId: string;
    actor: Actor | null;
    actorLabel?: { email: string; role: string };
    source: "staff" | "fleet";
  },
  deps: ApprovalResendDeps = {},
): Promise<ApprovalResendResult> {
  const now = (deps.now ?? (() => new Date()))();
  const { data: app, error: readErr } = await admin
    .from("applications")
    .select("id,status,email,full_name,deleted_at")
    .eq("id", args.applicationId)
    .maybeSingle();
  if (readErr) return { ok: false, error: "Could not read the applicant.", reason: "unreadable" };

  const guard = approvalResendGuard(app);
  if (!guard.ok) return { ok: false, error: guard.error, reason: guard.reason };

  const since = new Date(now.getTime() - APPROVAL_RESEND_WINDOW_MS).toISOString();
  const prior = await admin
    .from("audit_log")
    .select("id,created_at")
    .eq("action", APPROVAL_RESEND_ACTION)
    .eq("entity_type", "application")
    .eq("entity_id", args.applicationId)
    .gte("created_at", since)
    .limit(10);
  if (prior.error) return { ok: false, error: "Could not check recent resends.", reason: "unreadable" };
  const recent = Array.isArray(prior.data) ? prior.data.length : 0;
  if (approvalResendRateLimited(recent)) {
    return { ok: false, error: "Approval email was already resent a few times this hour.", reason: "rate_limited" };
  }

  const send = deps.send ?? (await import("@/lib/email.server")).sendApprovalConfirmationEmail;
  const resendKey = (deps.randomId ?? (() => crypto.randomUUID()))();
  let approvalEmail: ApprovalEmailStatus = "failed";
  try {
    const result = await send({
      to: guard.email,
      firstName: (app.full_name as string | null) ?? null,
      applicationId: args.applicationId,
      resendKey,
    });
    approvalEmail = statusFromSend(result);
    if (!result.ok) {
      return {
        ok: false,
        email: guard.email,
        approvalEmail,
        error: result.error ?? "Approval Confirmation Could Not Be Sent.",
        reason: result.blocked ?? "failed",
      };
    }
  } catch {
    return { ok: false, email: guard.email, approvalEmail: "failed", error: "Approval Confirmation Could Not Be Sent.", reason: "failed" };
  }

  const who = args.actor?.email ?? args.actorLabel?.email ?? (args.source === "fleet" ? "FLEET (automated)" : "Staff");
  const audit = deps.audit ?? (await import("@/lib/audit.server")).logAudit;
  await audit(args.actor, {
    action: APPROVAL_RESEND_ACTION,
    summary: approvalResendSummary(guard.email, who),
    entityType: "application",
    entityId: args.applicationId,
    metadata: {
      email: guard.email,
      source: args.source,
      resent_by: who,
      resend_key: resendKey,
    },
    ...(args.actorLabel ? { actorLabel: args.actorLabel } : {}),
  });

  return { ok: true, email: guard.email, approvalEmail: "sent" };
}
