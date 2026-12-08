// Closed contacts (Dolmar, Dec 1 2026): Declined and Unqualified leads move to a
// Closed tab on Drivers and are excluded from every outreach and follow-up path.
// DNC is a different list and does not change here.
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CLOSED_CONTACT_FILTER,
  CLOSED_CONTACT_FILTER_KEY,
  isClosedContactStatus,
  isContactClosed,
  isLeadOutreachEmailWorkflow,
  isLeadOutreachSmsKind,
  withoutClosedContacts,
} from "@/lib/contact-closed";
import { CONTACT_STATUS_KEYS } from "@/lib/contact-status";
import { DEFAULT_OUTREACH_SETTINGS, decideAutoClose, decideOutreach, missingItems, type OutreachApp } from "@/lib/missing-items";
import { buildResumeReminders } from "@/lib/application-resume-reminders";
import { buildBookingFollowups, takeUnbooked, type FollowupApplication } from "@/lib/booking-followup";
import { isRecoveryCandidate } from "@/lib/wizard-recovery.server";

const src = (p: string) => readFileSync(p, "utf8");
const NOW = new Date("2026-12-01T15:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

describe("closed contact definition", () => {
  test("only Declined and Unqualified close a lead; every other status stays open", () => {
    expect(CLOSED_CONTACT_FILTER).toBe("(declined,unqualified)");
    for (const k of CONTACT_STATUS_KEYS) {
      expect(isClosedContactStatus(k)).toBe(k === "declined" || k === "unqualified");
    }
    expect(isContactClosed({ contact_status: "Declined" })).toBe(true);
    expect(isContactClosed({ contact_status: " unqualified " })).toBe(true);
    expect(isContactClosed({ contact_status: "unresponsive" })).toBe(false);
    expect(isContactClosed({})).toBe(false);
    expect(isContactClosed(null)).toBe(false);
  });
  test("reopening: the status is read each time, so changing it brings the lead back", () => {
    const rows = [{ id: "a", contact_status: "declined" }, { id: "b", contact_status: "new" }];
    expect(withoutClosedContacts(rows).map((r) => r.id)).toEqual(["b"]);
    rows[0].contact_status = "follow_up";
    expect(withoutClosedContacts(rows).map((r) => r.id)).toEqual(["a", "b"]);
  });
  test("DNC is separate: nothing in the helper or the DNC files changes", () => {
    expect(src("src/lib/contact-closed.ts")).not.toMatch(/dnc_list|dnc_suppressed/);
    expect(isLeadOutreachSmsKind("automation")).toBe(true);
    expect(isLeadOutreachSmsKind("missing_items_resend")).toBe(true);
    for (const k of ["rent_reminder_due", "payment_failed", "pickup_reminder_1", "agreement_sent", "staff_message", "team_alert_x", "waitlist_joined", "car_taken_notice"]) {
      expect(isLeadOutreachSmsKind(k)).toBe(false);
    }
    expect(isLeadOutreachEmailWorkflow("application_recovery")).toBe(true);
    for (const w of ["application_step1_thank_you", "application_declined", "payment_receipt", "portal_signin", "application_waitlist_joined"]) {
      expect(isLeadOutreachEmailWorkflow(w)).toBe(false);
    }
  });
});

describe("Drivers Closed tab", () => {
  const panel = src("src/components/admin/DriversPanel.tsx");
  test("Closed is a status tab with a count, and the old application-status Closed is Closed Apps", () => {
    expect(CLOSED_CONTACT_FILTER_KEY).toBe("closed-contact");
    expect(panel).toMatch(/PRIMARY_FILTER_ORDER = \[[^\]]*CLOSED_CONTACT_FILTER_KEY\]/);
    expect(panel).toMatch(/\[CLOSED_CONTACT_FILTER_KEY\]: "Closed"/);
    expect(panel).toMatch(/closed: "Closed Apps"/);
    expect(panel).toMatch(/s === CLOSED_CONTACT_FILTER_KEY\) return drivers\.filter\(\(a\) => isClosedLead\(a\)\)\.length/);
  });
  test("closed leads are out of every other tab by default, still searchable in Closed", () => {
    expect(panel).toMatch(/filter === CLOSED_CONTACT_FILTER_KEY \? isClosedLead\(a\) : showClosed \|\| !isClosedLead\(a\)/);
    expect(panel).toMatch(/applicationFilterCount\(s, openDrivers,/);
    expect(panel).toMatch(/All \(\{openDrivers\.length\}\)/);
    // the search filter runs after the Closed filter, so Closed is searchable with the same columns
    expect(panel.indexOf("showClosed || !isClosedLead(a)")).toBeLessThan(panel.indexOf("hay.includes(q)"));
  });
  test("a current renter is never hidden by their Contact Status", () => {
    expect(panel).toMatch(/isContactClosed\(a as any\) && !activeRenters\.has\(a\.id\)/);
  });
  test("the Contact filter is still the shared white dropdown, no native select", () => {
    expect(panel).toMatch(/<AppSelect[^>]*\n?[^>]*id="drivers-contact-filter"/);
    expect(panel).not.toMatch(/<select\b/);
  });
});

