// Accounting renter lookup (t902u). Synthetic data only, no production records.
// Live shape: payments.driver_id references applications(id) (the lead), while
// the Renter filter and renter names use the renter's user id (rentals.driver_id).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { etYmd, spanWindow, type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { renterHintOf, renterKey, renterOfCharge, renterOfPayment, renterOnVehicleDate } from "../src/lib/renter-lookup";

const NOW = new Date("2026-11-30T20:00:00Z");
const CAR_A = "00000000-0000-4000-8000-0000000000a1"; // a 2014 sedan, Renter A
const CAR_B = "00000000-0000-4000-8000-0000000000b2"; // a 2013 sedan, Renter B
const USER_A = "10000000-0000-4000-8000-00000000000a";
const USER_B = "10000000-0000-4000-8000-00000000000b";
const APP_A = "20000000-0000-4000-8000-00000000000a";
const APP_B = "20000000-0000-4000-8000-00000000000b";
const APP_LEAD = "20000000-0000-4000-8000-00000000000c"; // a lead with no account yet
const at = (day: string) => spanWindow(day, day)!.gte + 15 * 3600;

function directory(): OwnerPnlDirectory {
  return {
    rentals: [
      { id: "rental-a", vehicleId: CAR_A, customerId: "cus_a", subscriptionId: "sub_a", driverId: USER_A, applicationId: APP_A, startDate: "2026-10-15", endDate: null, status: "active" },
      { id: "rental-b", vehicleId: CAR_B, customerId: "cus_b", subscriptionId: null, driverId: USER_B, applicationId: APP_B, startDate: "2026-10-17", endDate: null, status: "active" },
      { id: "rental-old", vehicleId: CAR_B, customerId: null, subscriptionId: null, driverId: USER_A, applicationId: APP_A, startDate: "2026-09-01", endDate: "2026-09-30", status: "ended" },
      { id: "rental-cancel", vehicleId: CAR_A, customerId: null, subscriptionId: null, driverId: USER_B, applicationId: APP_B, startDate: "2026-11-01", endDate: null, status: "cancelled" },
    ],
    payments: [
      // Payment-link toll and rent, as Stripe recorded them: driver_id is the application id.
      { id: "pay-toll", vehicleId: CAR_A, rentalId: "rental-a", driverId: APP_A, type: "toll", status: "paid", paymentMethod: "link", amount: "135.23", paidDate: "2026-11-30", dueDate: "2026-11-30", paymentIntentId: "pi_toll", invoiceId: null, subscriptionId: null },
      { id: "pay-rent-a", vehicleId: CAR_A, rentalId: "rental-a", driverId: APP_A, type: "rent", status: "paid", paymentMethod: "link", amount: "450.00", paidDate: "2026-11-29", dueDate: "2026-11-26", paymentIntentId: "pi_rent_a", invoiceId: null, subscriptionId: null },
      { id: "pay-rent-b", vehicleId: CAR_B, rentalId: "rental-b", driverId: APP_B, type: "rent", status: "paid", paymentMethod: "link", amount: "100.00", paidDate: "2026-11-28", dueDate: "2026-11-28", paymentIntentId: "pi_rent_b", invoiceId: null, subscriptionId: null },
      // A cash rent with no renter on the row, only the rental.
      { id: "pay-cash-b", vehicleId: CAR_B, rentalId: "rental-b", driverId: null, type: "rent", status: "paid", paymentMethod: "cash", amount: "100.00", paidDate: "2026-11-20", dueDate: "2026-11-20", paymentIntentId: null, invoiceId: null, subscriptionId: null },
      // A Zelle rent with only the car.
      { id: "pay-zelle-b", vehicleId: CAR_B, rentalId: null, driverId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount: "100.00", paidDate: "2026-11-21", dueDate: "2026-11-21", paymentIntentId: null, invoiceId: null, subscriptionId: null },
    ],
    expenses: [], maintenance: [], refunds: [],
    // The $135.23 toll payment is a $110.23 toll plus our $25 fee: Revenue counts only the $25 (Dolmar t1155u, Dec 15 2026).
    tollLinks: [{ id: "toll-a", paymentId: "pay-toll", vehicleId: CAR_A, chargeType: "toll", amount: "110.23", adminFee: "25", status: "paid" }],
    vehicles: [
      { id: CAR_A, year: 2014, make: "Ford", model: "Fusion", licensePlate: "TEST01" },
      { id: CAR_B, year: 2013, make: "Ford", model: "Fusion", licensePlate: "TEST02" },
    ],
    people: [
      { driverId: USER_A, name: "Renter Alpha" },
      { driverId: USER_B, name: "Renter Bravo" },
      { driverId: APP_LEAD, name: "Lead Charlie" },
    ],
    applications: [
      { id: APP_A, userId: USER_A }, { id: APP_B, userId: USER_B }, { id: APP_LEAD, userId: null },
    ],
  };
}
const charge = (id: string, pi: string | null, cents: number, day: string, extra: Partial<OwnerCharge> = {}): OwnerCharge => ({
  id, paymentIntentId: pi, invoiceId: null, subscriptionId: null, customerId: null, amountCents: cents, currency: "usd", succeeded: true, created: at(day), ...extra,
});
const CHARGES = [
  charge("ch_toll", "pi_toll", 13523, "2026-11-30"),
  charge("ch_rent_a", "pi_rent_a", 45000, "2026-11-29"),
  charge("ch_rent_b", "pi_rent_b", 10000, "2026-11-28"),
];

