// Contact and Status popups share one note history (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fmtActivityStamp } from "../src/lib/date-format";
import {
  FLEET_CONTACT_ACTOR_ID,
  contactHistoryAuthor,
  latestNoteHeading,
  staffNameFromMetadata,
  type ContactStatusState,
} from "../src/lib/contact-status";
import { loadContactAuthorNames } from "../src/lib/contact-status.functions";
import { ContactNoteDetails } from "../src/components/admin/ContactNoteHistory";
import { LeadCardBody } from "../src/components/admin/LeadCardBody";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const STAFF_NAMES = [
  { userId: "staff-1", email: "staff.one@example.com", name: "DOLMAR CROSS" },
  { staffKey: "rosa", name: "Rosa DeJesus" },
  { staffKey: "dolmar", name: "Dolmar Cross" },
];

describe("history author and heading", () => {
  test("staff emails become a short name, and FLEET stays FLEET", () => {
    expect(contactHistoryAuthor("rosa@drivereal.com")).toBe("Rosa");
    expect(contactHistoryAuthor("dolmar.cross@drivereal.com")).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("FLEET (automated)", true)).toBe("FLEET");
    expect(contactHistoryAuthor("FLEET (automated)")).toBe("FLEET");
    expect(contactHistoryAuthor(null, true)).toBe("FLEET");
    expect(contactHistoryAuthor(null)).toBe("Staff");
  });

  test("a staff profile is the full name, by user id first and then by email", () => {
    expect(contactHistoryAuthor("staff.one@example.com", false, STAFF_NAMES, "staff-1")).toBe("Dolmar Cross");
    expect(
      contactHistoryAuthor("staff.one@example.com", false, [
        { email: "staff.one@example.com", name: "Mailbox Name" },
        { userId: "staff-1", name: "Dolmar Cross" },
      ], "staff-1"),
    ).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("staff.one@example.com", false, STAFF_NAMES)).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("rosa@example.com", false, STAFF_NAMES)).toBe("Rosa DeJesus");
    expect(contactHistoryAuthor("dolmarcross@example.com", false, STAFF_NAMES)).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("dolmarcross@example.com", true, STAFF_NAMES, "staff-1")).toBe("FLEET");
    expect(contactHistoryAuthor("dolmarcross@example.com")).toBe("Dolmarcross");
    expect(contactHistoryAuthor(null, false, [{ userId: "staff-1", name: "  " }], "staff-1")).toBe("Staff");
    expect(contactHistoryAuthor("DOLMAR CROSS")).toBe("Dolmar Cross");
  });

  test("the account name is full_name, else first and last", () => {
    expect(staffNameFromMetadata({ full_name: "Dolmar Cross" })).toBe("Dolmar Cross");
    expect(staffNameFromMetadata({ first_name: "dolmar", last_name: "cross" })).toBe("dolmar cross");
    expect(staffNameFromMetadata({ name: "" })).toBeNull();
    expect(staffNameFromMetadata(null)).toBeNull();
  });

  test("the history loader matches the account by user id and keeps FLEET off that list", async () => {
    const seen: string[] = [];
    const names = await loadContactAuthorNames(
      {
        auth: {
          admin: {
            getUserById: async (id: string) => {
              seen.push(id);
              if (id !== "staff-1") return { data: { user: null } };
              return { data: { user: { email: "staff.one@example.com", user_metadata: { first_name: "Dolmar", last_name: "Cross" } } } };
            },
          },
        },
      },
      {
        from: (table: string) => ({
          select: async () => ({
            data: table === "staff_schedules" ? [{ staff_key: "rosa", display_name: "Rosa DeJesus" }] : [],
            error: null,
          }),
        }),
      },
      ["staff-1", FLEET_CONTACT_ACTOR_ID, "staff-1"],
    );
    expect(seen).toEqual(["staff-1"]);
    expect(contactHistoryAuthor("staff.one@example.com", false, names, "staff-1")).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("rosa@example.com", false, names)).toBe("Rosa DeJesus");
  });

  test("the Latest Note title puts date, time ET and author on one line", () => {
    const at = "2026-12-01T19:47:00Z";
    const line = latestNoteHeading({ at, author: "Rosa" }, fmtActivityStamp);
    expect(line.startsWith("Latest Note · ")).toBe(true);
    expect(line).toContain("ET");
    expect(line.endsWith(" · Rosa")).toBe(true);
    expect(line).not.toMatch(/\u2014/);
  });
});

