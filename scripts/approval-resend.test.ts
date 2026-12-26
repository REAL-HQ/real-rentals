// Resend the standard Approval Confirmation: approved-status guard, activity
// log, rate limit, and the FLEET endpoint. Fake database; nothing real is sent.
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`network refused in test: ${url}`);
}) as typeof fetch;

import { fakeDb, KEY, req } from "./fleet-fake-db";
import {
  APPROVAL_RESEND_ACTION,
  approvalResendGuard,
  approvalResendSummary,
  canShowApprovalResend,
} from "@/lib/approval-resend";
import { resendApprovalConfirmation } from "@/lib/approval-resend.server";
import { handleFleetApprovalResend } from "@/lib/fleet-approval-resend.server";

const APP = "11111111-1111-4111-8111-111111111111";
const EMAIL = "briana.palmer@example.com";
const NOW = new Date("2026-12-26T18:00:00Z");
const manager = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  email: "ada@example.com",
  role: "team",
  tier: "manager" as const,
};

function seed(extra: Record<string, unknown> = {}, audits: Record<string, unknown>[] = []) {
  return fakeDb({
    applications: [{
      id: APP,
      full_name: "Briana Palmer",
      email: EMAIL,
      status: "approved",
      deleted_at: null,
      ...extra,
    }],
    audit_log: audits,
    fleet_review_decisions: [],
  });
}

describe("approval resend guard", () => {
  test("allows only Approved applicants with an email on file", () => {
    expect(approvalResendGuard({ status: "approved", email: EMAIL }).ok).toBe(true);
    expect(canShowApprovalResend("approved", EMAIL)).toBe(true);
    expect(approvalResendGuard({ status: "reviewing", email: EMAIL })).toMatchObject({ ok: false, reason: "not_approved" });
    expect(approvalResendGuard({ status: "active", email: EMAIL })).toMatchObject({ ok: false, reason: "not_approved" });
    expect(approvalResendGuard({ status: "approved", email: "" })).toMatchObject({ ok: false, reason: "no_email" });
    expect(canShowApprovalResend("approved", null)).toBe(false);
    expect(canShowApprovalResend("new", EMAIL)).toBe(false);
  });

  test("activity summary names who sent it and the address", () => {
    expect(approvalResendSummary(EMAIL, "ada@example.com")).toBe(`Resent Approval Email To ${EMAIL} By ada@example.com`);
  });
});

