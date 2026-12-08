/**
 * v1.19 (v1.18 with Section 21 wholly or in part indemnity wording) stays
 * selectable. The default is now v1.20. Fake data only; no database, no email, no Stripe, nothing
 * sent.
 * Run: bunx vitest run scripts/agreement-v119.test.ts
 */
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("@/lib/esign.server", () => ({
  getCompanySigner: async () => ({ name: "Test Signer", title: "Operations Lead" }),
  deliverSigningLink: async () => ({ email: "skipped", sms: "skipped", delivered: false }),
}));
vi.mock("@/lib/audit.server", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/roles.server", () => ({ getActor: async () => null }));
vi.mock("@/lib/email.server", () => ({ sendPortalInviteEmail: async () => { throw new Error("no email in tests"); } }));
vi.mock("@/lib/reservation-confirmation.server", () => ({ maybeConfirmReservation: async () => null }));

import { prepareAgreementForTest as prepare, issueAgreement } from "../src/lib/agreements.functions";
import { fleetAgreementPrep } from "../src/lib/fleet-agreement.server";
import { libraryTemplate, acknowledgmentsOf, lineDiff, DEFAULT_LIBRARY_KEY, OWNER_APPROVED_LIBRARY } from "../src/lib/agreement-library";
import { V118_SOURCE, V118_TERM_DEFAULTS, CLAUSE_STARTER_INTERRUPT_V118 } from "../src/lib/agreement-v118";
import { V119_SOURCE, V119_TERM_DEFAULTS, V118_SECTION_21, V119_SECTION_21 } from "../src/lib/agreement-v119";
import { FL_ADDENDUM_SOURCE, FL_ADDENDUM_VERSION, FL_ADDENDUM_OWNER_APPROVAL } from "../src/lib/agreement-fl-addendum";
import { parseLayout, layoutToText } from "../src/lib/agreement-layout";
import { resolveTerms, writeTerms } from "../src/lib/agreement-builder";
import { AMENDMENT_TEMPLATE_KEY } from "../src/lib/rental-amendment";
import { SWAP_TERMS_VERSION } from "../src/lib/vehicle-swap";

type Rows = Record<string, any[]>;
function fakeDb(seed: Rows) {
  const state: Rows = JSON.parse(JSON.stringify(seed));
  let n = 0;
  function q(table: string) {
    const f: ((r: any) => boolean)[] = [];
    let lim = Infinity; let op: "select" | "update" | "insert" = "select"; let patch: any = null; let inserted: any = null;
    const all = () => (state[table] ??= []);
    const run = () => {
      if (table === "license_dmv_checks" && !("license_dmv_checks" in seed)) return { data: null, error: { code: "42P01", message: `relation "license_dmv_checks" does not exist` } };
      if (op === "insert") return { data: inserted, error: null };
      const hit = all().filter((r) => f.every((g) => g(r)));
      if (op === "update") { hit.forEach((r) => Object.assign(r, patch)); return { data: hit, error: null }; }
      return { data: hit.slice(0, lim), error: null };
    };
    const api: any = {
      select: () => api, order: () => api,
      eq: (k: string, v: any) => (f.push((r) => r[k] === v), api),
      neq: (k: string, v: any) => (f.push((r) => r[k] !== v), api),
      is: (k: string, v: any) => (f.push((r) => (r[k] ?? null) === v), api),
      in: (k: string, v: any[]) => (f.push((r) => v.includes(r[k])), api),
      not: (k: string, o: string, v: any) => (f.push((r) => (o === "is" ? (r[k] ?? null) !== v : r[k] !== v)), api),
      gte: (k: string, v: any) => (f.push((r) => r[k] >= v), api),
      lte: (k: string, v: any) => (f.push((r) => r[k] <= v), api),
      limit: (x: number) => ((lim = x), api),
      update: (p: any) => ((op = "update"), (patch = p), api),
      upsert: (p: any) => { const ex = all().find((r) => r.key === p.key); if (ex) Object.assign(ex, p); else all().push({ ...p }); return api; },
      insert: (row: any) => { op = "insert"; const rows = Array.isArray(row) ? row : [row]; const made = rows.map((r) => ({ id: r.id ?? `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, ...r })); all().push(...made); inserted = made[0]; return api; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
      maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
      single: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
    };
    return api;
  }
  return { from: q, state };
}

const APP: any = {
  id: "11111111-1111-4111-8111-111111111111", full_name: "Jordan Q Sample", email: "jordan.sample@example.com", phone: "+15550100199",
  address: "100 Sample St", city: "Tampa", state: "FL", zip: "33602", dob: "1990-04-02",
  license_number: "S123-456-78-900-0", license_state: "FL", license_expiration: "2030-04-02",
  vehicle_id: "22222222-2222-4222-8222-222222222222", weekly_rent: 375, deposit_amount: null,
  contract_start_date: "2026-11-20", contract_end_date: "2026-12-18", status: "approved", deleted_at: null,
};
const CAR: any = { id: APP.vehicle_id, year: 2021, make: "Toyota", model: "Camry", trim: "LE", color: "Silver", vin: "4T1C11AK5MU123456", weekly_rate: 375, deposit: 0, license_plate: "SMP123", plate_state: "FL", partner_id: null, archived_at: null };
const seed = (): Rows => ({
  applications: [APP], vehicles: [CAR], agreement_templates: [], markets: [], partners: [], agreements: [], esign_recipients: [], rentals: [],
  app_settings: [
    { key: "reservation_fee_auto", value: { enabled: true, amount: 50 } },
    { key: "company_identity", value: { legal_name: "Sample Rentals LLC" } },
  ],
});

const plain = (body: string) => layoutToText(body).replace(/\*\*/g, "");
const v119 = libraryTemplate("insurance_included_v119")!;
const resolved = resolveTerms(writeTerms(V119_SOURCE, V119_TERM_DEFAULTS));
const section21 = resolved.slice(resolved.indexOf("## 21. Indemnification"), resolved.indexOf("## 22. Limitation"));

describe("v1.19 stays selectable; older families stay unchanged", () => {
  it("v1.18 and v1.19 stay approved; new sends, amendments, and swaps use v1.21", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v121");
    expect(AMENDMENT_TEMPLATE_KEY).toBe(DEFAULT_LIBRARY_KEY);
    expect(SWAP_TERMS_VERSION).toBe("v1.21");
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v118).toEqual({ at: "2026-11-28", by: "Dolmar Cross (Owner), on merging the v1.18 PR" });
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v119).toEqual({ at: "2026-11-28", by: "Dolmar Cross (Owner), on merging the v1.19 PR" });
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v120).toEqual({ at: "2026-11-28", by: "Dolmar Cross (Owner), on merging the v1.20 PR" });
    expect(v119.displayVersion).toBe("1.19");
    expect(v119.insuranceIncluded).toBe(true);
    expect(v119.compareWith).toBe("insurance_included_v118");
    expect(V119_SOURCE).toContain("#- Vehicle Rental Agreement (v1.19)");
    expect(acknowledgmentsOf(v119.body)).toEqual(acknowledgmentsOf(libraryTemplate("insurance_included_v118")!.body));
    expect(acknowledgmentsOf(v119.body)).toContain("Section 21: Indemnification.");
    expect(parseLayout(v119.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });

  it("keeps every v1.18 clause except the title and the Section 21 body", () => {
    const diff = lineDiff(V118_SOURCE, V119_SOURCE);
    const dels = diff.filter((d) => d.t === "del").map((d) => d.line);
    expect(dels).toEqual([
      "#- Vehicle Rental Agreement (v1.18)",
      expect.stringContaining(V118_SECTION_21),
    ]);
    const adds = diff.filter((d) => d.t === "add").map((d) => d.line);
    expect(adds).toEqual([
      "#- Vehicle Rental Agreement (v1.19)",
      expect.stringContaining(V119_SECTION_21),
    ]);
    expect(V118_SOURCE).toContain(V118_SECTION_21);
    expect(V118_SOURCE).not.toContain("occasioned wholly or in part");
    expect(V118_SOURCE).toContain("GPS history, and photos");
    expect(V118_SOURCE).toContain(CLAUSE_STARTER_INTERRUPT_V118);
    expect(V119_TERM_DEFAULTS).toEqual(V118_TERM_DEFAULTS);
    expect(V119_SOURCE).toContain("GPS history, and photos");
    expect(V119_SOURCE).toContain(CLAUSE_STARTER_INTERRUPT_V118);
  });

  it("Section 21 uses the approved wholly or in part wording and keeps the existing heading typography", () => {
    expect(section21).toContain("## 21. Indemnification\n");
    expect(section21).not.toContain("## 21. Indemnification.");
    expect(section21).not.toContain("**21. Indemnification.**");
    expect(section21).toContain(V119_SECTION_21);
    expect(section21).toContain("that arise from or are occasioned wholly or in part by:");
    expect(section21).toContain("(b) any act or omission of you or anyone you allowed to use the Vehicle;");
    expect(section21).toContain("(c) any breach of this Agreement;");
    expect(section21).toContain("(d) any false information you gave.");
    expect(section21).toContain("This indemnity applies even if a Protected Party is alleged or found to be negligent, so long as the claim is also occasioned wholly or in part by your acts or omissions, or by the use of the Vehicle during the Rental Period.");
    expect(section21).toContain("This indemnity does not cover a Protected Party's own sole negligence, gross negligence, or intentional misconduct.");
    expect(section21).toContain('the "Protected Parties"');
    expect(section21).toContain("any Vehicle Owner");
    expect(section21).toContain("Platforms");
    expect(section21).toContain("the Renter Policy");
    expect(section21).toContain("the Rental Period");
    expect(section21).not.toContain("that arise from: (a) the use, operation, possession, or condition of the Vehicle");
    expect(/[\u2013\u2014]/.test(V119_SOURCE)).toBe(false);
    expect(section21).not.toMatch(/\[__\]|\[\$__\]|\{\{|\[\[|__________|\(optional\)|DRAFT/i);
  });

  it("the default send stores v1.21 and leaves an explicit v1.18 send on v1.18", async () => {
    const db = fakeDb(seed());
    const sent = await issueAgreement(db as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null) });
    const row = db.state.agreements.find((a: any) => a.id === sent.id);
    expect(row.metadata.template_key).toBe("insurance_included_v121");
    expect(row.body).toContain("(v1.21)");
    expect(row.body).toContain("occasioned wholly or in part");
    expect(row.body).toContain("any act or omission of you or anyone you allowed to use the Vehicle");
    expect(row.body).toContain("GPS history, and photos");
    expect(row.body).toContain("we may activate it to remotely disable the Vehicle");
    expect(row.body).not.toMatch(/\{\{|\[\[|__________|\[__\]/);
    const older = fakeDb(seed());
    const sent118 = await issueAgreement(older as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null), templateKey: "insurance_included_v118" });
    const row118 = older.state.agreements.find((a: any) => a.id === sent118.id);
    expect(row118.metadata.template_key).toBe("insurance_included_v118");
    expect(row118.body).toContain("(v1.18)");
    expect(row118.body).toContain(V118_SECTION_21);
    expect(row118.body).not.toContain("occasioned wholly or in part");
  });

  it("a preview of the default has no blockers and one agreement", async () => {
    const p = await prepare(fakeDb(seed()) as any, APP.id);
    expect(p.blockers).toEqual([]);
    expect(p.tpl.meta.key).toBe("insurance_included_v121");
    expect(plain(p.body)).toContain("occasioned wholly or in part");
    expect(parseLayout(p.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });

  it("the Florida addendum stays preview-only and is not changed by v1.19", () => {
    expect(FL_ADDENDUM_VERSION).toBe("1.1");
    expect(FL_ADDENDUM_OWNER_APPROVAL).toBeNull();
    expect(FL_ADDENDUM_SOURCE).toContain(CLAUSE_STARTER_INTERRUPT_V118);
    expect(FL_ADDENDUM_SOURCE).not.toContain("occasioned wholly or in part");
    const flSrc = readFileSync(new URL("../src/lib/agreement-fl-addendum.ts", import.meta.url), "utf8");
    expect(flSrc).not.toMatch(/agreement-v119|V119_/);
    for (const f of ["src/lib/agreements.functions.ts", "src/lib/agreement-v119.ts", "src/lib/agreement-v120.ts", "src/lib/vehicle-swap.server.ts", "src/lib/rental-amendment.ts"]) {
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).not.toMatch(/agreement-fl-addendum|FL_ADDENDUM/);
    }
  });
});
