// FLEET keeps Contact Status, Latest Note and Next Follow-Up up to date
// (POST /api/public/fleet/contact-status), and the status read returns them.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
import { fakeDb, KEY, req } from "./fleet-fake-db";
const cs = await import("@/lib/fleet-contact-status.server");
const st = await import("@/lib/fleet-status.server");
const lib = await import("@/lib/contact-status");

const L1 = "11111111-1111-4111-8111-111111111111";
const L2 = "22222222-2222-4222-8222-222222222222";
const STAFF_ID = "99999999-9999-4999-8999-999999999999";
const env = { FLEET_API_KEY: KEY };
// Tue Dec 1, 2026 at 6:00 PM ET
const NOW = new Date("2026-12-01T23:00:00Z");
const EARLIER = "2026-12-01T21:00:00Z";

const app = (id: string, extra: Record<string, any> = {}) => ({ id, full_name: `Test ${id.slice(0, 4)}`, email: null, phone: null, status: "new", created_at: "2026-11-10T12:00:00Z", deleted_at: null, contact_status: "new", contact_status_note: null, contact_follow_up_on: null, contact_status_at: null, contact_status_by: null, ...extra });
function seed(rows: any[] = [app(L1)], extra: Record<string, any[]> = {}) {
  return fakeDb({ applications: rows, audit_log: [], fleet_review_decisions: [], ...extra });
}
async function call(db: any, body: any, opts: { now?: Date; key?: string | null; failAudit?: boolean } = {}) {
  const audits: any[] = [];
  const res = await cs.handleFleetContactStatus(req(body, opts.key === undefined ? KEY : opts.key), {
    admin: db, env, now: () => opts.now ?? NOW,
    audit: async (e) => {
      if (opts.failAudit) throw new Error("audit down");
      audits.push(e);
      db.state.audit_log.push({ entity_type: e.entityType, entity_id: e.entityId, action: e.action, metadata: e.metadata, created_at: new Date().toISOString() });
    },
  });
  return { status: res.status, json: (await res.json()) as any, audits };
}
const row = (db: any, id = L1) => db.state.applications.find((r: any) => r.id === id);

describe("auth and shape", () => {
  test("no key or a wrong key is refused", async () => {
    expect((await call(seed(), { lead_id: L1, status: "attempted", note: "x" }, { key: null })).status).toBe(401);
    expect((await call(seed(), { lead_id: L1, status: "attempted", note: "x" }, { key: "wrong-key-wrong-key-wrong-key" })).status).toBe(401);
  });
  test("bad lead id, status, note, dates and keys are 400", async () => {
    const db = seed();
    expect((await call(db, { lead_id: "nope", status: "attempted", note: "x" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "nonsense", note: "x" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted", note: "   " })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted", note: "x".repeat(1001) })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "follow_up", note: "x", follow_up_on: "12/03/2026" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted", note: "x", event_at: "yesterday-ish" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted", note: "x", if_unchanged_since: "bad" })).status).toBe(400);
    expect((await call(db, { lead_id: L1, status: "attempted", note: "x", idempotency_key: "k".repeat(121) })).status).toBe(400);
    expect(row(db).contact_status).toBe("new");
  });
  test("unknown lead is 404, a deleted one is 409", async () => {
    expect((await call(seed(), { lead_id: L2, status: "attempted", note: "x" })).status).toBe(404);
    const db = seed([app(L1, { deleted_at: "2026-11-20T00:00:00Z" })]);
    const r = await call(db, { lead_id: L1, status: "attempted", note: "x" });
    expect(r.status).toBe(409);
  });
});