describe("resendApprovalConfirmation", () => {
  test("refuses a non-approved applicant and writes nothing", async () => {
    const db = seed({ status: "reviewing" });
    const sent: unknown[] = [];
    const result = await resendApprovalConfirmation(db, { applicationId: APP, actor: manager, source: "staff" }, {
      send: async (args) => { sent.push(args); return { ok: true }; },
      now: () => NOW,
      audit: async () => { throw new Error("must not audit"); },
    });
    expect(result).toMatchObject({ ok: false, reason: "not_approved" });
    expect(sent).toHaveLength(0);
    expect(db.state.audit_log).toHaveLength(0);
  });

  test("refuses a missing email", async () => {
    const db = seed({ email: null });
    const result = await resendApprovalConfirmation(db, { applicationId: APP, actor: manager, source: "staff" }, {
      send: async () => ({ ok: true }),
      now: () => NOW,
    });
    expect(result).toMatchObject({ ok: false, reason: "no_email" });
  });

  test("sends the standard approval email to the current address and logs who and where", async () => {
    const db = seed({ email: "briana.fixed@example.com" });
    const sent: { to: string; applicationId: string; resendKey?: string }[] = [];
    const audits: { action: string; summary: string; metadata?: Record<string, unknown> }[] = [];
    const result = await resendApprovalConfirmation(db, { applicationId: APP, actor: manager, source: "staff" }, {
      send: async (args) => { sent.push(args); return { ok: true }; },
      now: () => NOW,
      randomId: () => "resend-1",
      audit: async (_actor, entry) => {
        audits.push(entry);
        db.state.audit_log.push({
          id: "audit-1",
          action: entry.action,
          summary: entry.summary,
          entity_type: entry.entityType,
          entity_id: entry.entityId,
          created_at: NOW.toISOString(),
          metadata: entry.metadata,
        });
      },
    });
    expect(result).toMatchObject({ ok: true, email: "briana.fixed@example.com", approvalEmail: "sent" });
    expect(sent).toEqual([{
      to: "briana.fixed@example.com",
      firstName: "Briana Palmer",
      applicationId: APP,
      resendKey: "resend-1",
    }]);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe(APPROVAL_RESEND_ACTION);
    expect(audits[0]?.summary).toBe("Resent Approval Email To briana.fixed@example.com By ada@example.com");
    expect(audits[0]?.metadata).toMatchObject({ email: "briana.fixed@example.com", resent_by: "ada@example.com", source: "staff" });
  });

  test("rate limits after three resends in an hour", async () => {
    const recent = [1, 2, 3].map((n) => ({
      id: `a${n}`,
      action: APPROVAL_RESEND_ACTION,
      entity_type: "application",
      entity_id: APP,
      created_at: "2026-12-26T17:30:00Z",
    }));
    const db = seed({}, recent);
    const sent: unknown[] = [];
    const result = await resendApprovalConfirmation(db, { applicationId: APP, actor: manager, source: "staff" }, {
      send: async (args) => { sent.push(args); return { ok: true }; },
      now: () => NOW,
    });
    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(sent).toHaveLength(0);
  });
});

describe("FLEET applicant-approval-resend", () => {
  const env = { FLEET_API_KEY: KEY };

  test("requires the fleet key and an Approved applicant", async () => {
    const db = seed({ status: "new" });
    const denied = await handleFleetApprovalResend(req({ lead_id: APP }, null), { admin: db, env, now: () => NOW });
    expect(denied.status).toBe(401);
    const refused = await handleFleetApprovalResend(req({ lead_id: APP }), {
      admin: db, env, now: () => NOW,
      send: async () => ({ ok: true }),
      audit: async () => {},
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ ok: false, reason: "not_approved" });
  });

  test("sends and audits as FLEET", async () => {
    const db = seed();
    const audits: { action: string; summary: string }[] = [];
    const res = await handleFleetApprovalResend(req({ lead_id: APP }), {
      admin: db,
      env,
      now: () => NOW,
      randomId: () => "fleet-1",
      send: async () => ({ ok: true }),
      audit: async (entry) => { audits.push(entry); },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, lead_id: APP, email: EMAIL, approval_email: "sent" });
    expect(audits[0]?.action).toBe(APPROVAL_RESEND_ACTION);
    expect(audits[0]?.summary).toContain(EMAIL);
    expect(audits[0]?.summary).toContain("FLEET (automated)");
  });
});

describe("wiring", () => {
  test("staff UI, send reuse, and profile activity loader", () => {
    const panel = readFileSync("src/components/admin/DriversPanel.tsx", "utf8");
    expect(panel).toContain("Resend Approval");
    expect(panel).toContain("resend-approval-menu");
    expect(panel).toContain("canShowApprovalResend");
    const email = readFileSync("src/lib/email.server.ts", "utf8");
    expect(email).toContain("resendKey");
    expect(email).toContain("approval-confirmation-${args.applicationId}");
    const profile = readFileSync("src/lib/driver-profile-edit.functions.ts", "utf8");
    expect(profile).toContain("APPROVAL_RESEND_ACTION");
    const fleet = readFileSync("docs/fleet-api.md", "utf8");
    expect(fleet).toContain("applicant-approval-resend");
    expect(readFileSync("src/lib/applications.functions.ts", "utf8")).not.toContain("staffContactMiddleware");
    expect(readFileSync("src/lib/approval-resend.functions.ts", "utf8")).toContain("resendApprovalEmail");
  });
});