function view(driverId: string | null = null, charges = CHARGES, dir = directory()) {
  const range = resolvePnlRange({ preset: "this_month", now: NOW, from: null, through: null })!;
  return buildOwnerPnlView({
    directory: dir, charges, feeTxns: [], range: range as any,
    filter: { vehicleId: null, driverId, source: null, category: null },
    today: etYmd(NOW)!, revenueKnown: true, allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt }, collectLines: true,
  } as any)!;
}

describe("renter key", () => {
  test("an application id maps to the renter's user id; a user id stays", () => {
    const d = directory();
    expect(renterKey(APP_A, d)).toBe(USER_A);
    expect(renterKey(USER_B, d)).toBe(USER_B);
  });
  test("a lead with no account keys by its application id; an unknown id names nobody", () => {
    const d = directory();
    expect(renterKey(APP_LEAD, d)).toBe(APP_LEAD);
    expect(renterKey("30000000-0000-4000-8000-000000000000", d)).toBeNull();
    expect(renterKey(null, d)).toBeNull();
  });
});

describe("lookup order", () => {
  test("1. the payment's own renter (an application id) wins", () => {
    const d = directory();
    expect(renterOfPayment(d.payments.find((p) => p.id === "pay-toll")!, d)).toBe(USER_A);
    expect(renterOfCharge(CHARGES[0]!, d)).toBe(USER_A);
    expect(renterOfCharge(CHARGES[2]!, d)).toBe(USER_B);
  });
  test("2. Stripe metadata (renter, lead or rental id) when no payment row is linked", () => {
    const d = directory();
    expect(renterOfCharge(charge("ch_m1", "pi_none", 500, "2026-11-10", { renterHint: { leadId: APP_B } }), d)).toBe(USER_B);
    expect(renterOfCharge(charge("ch_m2", "pi_none", 500, "2026-11-10", { renterHint: { rentalId: "rental-a" } }), d)).toBe(USER_A);
    expect(renterOfCharge(charge("ch_m3", "pi_none", 500, "2026-11-10", { renterHint: { renterId: USER_B } }), d)).toBe(USER_B);
  });
  test("metadata keys from the charge, invoice or subscription are read", () => {
    expect(renterHintOf({ lead_id: APP_A }, null)).toEqual({ renterId: null, leadId: APP_A, rentalId: null });
    expect(renterHintOf({}, { rental_id: "rental-b" })).toEqual({ renterId: null, leadId: null, rentalId: "rental-b" });
    expect(renterHintOf({ paymentIds: "p1" }, null)).toBeUndefined();
  });
  test("3. the rental linked by rental_id, then the subscription or customer", () => {
    const d = directory();
    expect(renterOfPayment(d.payments.find((p) => p.id === "pay-cash-b")!, d)).toBe(USER_B);
    expect(renterOfCharge(charge("ch_sub", null, 35000, "2026-11-05", { subscriptionId: "sub_a" }), d)).toBe(USER_A);
    expect(renterOfCharge(charge("ch_cus", null, 35000, "2026-11-05", { customerId: "cus_b" }), d)).toBe(USER_B);
  });
  test("4. whoever had the car on the payment date", () => {
    const d = directory();
    expect(renterOfPayment(d.payments.find((p) => p.id === "pay-zelle-b")!, d)).toBe(USER_B);
    expect(renterOnVehicleDate(CAR_B, "2026-09-15", d)).toBe(USER_A);
    expect(renterOnVehicleDate(CAR_B, "2026-10-05", d)).toBeNull();
    // A cancelled rental never counts.
    expect(renterOnVehicleDate(CAR_A, "2026-11-10", d)).toBe(USER_A);
  });
  test("two renters on the same car and day is not a guess", () => {
    const d = directory();
    d.rentals.push({ id: "rental-overlap", vehicleId: CAR_B, customerId: null, subscriptionId: null, driverId: USER_A, applicationId: APP_A, startDate: "2026-11-01", endDate: "2026-11-30", status: "active" });
    expect(renterOnVehicleDate(CAR_B, "2026-11-21", d)).toBeNull();
  });
});

