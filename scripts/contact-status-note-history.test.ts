// Contact and Status popups share one note history (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fmtActivityStamp } from "../src/lib/date-format";
import { contactHistoryAuthor, latestNoteHeading } from "../src/lib/contact-status";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("history author and heading", () => {
  test("staff emails become a short name, and FLEET stays FLEET", () => {
    expect(contactHistoryAuthor("rosa@drivereal.com")).toBe("Rosa");
    expect(contactHistoryAuthor("dolmar.cross@drivereal.com")).toBe("Dolmar Cross");
    expect(contactHistoryAuthor("FLEET (automated)", true)).toBe("FLEET");
    expect(contactHistoryAuthor("FLEET (automated)")).toBe("FLEET");
    expect(contactHistoryAuthor(null, true)).toBe("FLEET");
    expect(contactHistoryAuthor(null)).toBe("Staff");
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
    expect(fn).toContain(".limit(200)");
    expect(fleet).toContain("to: { status: next.status, note: next.note, follow_up_on: next.followUpOn }");
    expect(fn).not.toMatch(/CREATE TABLE|ADD COLUMN/);
  });
});
