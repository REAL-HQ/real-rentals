/**
 * Staff and FLEET resend of the standard Approval Confirmation email.
 * Pure guards: no I/O. The send itself lives in approval-resend.server.ts.
 */

export const APPROVAL_RESEND_ACTION = "application.approval_resent";
export const APPROVAL_RESEND_MAX_PER_HOUR = 3;
export const APPROVAL_RESEND_WINDOW_MS = 60 * 60 * 1000;

export type ApprovalResendGuard =
  | { ok: true; email: string }
  | { ok: false; reason: "not_found" | "deleted" | "not_approved" | "no_email"; error: string };

/** Approved applicants with an email on file may receive the standard approval email again. */
export function approvalResendGuard(app: {
  status?: string | null;
  email?: string | null;
  deleted_at?: string | null;
} | null | undefined): ApprovalResendGuard {
  if (!app) return { ok: false, reason: "not_found", error: "Application not found." };
  if (app.deleted_at) return { ok: false, reason: "deleted", error: "This application was deleted." };
  if (String(app.status ?? "").toLowerCase() !== "approved") {
    return { ok: false, reason: "not_approved", error: "Approval email can be resent only for an Approved applicant." };
  }
  const email = String(app.email ?? "").trim();
  if (!email) return { ok: false, reason: "no_email", error: "No email on file." };
  return { ok: true, email };
}

export function canShowApprovalResend(status: string | null | undefined, email: string | null | undefined): boolean {
  return approvalResendGuard({ status, email }).ok;
}

export function approvalResendSummary(email: string, who: string | null | undefined): string {
  const actor = String(who ?? "").trim() || "Staff";
  return `Resent Approval Email To ${email} By ${actor}`;
}

export function approvalResendRateLimited(recentCount: number): boolean {
  return recentCount >= APPROVAL_RESEND_MAX_PER_HOUR;
}