describe("what FLEET may set", () => {
  for (const s of ["interested", "declined", "unqualified", "new"]) {
    test(`${s} is staff only: 403, nothing written`, async () => {
      const db = seed();
      const r = await call(db, { lead_id: L1, status: s, note: "x" });
      expect(r.status).toBe(403);
      expect(r.json.reason).toBe("staff_only");
      expect(r.json.error).toContain("Staff keep");
      expect(row(db).contact_status).toBe("new");
      expect(r.audits.length).toBe(0);
    });
  }
  test("the six allowed statuses save with the five contact columns", async () => {
    for (const [s, extra] of [["attempted", {}], ["voicemail", {}], ["contacted", {}], ["follow_up", { follow_up_on: "2026-12-03" }], ["documents", {}], ["unresponsive", {}]] as const) {
      const db = seed();
      const r = await call(db, { lead_id: L1, status: s, note: "Left a voicemail about the license.", ...extra });
      expect(r.status).toBe(201);
      expect(row(db).contact_status).toBe(s);
      expect(row(db).contact_status_note).toBe("Left a voicemail about the license.");
      expect(row(db).contact_status_by).toBe(lib.FLEET_CONTACT_ACTOR_ID);
      expect(row(db).contact_status_at).toBe(NOW.toISOString());
    }
  });
  test("writes the contact columns only: applications.status and everything else stay", async () => {
    const db = seed([app(L1, { status: "reviewing", full_name: "Keep Me", weekly_rent: 300 })]);
    const before = JSON.parse(JSON.stringify(row(db)));
    const r = await call(db, { lead_id: L1, status: "contacted", note: "Spoke with them about pickup." });
    expect(r.status).toBe(201);
    const after = row(db);
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort();
    expect(changed).toEqual(["contact_follow_up_on", "contact_status", "contact_status_at", "contact_status_by", "contact_status_note"]);
    expect(after.status).toBe("reviewing");
  });
});

describe("follow-up date", () => {
  test("Follow-Up needs a date, and the date has to be after today", async () => {
    const db = seed();
    const none = await call(db, { lead_id: L1, status: "follow_up", note: "Asked us to call later." });
    expect(none.status).toBe(400);
    expect(none.json.error).toContain("follow-up date is needed");
    const today = await call(db, { lead_id: L1, status: "follow_up", note: "Call later.", follow_up_on: "2026-12-01" });
    expect(today.status).toBe(400);
    expect(row(db).contact_status).toBe("new");
    const ok = await call(db, { lead_id: L1, status: "follow_up", note: "Call later.", follow_up_on: "2026-12-04" });
    expect(ok.status).toBe(201);
    expect(row(db).contact_follow_up_on).toBe("2026-12-04");
  });
  test("Contacted with no date defaults to the next business day (Tue -> Wed, Fri -> Mon)", async () => {
    const db = seed();
    expect((await call(db, { lead_id: L1, status: "contacted", note: "Spoke with them." })).status).toBe(201);
    expect(row(db).contact_follow_up_on).toBe("2026-12-02");
    const fri = new Date("2026-12-04T17:00:00Z");
    const db2 = seed();
    await call(db2, { lead_id: L1, status: "contacted", note: "Spoke with them." }, { now: fri });
    expect(row(db2).contact_follow_up_on).toBe("2026-12-07");
  });
  test("Contacted keeps a later date already on the lead, and takes a date sent", async () => {
    const db = seed([app(L1, { contact_status: "voicemail", contact_follow_up_on: "2026-12-10", contact_status_at: "2026-12-01T10:00:00Z", contact_status_by: STAFF_ID })]);
    await call(db, { lead_id: L1, status: "contacted", note: "Spoke with them.", event_at: "2026-12-01T22:00:00Z" });
    expect(row(db).contact_follow_up_on).toBe("2026-12-10");
    const db2 = seed();
    await call(db2, { lead_id: L1, status: "contacted", note: "Spoke with them.", follow_up_on: "2026-12-08" });
    expect(row(db2).contact_follow_up_on).toBe("2026-12-08");
  });
  test("Attempted and Voicemail get no default date", async () => {
    const db = seed();
    await call(db, { lead_id: L1, status: "voicemail", note: "Left a message." });
    expect(row(db).contact_follow_up_on).toBeNull();
  });
});