describe("outreach exclusion", () => {
  const app: OutreachApp = {
    id: "x1", full_name: "pat sample", status: "new", email: "pat@example.com", phone: "(404) 555-0100", sms_consent: true,
    sms_opt_out_at: null, license_photo_url: null, profile_screenshot_url: null, income_proof_url: null, gig_status: null,
    created_at: hoursAgo(80), updated_at: hoursAgo(60), deleted_at: null, primary_application_id: null, legal_hold: false,
    source: "homepage", current_step: "profile", contact_status: "new",
  };
  const decide = (a: OutreachApp) =>
    decideOutreach({ app: a, items: missingItems(a, []), log: [], activeEnrollment: false, lastOutboundAt: null, disqualified: false, optedOut: new Set(), now: NOW, settings: DEFAULT_OUTREACH_SETTINGS, mode: "ongoing" });
  test("missing-items outreach skips Declined and Unqualified, and resumes when reopened", () => {
    expect(decide(app)).toMatchObject({ send: true });
    expect(decide({ ...app, contact_status: "declined" })).toEqual({ send: false, reason: "contact_closed" });
    expect(decide({ ...app, contact_status: "unqualified" })).toEqual({ send: false, reason: "contact_closed" });
    expect(decide({ ...app, contact_status: "follow_up" })).toMatchObject({ send: true });
  });
  test("missing-items auto-close and come-back message skip closed leads", () => {
    const log = [{ application_id: "x1", missing_key: "k", step: 3 as const, source: "ongoing", created_at: hoursAgo(24 * 30) }];
    const input = { app, items: missingItems(app, []), log, lastResponseAt: null, activeEnrollment: false, disqualified: false, now: NOW, settings: DEFAULT_OUTREACH_SETTINGS } as any;
    expect(decideAutoClose({ ...input, app: { ...app, contact_status: "declined" } })).toEqual({ close: false, reason: "contact_closed" });
  });
  test("application resume reminders drop closed leads", () => {
    const row = (id: string, contact_status: string) => ({ id, full_name: id, status: "partial", updated_at: hoursAgo(72), contact_status, contact_status_at: null });
    const out = buildResumeReminders({ now: NOW, applications: [row("a", "new"), row("b", "declined"), row("c", "unqualified")] });
    expect(out.rows.map((r) => r.applicationId)).toEqual(["a"]);
  });
  test("wizard recovery emails skip closed leads", () => {
    const base = { status: "partial", current_step: "profile", email: "a@b.co", deleted_at: null, purged_at: null };
    expect(isRecoveryCandidate({ ...base, contact_status: "new" })).toBe(true);
    expect(isRecoveryCandidate({ ...base, contact_status: "declined" })).toBe(false);
    expect(isRecoveryCandidate({ ...base, contact_status: "unqualified" })).toBe(false);
  });
  test("booking follow-up list drops closed leads", () => {
    const f = (id: string, contactStatus: string): FollowupApplication => ({
      id, fullName: id, email: `${id}@example.com`, phone: null, status: "approved", userId: null, deletedAt: null, contactStatus, contactStatusAt: null,
      docRequestSentAt: null, recoverySentAt: null, recoveryEmailSent24h: null, recoveryEmailSent72h: null,
      backgroundCheckStatus: "pending", mvrStatus: "pending", rideshareHistoryStatus: "pending", earningsVerifiedStatus: "pending",
    });
    const apps = [f("a", "new"), f("b", "declined"), f("c", "unqualified")];
    expect(takeUnbooked(apps, [], 10).map((x) => x.id)).toEqual(["a"]);
    const rows = buildBookingFollowups({ applications: apps, rentals: [], approvals: [], contacts: [], now: NOW });
    expect(rows.map((r) => r.applicationId)).toEqual(["a"]);
  });
});