describe("Accounting views use the lookup", () => {
  test("Revenue rows name the renter for Stripe payment-link rows", () => {
    const rows = view().revenueLines!;
    const by = (amount: number) => rows.filter((r) => r.amountCents === amount);
    expect(by(2500).map((r) => r.renterName)).toEqual(["Renter Alpha"]);
    expect(by(45000).map((r) => r.renterName)).toEqual(["Renter Alpha"]);
    expect(by(10000).map((r) => r.renterName).sort()).toEqual(["Renter Bravo", "Renter Bravo", "Renter Bravo"]);
    expect(rows.every((r) => r.renterName)).toBe(true);
    for (const r of by(2500)) expect(r.driverId).toBe(USER_A);
  });
  test("renter totals have no No Renter line and add up to revenue", () => {
    const v = view();
    expect(v.renters.map((r) => r.name)).not.toContain("No Renter");
    expect(v.renters.reduce((s, r) => s + r.revenueCents, 0)).toBe(v.current.revenueCents);
  });
  test("the Renter filter keeps that renter's payments (cards, by-car and list)", () => {
    const a = view(USER_A);
    expect(a.current.revenueCents).toBe(2500 + 45000);
    expect(a.revenueLines!.every((r) => r.driverId === USER_A)).toBe(true);
    const b = view(USER_B);
    expect(b.current.revenueCents).toBe(30000);
    expect(b.cars.find((c) => c.id === CAR_B)?.revenueCents).toBe(30000);
    expect(a.cars.find((c) => c.id === CAR_A)?.revenueCents).toBe(2500 + 45000);
  });
  test("unfiltered totals do not change", () => {
    expect(view().current.revenueCents).toBe(2500 + 45000 + 10000 + 10000 + 10000);
  });
  test("the Renter filter list includes the renters the rows now name", () => {
    const ids = view().options.renters.map((r) => r.id);
    expect(ids).toContain(USER_A);
    expect(ids).toContain(USER_B);
  });
});

describe("wiring", () => {
  test("every renter read in the P&L goes through the lookup", () => {
    const src = readFileSync("src/lib/owner-pnl-range.ts", "utf8");
    expect(src).toContain("return renterOfPayment(payment, directory);");
    expect(src).toContain("return renterOfCharge(charge, directory");
    expect(src).not.toContain("driverOf(payment, directory.rentals)");
    expect(src).not.toMatch(/if \(payment\.driverId\) return payment\.driverId;/);
  });
  test("the directory carries the application to account map and Stripe metadata is read", () => {
    expect(readFileSync("src/lib/owner-pnl.server.ts", "utf8")).toContain("applications: applications.map((row) => ({ id: row.id, userId: row.user_id }))");
    expect(readFileSync("src/lib/partner-statement-read.server.ts", "utf8")).toContain("renterHintField(row.metadata, invoice)");
  });
});