describe("never over a newer change", () => {
  const staffRow = () => app(L1, { contact_status: "contacted", contact_status_note: "Rosa spoke with him.", contact_follow_up_on: "2026-12-03", contact_status_at: "2026-12-01T22:00:00Z", contact_status_by: STAFF_ID });
  test("a staff change later than the event is refused with 409", async () => {
    const db = seed([staffRow()]);
    const r = await call(db, { lead_id: L1, status: "documents", note: "Sent a text.", event_at: "2026-12-01T21:30:00Z" });
    expect(r.status).toBe(409);
    expect(r.json.reason).toBe("newer_staff_change");
    expect(r.json.changed_by).toBe("staff");
    expect(row(db).contact_status).toBe("contacted");
    expect(row(db).contact_status_note).toBe("Rosa spoke with him.");
  });
  test("an event after the staff change goes through", async () => {
    const db = seed([staffRow()]);
    const r = await call(db, { lead_id: L1, status: "documents", note: "Sent the document link.", event_at: "2026-12-01T22:30:00Z" });
    expect(r.status).toBe(201);
    expect(row(db).contact_status).toBe("documents");
  });
  test("an event time in the future counts as now", async () => {
    const db = seed([staffRow()]);
    const r = await call(db, { lead_id: L1, status: "documents", note: "Sent.", event_at: "2030-01-01T00:00:00Z" });
    expect(r.status).toBe(201);
    expect(row(db).contact_status_at).toBe(NOW.toISOString());
  });
  test("if_unchanged_since must match what FLEET last read", async () => {
    const db = seed([staffRow()]);
    const bad = await call(db, { lead_id: L1, status: "documents", note: "Sent.", if_unchanged_since: "2026-12-01T20:00:00Z" });
    expect(bad.status).toBe(409);
    expect(bad.json.reason).toBe("changed_since");
    const nul = await call(db, { lead_id: L1, status: "documents", note: "Sent.", if_unchanged_since: null });
    expect(nul.status).toBe(409);
    expect(row(db).contact_status).toBe("contacted");
    const good = await call(db, { lead_id: L1, status: "documents", note: "Sent.", if_unchanged_since: "2026-12-01T22:00:00Z" });
    expect(good.status).toBe(201);
  });
  test("if_unchanged_since null means never set", async () => {
    const db = seed();
    expect((await call(db, { lead_id: L1, status: "attempted", note: "No answer.", if_unchanged_since: null })).status).toBe(201);
    const db2 = seed();
    expect((await call(db2, { lead_id: L1, status: "attempted", note: "No answer.", if_unchanged_since: "2026-12-01T20:00:00Z" })).status).toBe(409);
  });
  test("a write that loses a race is refused, not overwritten", async () => {
    const db = seed();
    const orig = db.from.bind(db);
    let raced = false;
    (db as any).from = (t: string) => {
      const q = orig(t);
      if (t !== "applications") return q;
      const u = q.update.bind(q);
      q.update = (p: any) => {
        if (!raced && p.contact_status) { raced = true; Object.assign(row(db), { contact_status: "contacted", contact_status_at: "2026-12-01T22:59:00Z", contact_status_by: STAFF_ID }); }
        return u(p);
      };
      return q;
    };
    const r = await call(db, { lead_id: L1, status: "voicemail", note: "Left a message." });
    expect(r.status).toBe(409);
    expect(row(db).contact_status).toBe("contacted");
  });
});

