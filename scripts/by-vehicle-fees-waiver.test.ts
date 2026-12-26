/**
 * Earnings > Overview > By Vehicle: per-car Stripe fees in the Fees column and the "Incl. $35 Waiver" line
 * under Weekly Rate (Dolmar t1426u / t1430u, Dec 26 2026).
 */
import { describe, expect, test } from "bun:test";
import { monthWindow, type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { splitStripeFees, stripeFeeCostCents, type OwnerFeeTxn } from "../src/lib/owner-pnl-fees";
import { buildOwnerPnlView, ownerPnlViewCsv, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import { buildEarningsStatement, metricsScope } from "../src/lib/earnings-metrics";
import { byVehicleExportRows } from "../src/lib/by-vehicle-export";
import { waiverFromAgreement, waiverWeeklyFor } from "../src/lib/by-vehicle-waiver";
import { waiverLabel } from "../src/components/admin/OwnerPnlPanel";
import { kpisFromStatement } from "../src/components/admin/accounting/EarningsHubHeader";

const NOW = new Date("2026-10-21T15:00:00Z");
const TODAY = "2026-10-21";
const october = monthWindow("2026-10")!;

function directory(): OwnerPnlDirectory {
  return {
    payments: [
      { id: "pay1", vehicleId: "v1", driverId: "d1", rentalId: "rent1", type: "rent", status: "paid", paymentMethod: "card", amount: "385.00", paidDate: "2026-10-04", paymentIntentId: "pi_v1", invoiceId: null, subscriptionId: null },
      { id: "pay2", vehicleId: "v2", driverId: "d2", rentalId: "rent2", type: "rent", status: "paid", paymentMethod: "card", amount: "350.00", paidDate: "2026-10-08", paymentIntentId: "pi_v2", invoiceId: null, subscriptionId: null },
    ],
    rentals: [
      { id: "rent1", vehicleId: "v1", customerId: null, subscriptionId: null, driverId: "d1", applicationId: "app1", startDate: "2026-10-01", endDate: null, status: "active", depositHeld: false, depositAmount: "0", depositStatus: "none", weeklyRate: "385.00" },
      { id: "rent2", vehicleId: "v2", customerId: null, subscriptionId: null, driverId: "d2", applicationId: "app2", startDate: "2026-10-01", endDate: null, status: "active", depositHeld: false, depositAmount: "0", depositStatus: "none", weeklyRate: "350.00" },
    ] as OwnerPnlDirectory["rentals"],
    expenses: [
      { id: "e1", vehicleId: "v1", category: "repair", amount: "10.00", incurredOn: "2026-10-05", maintenanceRecordId: null },
    ],
    maintenance: [],
    refunds: [],
    vehicles: [
      { id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111", vin: "4T1B11HK0KU171975" },
      { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" },
    ],
    people: [
      { driverId: "d1", name: "Avery Stone" },
      { driverId: "d2", name: "Blake Moss" },
    ],
    purchases: [
      { vehicleId: "v1", priceCents: 100000 },
      { vehicleId: "v2", priceCents: 200000 },
    ],
    waivers: [
      waiverFromAgreement({ rental_id: "rent1", application_id: "app1", signed_at: "2026-09-30T12:00:00Z", damage_waiver: "accepted", billing: JSON.stringify({ weeklyAmount: 385, baseRent: 350, waiverWeekly: 35 }) }),
      waiverFromAgreement({ rental_id: "rent2", application_id: "app2", signed_at: "2026-09-30T12:00:00Z", damage_waiver: "declined", billing: JSON.stringify({ weeklyAmount: 350, baseRent: 350 }) }),
    ],
  };
}

function charge(id: string, paymentIntentId: string, amountCents: number, created: number): OwnerCharge {
  return { id, paymentIntentId, amountCents, created, currency: "usd", succeeded: true, customerId: null, invoiceId: null, subscriptionId: null };
}
const chargeFee = (id: string, cents: number, created: number, source: string | null): OwnerFeeTxn => ({ id, type: "charge", amount: 10000, fee: cents, net: 10000 - cents, currency: "usd", created, source });
// Stripe Billing / Invoicing usage: a fee-type balance transaction with no charge behind it.
const billingFee = (id: string, cents: number, created: number): OwnerFeeTxn => ({ id, type: "stripe_fee", amount: -cents, fee: 0, net: -cents, currency: "usd", created, source: null });

const CHARGES = [
  charge("ch1", "pi_v1", 38500, october.gte + 10),
  charge("ch2", "pi_v2", 35000, october.gte + 20),
  charge("ch3", "pi_none", 5000, october.gte + 30),
];
const FEES = [
  chargeFee("txn1", 1147, october.gte + 11, "ch1"),
  chargeFee("txn2", 1045, october.gte + 21, "ch2"),
  chargeFee("txn3", 175, october.gte + 31, "ch3"),
  billingFee("txn4", 4228, october.gte + 40),
];

function viewFor(preset: PnlPreset = "this_month", filter: { vehicleId?: string } = {}) {
  const range = resolvePnlRange({ preset, now: NOW });
  if (!range) throw new Error("range");
  return buildOwnerPnlView({
    directory: directory(),
    charges: CHARGES,
    feeTxns: FEES,
    range: { preset, ...range },
    filter,
    today: TODAY,
    revenueKnown: true,
    allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt },
  })!;
}

describe("splitStripeFees", () => {
  const cars: Record<string, string> = { ch1: "v1", ch2: "v2" };
  const split = splitStripeFees(FEES, october, (source) => cars[source] ?? null);

  test("each charge's fee goes to its car; account-level and no-car fees stay unattributed", () => {
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    expect(split.byVehicle.get("v1")).toBe(1147);
    expect(split.byVehicle.get("v2")).toBe(1045);
    expect(split.unattributedCents).toBe(175 + 4228);
  });

  test("the parts add up to the window's total, to the penny", () => {
    const total = stripeFeeCostCents(FEES, october);
    expect(total.ok && split.ok).toBe(true);
    if (!total.ok || !split.ok) return;
    expect(split.totalCents).toBe(total.feesCents);
    expect([...split.byVehicle.values()].reduce((a, b) => a + b, 0) + split.unattributedCents).toBe(total.feesCents);
  });

  test("a fee outside the window is left out, and a bad read fails the split", () => {
    const later = splitStripeFees([...FEES, chargeFee("txn9", 999, october.lt + 5, "ch1")], october, (source) => cars[source] ?? null);
    expect(later.ok && later.byVehicle.get("v1")).toBe(1147);
    expect(splitStripeFees([{ ...FEES[0]!, currency: "eur" }], october, () => "v1").ok).toBe(false);
  });
});

describe("By Vehicle Fees column", () => {
  const view = viewFor();
  const scope = metricsScope({ year: 2026, month: 10, today: TODAY });
  const statement = buildEarningsStatement({ view, tollsCents: 0, outlook: null, scope });

  test("each car carries its own Stripe fees; the rest is on Company Costs", () => {
    expect(view.cars.find((row) => row.id === "v1")?.feesCents).toBe(1147);
    expect(view.cars.find((row) => row.id === "v2")?.feesCents).toBe(1045);
    expect(view.current.feesCents).toBe(1147 + 1045 + 175 + 4228);
    expect(statement.company?.metrics.feesCents).toBe(175 + 4228);
    // Company Costs' Expenses cell no longer holds Stripe fees.
    expect(statement.company?.lines.map((line) => line.id)).not.toContain("fees");
  });

  test("every row: Revenue - Expenses - Fixed Costs - Fees = Actual Net", () => {
    const rows = [...statement.cars.map((row) => row.metrics), ...(statement.company ? [statement.company.metrics] : []), ...(statement.archived ? [statement.archived.metrics] : []), statement.totals];
    expect(rows.length).toBeGreaterThan(2);
    for (const m of rows) {
      expect(m.revenueCents - (m.vehicleExpenseCents + m.companyCents) - m.fixedCents - m.feesCents).toBe(m.actualNetCents);
    }
    for (const row of view.cars) {
      expect(row.revenueCents - (row.refundsCents ?? 0) - row.expenseCents - (row.fixedCents ?? 0) - (row.feesCents ?? 0)).toBe(row.netCents);
    }
  });

  test("Total matches the Overview KPI cards", () => {
    const kpis = kpisFromStatement(statement.period!, { refundsCents: view.current.refundsCents });
    expect(statement.totals.feesCents).toBe(statement.period!.feesCents);
    expect(statement.totals.revenueCents).toBe(kpis.revenueCents);
    expect(statement.totals.expensesCents).toBe(kpis.expensesCents);
    expect(statement.totals.actualNetCents).toBe(kpis.profitCents);
    expect(statement.totals.projectedNetCents).toBe(kpis.projectedNetCents);
    expect(statement.period!.actualNetCents).toBe(statement.period!.revenueCents - 1000 - (1147 + 1045 + 175 + 4228));
  });

  test("a Vehicle filter keeps that car's own fees in its net", () => {
    const only = viewFor("this_month", { vehicleId: "v1" });
    expect(only.feesInNet).toBe(true);
    expect(only.current.feesCents).toBe(1147);
    expect(only.cars[0]?.feesCents).toBe(1147);
    expect(only.cars[0]?.netCents).toBe(38500 - 1000 - 1147);
  });

  test("Export CSV has the Fees column, and Revenue - Expenses - Fixed Costs - Fees = Actual Net on every row", () => {
    const rows = byVehicleExportRows({
      cars: statement.cars.map((row) => ({ label: row.car.label, plate: row.car.plate, weeklyRate: row.car.weeklyRate, waiverWeekly: row.car.waiverWeekly, metrics: row.metrics })),
      archived: statement.archived, company: statement.company, totals: statement.totals,
    });
    const head = rows[0]!.map(String);
    expect(head).toContain("Fees");
    expect(head).toContain("Damage Waiver");
    const col = (name: string) => head.indexOf(name);
    const cents = (value: unknown) => Math.round(Number(value) * 100);
    for (const row of rows.slice(1)) {
      expect(cents(row[col("Revenue")]) - cents(row[col("Expenses")]) - cents(row[col("Fixed Costs")]) - cents(row[col("Fees")])).toBe(cents(row[col("Actual Net")]));
    }
    const body = rows.slice(1, -1);
    expect(body.reduce((sum, row) => sum + cents(row[col("Fees")]), 0)).toBe(cents(rows[rows.length - 1]![col("Fees")]));
    const camry = rows.find((row) => String(row[0]).includes("Camry"))!;
    expect(camry[col("Damage Waiver")]).toBe("35.00");
    expect(rows.find((row) => String(row[0]).includes("Civic"))![col("Damage Waiver")]).toBe("");
  });

  test("the P&L CSV prints each car's fees", () => {
    const csv = ownerPnlViewCsv(view);
    expect(csv).toContain("11.47");
    expect(csv).toContain("10.45");
  });
});

describe("All Time: Actual Net and Payback take off the same fees", () => {
  const all = viewFor("all_time");
  test("each car's all-time net equals its All Time Actual Net, and Payback % is that net over the price", () => {
    for (const row of all.cars) {
      expect(row.allTimeNetCents).toBe(row.netCents);
    }
    const camry = all.cars.find((row) => row.id === "v1")!;
    expect(camry.allTimeNetCents).toBe(38500 - 1000 - 1147);
    expect(camry.paybackPct).toBe(Math.round(((38500 - 1000 - 1147) / 100000) * 1000) / 10);
    const civic = all.cars.find((row) => row.id === "v2")!;
    expect(civic.paybackPct).toBe(Math.round(((35000 - 1045) / 200000) * 1000) / 10);
  });

  test("on another period the all-time columns still take off each car's all-time fees", () => {
    const month = viewFor();
    expect(month.cars.find((row) => row.id === "v1")?.allTimeNetCents).toBe(38500 - 1000 - 1147);
  });
});

describe("Damage Waiver on Weekly Rate", () => {
  test("waiverLabel: whole dollars, and cents when there are cents", () => {
    expect(waiverLabel(35)).toBe("Incl. $35 Waiver");
    expect(waiverLabel(35.5)).toBe("Incl. $35.50 Waiver");
    expect(waiverLabel(1250)).toBe("Incl. $1,250 Waiver");
    expect(waiverLabel(0)).toBeNull();
    expect(waiverLabel(null)).toBeNull();
    expect(waiverLabel(Number.NaN)).toBeNull();
  });

  test("waiverFromAgreement reads the choice and the weekly fee from merge data", () => {
    expect(waiverFromAgreement({ rental_id: "r1", application_id: "a1", signed_at: "2026-12-01", damage_waiver: "Accepted", billing: { weeklyAmount: 385, waiverWeekly: 35 } })).toEqual({ rentalId: "r1", applicationId: "a1", accepted: true, weeklyFee: 35, signedAt: "2026-12-01" });
    expect(waiverFromAgreement({ rental_id: "r1", damage_waiver: "declined", billing: JSON.stringify({ weeklyAmount: 350 }) })).toMatchObject({ accepted: false, weeklyFee: null });
    expect(waiverFromAgreement({ damage_waiver: "accepted", billing: null })).toMatchObject({ accepted: true, weeklyFee: null, rentalId: null });
  });

  test("waiverWeeklyFor: the newest signed agreement for the rental wins, then the application's", () => {
    const rows = [
      { rentalId: "r1", applicationId: "a1", accepted: true, weeklyFee: 35, signedAt: "2026-11-01" },
      { rentalId: "r1", applicationId: "a1", accepted: false, weeklyFee: null, signedAt: "2026-12-01" },
      { rentalId: null, applicationId: "a2", accepted: true, weeklyFee: 35.5, signedAt: "2026-11-15" },
    ];
    expect(waiverWeeklyFor(rows, { id: "r1", applicationId: "a1" })).toBeNull();
    expect(waiverWeeklyFor(rows.slice(0, 1), { id: "r1" })).toBe(35);
    expect(waiverWeeklyFor(rows, { id: "r2", applicationId: "a2" })).toBe(35.5);
    expect(waiverWeeklyFor(rows, { id: "r3", applicationId: null })).toBeNull();
    expect(waiverWeeklyFor([], { id: "r1" })).toBeNull();
    expect(waiverWeeklyFor(rows, null)).toBeNull();
  });

  test("the By Vehicle row carries the waiver only for the renter who took it", () => {
    const view = viewFor();
    const camry = view.cars.find((row) => row.id === "v1")!;
    expect(camry.weeklyRate).toBe(385);
    expect(camry.waiverWeekly).toBe(35);
    expect(view.cars.find((row) => row.id === "v2")?.waiverWeekly ?? null).toBeNull();
  });
});
