/**
 * v1.22 (v1.21 with recovery, card-on-file, credit reporting, fee-table,
 * idling, and final-statement updates) stays approved and selectable.
 * Fake data only; no database, no email, no Stripe, nothing sent.
 * Run: bunx vitest run scripts/agreement-v122.test.ts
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
import { libraryTemplate, acknowledgmentsOf, lineDiff, DEFAULT_LIBRARY_KEY, OWNER_APPROVED_LIBRARY, LIBRARY } from "../src/lib/agreement-library";
import { V121_SOURCE, V121_TERM_DEFAULTS } from "../src/lib/agreement-v121";
import {
  V122_SOURCE,
  V122_TERM_DEFAULTS,
  V121_FEE_KEY,
  V122_FEE_KEY,
  V121_FEE_TOWING,
  V122_FEE_TOWING,
  V121_SECTION_3_3,
  V122_SECTION_3_3,
  V121_SECTION_3_4,
  V122_SECTION_3_4,
  V121_SECTION_4_INTRO,
  V122_SECTION_4_INTRO,
  V121_KEY_ROW,
  V122_KEY_ROW,
  V122_GPS_TAMPER_ROW,
  V122_TRANSPONDER_ROW,
  V121_SECTION_10_2_END,
  V122_SECTION_10_2_END,
  V121_SECTION_13_4,
  V122_SECTION_13_4,
  V121_SECTION_17_1,
  V122_SECTION_17_1,
  V121_SECTION_24,
  V122_SECTION_24,
  V121_SECTION_28_SURVIVAL,
  V122_SECTION_28_SURVIVAL,
} from "../src/lib/agreement-v122";
import { FL_ADDENDUM_SOURCE, FL_ADDENDUM_VERSION, FL_ADDENDUM_OWNER_APPROVAL } from "../src/lib/agreement-fl-addendum";
import { parseLayout, layoutToText } from "../src/lib/agreement-layout";
import { resolveTerms, writeTerms } from "../src/lib/agreement-builder";
import { AMENDMENT_TEMPLATE_KEY } from "../src/lib/rental-amendment";
import { SWAP_TERMS_VERSION } from "../src/lib/vehicle-swap";
import { versionHasTollProcessingFee, TOLL_FEE_SINCE_VERSION } from "../src/lib/toll-processing-fee";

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
const v122 = libraryTemplate("insurance_included_v122")!;
const v121 = libraryTemplate("insurance_included_v121")!;
const resolved = resolveTerms(writeTerms(V122_SOURCE, V122_TERM_DEFAULTS));
const resolved121 = resolveTerms(writeTerms(V121_SOURCE, V121_TERM_DEFAULTS));

describe("v1.22 stays approved; v1.21 stays unchanged", () => {
  it("v1.21 and v1.22 stay approved; new sends, amendments, and swaps use v1.23", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v123");
    expect(AMENDMENT_TEMPLATE_KEY).toBe(DEFAULT_LIBRARY_KEY);
    expect(SWAP_TERMS_VERSION).toBe("v1.23");
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v121).toEqual({ at: "2026-12-03", by: "Dolmar Cross (Owner), on merging the v1.21 PR" });
    expect(OWNER_APPROVED_LIBRARY.insurance_included_v122).toEqual({ at: "2026-12-19", by: "Dolmar Cross (Owner), on merging the v1.22 PR" });
    expect(v122.displayVersion).toBe("1.22");
    expect(v122.insuranceIncluded).toBe(true);
    expect(v122.compareWith).toBe("insurance_included_v121");
    expect(V122_SOURCE).toContain("#- Vehicle Rental Agreement (v1.22)");
    expect(acknowledgmentsOf(v122.body)).toEqual(acknowledgmentsOf(v121.body));
    expect(parseLayout(v122.body).filter((b) => b.k === "sig")).toHaveLength(1);
    expect(LIBRARY).toHaveLength(12);
  });

  it("keeps v1.21 wording except the listed substitutions", () => {
    const diff = lineDiff(V121_SOURCE, V122_SOURCE);
    const dels = diff.filter((d) => d.t === "del").map((d) => d.line);
    expect(dels).toEqual([
      "#- Vehicle Rental Agreement (v1.21)",
      V121_SECTION_3_3,
      V121_SECTION_3_4,
      V121_SECTION_4_INTRO,
      V121_KEY_ROW,
      expect.stringContaining("- modify the Vehicle, including window tint, stereo, lighting, or decals other than required Platform signage; or"),
      "A prohibited use may void insurance coverage, and you are responsible for all losses that result.",
      V121_SECTION_13_4,
      V121_SECTION_17_1,
      V121_SECTION_24,
      V121_SECTION_28_SURVIVAL,
    ]);
    expect(V121_SOURCE).toContain(V121_SECTION_3_3);
    expect(V121_SOURCE).toContain(V121_SECTION_17_1);
    expect(V121_SOURCE).toContain(V121_SECTION_24);
    expect(V121_SOURCE).not.toContain("Equifax, Experian, and TransUnion");
    expect(V121_SOURCE).not.toContain("office/shop or agreed-upon location");
    expect(V121_SOURCE).not.toContain("off-session charges");
    expect(V121_TERM_DEFAULTS.fee_key).toBe(V121_FEE_KEY);
    expect(V121_TERM_DEFAULTS.fee_towing).toBe(V121_FEE_TOWING);
    expect(v121.body).toContain("Lost or damaged key / fob");
    expect(v121.body).toContain("at the agreed place");
    expect(resolved121).toContain(V121_FEE_KEY);
    expect(resolved121).toContain(V121_FEE_TOWING);
  });

  it("prints every v1.22 clause and keeps the v1.21 toll fee", () => {
    expect(V122_SOURCE).toContain(V122_SECTION_3_3);
    expect(V122_SOURCE).toContain(V122_SECTION_3_4);
    expect(V122_SOURCE).toContain(V122_SECTION_4_INTRO);
    expect(V122_SOURCE).toContain(V122_KEY_ROW);
    expect(V122_SOURCE).toContain(V122_GPS_TAMPER_ROW);
    expect(V122_SOURCE).toContain(V122_TRANSPONDER_ROW);
    expect(V122_SOURCE).toContain(V122_SECTION_10_2_END);
    expect(V122_SOURCE).toContain(V122_SECTION_13_4);
    expect(V122_SOURCE).toContain(V122_SECTION_17_1);
    expect(V122_SOURCE).toContain(V122_SECTION_24);
    expect(V122_SOURCE).toContain(V122_SECTION_28_SURVIVAL);
    expect(resolved).toContain("You authorize us to make off-session charges to the saved card on file after return, termination, or repossession");
    expect(resolved).toContain("Cancelling Autopay at check-in does not end your duty to keep a card on file");
    expect(resolved).toContain("You must return the Vehicle to our office/shop or agreed-upon location.");
    expect(resolved).toContain("| Lost, unreturned, or damaged key or fob | " + V122_FEE_KEY);
    expect(resolved).toContain(V122_GPS_TAMPER_ROW);
    expect(resolved).toContain(V122_TRANSPONDER_ROW);
    expect(resolved).toContain("| Vehicle recovery | " + V122_FEE_TOWING);
    expect(resolved).toContain("excessive or prolonged engine idling, including leaving the engine running unattended or idling for extended periods");
    expect(resolved).toContain("you are responsible for the resulting wear, maintenance, or repair costs.");
    expect(resolved).toContain("we may charge your saved card on file off-session for it as it comes in");
    expect(resolved).toContain("Return the Vehicle on time to our office/shop or agreed-upon location");
    expect(resolved).toContain("Equifax, Experian, and TransUnion");
    expect(resolved).toContain("itemized final statement within 14 to 30 days");
    expect(resolved).toContain("Your authorization for off-session charges to the saved card on file also survives return, termination, or repossession");
    expect(resolved).toContain("| Tolls (SunPass / toll-by-plate) | Actual amount owed + $2.50 processing fee per toll");
    expect(resolved).toContain("you also pay the $2.50 processing fee shown in Section 4");
    expect(V122_TERM_DEFAULTS.fee_toll_processing).toBe("$2.50");
    expect(V122_TERM_DEFAULTS.fee_citation_admin).toBe("$25");
    expect(resolved).not.toMatch(/kill switch/i);
    expect(resolved).not.toMatch(/\b(Partner|JV|joint venture)\b/);
    expect(/[\u2013\u2014]/.test(V122_SOURCE)).toBe(false);
    expect(V122_SOURCE).not.toMatch(/\d{2,} .+(Ave|Street|St|Blvd|Road|Rd)\b/);
  });

  it("toll processing fee still applies to v1.21 and v1.22, not v1.20", () => {
    expect(TOLL_FEE_SINCE_VERSION).toBe("1.21");
    expect(versionHasTollProcessingFee("1.20")).toBe(false);
    expect(versionHasTollProcessingFee("1.21")).toBe(true);
    expect(versionHasTollProcessingFee("1.22")).toBe(true);
  });

  it("an explicit v1.22 send stores v1.22 and leaves an explicit v1.21 send on v1.21", async () => {
    const db = fakeDb(seed());
    const sent = await issueAgreement(db as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null), templateKey: "insurance_included_v122" });
    const row = db.state.agreements.find((a: any) => a.id === sent.id);
    expect(row.metadata.template_key).toBe("insurance_included_v122");
    expect(row.body).toContain("(v1.22)");
    expect(row.body).toContain("office/shop or agreed-upon location");
    expect(row.body).toContain("Equifax, Experian, and TransUnion");
    expect(row.body).toContain("off-session charges to the saved card on file");
    expect(row.body).toContain("$150 minimum or actual replacement or rekeying cost (whichever is greater) + Loss of Use");
    expect(row.body).not.toMatch(/\{\{|\[\[|__________|\[__\]/);
    const older = fakeDb(seed());
    const sent121 = await issueAgreement(older as any, APP.id, { createdBy: null, prep: fleetAgreementPrep({ enabled: true, amount: 50 }, null), templateKey: "insurance_included_v121" });
    const row121 = older.state.agreements.find((a: any) => a.id === sent121.id);
    expect(row121.metadata.template_key).toBe("insurance_included_v121");
    expect(row121.body).toContain("(v1.21)");
    expect(row121.body).toContain(V121_SECTION_17_1);
    expect(row121.body).not.toContain("office/shop or agreed-upon location");
    expect(row121.body).not.toContain("Equifax, Experian, and TransUnion");
    expect(row121.body).toContain("Actual replacement cost + Loss of Use");
  });

  it("a preview of v1.22 has one agreement and keeps the per-toll fee", async () => {
    const p = await prepare(fakeDb(seed()) as any, APP.id, fleetAgreementPrep({ enabled: true, amount: 50 }, null), "insurance_included_v122");
    expect(p.tpl.meta.key).toBe("insurance_included_v122");
    expect(plain(p.body)).toContain("office/shop or agreed-upon location");
    expect(plain(p.body)).toContain("itemized final statement within 14 to 30 days");
    expect(plain(p.body)).toContain("$2.50 processing fee per toll");
    expect(parseLayout(p.body).filter((b) => b.k === "sig")).toHaveLength(1);
  });

  it("the Florida addendum stays preview-only and now carries the v1.22 protections", () => {
    expect(FL_ADDENDUM_VERSION).toBe("1.2");
    expect(FL_ADDENDUM_OWNER_APPROVAL).toBeNull();
    expect(FL_ADDENDUM_SOURCE).toContain("office/shop or agreed-upon location");
    expect(FL_ADDENDUM_SOURCE).toContain("Equifax, Experian, and TransUnion");
    expect(FL_ADDENDUM_SOURCE).toContain("itemized final statement within 14 to 30 days");
    expect(FL_ADDENDUM_SOURCE).not.toMatch(/kill switch/i);
    expect(FL_ADDENDUM_SOURCE).not.toMatch(/[\u2013\u2014]/);
    for (const f of ["src/lib/agreements.functions.ts", "src/lib/agreement-v122.ts", "src/lib/vehicle-swap.server.ts", "src/lib/rental-amendment.ts"]) {
      expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).not.toMatch(/agreement-fl-addendum|FL_ADDENDUM/);
    }
  });
});
