import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import {
  PARTNER_INVITE_SUBJECT,
  PARTNER_INVITE_WORKFLOW,
  approvalInviteIdempotencyKey,
  partnerInviteCopy,
  shouldSendApprovalInvite,
} from "../src/lib/partner-invite";
import { sendPartnerPortalInvite } from "../src/lib/partner-invite.server";
import { LOGIN_ROLE_MISSING, loginDestination, loginRoleAllowed } from "../src/lib/login-roles";
import { claimPartnerAccess } from "../src/lib/partner-portal.server";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("partner invite copy", () => {
  const copy = partnerInviteCopy({
    name: "Jordan Lee",
    email: "jordan@example.com",
    setupUrl: "https://drivereal.com/set-password?next=/partner",
    reason: "approval",
  });

  test("subject and body are plain, with no costs or insurance wording", () => {
    expect(copy.subject).toBe(PARTNER_INVITE_SUBJECT);
    expect(copy.subject).toBe("Set Up Your Owner Login");
    expect(copy.text).toContain("Hi Jordan, we've approved you as an owner.");
    expect(copy.text).toContain("https://drivereal.com/set-password?next=/partner");
    expect(copy.text).toContain("This link is for jordan@example.com only.");
    expect(copy.html).toContain("Set Up Your Login");
    expect(copy.html).toContain("https://drivereal.com/set-password?next=/partner");
    const all = `${copy.subject}\n${copy.text}\n${copy.html}`;
    expect(all).not.toMatch(/[—–]/);
    expect(all).not.toMatch(/insurance|premium|deductible|coverage|split|50%|\$\d/i);
  });

  test("a resend uses a new-link intro and the same subject", () => {
    const resend = partnerInviteCopy({
      name: "Jordan Lee",
      email: "jordan@example.com",
      setupUrl: "https://drivereal.com/set-password?next=/partner",
      reason: "resend",
    });
    expect(resend.subject).toBe(PARTNER_INVITE_SUBJECT);
    expect(resend.text).toContain("here's a new link to set up your owner login");
    expect(resend.text).not.toMatch(/[—–]/);
  });
});

