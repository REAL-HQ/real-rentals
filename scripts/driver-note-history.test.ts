// Driver note history: Contact Status changes, FLEET's audit notes and staff
// contact notes are read where they live and merged for display (Dec 7, 2026).
// In-memory fakes only. Nothing here reads or writes a real database.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeDb } from "./fleet-fake-db";
import {
  FLEET_NOTE_ACTIONS,
  contactNoteDraft,
  contactStatusDraft,
  fleetNoteDraft,
  mergeDriverNotes,
} from "../src/lib/driver-note-history";
import {
  loadContactNoteDrafts,
  loadFleetNoteDrafts,
  mergedProfileNotes,
  resolveDriverNotes,
} from "../src/lib/driver-note-history.server";
import { ContactNoteDetails } from "../src/components/admin/ContactNoteHistory";
import { ApplicantContactHistoryView } from "../src/components/admin/ApplicantContactHistoryView";
import type { ContactStatusState } from "../src/lib/contact-status";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const APP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FLEET = "FLEET (automated)";

const audit = (id: string, action: string, at: string, metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id,
  entity_type: "application",
  entity_id: APP,
  action,
  created_at: at,
  actor_user_id: null,
  actor_email: FLEET,
  metadata,
  ...extra,
});

function seeded() {
  return fakeDb({
    audit_log: [
      audit("a1", "contact_status.set", "2026-12-07T12:00:00Z", { from: { status: "new" }, to: { status: "voicemail", note: "Left a message" } }, { actor_email: "rosa@drivereal.com", actor_user_id: "u-rosa" }),
      audit("a2", "application.fleet_needs_staff", "2026-12-07T12:30:00Z", { decided_by: FLEET, reason: "License expires within 30 days", note: "Asked for the renewal receipt" }),
      audit("a3", "application.fleet_note", "2026-12-07T13:00:00Z", { decided_by: FLEET, note: "Texted the renewal link" }),
      audit("a4", "application.fleet_needs_staff_resolved", "2026-12-07T14:00:00Z", { decision_id: "d1", note: "Renewal seen" }, { actor_email: "dolmar@drivereal.com", actor_user_id: "u-dolmar" }),
      audit("a5", "application.fleet_approved", "2026-12-07T15:00:00Z", { decided_by: FLEET, reason: "Clean file" }),
      audit("a6", "application.lifecycle_step", "2026-12-07T15:00:01Z", { step: "approved" }),
      audit("a7", "application.fleet_note", "2026-12-07T16:00:00Z", { decided_by: FLEET, note: "Someone else" }, { entity_id: OTHER }),
    ],
    applicant_contact_notes: [
      { id: "n1", application_id: APP, body: "Called, will send income proof", author_label: "Rosa", created_at: "2026-12-07T13:19:00Z" },
      { id: "n2", application_id: OTHER, body: "Not this driver", author_label: "Rosa", created_at: "2026-12-07T13:20:00Z" },
    ],
    staff_schedules: [],
  });
}

