// Auto-reopen (Dolmar, Dec 1 2026): a Closed lead (Declined or Unqualified) who
// applies again goes back to New. Inbound texts and calls alone never reopen.
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REOPEN_ACTOR_LABEL, reappliedDateLabel, reappliedNote, reopenClosedContact } from "@/lib/contact-reopen.server";

const src = (p: string) => readFileSync(p, "utf8");

function fakeAdmin(rows: any[]) {
  const updates: any[] = [];
  const from = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let patch: any = null;
    const q: any = {
      select: () => q,
      is: (c: string, v: any) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      eq: (c: string, v: any) => { filters.push((r) => r[c] === v); return q; },
      update: (p: any) => { patch = p; return q; },
      maybeSingle: () => Promise.resolve({ data: rows.filter((r) => filters.every((f) => f(r)))[0] ?? null, error: null }),
      then: (res: any, rej: any) => {
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (patch) { for (const r of hit) Object.assign(r, patch); updates.push({ table, patch, n: hit.length }); }
        return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null }).then(res, rej);
      },
    };
    return q;
  };
  return { from, updates };
}
const NOW = new Date("2026-12-01T22:00:00.000Z"); // 5 PM ET
const base = { full_name: "Pat Sample", contact_status_note: "Not a fit", contact_follow_up_on: null, deleted_at: null };

describe("reopenClosedContact", () => {
  test("note label is Mon D, YYYY on the Eastern calendar", () => {
    expect(reappliedNote(NOW)).toBe("Reapplied on Dec 1, 2026");
    expect(reappliedDateLabel(new Date("2026-12-02T03:30:00.000Z"))).toBe("Dec 1, 2026"); // 10:30 PM ET Dec 1
  });
  test.each(["declined", "unqualified"])("%s goes back to New with the note, and the audit keeps the old state", async (status) => {
    const rows = [{ id: "a1", ...base, contact_status: status }];
    const admin = fakeAdmin(rows);
    const audits: any[] = [];
    const ok = await reopenClosedContact(admin, "a1", { source: "step1_resubmit", now: NOW, audit: async (actor, entry) => { audits.push({ actor, entry }); } });
    expect(ok).toBe(true);
    expect(rows[0]).toMatchObject({ contact_status: "new", contact_status_note: "Reapplied on Dec 1, 2026", contact_follow_up_on: null, contact_status_by: null });
    expect(audits).toHaveLength(1);
    expect(audits[0].actor.email).toBe(REOPEN_ACTOR_LABEL);
    expect(audits[0].actor.email).toBe("System (reapplied)");
    expect(audits[0].actor.userId).toBeNull();
    expect(audits[0].entry).toMatchObject({ action: "contact_status.set", entityType: "application", entityId: "a1" });
    expect(audits[0].entry.metadata.from).toMatchObject({ status, note: "Not a fit" });
    expect(audits[0].entry.metadata.to).toMatchObject({ status: "new", note: "Reapplied on Dec 1, 2026" });
  });
  test("any other status, a deleted row or a missing row is left alone", async () => {
    for (const s of ["new", "follow_up", "interested", "unresponsive", "contacted"]) {
      const rows = [{ id: "a1", ...base, contact_status: s }];
      const audits: any[] = [];
      expect(await reopenClosedContact(fakeAdmin(rows), "a1", { source: "step1_resubmit", now: NOW, audit: async (...a) => { audits.push(a); } })).toBe(false);
      expect(rows[0].contact_status).toBe(s);
      expect(audits).toHaveLength(0);
    }
    expect(await reopenClosedContact(fakeAdmin([{ id: "a1", ...base, contact_status: "declined", deleted_at: "2026-11-01" }]), "a1", { source: "step1_resubmit" })).toBe(false);
    expect(await reopenClosedContact(fakeAdmin([]), "zzz", { source: "step1_resubmit" })).toBe(false);
    expect(await reopenClosedContact(fakeAdmin([]), null, { source: "step1_resubmit" })).toBe(false);
  });
  test("a staff change between the read and the write wins (guarded update)", async () => {
    const rows = [{ id: "a1", ...base, contact_status: "declined" }];
    const admin: any = fakeAdmin(rows);
    const realFrom = admin.from;
    // flip the row to Follow-Up after the read, before the guarded update
    let reads = 0;
    admin.from = (t: string) => {
      const q = realFrom(t);
      const m = q.maybeSingle;
      q.maybeSingle = async () => { const r = await m(); reads++; if (reads === 1) rows[0].contact_status = "follow_up"; return r; };
      return q;
    };
    expect(await reopenClosedContact(admin, "a1", { source: "step1_resubmit", now: NOW, audit: async () => {} })).toBe(false);
    expect(rows[0].contact_status).toBe("follow_up");
  });
  test("a failing audit or database never throws into the applicant's submission", async () => {
    const boom: any = { from: () => { throw new Error("db down"); } };
    expect(await reopenClosedContact(boom, "a1", { source: "step1_resubmit" })).toBe(false);
  });
});

describe("reopen paths", () => {
  const app = src("src/lib/applications.functions.ts");
  test("Step 1 resubmit and new application after a closed or declined one (same email only)", () => {
    expect(app).toMatch(/source = reapplyOf \? "step1_new_application" : "step1_resubmit"/);
    expect(app).toMatch(/reopenClosedContact\(supabaseAdmin, primaryId, \{ source \}\)/);
    expect(app).toMatch(/reopenClosedContact\(supabaseAdmin, existing\.id, \{ source \}\)/);
    // the phone-match, email-differs branch returns before the reopen call
    expect(app.indexOf("phone_match_email_differs")).toBeLessThan(app.indexOf("step1_resubmit"));
    const identityConflict = app.slice(app.indexOf("if (!sameEmail) {"), app.indexOf("// Same email. Resume it only"));
    expect(identityConflict).not.toMatch(/reopenClosedContact/);
  });
  test("finishing the application through the applicant's own link reopens before follow-up enrollment", () => {
    const at = app.indexOf('source: "application_submitted"');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(app.indexOf('trigger: "application_submitted"'));
  });
  test("duplicate merge reopens a Closed primary when a newer submission is folded in", () => {
    expect(app).toMatch(/source: "duplicate_merge"/);
    expect(app).toMatch(/isClosedContactStatus\(\(primary as any\)\.contact_status\)/);
  });
  test("inbound texts and calls never reopen, and DNC is untouched", () => {
    for (const f of ["src/lib/sms-inbound.server.ts", "src/lib/quo-events.server.ts", "src/routes/api/public/sms/inbound.ts", "src/routes/api/public/sms/quo.ts", "src/lib/inbound-email.server.ts"]) {
      expect(src(f)).not.toMatch(/contact-reopen/);
    }
    expect(src("src/lib/contact-reopen.server.ts")).not.toMatch(/dnc\.server|dnc_list|isDncSuppressed/);
  });
});
