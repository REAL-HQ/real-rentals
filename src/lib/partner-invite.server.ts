import {
  PARTNER_INVITE_WORKFLOW,
  approvalInviteIdempotencyKey,
  partnerInviteCopy,
  resendInviteIdempotencyKey,
  type PartnerInviteReason,
} from "@/lib/partner-invite";

export type PartnerInviteSendResult = {
  ok: boolean;
  status: "sent" | "duplicate" | "no_email" | "not_approved" | "failed";
  error?: string;
};

export type PartnerInviteMailer = (args: {
  to: string;
  subject: string;
  html: string;
  text: string;
  track: { workflow: string };
  idempotencyKey: string;
}) => Promise<{ ok: boolean; error?: string; duplicate?: boolean }>;

export type PartnerInviteAdmin = {
  from: (table: string) => any;
  auth: { admin: { getUserById: Function; listUsers: Function; createUser: Function; generateLink: Function } };
};

async function findUserIdByEmail(admin: PartnerInviteAdmin, email: string): Promise<string | null> {
  const target = email.trim().toLowerCase();
  let page = 1;
  while (page < 20) {
    const { data: list, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const match = (list?.users ?? []).find((u: { email?: string | null }) => String(u.email ?? "").toLowerCase() === target);
    if (match?.id) return match.id as string;
    if ((list?.users ?? []).length < 200) break;
    page += 1;
  }
  return null;
}

export async function provisionPartnerLogin(
  admin: PartnerInviteAdmin,
  partner: { id: string; email: string; user_id?: string | null; name?: string | null },
  urls?: { setupUrl: (email: string) => Promise<string> },
): Promise<{ userId: string; setupUrl: string; created: boolean }> {
  const email = partner.email.trim().toLowerCase();
  let userId = partner.user_id ?? (await findUserIdByEmail(admin, email));
  let created = false;
  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: partner.name ? { full_name: partner.name } : undefined });
    if (error || !data?.user?.id) throw new Error(error?.message ?? "Could not create the partner login.");
    userId = data.user.id as string;
    created = true;
  }
  const role = await admin.from("user_roles").upsert({ user_id: userId, role: "partner" }, { onConflict: "user_id,role" });
  if (role.error && !/duplicate/i.test(String(role.error.message))) throw new Error(role.error.message);
  if (!partner.user_id || partner.user_id !== userId) {
    const up = await admin.from("partners").update({ user_id: userId }).eq("id", partner.id);
    if (up.error) throw new Error(up.error.message);
  }

  let setupUrl: string;
  if (urls?.setupUrl) {
    setupUrl = await urls.setupUrl(email);
  } else {
    const { publicAppUrl, recoveryUrlFromGenerateLink } = await import("@/lib/public-app-url");
    const { data: link } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: publicAppUrl("/set-password?next=/partner") },
    });
    setupUrl = recoveryUrlFromGenerateLink(link) ?? publicAppUrl("/login?role=partner");
  }
  return { userId, setupUrl, created };
}

/**
 * Create (or link) the login and send the setup email. Tests inject a mailer,
 * so nothing goes out through Resend from a unit test.
 */
export async function sendPartnerPortalInvite(args: {
  admin: PartnerInviteAdmin;
  partner: { id: string; name?: string | null; email?: string | null; status: string; user_id?: string | null };
  reason: PartnerInviteReason;
  now?: number;
  send: PartnerInviteMailer;
  provision?: typeof provisionPartnerLogin;
}): Promise<PartnerInviteSendResult> {
  const email = String(args.partner.email ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) return { ok: false, status: "no_email", error: "No email on file." };
  if (args.partner.status !== "active") return { ok: false, status: "not_approved", error: "The partner is not approved yet." };

  const provision = args.provision ?? provisionPartnerLogin;
  let setupUrl: string;
  try {
    const out = await provision(args.admin, { ...args.partner, email });
    setupUrl = out.setupUrl;
  } catch (e) {
    return { ok: false, status: "failed", error: e instanceof Error ? e.message : "Could not set up the login." };
  }

  const copy = partnerInviteCopy({ name: args.partner.name, email, setupUrl, reason: args.reason });
  const idempotencyKey =
    args.reason === "approval"
      ? approvalInviteIdempotencyKey(args.partner.id)
      : resendInviteIdempotencyKey(args.partner.id, args.now ?? Date.now());

  const sent = await args.send({
    to: email,
    subject: copy.subject,
    html: copy.html,
    text: copy.text,
    track: { workflow: PARTNER_INVITE_WORKFLOW },
    idempotencyKey,
  });
  if (sent.duplicate) return { ok: true, status: "duplicate" };
  if (!sent.ok) return { ok: false, status: "failed", error: sent.error ?? "The invite email could not be sent." };
  return { ok: true, status: "sent" };
}

/** Production mailer. Records idempotency in the key so a second approval does not send twice. */
export function productionPartnerMailer(): PartnerInviteMailer {
  return async (args) => {
    const { sendEmail } = await import("@/lib/email.server");
    const res = await sendEmail({
      to: args.to,
      subject: args.subject,
      html: args.html,
      track: args.track,
      idempotencyKey: args.idempotencyKey,
    });
    return { ok: !!res.ok, error: res.ok ? undefined : res.error };
  };
}
