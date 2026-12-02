/**
 * Partner portal setup invite. Sent when staff approve a partner (status
 * becomes active), once per partner. Staff can resend if the email is lost.
 * Copy is plain, with no costs or insurance wording.
 */

export const PARTNER_INVITE_WORKFLOW = "partner_portal_invite";
export const PARTNER_INVITE_SUBJECT = "Set Up Your Partner Login";

export type PartnerInviteReason = "approval" | "resend";

export function approvalInviteIdempotencyKey(partnerId: string): string {
  return `partner-portal-invite-${partnerId}`;
}

export function resendInviteIdempotencyKey(partnerId: string, at: number): string {
  return `partner-portal-invite-resend-${partnerId}-${at}`;
}

/** Auto-send only when staff approve: a change into active, not a re-save. */
export function shouldSendApprovalInvite(previousStatus: string | null | undefined, nextStatus: string): boolean {
  return nextStatus === "active" && previousStatus !== "active";
}

export function partnerInviteGreetingName(fullName: string | null | undefined): string {
  const first = String(fullName ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first) return "there";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

export function partnerInviteCopy(args: {
  name?: string | null;
  email: string;
  setupUrl: string;
  reason?: PartnerInviteReason;
}): { subject: string; text: string; html: string } {
  const name = partnerInviteGreetingName(args.name);
  const intro =
    args.reason === "resend"
      ? `Hi ${name}, here's a new link to set up your partner login and sign in to your partner portal.`
      : `Hi ${name}, we've approved you as a partner. Use the link below to set up your account and sign in to your partner portal.`;
  const text = [
    intro,
    "",
    args.setupUrl,
    "",
    `This link is for ${args.email} only. If you didn't expect this email, you can ignore it.`,
    "",
    "REAL RENTALS",
    "(888) 833-8280",
    "team@drivereal.com",
    "",
  ].join("\n");
  const safeUrl = escapeHtml(args.setupUrl);
  const safeEmail = escapeHtml(args.email);
  const html = `
    <div style="max-width:560px;margin:0 auto;padding:24px;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.55">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Set Up Your Partner Login</h1>
      <p style="color:#444;font-size:15px;margin:0 0 20px">${escapeHtml(intro)}</p>
      <p style="margin:0 0 20px">
        <a href="${safeUrl}" style="display:inline-block;background:#D03020;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">Set Up Your Login</a>
      </p>
      <p style="color:#888;font-size:12px;margin:0 0 12px;line-height:1.5">Or paste this link into your browser:<br><span style="color:#555;word-break:break-all">${safeUrl}</span></p>
      <p style="color:#888;font-size:12px;margin:0;line-height:1.5">This link is for ${safeEmail} only. If you didn't expect this email, you can ignore it.</p>
    </div>
  `;
  return { subject: PARTNER_INVITE_SUBJECT, text, html };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
