// VIB-21: "Waitlist" as an application status. An applicant who wants to rent and is waiting
// for a vehicle. Not the website waitlist (public.waitlist), not a waitlist hold.
// No database, no network, no email: source and pure-function checks only.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  APPLICATION_STATUS_CHOICES,
  APPLICATION_STATUS_LABELS,
  LIFECYCLE_STATUS_VALUES,
  NO_AUTOMATION_STATUSES,
  applicationFilterCount,
  applicationStatusChoiceDisabled,
  applicationStatusLabel,
  applicationStatusMenu,
  isNoAutomationStatus,
} from "../src/lib/application-status";
import { driverListStatusMenu } from "../src/lib/driver-list-activation";
import { STATUS_TEXT, STATUS_TINT } from "../src/lib/status-colors";
import { StatusPill, toneFor } from "../src/components/admin/ui";
import { NEVER_STATUSES, readOutreachSettings } from "../src/lib/missing-items";
import { applicationStage } from "../src/lib/application-stage";

const read = (path: string) => readFileSync(path, "utf8");
const OLD_VALUES = ["partial", "new", "complete", "reviewing", "approved", "active", "suspended", "declined", "closed", "duplicate"];

describe("constraint migration", () => {
  const name = readdirSync("drizzle/migrations").find((file) => file.endsWith("_application_status_waitlist.sql"));
  const sql = name ? read(`drizzle/migrations/${name}`) : "";
  const check = /CHECK \(status = ANY \(ARRAY\[([^\]]+)\]\)\)/.exec(sql)?.[1] ?? "";
  const values = [...check.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]);

  test("keeps every old value and adds only waitlist", () => {
    expect(values).toEqual([...OLD_VALUES, "waitlist"]);
  });
  test("is additive: recreates the one constraint and changes no rows", () => {
    expect(sql).toContain("ADD CONSTRAINT applications_status_check");
    expect(sql).toContain("NOT VALID");
    expect(sql).toContain("VALIDATE CONSTRAINT applications_status_check");
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|INSERT|TRUNCATE)\b|DROP (TABLE|COLUMN)/i);
  });
});

describe("status dropdown", () => {
  test("lists Waitlist with its label for every staff tier", () => {
    expect(APPLICATION_STATUS_CHOICES.map((choice) => choice.value)).toEqual(["new", "reviewing", "waitlist", "approved", "suspended", "declined", "closed"]);
    expect(APPLICATION_STATUS_LABELS["waitlist"]).toBe("Waitlist");
    expect(applicationStatusLabel("waitlist")).toBe("Waitlist");
    for (const tier of ["owner", "manager", "coordinator"] as const) {
      const profile = applicationStatusMenu("new", tier).find((choice) => choice.value === "waitlist");
      expect(profile).toEqual({ value: "waitlist", label: "Waitlist", disabled: false });
      const row = driverListStatusMenu("reviewing", tier, false).find((choice) => choice.value === "waitlist");
      expect(row).toEqual({ value: "waitlist", label: "Waitlist", disabled: false });
    }
  });
  test("the lifecycle writer accepts it and still refuses Approved and Active", () => {
    expect([...LIFECYCLE_STATUS_VALUES]).toEqual(["new", "reviewing", "waitlist", "suspended", "declined", "closed"]);
    expect(read("src/lib/application-lifecycle.functions.ts")).toContain("status: z.enum(LIFECYCLE_STATUS_VALUES).optional()");
  });
  test("Waitlist cannot go straight to Approved; other moves stay open", () => {
    expect(applicationStatusChoiceDisabled("waitlist", "approved", "owner")).toBe(true);
    expect(applicationStatusChoiceDisabled("waitlist", "reviewing", "coordinator")).toBe(false);
    expect(applicationStatusChoiceDisabled("waitlist", "declined", "manager")).toBe(false);
    expect(applicationStatusChoiceDisabled("waitlist", "active", "owner")).toBe(true);
  });
});

describe("Drivers status filter", () => {
  const panel = read("src/components/admin/DriversPanel.tsx");
  test("the Waitlist filter is a primary tab and lists applicants whose status is Waitlist", () => {
    expect(panel).toMatch(/waitlist: "Waitlist"/);
    expect(panel).toMatch(/PRIMARY_FILTER_ORDER = \[[^\]]*"waitlist"/);
    expect(panel).toContain('drivers.filter((a) => !activeRenters.has(a.id) && (held.has(a.id) || a.status === "waitlist"))');
  });
  test("its count is signups + holds + Waitlist-status applicants, each driver once", () => {
    const drivers = [
      { id: "a", status: "waitlist" }, { id: "b", status: "waitlist" }, { id: "c", status: "approved" }, { id: "d", status: "new" },
    ];
    expect(applicationFilterCount("waitlist", drivers, new Set(["b", "c"]), new Set(), 2)).toBe(5);
    expect(applicationFilterCount("waitlist", drivers, new Set(), new Set(), 0)).toBe(2);
    expect(applicationFilterCount("approved", drivers, new Set(), new Set(), 0)).toBe(1);
    expect(applicationFilterCount("new", drivers, new Set(), new Set(), 0)).toBe(1);
  });
});