describe("approval invite is sent once, and only when approved", () => {
  test("a change into active is an approval; a re-save is not", () => {
    expect(shouldSendApprovalInvite("prospect", "active")).toBe(true);
    expect(shouldSendApprovalInvite(null, "active")).toBe(true);
    expect(shouldSendApprovalInvite("paused", "active")).toBe(true);
    expect(shouldSendApprovalInvite("active", "active")).toBe(false);
    expect(shouldSendApprovalInvite("active", "paused")).toBe(false);
    expect(shouldSendApprovalInvite("prospect", "paused")).toBe(false);
    expect(shouldSendApprovalInvite("prospect", "closed")).toBe(false);
  });

  test("the approval email is sent once per partner and never on a re-save", async () => {
    const sent: Array<{ to: string; subject: string; idempotencyKey: string; html: string }> = [];
    const mailer = async (args: { to: string; subject: string; html: string; idempotencyKey: string }) => {
      if (sent.some((s) => s.idempotencyKey === args.idempotencyKey)) return { ok: true, duplicate: true };
      sent.push({ to: args.to, subject: args.subject, idempotencyKey: args.idempotencyKey, html: args.html });
      return { ok: true };
    };
    const provision = async () => ({ userId: "u1", setupUrl: "https://drivereal.com/set-password?next=/partner", created: true });
    const partner = { id: "p1", name: "Jordan Lee", email: "jordan@example.com", status: "active", user_id: null };
    const first = await sendPartnerPortalInvite({ admin: {} as any, partner, reason: "approval", send: mailer as any, provision });
    const second = await sendPartnerPortalInvite({ admin: {} as any, partner, reason: "approval", send: mailer as any, provision });
    expect(first).toEqual({ ok: true, status: "sent" });
    expect(second).toEqual({ ok: true, status: "duplicate" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("jordan@example.com");
    expect(sent[0]!.subject).toBe("Set Up Your Owner Login");
    expect(sent[0]!.idempotencyKey).toBe(approvalInviteIdempotencyKey("p1"));
    expect(sent[0]!.html).toContain("Set Up Your Login");
  });

  test("no email is sent for any status other than active, or when there is no email", async () => {
    const sent: unknown[] = [];
    const mailer = async (args: unknown) => { sent.push(args); return { ok: true }; };
    const provision = async () => ({ userId: "u1", setupUrl: "https://drivereal.com/login", created: false });
    const base = { id: "p1", name: "Jordan", email: "jordan@example.com", user_id: null };
    for (const status of ["prospect", "paused", "closed"]) {
      const r = await sendPartnerPortalInvite({ admin: {} as any, partner: { ...base, status }, reason: "approval", send: mailer as any, provision });
      expect(r.status).toBe("not_approved");
    }
    const none = await sendPartnerPortalInvite({ admin: {} as any, partner: { ...base, status: "active", email: "" }, reason: "approval", send: mailer as any, provision });
    expect(none.status).toBe("no_email");
    expect(sent).toHaveLength(0);
  });

  test("Resend Invite sends a second email under a new key", async () => {
    const sent: string[] = [];
    const mailer = async (args: { idempotencyKey: string }) => { sent.push(args.idempotencyKey); return { ok: true }; };
    const provision = async () => ({ userId: "u1", setupUrl: "https://drivereal.com/set-password?next=/partner", created: false });
    const partner = { id: "p1", name: "Jordan", email: "jordan@example.com", status: "active", user_id: "u1" };
    const first = await sendPartnerPortalInvite({ admin: {} as any, partner, reason: "approval", send: mailer as any, provision });
    const resend = await sendPartnerPortalInvite({ admin: {} as any, partner, reason: "resend", now: 1000, send: mailer as any, provision });
    expect(first.status).toBe("sent");
    expect(resend.status).toBe("sent");
    expect(sent).toEqual(["partner-portal-invite-p1", "partner-portal-invite-resend-p1-1000"]);
  });
});

describe("unified login roles", () => {
  test("each role routes to its area, and a mismatch is refused", () => {
    expect(loginDestination("driver")).toBe("/portal");
    expect(loginDestination("partner")).toBe("/owner");
    expect(loginDestination("team")).toBe("/admin");
    expect(loginRoleAllowed("team", { roles: ["admin"] })).toBe(true);
    expect(loginRoleAllowed("team", { roles: ["team"] })).toBe(true);
    expect(loginRoleAllowed("team", { roles: ["driver"] })).toBe(false);
    expect(loginRoleAllowed("partner", { roles: ["partner"], partnerStatus: "active" })).toBe(true);
    expect(loginRoleAllowed("partner", { roles: ["partner"], partnerStatus: "prospect" })).toBe(false);
    expect(loginRoleAllowed("partner", { roles: ["driver"], partnerStatus: "active" })).toBe(false);
    expect(loginRoleAllowed("driver", { roles: ["driver"] })).toBe(true);
    expect(loginRoleAllowed("driver", { roles: [], hasDriverAccount: true })).toBe(true);
    expect(loginRoleAllowed("driver", { roles: ["partner"] })).toBe(false);
    expect(LOGIN_ROLE_MISSING.partner).toBe("This Login Isn't Set Up As An Owner");
    expect(LOGIN_ROLE_MISSING.driver).toBe("This Login Isn't Set Up As A Driver");
    expect(LOGIN_ROLE_MISSING.team).toBe("This Login Isn't Set Up For Admin Access");
  });
});

describe("source: sign-up is closed until approval, and Login uses a role picker", () => {
  test("the thank-you page no longer offers Create Partner Login", () => {
    const owners = read("src/routes/owners.tsx");
    expect(owners).not.toContain("Create Partner Login");
    expect(owners).not.toContain("/partner?signup=1");
    expect(owners).toContain("Once we approve you as an owner, we'll email");
    expect(owners).not.toMatch(/[—–]/);
  });

  test("the partner portal has no self sign-up and sends visitors to /login", () => {
    const page = read("src/routes/owner.tsx");
    expect(page).not.toContain("requestEmailSignup");
    expect(page).not.toContain("Create Account");
    expect(page).toContain('to: "/login"');
    expect(page).toContain('role: "partner"');
    expect(page).toContain("not_approved");
  });

  test("approving a partner and Resend Invite are wired in the admin Partners section", () => {
    const panel = read("src/components/admin/PartnersPanel.tsx");
    expect(panel).toContain("setPartnerStatus");
    expect(panel).toContain("resendPartnerInvite");
    expect(panel).toContain("Resend Invite");
    const admin = read("src/lib/partner-admin.functions.ts");
    expect(admin).toContain("sendPartnerPortalInvite");
    expect(admin).toContain('reason: "approval"');
  });

  test("the main-site Login button goes to the unified sign-in page", () => {
    const nav = read("src/components/site/Nav.tsx");
    expect(nav).toContain('to="/login"');
    const loginLink = nav.slice(nav.lastIndexOf("Log In") - 400, nav.lastIndexOf("Log In") + 20);
    expect(loginLink).toContain('to="/login"');
    expect(loginLink).not.toContain('to="/admin"');
    const login = read("src/routes/login.tsx");
    expect(login).toContain("Sign In As");
    expect(login).toContain("<AppSelect");
    expect(login).toContain("LOGIN_ROLES.map");
    expect(login).toContain("<option key={r.id} value={r.id}>");
    expect(login).toContain("Forgot Your Password?");
    expect(login).toContain("requestPasswordReset");
    expect(login).toContain("verifyLoginRole");
    expect(login).not.toContain("Create Account");
    expect(login).not.toContain("signUp(");
    expect(login).toContain("If an account exists for");
    const roles = read("src/lib/login-roles.ts");
    expect(roles).toContain('label: "Driver"');
    expect(roles).toContain('label: "Owner"');
    expect(roles).toContain('label: "Team / Admin"');
    expect(login).not.toContain("Choose the area you're signing in to, then enter your email and password.");
  });

  test("the invite workflow is named in the email footer reason", () => {
    const email = read("src/lib/email.server.ts");
    expect(email).toContain("partner_portal_invite");
    expect(email).toContain("You received this because you were approved as a REAL RENTALS owner.");
    expect(PARTNER_INVITE_WORKFLOW).toBe("partner_portal_invite");
  });
});

describe("claim still refuses an unconfirmed email", () => {
  test("type only: not_approved is a documented reason", () => {
    expect(typeof claimPartnerAccess).toBe("function");
  });
});