describe("no downgrades", () => {
  const at = (s: string, by: string | null = STAFF_ID) => seed([app(L1, { contact_status: s, contact_status_at: "2026-12-01T10:00:00Z", contact_status_by: by })]);
  test("rank New < Attempted < Voicemail < Contacted < Follow-Up/Documents", async () => {
    const order = ["new", "attempted", "voicemail", "contacted", "follow_up", "documents"];
    const send = (s: string) => ({ lead_id: L1, status: s, note: "Update.", follow_up_on: s === "follow_up" ? "2026-12-05" : undefined });
    for (let i = 0; i < order.length; i++) {
      for (const t of ["attempted", "voicemail", "contacted", "follow_up", "documents"]) {
        const db = at(order[i]);
        const r = await call(db, send(t));
        const rank = (x: string) => (x === "documents" ? 4 : x === "follow_up" ? 4 : order.indexOf(x));
        if (rank(t) < rank(order[i])) {
          expect(r.status).toBe(409);
          expect(r.json.reason).toBe("no_downgrade");
          expect(row(db).contact_status).toBe(order[i]);
        } else {
          expect(r.status).toBe(201);
        }
      }
    }
  });
  test("Unresponsive only follows New, Attempted or Voicemail", async () => {
    for (const s of ["new", "attempted", "voicemail"]) expect((await call(at(s), { lead_id: L1, status: "unresponsive", note: "Four tries, nothing back." })).status).toBe(201);
    for (const s of ["contacted", "follow_up", "documents", "interested", "unresponsive"]) {
      const db = at(s);
      const r = await call(db, { lead_id: L1, status: "unresponsive", note: "Four tries, nothing back." });
      expect(r.status).toBe(409);
      expect(r.json.reason).toBe("no_downgrade");
      expect(row(db).contact_status).toBe(s);
    }
  });
  test("from Unresponsive FLEET can move up to Contacted, not back to Attempted or Voicemail", async () => {
    expect((await call(at("unresponsive"), { lead_id: L1, status: "attempted", note: "x" })).status).toBe(409);
    expect((await call(at("unresponsive"), { lead_id: L1, status: "voicemail", note: "x" })).status).toBe(409);
    expect((await call(at("unresponsive"), { lead_id: L1, status: "contacted", note: "They texted back." })).status).toBe(201);
  });
  test("a staff-set Interested is never pulled back to Contacted, but can move on to Follow-Up", async () => {
    expect((await call(at("interested"), { lead_id: L1, status: "contacted", note: "x" })).status).toBe(409);
    expect((await call(at("interested"), { lead_id: L1, status: "follow_up", note: "Call Friday.", follow_up_on: "2026-12-04" })).status).toBe(201);
  });
  test("the same status again can refresh the note", async () => {
    const db = at("voicemail");
    expect((await call(db, { lead_id: L1, status: "voicemail", note: "Left a second message." })).status).toBe(201);
    expect(row(db).contact_status_note).toBe("Left a second message.");
  });
});

describe("closed leads", () => {
  for (const s of ["declined", "unqualified"]) {
    test(`${s} is contact closed: 409, nothing changed`, async () => {
      const db = seed([app(L1, { contact_status: s, contact_status_note: "Not a fit.", contact_status_at: "2026-11-20T10:00:00Z", contact_status_by: STAFF_ID })]);
      const r = await call(db, { lead_id: L1, status: "contacted", note: "They texted us." });
      expect(r.status).toBe(409);
      expect(r.json.reason).toBe("contact_closed");
      expect(r.json.error).toContain("Contact closed");
      expect(row(db).contact_status).toBe(s);
      expect(r.audits.length).toBe(0);
    });
  }
});

describe("pauses", () => {
  test("an open handoff holds with 423", async () => {
    const db = seed([app(L1)], { fleet_review_decisions: [{ id: "d1", application_id: L1, decision: "needs_staff", reason: "Handoff (Complaint)", escalation_codes: ["handoff:complaint"], resolved_at: null, created_at: "2026-12-01T20:00:00Z" }] });
    const r = await call(db, { lead_id: L1, status: "attempted", note: "x" });
    expect(r.status).toBe(423);
    expect(r.json.reason).toBe("handoff");
    expect(row(db).contact_status).toBe("new");
  });
  test("a staff-text pause holds with 423; an expired one does not", async () => {
    const live = seed([app(L1, { phone: "8135550101" })], { staff_text_pauses: [] });
    const { STAFF_TEXT_PAUSE_TABLE } = await import("@/lib/staff-text-pause.server");
    const mk = (until: string) => seed([app(L1, { phone: "8135550101" })], { [STAFF_TEXT_PAUSE_TABLE]: [{ phone_key: "8135550101", paused_until: until, reason: "staff_text", last_staff_text_at: "2026-12-01T22:00:00Z", cleared_at: null }] });
    const held = await call(mk("2026-12-03T00:00:00Z"), { lead_id: L1, status: "attempted", note: "x" });
    expect(held.status).toBe(423);
    expect(held.json.reason).toBe("staff_texting");
    expect((await call(mk("2026-12-01T20:00:00Z"), { lead_id: L1, status: "attempted", note: "x" })).status).toBe(201);
    expect(live).toBeTruthy();
  });
});

