import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cleanEmailList, isValidEmail } from "../src/lib/email-list";
import { alertRecipients, ALERT_LIST_KEYS } from "../src/lib/email.server";

describe("staff alert recipients (Dolmar, Nov 29 2026)", () => {
  const fallback = ["team@drivereal.com"];
  test("New Lead and New Applicant use their own list first", () => {
    const v = { lead_alert_emails: "team@drivereal.com, ops@drivereal.com", applicant_alert_emails: "team@drivereal.com", admin_email: "owner@example.com" };
    expect(alertRecipients(v, "new", fallback)).toEqual(["team@drivereal.com", "ops@drivereal.com"]);
    expect(alertRecipients(v, "complete", fallback)).toEqual(["team@drivereal.com"]);
  });
  test("an empty alert list falls back to All Alerts, then to team@drivereal.com", () => {
    expect(alertRecipients({ lead_alert_emails: "", admin_email: "owner@example.com" }, "new", fallback)).toEqual(["owner@example.com"]);
    expect(alertRecipients({}, "complete", fallback)).toEqual(["team@drivereal.com"]);
    expect(alertRecipients({ lead_alert_emails: "a@b.co" }, undefined, fallback)).toEqual(["team@drivereal.com"]);
  });
  test("keys", () => {
    expect(ALERT_LIST_KEYS).toEqual({ new: "lead_alert_emails", complete: "applicant_alert_emails" });
  });
  test("Settings lists keep only valid emails, lowercased, without repeats", () => {
    expect(isValidEmail("team@drivereal.com")).toBe(true);
    expect(isValidEmail("team@drivereal")).toBe(false);
    expect(isValidEmail("not an email")).toBe(false);
    expect(cleanEmailList([" Team@DriveReal.com ", "team@drivereal.com", "bad@", "", "ops@drivereal.com"])).toEqual(["team@drivereal.com", "ops@drivereal.com"]);
  });
  test("Settings shows New Lead, New Applicant and All Alerts lists, no em dashes in the section", () => {
    const src = readFileSync(new URL("../src/components/admin/SettingsPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain('{ key: "lead_alert_emails", label: "New Lead", type: "emails" }');
    expect(src).toContain('{ key: "applicant_alert_emails", label: "New Applicant", type: "emails" }');
    expect(src).toContain('{ key: "admin_email", label: "All Alerts", type: "emails" }');
    const section = src.slice(src.indexOf('{ key: "notifications", title: "Notifications"'), src.indexOf('{ key: "application_settings"'));
    expect(section.includes("\u2014")).toBe(false);
    expect(section).toContain("team@drivereal.com");
  });
});
