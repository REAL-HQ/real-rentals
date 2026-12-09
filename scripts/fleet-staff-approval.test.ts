// FLEET staff-approved override on applicant-decision (Dec 9 2026): Partial applications, dob and
// license_expiration from the license, age exception, and the gates that stay. Fake database.
// Network refused; fake database. All names and numbers are fictional.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
const rules = await import("@/lib/fleet-review");
const srv = await import("@/lib/fleet-review.server");

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>, opts: { missing?: string[] } = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let n = 1;
  const unique: Record<string, string> = { fleet_review_decisions: "idempotency_key", fleet_webhook_deliveries: "dedupe_key" };
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false; let lim: number | null = null; let wantRows = false; let cols = "";
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: (c?: string) => { wantRows = true; cols = c ?? ""; return q; },
      insert: (r: Row) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      upsert: (r: Row, o: any) => { op = o?.ignoreDuplicates ? "insert_ignore" : "insert"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      gte: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") >= String(v)); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      order: () => q,
      limit: (x: number) => { lim = x; return q; },
      maybeSingle: () => { single = true; return q; },
      single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      if (opts.missing?.includes(table)) return { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } };
      if (table === "applications" && cols.includes("approval_evidence_version"))
        return { data: null, error: { code: "42703", message: "column applications.approval_evidence_version does not exist" } };
      const rows = state[table];
      if (op === "insert" || op === "insert_ignore") {
        const u = unique[table];
        if (u && payload[u] != null && rows.some((r) => r[u] === payload[u])) {
          if (op === "insert_ignore") return { data: [], error: null };
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        if (table === "fleet_review_decisions" && payload.decision === "needs_staff" && rows.some((r) => r.application_id === payload.application_id && r.decision === "needs_staff" && !r.resolved_at))
          return { data: null, error: { code: "23505", message: "one open" } };
        const r = { id: `${table}-${n++}`, created_at: new Date().toISOString(), resolved_at: null, ...payload };
        rows.push(r);
        return { data: wantRows ? (single ? { id: r.id } : [{ id: r.id }]) : null, error: null };
      }
      let m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") { for (const r of m) Object.assign(r, payload); return { data: wantRows ? m.map((r) => ({ ...r })) : null, error: null }; }
      if (lim != null) m = m.slice(0, lim);
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state, storage: { from: () => ({ createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://signed.example/${p}?t=1` } }) }) } };
}

const KEY = "k".repeat(40);
const ENV = { FLEET_API_KEY: KEY };
const NOW = new Date("2026-11-16T15:00:00Z");
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const goodApp = (id: string, extra: Row = {}) => ({
  id, full_name: "Test Renter", email: `t${id.slice(0, 2)}@example.com`, phone: "8135550100", status: "new", dob: "1990-02-03",
  license_expiration: "2028-01-01", license_valid: true, rating: 4.95, trips_completed: 2400, gig_status: "Yes, already driving",
  background_check_status: "pending", mvr_status: "pending", deleted_at: null, primary_application_id: null, resubmission_count: 0,
  created_at: "2026-11-15T12:00:00Z", updated_at: "2026-11-16T14:30:00Z", insurance_status: "unknown", ...extra,
});
const docsFor = (id: string, cats = ["license_front", "license_back", "gig_profile", "income"]) =>
  cats.map((c, i) => ({ id: `${id}-d${i}`, driver_id: id, category: c, review_status: "uploaded", is_current: true, created_at: "2026-11-16T14:00:00Z", storage_bucket: "vault", storage_path: `${id}/${c}.jpg` }));
const req = (path: string, body: unknown, key: string | null = KEY) => new Request(`https://drivereal.com/api/public/fleet/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body),
});
const codesOf = (xs: { code: string }[]) => xs.map((x) => x.code);
const notYet = (id: string, extra: Row = {}) => goodApp(id, { gig_status: "Not yet, ready to start", rating: null, trips_completed: null, ...extra });
const call = async (db: any, body: unknown, approve: any, audits: any[] = []) => {
  const res = await srv.handleFleetApplicantDecision(req("applicant-decision", body), { admin: db, env: ENV, now: () => NOW, audit: async (e: any) => { audits.push(e); }, approve });
  return { status: res.status, body: await res.json() };
};
const okApprove = (seen: any[]) => async (a: any) => { seen.push(a); return { ok: true, agreementSent: false, portalAccount: "deferred" as const, approvalEmail: "bot_text" as const }; };
// Jose shape: Partial, no gig history, no DOB or license expiration saved, license and income on file.
const partial = (id: string, extra: Row = {}) => goodApp(id, { status: "partial", dob: null, license_expiration: null, gig_status: "Not yet, ready to start", rating: null, trips_completed: null, ...extra });
const mk = (apps: Row[], docs: Row[]) => fakeDb({ applications: apps, documents: docs, driver_screenings: [], agreements: [], fleet_review_decisions: [], fleet_webhook_deliveries: [] });
const LIC_INC = ["license_front", "income"];
const OVERRIDE = { approved_by_staff: "Dolmar approved Jose on Dec 9 by text", dob: "1995-04-02", license_expiration: "2029-04-02" };

describe("staff-approved override: rules", () => {
  test("applyStaffApprovalOverride waives only not_submitted, and under_min_age only with an age exception", () => {
    const hard = [{ code: "not_submitted", message: "x" }, { code: "under_min_age", message: "y" }, { code: "disqualifier", message: "Driver under 23" }, { code: "missing_income", message: "z" }, { code: "open_needs_staff", message: "w" }];
    const plain = rules.applyStaffApprovalOverride(hard, { ageException: false });
    expect(codesOf(plain.waived)).toEqual(["not_submitted"]);
    expect(codesOf(plain.remaining)).toEqual(["under_min_age", "disqualifier", "missing_income", "open_needs_staff"]);
    const aged = rules.applyStaffApprovalOverride(hard, { ageException: true });
    expect(codesOf(aged.waived)).toEqual(["not_submitted", "under_min_age", "disqualifier"]);
    expect(codesOf(aged.remaining)).toEqual(["missing_income", "open_needs_staff"]);
  });
  test("parseStaffOverride: reason of 8+ characters is required with any other field; only for approve; real dates", () => {
    expect(srv.parseStaffOverride({}, "approve", NOW)).toEqual({ reason: null, ageException: null, dates: null });
    expect(srv.parseStaffOverride({ approved_by_staff: "short" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ dob: "1995-04-02" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ age_exception_reason: "Dolmar OK" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ ...OVERRIDE }, "decline", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ ...OVERRIDE, dob: "1995-02-31" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ ...OVERRIDE, dob: "2020-01-01" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ ...OVERRIDE, age_exception_reason: "short" }, "approve", NOW)).toHaveProperty("error");
    expect(srv.parseStaffOverride({ ...OVERRIDE, age_exception_reason: "Dolmar allows age 22" }, "approve", NOW)).toEqual({ reason: OVERRIDE.approved_by_staff, ageException: "Dolmar allows age 22", dates: { dob: "1995-04-02", license_expiration: "2029-04-02" } });
  });
});

describe("staff-approved override: decision endpoint", () => {
  test("without the override a Partial application is still refused (not_submitted) and nothing is approved", async () => {
    const seen: any[] = [];
    const db = mk([partial(A)], docsFor(A, LIC_INC));
    const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him" }, okApprove(seen));
    expect(r.status).toBe(409);
    expect(codesOf(r.body.hard_blockers)).toContain("not_submitted");
    expect(seen).toHaveLength(0);
  });
  test("bad override input is a 400 and changes nothing", async () => {
    const seen: any[] = [];
    const db = mk([partial(A)], docsFor(A, LIC_INC));
    for (const extra of [{ approved_by_staff: "ok" }, { dob: "1995-04-02" }, { approved_by_staff: "Dolmar approved", dob: "04/02/1995" }, { approved_by_staff: "Dolmar approved", age_exception_reason: "no" }]) {
      const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...extra }, okApprove(seen));
      expect(r.status).toBe(400);
    }
    const declined = await call(db, { lead_id: A, decision: "decline", reason: "No longer wants it", ...OVERRIDE }, okApprove(seen));
    expect(declined.status).toBe(400);
    expect(seen).toHaveLength(0);
    expect(db.state.applications[0].status).toBe("partial");
    expect(db.state.applications[0].dob).toBeNull();
  });
  test("Partial + approved_by_staff + dob + license_expiration: dates saved, core approves, everything is audited", async () => {
    const seen: any[] = []; const audits: any[] = [];
    const db = mk([partial(A)], docsFor(A, LIC_INC));
    const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...OVERRIDE }, okApprove(seen), audits);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, decision: "approve", staff_override: { applied: true, previous_status: "partial", waived_blockers: ["not_submitted"], dates_set: { dob: "1995-04-02", license_expiration: "2029-04-02" } } });
    expect(seen).toHaveLength(1);
    expect(seen[0].decidedBy.reason).toContain("[approved_by_staff: Dolmar approved Jose on Dec 9 by text]");
    expect(db.state.applications[0]).toMatchObject({ dob: "1995-04-02", license_expiration: "2029-04-02" });
    const dates = audits.find((e) => e.action === "application.fleet_license_dates_set");
    expect(dates.metadata).toMatchObject({ approved_by_staff: OVERRIDE.approved_by_staff, dob: { from: null, to: "1995-04-02" }, license_expiration: { from: null, to: "2029-04-02" } });
    const appr = audits.find((e) => e.action === "application.fleet_approved");
    expect(appr.summary).toContain("staff-approved override");
    expect(appr.metadata).toMatchObject({ approved_by_staff: OVERRIDE.approved_by_staff, previous_status: "partial", waived_blockers: ["not_submitted"] });
    expect(audits.findIndex((e) => e.action === "application.fleet_license_dates_set")).toBeLessThan(audits.findIndex((e) => e.action === "application.fleet_approved"));
    const decision = db.state.fleet_review_decisions.find((d: Row) => d.decision === "approved");
    expect(decision.assessment.staff_override).toMatchObject({ approved_by_staff: OVERRIDE.approved_by_staff, previous_status: "partial" });
  });
  test("Partial + approved_by_staff alone works when dob and license expiration are already saved", async () => {
    const seen: any[] = [];
    const db = mk([partial(A, { dob: "1990-02-03", license_expiration: "2028-01-01" })], docsFor(A, LIC_INC));
    const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", approved_by_staff: "Dolmar approved on Dec 9" }, okApprove(seen));
    expect(r.status).toBe(201);
    expect(r.body.staff_override.dates_set).toBeNull();
  });
  test("every other gate stays: missing documents, expired license, declined, suspended, active, deleted, duplicate", async () => {
    const seen: any[] = [];
    const cases: [string, Row, string[], string][] = [
      ["missing income", partial(A), ["license_front"], "missing_income"],
      ["expired license date", partial(A), LIC_INC, "license_expired"],
      ["declined", partial(A, { status: "declined" }), LIC_INC, "stage_not_reviewable"],
      ["suspended", partial(A, { status: "suspended" }), LIC_INC, "stage_not_reviewable"],
      ["active", partial(A, { status: "active" }), LIC_INC, "stage_not_reviewable"],
      ["deleted", partial(A, { deleted_at: "2026-11-10T00:00:00Z" }), LIC_INC, "deleted"],
      ["duplicate", partial(A, { primary_application_id: B }), LIC_INC, "duplicate"],
      ["screening failed", partial(A, { background_check_status: "failed" }), LIC_INC, "background_check_status_failed"],
    ];
    for (const [name, app, cats, code] of cases) {
      const db = mk([app], docsFor(A, cats));
      const body = name === "expired license date" ? { ...OVERRIDE, license_expiration: "2026-10-01" } : OVERRIDE;
      const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...body }, okApprove(seen));
      expect([name, r.status]).toEqual([name, name === "deleted" ? 409 : 409]);
      expect([name, codesOf(r.body.hard_blockers ?? [])]).toEqual([name, expect.arrayContaining([code])]);
      expect(r.body.hard_blockers.map((b: any) => b.code)).not.toContain("not_submitted");
      // Refused before any write: the dates were not saved.
      expect([name, db.state.applications[0].dob]).toEqual([name, app.dob]);
    }
    expect(seen).toHaveLength(0);
  });
  test("age rule stays unless a written age exception is recorded, then it is audited", async () => {
    const seen: any[] = []; const audits: any[] = [];
    const young = { ...OVERRIDE, dob: "2004-06-01" }; // 22 on Nov 16 2026
    const db = mk([partial(A)], docsFor(A, LIC_INC));
    const refused = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...young }, okApprove(seen));
    expect(refused.status).toBe(409);
    expect(codesOf(refused.body.hard_blockers)).toContain("under_min_age");
    expect(db.state.applications[0].dob).toBeNull();
    const ok = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...young, age_exception_reason: "Dolmar allows a 22 year old, Dec 9" }, okApprove(seen), audits);
    expect(ok.status).toBe(201);
    expect(seen).toHaveLength(1);
    expect(audits.find((e) => e.action === "application.fleet_approved").metadata).toMatchObject({ age_exception_reason: "Dolmar allows a 22 year old, Dec 9", waived_blockers: expect.arrayContaining(["not_submitted", "under_min_age"]) });
  });
  test("the blacklist and DMV gates live in the approval core: a refusal there is a 409 and nothing is recorded as approved", async () => {
    const db = mk([partial(A)], docsFor(A, LIC_INC));
    const audits: any[] = [];
    const r = await call(db, { lead_id: A, decision: "approve", reason: "Dolmar approved him", ...OVERRIDE }, async () => ({ ok: false, error: "Blacklisted renter. Not approved." }), audits);
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("Blacklisted");
    expect(db.state.fleet_review_decisions.some((d: Row) => d.decision === "approved")).toBe(false);
    expect(audits.some((e) => e.action === "application.fleet_approved")).toBe(false);
  });
  test("a No-track-record file with escalations is refused without the override and approved with it (escalations audited)", async () => {
    const seen: any[] = []; const audits: any[] = [];
    const app = notYet(A, { dob: null });
    const db = mk([app], docsFor(A, LIC_INC));
    const body = { lead_id: A, decision: "approve", reason: "Dolmar approved him" };
    expect((await call(db, body, okApprove(seen))).status).toBe(409);
    const r = await call(db, { ...body, approved_by_staff: "Dolmar approved on Dec 9", dob: "1990-02-03" }, okApprove(seen), audits);
    expect(r.status).toBe(201);
    expect(audits.find((e) => e.action === "application.fleet_approved").metadata.waived_blockers).toEqual([]);
  });
});