describe("FLEET audit rows as notes", () => {
  test("the actions read are FLEET's five, and nothing else", () => {
    expect([...FLEET_NOTE_ACTIONS]).toEqual([
      "application.fleet_needs_staff",
      "application.fleet_needs_staff_resolved",
      "application.fleet_note",
      "application.fleet_approved",
      "application.fleet_declined",
    ]);
    expect(fleetNoteDraft({ id: "x", action: "application.lifecycle_step", created_at: "2026-12-07T12:00:00Z", metadata: { note: "no" } })).toBeNull();
  });

  test("a Needs Staff reason is FLEET's, with its note in the same line", () => {
    const d = fleetNoteDraft({ id: "a2", action: "application.fleet_needs_staff", created_at: "2026-12-07T12:30:00Z", actor_email: "someone@example.com", metadata: { reason: "Why", note: "And this" } });
    expect(d).toMatchObject({ id: "fleet:a2", source: "fleet", byFleet: true, actor: "FLEET", label: "Needs Staff", note: "Why\n\nAnd this", to: null });
    const same = fleetNoteDraft({ id: "a9", action: "application.fleet_needs_staff", created_at: "2026-12-07T12:30:00Z", metadata: { reason: "Why", note: "Why" } });
    expect(same?.note).toBe("Why");
  });

  test("a FLEET note reads metadata.note; approve and decline read their reason", () => {
    expect(fleetNoteDraft({ id: "a3", action: "application.fleet_note", created_at: "t", metadata: { note: " Texted " } })).toMatchObject({ label: "Note", note: "Texted", byFleet: true });
    expect(fleetNoteDraft({ id: "a5", action: "application.fleet_approved", created_at: "t", metadata: { reason: "Clean file" } })).toMatchObject({ label: "Approved", note: "Clean file", byFleet: true });
    expect(fleetNoteDraft({ id: "a8", action: "application.fleet_declined", created_at: "t", metadata: { reason: "Under 23", note: null } })).toMatchObject({ label: "Declined", note: "Under 23" });
  });

  test("an approval, decline or note with no text is left out", () => {
    expect(fleetNoteDraft({ id: "a5", action: "application.fleet_approved", created_at: "t", metadata: {} })).toBeNull();
    expect(fleetNoteDraft({ id: "a5", action: "application.fleet_declined", created_at: "t", metadata: { reason: "  " } })).toBeNull();
    expect(fleetNoteDraft({ id: "a5", action: "application.fleet_note", created_at: "t", metadata: null })).toBeNull();
  });

  test("clearing a flag is the staff member's line, not FLEET's", () => {
    const d = fleetNoteDraft({ id: "a4", action: "application.fleet_needs_staff_resolved", created_at: "t", actor_user_id: "u-dolmar", actor_email: "dolmar@drivereal.com", metadata: { note: "Renewal seen" } });
    expect(d).toMatchObject({ byFleet: false, actor: "dolmar@drivereal.com", actorUserId: "u-dolmar", label: "Needs Staff Cleared", note: "Renewal seen" });
    expect(fleetNoteDraft({ id: "a4", action: "application.fleet_needs_staff_resolved", created_at: "t", metadata: { note: null } })).toMatchObject({ label: "Needs Staff Cleared", note: null });
  });
});

describe("merge order and duplicates", () => {
  const status = contactStatusDraft({ id: "s1", created_at: "2026-12-07T12:00:00Z", actor_email: "rosa@drivereal.com", metadata: { to: { status: "voicemail", note: "Left a message" } } });
  const fleet = fleetNoteDraft({ id: "f1", action: "application.fleet_note", created_at: "2026-12-07T13:00:00Z", metadata: { note: "Texted" } })!;
  const note = contactNoteDraft({ id: "n1", body: "Called", authorLabel: "Rosa", createdAt: "2026-12-07T13:19:00Z" });

  test("newest first across all three sources, whatever order they arrive in", () => {
    expect(mergeDriverNotes([status], [fleet], [note]).map((r) => r.id)).toEqual(["note:n1", "fleet:f1", "status:s1"]);
    expect(mergeDriverNotes([note], [status], [fleet]).map((r) => r.id)).toEqual(["note:n1", "fleet:f1", "status:s1"]);
  });

  test("the same stored row is listed once", () => {
    expect(mergeDriverNotes([fleet, fleet], [fleet])).toHaveLength(1);
  });

  test("one action that wrote the same words to two stores shows once, the audit line kept", () => {
    const viaStatus = contactStatusDraft({ id: "s2", created_at: "2026-12-07T13:19:05Z", actor_email: "rosa@drivereal.com", metadata: { to: { status: "contacted", note: "Called" } } });
    const out = mergeDriverNotes([viaStatus], [note]);
    expect(out.map((r) => r.id)).toEqual(["status:s2"]);
    // Same words from FLEET and from staff are two people saying it: both stay.
    const fleetSame = fleetNoteDraft({ id: "f2", action: "application.fleet_note", created_at: "2026-12-07T13:19:10Z", metadata: { note: "called" } })!;
    expect(mergeDriverNotes([fleetSame], [note])).toHaveLength(2);
    // Same words an hour apart are two notes.
    const later = contactNoteDraft({ id: "n3", body: "Called", authorLabel: "Rosa", createdAt: "2026-12-07T14:30:00Z" });
    expect(mergeDriverNotes([viaStatus], [later])).toHaveLength(2);
    // Two notes in one store with the same words are both kept: nothing is hidden within a store.
    const twin = contactNoteDraft({ id: "n4", body: "Called", authorLabel: "Rosa", createdAt: "2026-12-07T13:19:30Z" });
    expect(mergeDriverNotes([note, twin])).toHaveLength(2);
  });

  test("empty in, empty out", () => {
    expect(mergeDriverNotes()).toEqual([]);
    expect(mergeDriverNotes([], [], [])).toEqual([]);
  });
});