describe("shared panel wiring", () => {
  const cell = read("src/components/admin/ContactStatusCell.tsx");
  const status = read("src/components/admin/ApplicationStatusCell.tsx");
  const panel = read("src/components/admin/ContactNoteHistory.tsx");
  const fn = read("src/lib/contact-status.functions.ts");
  const fleet = read("src/lib/fleet-contact-status.server.ts");
  const drivers = read("src/components/admin/DriversPanel.tsx");

  test("both popups use the same wider notes panel and history", () => {
    expect(cell).toContain("ContactNotePanel");
    expect(cell).toContain("CONTACT_NOTE_POPOVER_CLASS");
    expect(status).toContain("ContactNotePanel");
    expect(status).toContain("CONTACT_NOTE_POPOVER_CLASS");
    expect(panel).toContain("Note History");
    expect(panel).toContain("getContactStatusHistory");
    expect(panel).toContain("fmtActivityStamp");
    expect(panel).toContain("Add A Note");
    expect(panel).not.toContain("<select");
    expect(panel).not.toMatch(/\u2014/);
  });

  test("the Status popup keeps the existing lifecycle guards and listbox options", () => {
    expect(status).toContain("driverListStatusMenu");
    expect(status).toContain("ACTIVATE_FROM_LIST");
    expect(status).toContain('role="option"');
    expect(status).toContain('aria-label="Application Status"');
    expect(drivers).toContain("ApplicationStatusCell");
    expect(drivers).toContain("applicationStatusChoiceDisabled");
    expect(drivers).toContain('status === "approved"');
    expect(drivers).toContain('status === "closed"');
  });

  test("staff and FLEET writes already store the note on the audit row, with no new migration", () => {
    expect(fn).toContain('action: "contact_status.set"');
    expect(fn).toContain("to: { status: next.status, note: next.note, follow_up_on: next.followUpOn }");
    expect(fn).toContain("requireStaff");
    expect(fn).toContain('.eq("action", "contact_status.set")');
    expect(fn).toContain("actor_user_id");
    expect(fn).toContain("loadContactAuthorNames");
    expect(fn).toContain("context.supabase");
    expect(fn).toContain(".limit(200)");
    expect(fleet).toContain("to: { status: next.status, note: next.note, follow_up_on: next.followUpOn }");
    expect(fn).not.toMatch(/CREATE TABLE|ADD COLUMN/);
    expect(fn).not.toMatch(/DISABLE ROW LEVEL|service_role/);
  });
});

const NOTE_STATE: ContactStatusState = {
  status: "voicemail",
  note: "Left a message about the weekly rate.",
  followUpOn: "2026-12-03",
  changedAt: "2026-12-01T19:47:00Z",
  changedBy: "staff-1",
};

describe("popover and lead card show the full name", () => {
  test("Latest Note and Note History use the resolved name, and FLEET stays FLEET", () => {
    const html = renderToStaticMarkup(
      h(ContactNoteDetails, {
        state: NOTE_STATE,
        history: [
          {
            at: "2026-12-01T19:47:00Z",
            actor: "staff.one@example.com",
            author: "Dolmar Cross",
            byFleet: false,
            from: "new",
            to: "voicemail",
            note: "Left a message about the weekly rate.",
            followUpOn: "2026-12-03",
          },
          {
            at: "2026-12-01T15:00:00Z",
            actor: "FLEET",
            author: "FLEET",
            byFleet: true,
            from: null,
            to: "attempted",
            note: "No answer on the first call.",
            followUpOn: null,
          },
        ],
        canAddNote: false,
        note: "",
        saving: false,
        onNote: () => {},
        onSave: () => {},
      }),
    );
    expect(html).toContain("data-contact-status-note-author");
    expect(html).toContain("Dolmar Cross");
    expect(html).toContain("FLEET");
    expect(html).not.toContain("Dolmarcross");
    expect(html).not.toContain("staff.one@example.com");
  });

  test("a lead card uses the same full name, and a FLEET note stays FLEET", () => {
    const lead = {
      bucket: "today" as const,
      contact_status: "voicemail",
      priority: "Medium",
      contactLabel: "Voicemail",
      created_at: "2026-12-01T15:00:00Z",
      contact_status_at: "2026-12-01T19:47:00Z",
      contact_follow_up_on: "2026-12-03",
      contact_status_note: "Left a message about the weekly rate.",
    };
    const staff = renderToStaticMarkup(
      h(LeadCardBody, {
        lead: { ...lead, contact_status_by: "staff-1", contact_author_name: "DOLMAR CROSS" },
        today: "2026-12-02",
        name: "Applicant",
        displayName: "Applicant",
        status: null,
        actions: null,
      }),
    );
    expect(staff).toContain(">Dolmar Cross:<");
    expect(staff).not.toContain("Dolmarcross");
    const fleet = renderToStaticMarkup(
      h(LeadCardBody, {
        lead: {
          ...lead,
          contact_status_by: FLEET_CONTACT_ACTOR_ID,
          contact_author_name: "Dolmar Cross",
        },
        today: "2026-12-02",
        name: "Applicant",
        displayName: "Applicant",
        status: null,
        actions: null,
      }),
    );
    expect(fleet).toContain(">FLEET:<");
    expect(fleet).not.toContain("Dolmar Cross");
  });
});
