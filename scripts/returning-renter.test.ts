/**
 * Returning renters, New Rental (Dolmar, Dec 6 2026): visibility rules, the
 * reopen, the per-rental agreement check, and the Renewal consent logging.
 * Run: bun test scripts/returning-renter.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

const RR = await import("../src/lib/returning-renter");
const S = await import("../src/lib/returning-renter.server");
const { hasOpenOrSignedAgreement } = await import("../src/lib/agreements.functions");
const IC = await import("../src/lib/insurance-consent");

type Row = Record<string, any>;
let seq = 0;
function fakeDb(seed: Record<string, Row[]> = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let payload: any = null;
    let single = false;
    let desc: string | null = null;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: Row) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      gte: (c: string, v: any) => { f.push((r) => String(r[c]) >= String(v)); return q; },
      order: (c: string, o?: { ascending?: boolean }) => { if (o?.ascending === false) desc = c; return q; },
      limit: () => q,
      maybeSingle: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table];
      if (op === "insert") {
        const row = { id: `${table}-${++seq}`, created_at: new Date().toISOString(), ...payload };
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      let m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") {
        for (const r of m) Object.assign(r, payload);
        return { data: single ? (m[0] ? { ...m[0] } : null) : m.map((r) => ({ ...r })), error: null };
      }
      if (desc) m = [...m].sort((a, b) => String(b[desc!]).localeCompare(String(a[desc!])));
      return { data: single ? (m[0] ? { ...m[0] } : null) : m.map((r) => ({ ...r })), error: null, count: m.length };
    }
    return q;
  }
  return { from, state, rpc: async () => ({ data: null, error: null }) };
}

const APP = "11111111-1111-4111-8111-111111111111";
const OLD_RENTAL = "r-old";
const ORIGINAL_APPROVAL = "2026-10-23T14:00:00.000Z";
const MANAGER = { userId: "u-m", email: "manager@example.com", role: "team", tier: "manager" as const };
const COORD = { userId: "u-c", email: "coord@example.com", role: "coordinator", tier: "coordinator" as const };

function world(over: { appStatus?: string; rentalStatus?: string; balance?: number; agreements?: Row[] } = {}) {
  return {
    applications: [{
      id: APP, full_name: "Adam Example", email: "adam@example.com", phone: null, status: over.appStatus ?? "approved",
      approved_at: ORIGINAL_APPROVAL, reviewed_by: "u-owner", reviewed_at: ORIGINAL_APPROVAL,
      vehicle_id: "veh-1", weekly_rent: 350, deposit_amount: 0, contract_start_date: "2026-10-24", contract_end_date: "2026-11-20",
      pickup_date: "2026-10-24", address: "1 Old St", city: "Tampa", state: "FL", zip: "33602", sms_consent: null,
    }],
    rentals: [{ id: OLD_RENTAL, application_id: APP, status: over.rentalStatus ?? "closed", created_at: "2026-10-24T14:00:00.000Z", balance_due_cents: 0 }],
    payments: over.balance ? [{ id: "p1", rental_id: OLD_RENTAL, status: "failed", balance_due: over.balance, amount: over.balance }] : [],
    agreements: over.agreements ?? [],
    audit_log: [] as Row[],
    documents: [] as Row[],
  };
}

function deps(db: ReturnType<typeof fakeDb>, x: { blacklisted?: boolean; dnc?: boolean } = {}) {
  return {
    blacklisted: async () => x.blacklisted ?? false,
    onDnc: async () => x.dnc ?? false,
    audit: async (actor: any, entry: any) => {
      db.state.audit_log.push({ id: `a${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), actor_user_id: actor?.userId ?? null, action: entry.action, entity_id: entry.entityId, summary: entry.summary, metadata: entry.metadata });
    },
  };
}

describe("New Rental visibility", () => {
  const base = { applicationStatus: "approved", rentals: [{ id: "r", status: "closed" }], blacklisted: false, onDnc: false, owed: 0, newRentalStartedAt: null };
  test("shown for a past renter with every rental closed, no flags, $0 owed", () => {
    expect(RR.newRentalEligibility(base).eligible).toBe(true);
    expect(RR.newRentalEligibility({ ...base, applicationStatus: "closed" }).eligible).toBe(true);
  });
  test("hidden with no past rental or an open rental, never overridable", () => {
    expect(RR.newRentalEligibility({ ...base, rentals: [] }).blockers.map((b) => b.code)).toEqual(["no_past_rental"]);
    const open = RR.newRentalEligibility({ ...base, rentals: [{ id: "r", status: "active" }] });
    expect(open.eligible).toBe(false);
    expect(open.overridable).toBe(false);
  });
  test("blacklisted, Declined or Suspended cannot be overridden", () => {
    expect(RR.newRentalEligibility({ ...base, blacklisted: true }).overridable).toBe(false);
    expect(RR.newRentalEligibility({ ...base, applicationStatus: "declined" }).overridable).toBe(false);
    expect(RR.newRentalEligibility({ ...base, applicationStatus: "suspended" }).overridable).toBe(false);
  });
  test("DNC and a balance owed need a Manager override", () => {
    const e = RR.newRentalEligibility({ ...base, onDnc: true, owed: 12.5 });
    expect(e.eligible).toBe(false);
    expect(e.overridable).toBe(true);
    expect(e.blockers.map((b) => b.code).sort()).toEqual(["balance_owed", "dnc"]);
    expect(RR.newRentalEligibility({ ...base, owed: 0.004 }).eligible).toBe(true);
  });
  test("hidden once a New Rental is in progress", () => {
    const e = RR.newRentalEligibility({ ...base, newRentalStartedAt: "2026-12-06T17:00:00.000Z" });
    expect(e.inProgress).toBe(true);
    expect(e.eligible).toBe(false);
  });
  test("labels are one word, two at most; button says New Rental", () => {
    for (const l of Object.values(RR.CHECKLIST_LABELS)) expect(l.split(" ").length).toBeLessThanOrEqual(2);
    const card = readFileSync("src/components/admin/NewRentalCard.tsx", "utf8");
    expect(card).toContain(">\n              New Rental\n");
    expect(card).not.toContain("Start New Rental");
    expect(card).not.toMatch(/\u2014/);
    expect(readFileSync("src/components/site/RenewalForm.tsx", "utf8")).not.toMatch(/<select|\u2014|>[^<{]*deposit/i);
  });
});

describe("New Rental reopen", () => {
  test("reopens to Approved, keeps the original approval, clears old rental fields, logs it", async () => {
    const db = fakeDb(world({ appStatus: "closed" }));
    const res = await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    expect(res.ok).toBe(true);
    const app = db.state.applications[0];
    expect(app.status).toBe("approved");
    expect(app.approved_at).toBe(ORIGINAL_APPROVAL);
    expect(app.reviewed_by).toBe("u-owner");
    for (const k of ["vehicle_id", "weekly_rent", "deposit_amount", "contract_start_date", "contract_end_date", "pickup_date"]) expect(app[k]).toBeNull();
    const a = db.state.audit_log.find((r) => r.action === RR.NEW_RENTAL_ACTION)!;
    expect(a.actor_user_id).toBe(MANAGER.userId);
    expect(a.metadata.original_approval).toEqual({ approved_at: ORIGINAL_APPROVAL, approved_by: "u-owner", reviewed_at: ORIGINAL_APPROVAL });
    expect(a.metadata.cleared.weekly_rent).toBe(350);
    expect(a.metadata.override).toBeNull();
  });
  test("a Coordinator cannot start one", async () => {
    const db = fakeDb(world());
    const res = await S.startNewRentalCore({ admin: db, actor: COORD, applicationId: APP, deps: deps(db) });
    expect(res.ok).toBe(false);
  });
  test("a balance owed needs a reason, and the reason is logged", async () => {
    const db = fakeDb(world({ balance: 50 }));
    const refused = await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    expect(refused.ok).toBe(false);
    expect(db.state.applications[0].vehicle_id).toBe("veh-1");
    const ok = await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, overrideReason: "Paying cash at pickup", deps: deps(db) });
    expect(ok.ok).toBe(true);
    const a = db.state.audit_log.find((r) => r.action === RR.NEW_RENTAL_ACTION)!;
    expect(a.metadata.override).toEqual({ blockers: ["balance_owed"], reason: "Paying cash at pickup" });
  });
  test("blacklisted is refused even with a reason", async () => {
    const db = fakeDb(world());
    const res = await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, overrideReason: "Please let them back in", deps: deps(db, { blacklisted: true }) });
    expect(res.ok).toBe(false);
    expect(db.state.applications[0].status).toBe("approved");
    expect(db.state.audit_log.length).toBe(0);
  });
  test("a second press is refused while the first is in progress, and the checklist shows", async () => {
    const db = fakeDb(world());
    await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    const again = await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    expect(again.ok).toBe(false);
    const st = await S.loadNewRentalState(db, APP, deps(db));
    expect(st.eligibility.inProgress).toBe(true);
    expect(st.checklist!.map((s) => s.label)).toEqual(["Renewal", "DMV", "Insurance", "Vehicle", "Agreement", "Reservation Fee", "Pickup"]);
    expect(st.checklist!.every((s) => !s.done)).toBe(true);
  });
});

describe("agreement already out or signed: current rental only", () => {
  const signedOld = { id: "ag-old", application_id: APP, status: "signed", rental_id: OLD_RENTAL, created_at: "2026-10-23T15:00:00.000Z", metadata: {} };
  test("a signed agreement for a closed rental does not block a new one", async () => {
    expect(await hasOpenOrSignedAgreement(fakeDb(world({ agreements: [signedOld] })), APP)).toBe(false);
  });
  test("an agreement for the active rental still blocks", async () => {
    expect(await hasOpenOrSignedAgreement(fakeDb(world({ rentalStatus: "active", agreements: [signedOld] })), APP)).toBe(true);
  });
  test("an unlinked old agreement stops counting once New Rental starts; a new one counts", async () => {
    const unlinked = { ...signedOld, rental_id: null };
    const db = fakeDb(world({ agreements: [unlinked] }));
    expect(await hasOpenOrSignedAgreement(db, APP)).toBe(true);
    await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    expect(await hasOpenOrSignedAgreement(db, APP)).toBe(false);
    db.state.agreements.push({ id: "ag-new", application_id: APP, status: "sent", rental_id: null, created_at: new Date(Date.now() + 60_000).toISOString(), metadata: {} });
    expect(await hasOpenOrSignedAgreement(db, APP)).toBe(true);
  });
  test("every send path still goes through the one check", () => {
    for (const f of ["src/lib/fleet-agreement.server.ts", "src/lib/staff-terms.server.ts", "src/lib/applications.functions.ts"]) {
      expect(readFileSync(f, "utf8")).toContain("hasOpenOrSignedAgreement");
    }
  });
});

describe("Renewal link consent logging", () => {
  const PATH = `${APP}/1733500000000-abc123.jpg`;
  const input = { address: "2 New Ave", city: "Tampa", state: "fl", zip: "33602", licensePath: PATH, insuranceConsent: true, smsConsent: false };
  async function started() {
    const db = fakeDb(world());
    await S.startNewRentalCore({ admin: db, actor: MANAGER, applicationId: APP, deps: deps(db) });
    return db;
  }
  test("logs the Insurance Authorization exactly like /apply (action, summary, version, server text)", async () => {
    const db = await started();
    const res = await S.submitRenewalCore(db, APP, input, { ...deps(db), sync: async () => 0, phoneE164: () => null });
    expect(res.ok).toBe(true);
    const a = db.state.audit_log.find((r) => r.action === IC.INSURANCE_CONSENT_ACTION)!;
    expect(IC.INSURANCE_CONSENT_VERSION).toBe("2026-11-13.v1");
    expect(a.summary).toBe(`Applicant gave the Insurance Authorization (${IC.INSURANCE_CONSENT_VERSION})`);
    expect(a.metadata).toEqual({ version: "2026-11-13.v1", text: IC.INSURANCE_CONSENT_TEXT, source: "website_renewal", step: "renewal" });
    expect(Object.keys(a.metadata).sort()).toEqual(["source", "step", "text", "version"]);
    const form = readFileSync("src/components/site/RenewalForm.tsx", "utf8");
    expect(form).toContain("{INSURANCE_CONSENT_CHECKBOX_LABEL}");
    expect(readFileSync("src/components/site/ApplicationWizard.tsx", "utf8")).toContain("{INSURANCE_CONSENT_CHECKBOX_LABEL}");
    expect(IC.INSURANCE_CONSENT_CHECKBOX_LABEL).toBe("I have read and agree to the Insurance Authorization above.");
    expect(IC.INSURANCE_CONSENT_LABEL).toBe("I have read and agree to the Insurance Authorization below.");
    expect(IC.INSURANCE_CONSENT_TEXT).not.toContain("Authorization above");
    expect(IC.INSURANCE_CONSENT_TEXT.startsWith(IC.INSURANCE_CONSENT_LABEL)).toBe(true);
    const app = db.state.applications[0];
    expect(app.address).toBe("2 New Ave");
    expect(app.state).toBe("FL");
    expect(app.license_photo_url).toBe(PATH);
    expect(app.sms_consent).toBeNull();
    expect(db.state.audit_log.some((r) => r.action === RR.RENEWAL_COMPLETED_ACTION)).toBe(true);
  });
  test("no Insurance Authorization, no save and no log", async () => {
    const db = await started();
    const res = await S.submitRenewalCore(db, APP, { ...input, insuranceConsent: false }, { ...deps(db), sync: async () => 0 });
    expect(res.ok).toBe(false);
    expect(db.state.audit_log.some((r) => r.action === IC.INSURANCE_CONSENT_ACTION)).toBe(false);
    expect(db.state.applications[0].address).toBe("1 Old St");
  });
  test("text consent is optional and stored with the /apply wording; an earlier STOP stays", async () => {
    const db = await started();
    db.state.applications[0].sms_opt_out_at = "2026-11-01T00:00:00.000Z";
    await S.submitRenewalCore(db, APP, { ...input, smsConsent: true }, { ...deps(db), sync: async () => 0, phoneE164: () => null });
    const { SMS_CONSENT_TEXT, SMS_CONSENT_VERSION } = await import("../src/lib/sms-consent");
    const app = db.state.applications[0];
    expect(app.sms_consent).toBe(true);
    expect(app.sms_consent_text).toBe(SMS_CONSENT_TEXT);
    expect(app.sms_consent_version).toBe(SMS_CONSENT_VERSION);
    expect(app.sms_consent_source).toBe("website_renewal");
    expect(app.sms_opt_out_at).toBe("2026-11-01T00:00:00.000Z");
  });
  test("refused without a New Rental, and for a file we did not issue", async () => {
    const db = fakeDb(world());
    await expect(S.submitRenewalCore(db, APP, input, { ...deps(db), sync: async () => 0 })).rejects.toThrow(S.RENEWAL_CLOSED_MESSAGE);
    const db2 = await started();
    const bad = await S.submitRenewalCore(db2, APP, { ...input, licensePath: "elsewhere/x.jpg" }, { ...deps(db2), sync: async () => 0 });
    expect(bad.ok).toBe(false);
  });
  test("an old closed rental does not lock the Renewal link", () => {
    expect(RR.pickedUpSinceNewRental("approved", [{ status: "closed", created_at: "2026-10-24T00:00:00Z" }], "2026-12-06T17:00:00Z")).toBe(false);
    expect(RR.pickedUpSinceNewRental("approved", [{ status: "active", created_at: "2026-12-07T00:00:00Z" }], "2026-12-06T17:00:00Z")).toBe(true);
  });
});
