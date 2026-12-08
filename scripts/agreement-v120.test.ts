/**
 * v1.20 (v1.19 with Section 2.2 capped at 11 months after the Rental Start
 * Date) is the default agreement. Fake data only; no database, no email, no
 * Stripe, nothing sent.
 * Run: bunx vitest run scripts/agreement-v120.test.ts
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
import { V119_SOURCE, V119_TERM_DEFAULTS } from "../src/lib/agreement-v119";
import { V120_SOURCE, V120_TERM_DEFAULTS, V119_SECTION_2_2, V120_SECTION_2_2 } from "../src/lib/agreement-v120";
import { FL_ADDENDUM_SOURCE, FL_ADDENDUM_VERSION, FL_ADDENDUM_OWNER_APPROVAL } from "../src/lib/agreement-fl-addendum";
import { CLAUSE_STARTER_INTERRUPT_V118 } from "../src/lib/agreement-v118";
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
const v120 = libraryTemplate("insurance_included_v120")!;
const resolved = resolveTerms(writeTerms(V120_SOURCE, V120_TERM_DEFAULTS));
const section2 = resolved.slice(resolved.indexOf("## 2. Rental Term"), resolved.indexOf("## 3. Rent"));
const section10 = resolved.slice(resolved.indexOf("## 10."), resolved.indexOf("## 11."));
const section20 = resolved.slice(resolved.indexOf("## 20."), resolved.indexOf("## 21."));

const SECTION_10_1 =
  "You may use the Vehicle for personal driving and for rideshare and delivery work under your own Platform accounts. Unlimited miles within 100 miles of Tampa are included, with no per-mile charge.";
const SECTION_20_1 =
  "REAL RENTALS is engaged in the trade or business of renting motor vehicles. This Agreement is a rental of a motor vehicle for a period of less than one year.";

describe("v1.21 is the default; older families stay unchanged", () => {
  it("v1.19 stays approved; new sends, amendments, and swaps use v1.21", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v121");
    expect(AMENDMENT_TEMPLATE_KEY).toBe(DEFAULT_LIBRARY_KEY);
    expect(SWAP_TERMS_VERSION).toBe("v1.21");
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v119).toEqual({ at: "2026-11-28", by: "Dolmar Cross (Owner), on merging the v1.19 PR" });
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v120).toEqual({ at: "2026-11-28", by: "Dolmar Cross (Owner), on merging the v1.20 PR" });
    expect(v120.displayVersion).toBe("1.20");
    expect(v120.insuranceIncluded).toBe(true);
    expect(v120.compareWith).toBe("insurance_included_v119");
    expect(V120_SOURCE).toContain("#- Vehicle Rental Agreement (v1.20)");
    expect(acknowledgmentsOf(v120.body)).toEqual(acknowledgmentsOf(libraryTemplate("insurance_included_v119")!.body));
    expect(parseLayout(v120.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });

  it("keeps every v1.19 clause except the title and Section 2.2", () => {
    const diff = lineDiff(V119_SOURCE, V120_SOURCE);
    const dels = diff.filter((d) => d.t === "del").map((d) => d.line);
    expect(dels).toEqual([
      "#- Vehicle Rental Agreement (v1.19)",
      expect.stringContaining(V119_SECTION_2_2),
    ]);
    const adds = diff.filter((d) => d.t === "add").map((d) => d.line);
    expect(adds).toEqual([
      "#- Vehicle Rental Agreement (v1.20)",
      expect.stringContaining(V120_SECTION_2_2),
    ]);
    expect(V119_SOURCE).toContain(V119_SECTION_2_2);
    expect(V119_SOURCE).not.toContain("end no later than 11 months after the Rental Start Date");
    expect(V120_TERM_DEFAULTS).toEqual(V119_TERM_DEFAULTS);
    expect(V120_SOURCE).toContain("occasioned wholly or in part");
    expect(V120_SOURCE).toContain("GPS history, and photos");
    expect(V120_SOURCE).toContain(CLAUSE_STARTER_INTERRUPT_V118);
  });

  it("Section 2.2 caps automatic renewal at 11 months after the Rental Start Date", () => {
    expect(section2).toContain("**2.1 Minimum Term.**");
    expect(section2).toContain("starting on the Rental Start Date.");
    expect(section2).toContain(V120_SECTION_2_2);
    expect(section2).toContain("Notwithstanding any automatic renewal, this Agreement will end no later than 11 months after the Rental Start Date.");
    expect(section2).toContain("If you wish to continue renting after that date, you and REAL RENTALS must sign a new rental agreement.");
    expect(section2).toContain("You may not keep the Vehicle for any period that has not been paid for.");
    expect(section2).toContain("If any payment is not received when due, the Rental Period expires at the end of the last paid period, and your right to possess the Vehicle ends at that time without further notice.");
    expect(section2).toContain("**2.3 Ending After the Minimum Term.**");
    expect(resolved).toMatch(/\*\*Rental Start Date\*\* means the date and time you take the Vehicle/);
    expect(section2).not.toContain(V119_SECTION_2_2);
    expect(/[\u2013\u2014]/.test(V120_SOURCE)).toBe(false);
  });

  it("Section 10.1 and Section 20.1 are unchanged", () => {
    expect(section10).toContain("**10.1 Permitted Use.** " + SECTION_10_1);
    expect(section20).toContain("**20.1 Rental Business.** " + SECTION_20_1);
    expect(section20).toContain("for a period of less than one year.");
    const v119 = resolveTerms(writeTerms(V119_SOURCE, V119_TERM_DEFAULTS));
    expect(section10).toBe(v119.slice(v119.indexOf("## 10."), v119.indexOf("## 11.")));
    expect(section20).toBe(v119.slice(v119.indexOf("## 20."), v119.indexOf("## 21.")));
  });

  it("the default send stores v1.21 and leaves an explicit v1.19 send on v1.19", async () => {
    const db = fakeDb(seed());
    const sent = await issueAgreement(db as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null) });
    const row = db.state.agreements.find((a: any) => a.id === sent.id);
    expect(row.metadata.template_key).toBe("insurance_included_v121");
    expect(row.body).toContain("(v1.21)");
    expect(row.body).toContain("end no later than 11 months after the Rental Start Date");
    expect(row.body).toContain("you and REAL RENTALS must sign a new rental agreement");
    expect(row.body).toContain("occasioned wholly or in part");
    expect(row.body).not.toMatch(/\{\{|\[\[|__________|\[__\]/);
    const older = fakeDb(seed());
    const sent119 = await issueAgreement(older as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null), templateKey: "insurance_included_v119" });
    const row119 = older.state.agreements.find((a: any) => a.id === sent119.id);
    expect(row119.metadata.template_key).toBe("insurance_included_v119");
    expect(row119.body).toContain("(v1.19)");
    expect(row119.body).toContain(V119_SECTION_2_2);
    expect(row119.body).not.toContain("end no later than 11 months after the Rental Start Date");
  });

  it("a preview of the default has no blockers and one agreement", async () => {
    const p = await prepare(fakeDb(seed()) as any, APP.id);
    expect(p.blockers).toEqual([]);
    expect(p.tpl.meta.key).toBe("insurance_included_v121");
    expect(plain(p.body)).toContain("end no later than 11 months after the Rental Start Date");
    expect(parseLayout(p.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });

  it("the Florida addendum stays preview-only and is not changed by v1.20", () => {
    expect(FL_ADDENDUM_VERSION).toBe("1.1");
    expect(FL_ADDENDUM_OWNER_APPROVAL).toBeNull();
    expect(FL_ADDENDUM_SOURCE).toContain(CLAUSE_STARTER_INTERRUPT_V118);
    expect(FL_ADDENDUM_SOURCE).not.toContain("11 months after the Rental Start Date");
    const flSrc = readFileSync(new URL("../src/lib/agreement-fl-addendum.ts", import.meta.url), "utf8");
    expect(flSrc).not.toMatch(/agreement-v120|V120_/);
    for (const f of ["src/lib/agreements.functions.ts", "src/lib/agreement-v120.ts", "src/lib/vehicle-swap.server.ts", "src/lib/rental-amendment.ts"]) {
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).not.toMatch(/agreement-fl-addendum|FL_ADDENDUM/);
    }
  });
});