describe("badge color", () => {
  test("Waitlist is blue from the shared palette; no other status is", () => {
    expect(toneFor("waitlist")).toBe("blue");
    for (const status of OLD_VALUES) expect(toneFor(status)).not.toBe("blue");
    const html = renderToStaticMarkup(createElement(StatusPill, { status: "waitlist" }));
    expect(html).toContain("Waitlist");
    expect(html).toContain(`background-color:${STATUS_TINT.blue}`);
    expect(html).toContain(`color:${STATUS_TEXT.blue}`);
    expect(STATUS_TINT.blue).toBe("rgba(0,122,255,0.12)");
    expect(STATUS_TEXT.blue).toBe("#0062CC");
  });
  test("the Overview stage pill reads Waitlist in the same blue and asks for no attention", () => {
    const stage = applicationStage("waitlist");
    expect(stage).toEqual({ label: "Waitlist", tone: "blue", needsAttention: false });
    for (const status of OLD_VALUES) expect(applicationStage(status).tone).not.toBe("blue");
    // Overview > Recent Applications renders <StatusPill tone={stage.tone}>: same blue as everywhere else.
    expect(read("src/components/admin/OverviewPanel.tsx")).toMatch(/<StatusPill tone=\{stage\.tone/);
    const html = renderToStaticMarkup(createElement(StatusPill, { tone: stage.tone }, stage.label));
    expect(html).toContain(`background-color:${STATUS_TINT.blue}`);
    expect(html).toContain(`color:${STATUS_TEXT.blue}`);
  });
});

describe("setting Waitlist sends nothing", () => {
  const lifecycle = read("src/lib/application-lifecycle.functions.ts");
  test("the status writer has no email, text or campaign call", () => {
    expect(lifecycle).not.toMatch(/sendEmail|sendSms|email\.server|sms\.server|enrollInWorkflows|automations\.server|outreach/);
    // The only status side effects are the reservation and hold releases for Declined and Closed.
    expect(lifecycle).toContain('if (patch.status === "declined" || patch.status === "closed") {');
  });
  test("one shared rule names Waitlist as never automated", () => {
    expect([...NO_AUTOMATION_STATUSES]).toEqual(["waitlist"]);
    expect(isNoAutomationStatus("waitlist")).toBe(true);
    expect(isNoAutomationStatus(" Waitlist ")).toBe(true);
    for (const status of OLD_VALUES) expect(isNoAutomationStatus(status)).toBe(false);
  });
  test("New Applicant Follow-Up never enrolls and always stops a Waitlist applicant", () => {
    const automations = read("src/lib/automations.server.ts");
    expect(automations).toContain("if (lead && isNoAutomationStatus((lead as { status?: unknown }).status)) return { enrolled: 0 };");
    expect(automations).toContain("stopStatuses.includes(app.status) || isNoAutomationStatus(app.status)");
  });
  test("missing-items outreach and its auto-close never touch Waitlist, whatever the saved setting says", () => {
    expect(NEVER_STATUSES).toContain("waitlist");
    expect(readOutreachSettings({ statuses: ["new", "waitlist"] }).statuses).toEqual(["new"]);
  });
  test("FLEET is told there is no next step for a Waitlist applicant", () => {
    expect(read("src/lib/fleet-status.server.ts")).toContain('if (!app.deleted_at && isNoAutomationStatus(status)) return { step: "none", owner: "none"');
  });
  test("allowlisted jobs still do not name Waitlist", () => {
    for (const [path, list] of [
      ["src/lib/stalled-applications.ts", 'STALLED_STATUSES = ["new", "reviewing"]'],
      ["src/lib/fleet-review.ts", 'FLEET_REVIEW_STAGES = ["new", "reviewing", "complete"]'],
      ["src/lib/fleet-status.server.ts", 'OPEN_STAGES = ["partial", "new", "reviewing", "complete", "approved"]'],
      ["src/lib/lead-priorities.ts", 'ACTIVE_LEAD_STATUSES = ["new", "reviewing", "approved"]'],
      ["src/lib/application-edit-status.ts", 'APPLICANT_EDITABLE_STATUSES = ["partial", "new", "complete", "reviewing"]'],
    ] as const) expect(read(path)).toContain(list);
    const followup = read("src/lib/booking-followup.server.ts");
    expect(followup).toContain('.eq("status", "approved")');
    expect(followup).toContain('.in("status", ["new", "complete", "reviewing"])');
  });
});

describe("hourly recovery job", () => {
  const recovery = read("src/lib/wizard-recovery.server.ts");
  test("its status filter excludes waitlist on the 24h and 72h reads and on the claim", () => {
    expect(recovery).toContain("export const CLOSED_STATUS_FILTER = `(${[...CLOSED_RESUME_STATUSES, ...NO_AUTOMATION_STATUSES].join(\",\")})`;");
    expect(recovery.match(/\.not\("status", "in", CLOSED_STATUS_FILTER\)/g)?.length).toBe(3);
    expect(recovery).toContain("if (isClosedResumeStatus(row.status) || isNoAutomationStatus(row.status)) return false;");
  });
  test("the abandoned-draft read and the resume reminders only take Partial", () => {
    expect(recovery.match(/\.eq\("status", "partial"\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(read("src/lib/application-resume-reminders.functions.ts")).toContain('.eq("status", "partial")');
  });
});