describe("idempotency", () => {
  test("the same key replays the first result and writes once", async () => {
    const db = seed();
    const a = await call(db, { lead_id: L1, status: "voicemail", note: "Left a message.", idempotency_key: "vm-1" });
    expect(a.status).toBe(201);
    const b = await call(db, { lead_id: L1, status: "voicemail", note: "Left a message.", idempotency_key: "vm-1" });
    expect(b.status).toBe(200);
    expect(b.json.duplicate).toBe(true);
    expect(db.state.audit_log.length).toBe(1);
  });
  test("a replay is not blocked by its own earlier write (if_unchanged_since from before)", async () => {
    const db = seed();
    await call(db, { lead_id: L1, status: "attempted", note: "No answer.", if_unchanged_since: null, idempotency_key: "a-1" });
    const again = await call(db, { lead_id: L1, status: "attempted", note: "No answer.", if_unchanged_since: null, idempotency_key: "a-1" });
    expect(again.status).toBe(200);
    expect(again.json.duplicate).toBe(true);
  });
  test("an identical repeat by FLEET with no key is a duplicate too", async () => {
    const db = seed();
    await call(db, { lead_id: L1, status: "voicemail", note: "Left a message." });
    const again = await call(db, { lead_id: L1, status: "voicemail", note: "Left a message." });
    expect(again.status).toBe(200);
    expect(again.json.duplicate).toBe(true);
    expect(db.state.audit_log.length).toBe(1);
  });
});

describe("attribution and note style", () => {
  test("audit row is contact_status.set with a FLEET actor and before/after", async () => {
    const db = seed([app(L1, { contact_status: "attempted", contact_status_note: "Called.", contact_status_at: "2026-12-01T10:00:00Z", contact_status_by: STAFF_ID })]);
    const r = await call(db, { lead_id: L1, status: "voicemail", note: "Left a message about documents.", idempotency_key: "k9" });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ ok: true, contact_status: "voicemail", changed_by: "FLEET", previous_status: "attempted" });
    const a = r.audits[0];
    expect(a.action).toBe("contact_status.set");
    expect(a.entityType).toBe("application");
    expect(a.entityId).toBe(L1);
    expect(a.actorLabel).toEqual({ email: "FLEET (automated)", role: "service" });
    expect(a.summary).toContain("Attempted \u2192 Voicemail");
    expect(a.summary).toContain("FLEET (automated)");
    expect(a.metadata.from).toMatchObject({ status: "attempted", note: "Called." });
    expect(a.metadata.to).toMatchObject({ status: "voicemail", note: "Left a message about documents." });
    expect(a.metadata.decided_by).toBe("FLEET (automated)");
    expect(JSON.stringify(a)).not.toMatch(/\b\d{10}\b/);
  });
  test("notes are plain: no em or en dashes, one line", async () => {
    const db = seed();
    await call(db, { lead_id: L1, status: "contacted", note: "Spoke \u2014 she wants a sedan\u2013soon.\nCall back." });
    const n = row(db).contact_status_note as string;
    expect(n).not.toMatch(/[\u2013\u2014\n]/);
    expect(n).toBe("Spoke, she wants a sedan, soon. Call back.");
    expect(cs.cleanContactNote("  a   b  ")).toBe("a b");
  });
  test("a failed audit write does not undo the status, and says so", async () => {
    const db = seed();
    const r = await call(db, { lead_id: L1, status: "attempted", note: "No answer." }, { failAudit: true });
    expect(r.status).toBe(201);
    expect(r.json.audit_saved).toBe(false);
    expect(row(db).contact_status).toBe("attempted");
  });
  test("lists and the popover read FLEET as the author; history says FLEET", () => {
    expect(lib.contactAuthorLabel(lib.FLEET_CONTACT_ACTOR_ID)).toBe("FLEET");
    expect(lib.contactAuthorLabel(STAFF_ID)).toBeNull();
    expect(lib.contactAuthorLabel(null)).toBeNull();
    const fn = readFileSync("src/lib/contact-status.functions.ts", "utf8");
    expect(fn).toContain("byFleet");
    const cell = readFileSync("src/components/admin/ContactStatusCell.tsx", "utf8");
    expect(cell).toContain("contactAuthorLabel(state.changedBy)");
    const card = readFileSync("src/components/admin/LeadCardBody.tsx", "utf8");
    expect(card).toContain("contactAuthorLabel(lead.contact_status_by)");
  });
});

