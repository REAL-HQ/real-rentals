/**
 * Rental end dates are capped at 11 months after the Rental Start Date (Section 2.2),
 * and staff are alerted 30 days before that mark. Fake data only; nothing is sent.
 * Run: npx vitest run scripts/rental-11-month-cap.test.ts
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

import { agreementSendCheck } from "../src/lib/agreements.functions";
import {
  addCalendarMonthsIso, maxRentalEndIso, rentalEndPastCap, newAgreementDue, RENTAL_END_PAST_CAP_ERROR, NEW_AGREEMENT_ALERT_DAYS,
} from "../src/lib/agreement-dates";
import { activationAgreementPatch } from "../src/lib/driver-list-activation";
import { recordFillsFromDetails } from "../src/lib/agreement-fills";
import { summarizeActiveRenters, type ActiveRenterFact } from "../src/lib/overview-active-renters";

type Rows = Record<string, any[]>;
function fakeDb(seed: Rows) {
  const state: Rows = JSON.parse(JSON.stringify(seed));
  let n = 0;
  function q(table: string) {
    const f: ((r: any) => boolean)[] = [];
    let lim = Infinity; let op: "select" | "update" | "insert" = "select"; let patch: any = null; let inserted: any = null;
    const all = () => (state[table] ??= []);
    const run = () => {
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


describe("the 11-month limit", () => {
  it("adds calendar months and clamps month ends", () => {
    expect(maxRentalEndIso("2026-01-31")).toBe("2026-12-31");
    expect(maxRentalEndIso("2026-03-31")).toBe("2027-02-28");
    expect(maxRentalEndIso("2027-03-31")).toBe("2028-02-29");
    expect(maxRentalEndIso("2027-03-30")).toBe("2028-02-29");
    expect(maxRentalEndIso("2028-02-29")).toBe("2029-01-29");
    expect(maxRentalEndIso("2026-08-31")).toBe("2027-07-31");
    expect(maxRentalEndIso("2026-10-11")).toBe("2027-09-11");
    expect(maxRentalEndIso("2026-12-31")).toBe("2027-11-30");
    expect(maxRentalEndIso("2026-01-01")).toBe("2026-12-01");
    expect(addCalendarMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addCalendarMonthsIso("2026-01-31", 13)).toBe("2027-02-28");
  });

  it("returns null for anything that is not a real date", () => {
    for (const bad of [null, undefined, "", "2026-02-30", "11/05/2026", 5, "2026-13-01"]) expect(maxRentalEndIso(bad)).toBeNull();
  });

  it("allows the 11-month day itself and refuses the day after", () => {
    expect(rentalEndPastCap("2026-01-31", "2026-12-31")).toBe(false);
    expect(rentalEndPastCap("2026-01-31", "2027-01-01")).toBe(true);
    expect(rentalEndPastCap("2026-03-31", "2027-02-28")).toBe(false);
    expect(rentalEndPastCap("2026-03-31", "2027-03-01")).toBe(true);
    expect(rentalEndPastCap("2027-03-31", "2028-02-29")).toBe(false);
    expect(rentalEndPastCap("2027-03-31", "2028-03-01")).toBe(true);
    expect(rentalEndPastCap("2026-10-11", "2027-09-11")).toBe(false);
    expect(rentalEndPastCap("2026-10-11", "2027-09-12")).toBe(true);
    expect(rentalEndPastCap("2026-10-11", "2027-10-11")).toBe(true);
  });

  it("does not block a missing or unreadable date (other checks own those)", () => {
    expect(rentalEndPastCap("2026-10-11", null)).toBe(false);
    expect(rentalEndPastCap("2026-10-11", "")).toBe(false);
    expect(rentalEndPastCap(null, "2030-01-01")).toBe(false);
  });

  it("uses Title Case copy with no em dash", () => {
    expect(RENTAL_END_PAST_CAP_ERROR).toBe("End Date Can't Be More Than 11 Months After Start");
    expect(RENTAL_END_PAST_CAP_ERROR).not.toMatch(/\u2014/);
  });
});

describe("the staff alert", () => {
  it("starts 30 days before the 11-month mark and counts from the start date", () => {
    expect(NEW_AGREEMENT_ALERT_DAYS).toBe(30);
    // Start 2026-01-31 -> mark 2026-12-31 -> alert from 2026-12-01.
    expect(newAgreementDue("2026-01-31", "2026-11-30")).toBeNull();
    expect(newAgreementDue("2026-01-31", "2026-12-01")).toEqual({ dueOn: "2026-12-31", alertFrom: "2026-12-01", overdue: false });
    expect(newAgreementDue("2026-01-31", "2026-12-31")).toEqual({ dueOn: "2026-12-31", alertFrom: "2026-12-01", overdue: false });
    expect(newAgreementDue("2026-01-31", "2027-01-01")).toEqual({ dueOn: "2026-12-31", alertFrom: "2026-12-01", overdue: true });
    // Feb month end: mark 2027-02-28 -> alert from 2027-01-29.
    expect(newAgreementDue("2026-03-31", "2027-01-28")).toBeNull();
    expect(newAgreementDue("2026-03-31", "2027-01-29")?.dueOn).toBe("2027-02-28");
  });

  it("is quiet without a usable start date", () => {
    expect(newAgreementDue(null, "2026-12-01")).toBeNull();
    expect(newAgreementDue("nope", "2026-12-01")).toBeNull();
    expect(newAgreementDue("2026-01-31", "bad")).toBeNull();
  });

  const renter = (id: string, startDate: string | null, endDate: string | null = null): ActiveRenterFact => ({
    id, name: id, plate: "ABC123", vinLast6: null, weeklyRate: 300, autopayOn: false, endDate, startDate, nextDue: null, overdueDays: null,
  });

  it("counts open-ended and dated rentals on the Overview card, soonest first, dates as Dec 24, 2026 source ISO", () => {
    const summary = summarizeActiveRenters({
      today: "2026-11-28",
      paymentsLoaded: false,
      openSwaps: 0,
      renters: [
        renter("later", "2026-01-28"), // mark 2026-12-28, alert starts today
        renter("past", "2025-10-01", "2026-12-01"), // mark 2026-09-01, past
        renter("early", "2026-01-24"), // mark 2026-12-24
        renter("fresh", "2026-10-01"), // mark 2027-09-01
        renter("nostart", null),
      ],
    });
    expect(summary.newAgreementsDue).toBe(3);
    expect(summary.newAgreementAlerts.map((a) => [a.id, a.dueOn, a.overdue])).toEqual([
      ["past", "2026-09-01", true],
      ["early", "2026-12-24", false],
      ["later", "2026-12-28", false],
    ]);
  });
});

describe("every place an end date is set refuses one past the limit", () => {
  it("Add Driver activation draft", () => {
    const draft = { vehicleId: "v", weeklyRate: 300, depositAmount: 0, startDate: "2026-01-31" };
    expect(activationAgreementPatch({ ...draft, endDate: "2026-12-31" }).contract_end_date).toBe("2026-12-31");
    expect(activationAgreementPatch({ ...draft, endDate: null }).contract_end_date).toBeNull();
    expect(() => activationAgreementPatch({ ...draft, endDate: "2027-01-01" })).toThrow(RENTAL_END_PAST_CAP_ERROR);
  });

  it("agreement fills never write an end date past the limit back to the record", () => {
    const base = { driverName: "", driverEmail: "", driverPhone: "", address: "", city: "", state: "", zip: "", dob: "", licenseNumber: "", licenseState: "", licenseExpiration: "", vehicleColor: "", vehicleVin: "", licensePlate: "", weeklyRate: "", insuranceCarrier: "", insurancePolicy: "" };
    const ctx = { datesFromRental: false, startIso: null, endIso: null };
    const ok = recordFillsFromDetails({ id: "app-1" }, null, { ...base, startDate: "2026-01-31", endDate: "2026-12-31" }, ctx);
    expect(ok.some((f) => f.column === "contract_end_date")).toBe(true);
    const late = recordFillsFromDetails({ id: "app-1" }, null, { ...base, startDate: "2026-01-31", endDate: "2027-01-01" }, ctx);
    expect(late.some((f) => f.column === "contract_end_date")).toBe(false);
  });

  const APP: any = {
    id: "11111111-1111-4111-8111-111111111111", full_name: "Jordan Q Sample", email: "jordan.sample@example.com", phone: "+15550100199",
    address: "100 Sample St", city: "Tampa", state: "FL", zip: "33602", dob: "1990-04-02",
    license_number: "S123-456-78-900-0", license_state: "FL", license_expiration: "2030-04-02",
    vehicle_id: "22222222-2222-4222-8222-222222222222", weekly_rent: 375, deposit_amount: null,
    contract_start_date: "2026-01-31", contract_end_date: "2026-12-31", status: "approved", deleted_at: null,
  };
  const CAR: any = { id: APP.vehicle_id, year: 2021, make: "Toyota", model: "Camry", trim: "LE", color: "Silver", vin: "4T1C11AK5MU123456", weekly_rate: 375, deposit: 0, license_plate: "SMP123", plate_state: "FL", partner_id: null, archived_at: null };
  const seed = (end: string): Rows => ({
    applications: [{ ...APP, contract_end_date: end }], vehicles: [CAR], agreement_templates: [], markets: [], partners: [], agreements: [], esign_recipients: [], rentals: [],
    app_settings: [
      { key: "reservation_fee_auto", value: { enabled: true, amount: 50 } },
      { key: "company_identity", value: { legal_name: "Sample Rentals LLC" } },
    ],
  });

  it("agreement send check (preview, send, resend, FLEET) blocks a later end and passes the 11-month day", async () => {
    const late = await agreementSendCheck(fakeDb(seed("2027-01-01")) as any, APP.id);
    const hit = late.blockers.find((b: any) => b.label === RENTAL_END_PAST_CAP_ERROR);
    expect(hit?.field).toBe("contract_end_date");
    expect(hit?.why).toContain("Dec 31, 2026");
    const ok = await agreementSendCheck(fakeDb(seed("2026-12-31")) as any, APP.id);
    expect(ok.blockers.find((b: any) => b.label === RENTAL_END_PAST_CAP_ERROR)).toBeUndefined();
  });

  it("the server writers all call the shared check", () => {
    const read = (p: string) => readFileSync(new URL(`../src/lib/${p}`, import.meta.url), "utf8");
    for (const file of [
      "agreements.functions.ts", "rentals.functions.ts", "application-lifecycle.functions.ts",
      "staff-terms.server.ts", "driver-list-activation.ts", "agreement-fills.ts", "fleet-assign.server.ts",
    ]) expect(read(file), file).toContain("rentalEndPastCap");
  });
});
