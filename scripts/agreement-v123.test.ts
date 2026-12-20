/**
 * v1.23 (v1.22 with the daily toll fee) is the default agreement. Fake data
 * only; no database, no email, no Stripe, nothing sent.
 * Run: bunx vitest run scripts/agreement-v123.test.ts
 */
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, it, expect, vi } from "vitest";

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
import { libraryTemplate, acknowledgmentsOf, lineDiff, DEFAULT_LIBRARY_KEY, OWNER_APPROVED_LIBRARY, LIBRARY } from "../src/lib/agreement-library";
import { V122_SOURCE, V122_TERM_DEFAULTS } from "../src/lib/agreement-v122";
import {
  V123_SOURCE,
  V123_TERM_DEFAULTS,
  V122_TOLL_ROW,
  V123_TOLL_ROW,
  V122_SECTION_13_1_END,
  V123_SECTION_13_1_END,
  V122_SECTION_13_6,
  V123_SECTION_13_6,
  V123_TOLL_PROCESSING_FEE,
} from "../src/lib/agreement-v123";
import { parseLayout, layoutToText } from "../src/lib/agreement-layout";
import { resolveTerms, writeTerms } from "../src/lib/agreement-builder";
import { AMENDMENT_TEMPLATE_KEY } from "../src/lib/rental-amendment";
import { SWAP_TERMS_VERSION } from "../src/lib/vehicle-swap";
import { versionHasDailyTollFee, versionHasTollProcessingFee } from "../src/lib/toll-processing-fee";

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
const v123 = libraryTemplate("insurance_included_v123")!;
const v122 = libraryTemplate("insurance_included_v122")!;
const resolved = resolveTerms(writeTerms(V123_SOURCE, V123_TERM_DEFAULTS));

describe("v1.23 is the default; v1.22 stays unchanged", () => {
  it("v1.22 stays approved; new sends, amendments, and swaps use v1.23", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v123");
    expect(AMENDMENT_TEMPLATE_KEY).toBe(DEFAULT_LIBRARY_KEY);
    expect(SWAP_TERMS_VERSION).toBe("v1.23");
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v123).toEqual({ at: "2026-12-20", by: "Dolmar Cross (Owner), on merging the v1.23 PR" });
    expect(v123.displayVersion).toBe("1.23");
    expect(v123.compareWith).toBe("insurance_included_v122");
    expect(V123_SOURCE).toContain("#- Vehicle Rental Agreement (v1.23)");
    expect(acknowledgmentsOf(v123.body)).toEqual(acknowledgmentsOf(v122.body));
    expect(LIBRARY).toHaveLength(12);
  });

  it("keeps v1.22 wording except the toll fee substitutions", () => {
    const diff = lineDiff(V122_SOURCE, V123_SOURCE);
    const dels = diff.filter((d) => d.t === "del").map((d) => d.line);
    expect(dels).toEqual([
      "#- Vehicle Rental Agreement (v1.22)",
      V122_TOLL_ROW,
      expect.stringContaining(V122_SECTION_13_1_END),
      V122_SECTION_13_6,
    ]);
    expect(V122_SOURCE).toContain(V122_TOLL_ROW);
    expect(V122_TERM_DEFAULTS.fee_toll_processing).toBe("$2.50");
    expect(resolveTerms(writeTerms(V122_SOURCE, V122_TERM_DEFAULTS))).toContain("$2.50 processing fee per toll");
  });

  it("prints the daily toll fee, keeps the $25 citation fee, and has no em dashes", () => {
    expect(V123_SOURCE).toContain(V123_TOLL_ROW);
    expect(V123_SOURCE).toContain(V123_SECTION_13_1_END);
    expect(V123_SOURCE).toContain(V123_SECTION_13_6);
    expect(resolved).toContain(`| Tolls (SunPass / toll-by-plate) | Actual amount owed + ${V123_TOLL_PROCESSING_FEE}`);
    expect(resolved).toContain("You can avoid this fee by using your own SunPass or toll transponder.");
    expect(resolved).toContain("Actual amount owed + $25 administrative fee per citation");
    expect(resolved).toContain("office/shop or agreed-upon location");
    expect(V123_TERM_DEFAULTS.fee_toll_processing).toBe(V123_TOLL_PROCESSING_FEE);
    expect(V123_TERM_DEFAULTS.fee_citation_admin).toBe("$25");
    expect(resolved).not.toContain("$2.50");
    expect(resolved).not.toMatch(/\b(Partner|JV|joint venture)\b/);
    expect(/[\u2013\u2014]/.test(V123_SOURCE)).toBe(false);
  });

  it("daily toll fee applies to v1.23, per-toll fee stays on v1.21 and v1.22", () => {
    expect(versionHasTollProcessingFee("1.22")).toBe(true);
    expect(versionHasDailyTollFee("1.22")).toBe(false);
    expect(versionHasDailyTollFee("1.23")).toBe(true);
  });

  it("the default send stores v1.23 and leaves an explicit v1.22 send on v1.22", async () => {
    const db = fakeDb(seed());
    const sent = await issueAgreement(db as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null) });
    const row = db.state.agreements.find((a: any) => a.id === sent.id);
    expect(row.metadata.template_key).toBe("insurance_included_v123");
    expect(row.body).toContain("(v1.23)");
    expect(row.body).toContain(V123_TOLL_PROCESSING_FEE);
    expect(row.body).toContain("your own SunPass or toll transponder");
    expect(row.body).not.toMatch(/\{\{|\[\[|__________|\[__\]/);
    const older = fakeDb(seed());
    const sent122 = await issueAgreement(older as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null), templateKey: "insurance_included_v122" });
    const row122 = older.state.agreements.find((a: any) => a.id === sent122.id);
    expect(row122.metadata.template_key).toBe("insurance_included_v122");
    expect(row122.body).toContain("(v1.22)");
    expect(row122.body).toContain("$2.50 processing fee per toll");
  });

  it("a preview of the default has no blockers and one agreement", async () => {
    const p = await prepare(fakeDb(seed()) as any, APP.id);
    expect(p.blockers).toEqual([]);
    expect(p.tpl.meta.key).toBe("insurance_included_v123");
    expect(plain(p.body)).toContain(V123_TOLL_PROCESSING_FEE);
    expect(parseLayout(p.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });
});