describe("status action lead returns the contact fields", () => {
  const run = async (db: any, id = L1) => ((await (await st.handleFleetStatus(req({ action: "lead", lead_id: id }), { admin: db, env, now: () => NOW })).json()) as any).lead;
  test("a never-set lead", async () => {
    const j = await run(seed());
    expect(j).toMatchObject({ contact_status: "new", contact_status_note: null, contact_follow_up_on: null, contact_status_at: null, contact_status_by: null, contact_closed: false });
    expect(j.contact_fleet_may_set).toEqual(["attempted", "voicemail", "contacted", "follow_up", "documents", "unresponsive"]);
  });
  test("set by FLEET reads FLEET, set by staff reads staff and the audit email", async () => {
    const db = seed();
    await call(db, { lead_id: L1, status: "voicemail", note: "Left a message." });
    const f = await run(db);
    expect(f).toMatchObject({ contact_status: "voicemail", contact_status_note: "Left a message.", contact_status_by: "FLEET", contact_status_by_name: "FLEET (automated)", contact_status_at: NOW.toISOString() });
    const db2 = seed([app(L1, { contact_status: "contacted", contact_status_note: "Spoke.", contact_follow_up_on: "2026-12-03", contact_status_at: "2026-12-01T20:00:00Z", contact_status_by: STAFF_ID })], { });
    db2.state.audit_log.push({ entity_type: "application", entity_id: L1, action: "contact_status.set", actor_email: "rosa@drivereal.com", created_at: "2026-12-01T20:00:00Z", metadata: {} });
    const s = await run(db2);
    expect(s).toMatchObject({ contact_status: "contacted", contact_follow_up_on: "2026-12-03", contact_status_by: "staff", contact_status_by_name: "rosa@drivereal.com" });
  });
  test("a closed lead says so; a database without the columns still answers", async () => {
    const closed = await run(seed([app(L1, { contact_status: "declined", contact_status_at: "2026-11-20T10:00:00Z", contact_status_by: STAFF_ID })]));
    expect(closed.contact_closed).toBe(true);
    const old = fakeDb({ applications: [{ id: L1, full_name: "Old Db", status: "new", created_at: "2026-11-10T12:00:00Z", deleted_at: null }] });
    const j = await run(old);
    expect(j.lead_id).toBe(L1);
    expect(j.contact_status).toBe("new");
  });
});

describe("wiring", () => {
  test("the route and the docs exist and the table lists the endpoint", () => {
    const route = readFileSync("src/routes/api/public/fleet/contact-status.ts", "utf8");
    expect(route).toContain('createFileRoute("/api/public/fleet/contact-status")');
    expect(route).toContain("handleFleetContactStatus");
    const api = readFileSync("docs/fleet-api.md", "utf8");
    expect(api).toContain("`contact-status`");
    const doc = readFileSync("docs/fleet-contact-status.md", "utf8");
    for (const w of ["if_unchanged_since", "event_at", "contact closed", "403", "423", "no em dashes"]) expect(doc.toLowerCase()).toContain(w.toLowerCase());
    expect(readFileSync("src/lib/audit.server.ts", "utf8")).toContain("actorLabel");
  });
});