describe("outreach paths are wired to the closed rule", () => {
  const has = (file: string, re: RegExp) => expect(src(file)).toMatch(re);
  test("campaigns: enrollment refuses and a running sequence is cancelled", () => {
    has("src/lib/automations.server.ts", /Declined and Unqualified leads are closed: never enrolled/);
    has("src/lib/automations.server.ts", /cancel\(supabaseAdmin, enrollment\.id, "contact closed"\)/);
    has("src/lib/automations.server.ts", /trip_screenshots,contact_status"/);
  });
  test("sendSms and sendEmail backstops, lead outreach only, DNC untouched", () => {
    has("src/lib/sms.server.ts", /isLeadOutreachSmsKind\(args\.kind\) && args\.applicationId/);
    has("src/lib/sms.server.ts", /reason: "contact_closed"/);
    has("src/lib/email.server.ts", /isLeadOutreachEmailWorkflow\(wf\)/);
    has("src/lib/email.server.ts", /contact closed \(declined or unqualified\): automated email suppressed/);
    has("src/lib/sms.server.ts", /isDncSuppressed\(supabaseAdmin, \{ applicationId/);
  });
  test("FLEET: queues, review sweep, events and upload resend skip closed leads", () => {
    has("src/lib/fleet-review.server.ts", /!a\.primary_application_id && !isContactClosed\(a\)/);
    has("src/lib/fleet-review.server.ts", /if \(isContactClosed\(app\)\) continue;/);
    has("src/lib/fleet-status.server.ts", /isContactClosed\(a\) && a\.status !== "active"/);
    has("src/lib/fleet-webhook.server.ts", /FLEET_CLOSED_HELD_EVENTS\.includes\(row\.event_type\)/);
    has("src/lib/fleet-resend-link.server.ts", /reason: "contact_closed"/);
    const held = src("src/lib/fleet-webhook.server.ts").match(/FLEET_CLOSED_HELD_EVENTS[^=]*=\s*\[([^\]]*)\]/)![1];
    expect(held).not.toMatch(/quo_/);
    expect(held).not.toMatch(/payment_|agreement|rental_|reservation/);
  });
  test("stalled list, lead alert resend, missing-items sweep read the status", () => {
    has("src/lib/stalled-applications.functions.ts", /withContact && isContactClosed\(row/);
    has("src/lib/lead-alert-sweep.server.ts", /if \(isContactClosed\(app\)\) return "markedOnly"/);
    has("src/lib/missing-items-outreach.server.ts", /current_step,contact_status"/);
  });
  test("Lead Priorities, Overview Today and the response report already exclude closed leads", () => {
    has("src/lib/lead-priorities.functions.ts", /s !== "unqualified" && s !== "declined"/);
    has("src/lib/lead-priorities.ts", /contact_status === "unqualified" \|\| row\.contact_status === "declined"\) return null/);
    has("src/lib/overview-today.functions.ts", /\.eq\("contact_status", "new"\)/);
  });
});