describe("reading the sources", () => {
  test("only this applicant's FLEET rows, FLEET labeled, the flag clear under the staff name", async () => {
    const db = seeded();
    const fleet = await loadFleetNoteDrafts(db as never, APP);
    expect(fleet.map((r) => r.id).sort()).toEqual(["fleet:a2", "fleet:a3", "fleet:a4", "fleet:a5"]);
    const rows = await resolveDriverNotes(db as never, db, [fleet, await loadContactNoteDrafts(db as never, APP)]);
    expect(rows.map((r) => [r.label, r.author])).toEqual([
      ["Approved", "FLEET"],
      ["Needs Staff Cleared", "Dolmar"],
      ["Note", "Rosa"],
      ["Note", "FLEET"],
      ["Needs Staff", "FLEET"],
    ]);
    expect(rows.find((r) => r.id === "note:n1")?.note).toBe("Called, will send income proof");
  });

  test("a missing table or a failed read gives an empty list, not an error", async () => {
    const db = fakeDb({ audit_log: [] }, { missing: ["applicant_contact_notes", "audit_log"] });
    expect(await loadFleetNoteDrafts(db as never, APP)).toEqual([]);
    expect(await loadContactNoteDrafts(db as never, APP)).toEqual([]);
    const broken = { from: () => { throw new Error("down"); } };
    expect(await loadFleetNoteDrafts(broken as never, APP)).toEqual([]);
    expect(await loadContactNoteDrafts(broken as never, APP)).toEqual([]);
  });

  test("nothing is written by any read", async () => {
    const db = seeded();
    const before = JSON.stringify(db.state);
    await mergedProfileNotes(db as never, db, APP, []);
    await loadFleetNoteDrafts(db as never, APP);
    await loadContactNoteDrafts(db as never, APP);
    expect(JSON.stringify(db.state)).toBe(before);
    const server = read("src/lib/driver-note-history.server.ts");
    expect(server).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  test("the profile list: contact notes, FLEET notes and Contact Status notes, newest first", async () => {
    const db = seeded();
    const stored = [{ id: "n1", body: "Called, will send income proof", authorLabel: "Rosa", createdAt: "2026-12-07T13:19:00Z" }];
    const out = await mergedProfileNotes(db as never, db, APP, stored);
    expect(out.map((e) => [e.id, e.authorLabel, e.label])).toEqual([
      ["fleet:a5", "FLEET", "Approved"],
      ["fleet:a4", "Dolmar", "Needs Staff Cleared"],
      ["n1", "Rosa", null],
      ["fleet:a3", "FLEET", "Note"],
      ["fleet:a2", "FLEET", "Needs Staff"],
      ["status:a1", "Rosa", "Contact Status"],
    ]);
    // A driver with nothing on file gets an empty list.
    expect(await mergedProfileNotes(fakeDb({ audit_log: [], staff_schedules: [] }) as never, null, APP, [])).toEqual([]);
  });
});

describe("staff gate and wiring", () => {
  test("both server functions check staff before any read", () => {
    const status = read("src/lib/contact-status.functions.ts");
    const history = status.slice(status.indexOf("export const getContactStatusHistory"));
    expect(history.indexOf("await requireStaff(context.userId)")).toBeGreaterThan(-1);
    expect(history.indexOf("await requireStaff(context.userId)")).toBeLessThan(history.indexOf("supabaseAdmin"));
    expect(history).toContain("loadFleetNoteDrafts");
    expect(history).toContain("loadContactNoteDrafts");
    const notes = read("src/lib/applicant-contact-notes.functions.ts");
    const list = notes.slice(notes.indexOf("export const listApplicantContactNotes"), notes.indexOf("export const addApplicantContactNote"));
    expect(notes).toContain("await requireStaff(userId)");
    expect(list.indexOf("await gate(context.userId)")).toBeLessThan(list.indexOf("mergedProfileNotes"));
    // Before the table exists the profile keeps its legacy notes box.
    expect(list).toContain("if (!list.installed) return list;");
  });

  test("FLEET's writers are unchanged: they still write only the audit row and the profile line", () => {
    const fleet = read("src/lib/fleet-review.server.ts");
    expect(fleet).not.toContain("applicant_contact_notes");
    expect(fleet).toContain('action: "application.fleet_note"');
    expect(fleet).toContain('action: "application.fleet_needs_staff"');
  });

  test("the Status tooltip is untouched", () => {
    expect(read("src/lib/driver-status-display.ts")).toContain("`FLEET: ${");
  });
});

describe("what staff see", () => {
  const state: ContactStatusState = { status: "voicemail", note: "Left a message", followUpOn: null, changedAt: "2026-12-07T12:00:00Z", changedBy: null } as ContactStatusState;
  const details = (history: any[] | null) =>
    renderToStaticMarkup(h(ContactNoteDetails, { state, history, canAddNote: false, note: "", saving: false, onNote: () => {}, onSave: () => {} }));

  test("the popover lists a FLEET line with FLEET and its label, and Latest Note is the newest of all sources", () => {
    const html = details([
      { id: "fleet:a2", source: "fleet", at: "2026-12-07T12:30:00Z", actor: "FLEET", author: "FLEET", byFleet: true, from: null, to: null, label: "Needs Staff", note: "License expires within 30 days", followUpOn: null },
      { id: "status:a1", source: "contact_status", at: "2026-12-07T12:00:00Z", actor: "rosa@drivereal.com", author: "Rosa DeJesus", byFleet: false, from: "new", to: "voicemail", label: null, note: "Left a message", followUpOn: null },
    ]);
    expect(html).toContain("FLEET · Needs Staff");
    expect(html).toContain("Rosa DeJesus · Voicemail");
    const latest = html.slice(html.indexOf("data-contact-status-latest-head"), html.indexOf("data-contact-status-history"));
    expect(latest).toContain(">FLEET<");
    expect(latest).toContain("License expires within 30 days");
    expect(latest).not.toContain("Left a message");
  });

  test("when the newest line is the Contact Status change, Latest Note stays the saved status note", () => {
    const html = details([
      { id: "status:a1", source: "contact_status", at: "2026-12-07T12:00:00Z", actor: "rosa@drivereal.com", author: "Rosa DeJesus", byFleet: false, from: "new", to: "voicemail", label: null, note: "Left a message", followUpOn: null },
    ]);
    const latest = html.slice(html.indexOf("data-contact-status-latest-head"), html.indexOf("data-contact-status-history"));
    expect(latest).toContain("Left a message");
  });

  test("empty states are unchanged", () => {
    expect(details([])).toContain("No Earlier Notes");
    expect(details(null)).toContain("Loading notes");
    const empty = renderToStaticMarkup(
      h(ApplicantContactHistoryView, { legacyNotes: null, showPreviousNotes: true, entries: [], draft: "", saving: false, onDraft: () => {}, onAdd: () => {} }),
    );
    expect(empty).toContain("No Notes Yet");
  });

  test("the profile shows a FLEET line with FLEET and its label; a stored contact note reads as before", () => {
    const html = renderToStaticMarkup(
      h(ApplicantContactHistoryView, {
        legacyNotes: null,
        showPreviousNotes: true,
        entries: [
          { id: "fleet:a2", body: "License expires within 30 days", authorLabel: "FLEET", createdAt: "2026-12-07T12:30:00Z", source: "fleet", label: "Needs Staff" },
          { id: "n1", body: "Called", authorLabel: "Rosa", createdAt: "2026-12-07T13:19:00Z" },
        ],
        draft: "",
        saving: false,
        onDraft: () => {},
        onAdd: () => {},
      }),
    );
    expect(html).toContain("· FLEET · Needs Staff<");
    expect(html).toContain("· Rosa<");
    expect(html).toContain("License expires within 30 days");
  });
});
