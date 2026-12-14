/**
 * Earnings hub Upcoming and Overdue (plan step 2, Dolmar t985u, Dec 4 2026).
 * Overdue must equal Payments > Overdue Now (buildLedgerSnapshot) and
 * Upcoming must be the rent the schedule still expects this year.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildEarningsOutlook, outlookForYear } from "../src/lib/earnings-outlook";
import { buildLedgerSnapshot, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { CHART_NOTE, OUTLOOK_SERIES } from "../src/lib/earnings-hub";
import { earningsMetrics, metricsScope, scopedOutlook, ZERO_PARTS } from "../src/lib/earnings-metrics";

const TODAY = "2026-12-04";
const rental = (id: string, vehicle: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: `d-${id}`, application_id: null, vehicle_id: vehicle,
  start_date: "2026-10-01", end_date: null, weekly_rate: 450, next_payment_due: "2026-12-10",
  autopay_active: true, stripe_subscription_id: "sub_x", autopay_next_charge_on: "2026-12-10", balance_due_cents: null, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown>) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: `d-${rentalId}`, type: "rent", reason: null, notes: null, status: "paid",
  amount: 450, balance_due: 0, late_fees: 0, net_collected: 450, refunded_amount: 0, due_date: "2026-11-26", paid_date: "2026-11-26",
  stripe_paid_at: null, created_at: "2026-11-26T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});

const rentals = [
  rental("r1", "car-a"),
  rental("r2", "car-b", { weekly_rate: 400, next_payment_due: "2026-12-07", end_date: "2026-12-21" }),
];
const payments = [
  pay("p1", "r1", { due_date: "2026-12-03", paid_date: "2026-12-03" }),
  pay("p2", "r2", { status: "overdue", amount: 400, balance_due: 400, net_collected: null, due_date: "2026-11-17", paid_date: null }),
  pay("p3", "r2", { status: "failed", type: "fee", amount: 150, balance_due: 150, net_collected: null, due_date: "2026-11-19", paid_date: null }),
  // A closed rental's unpaid row still counts, with no vehicle on the active list.
  pay("p4", "closed-1", { status: "unpaid", type: "fee", amount: 75, balance_due: 75, net_collected: null, due_date: "2026-10-12", paid_date: null }),
];

describe("buildEarningsOutlook", () => {
  const outlook = buildEarningsOutlook({ today: TODAY, rentalRows: rentals, payments });

  test("Overdue equals Payments > Overdue Now", () => {
    const snap = buildLedgerSnapshot({ today: TODAY, rentals: rentals.map(ledgerRentalFromRow), payments });
    expect(outlook.overdueCents).toBe(Math.round(snap.overdue.total * 100));
    expect(outlook.overdueCents).toBeGreaterThan(0);
    expect(outlook.entries.reduce((s, e) => s + e.overdueCents, 0)).toBe(outlook.overdueCents);
  });

  test("Overdue sits on the month it was due", () => {
    const nov = outlook.entries.filter((e) => e.month === "2026-11").reduce((s, e) => s + e.overdueCents, 0);
    const oct = outlook.entries.filter((e) => e.month === "2026-10").reduce((s, e) => s + e.overdueCents, 0);
    expect(nov).toBeGreaterThanOrEqual(55000);
    expect(oct).toBe(7500);
  });

  test("Upcoming is rent from today through Dec 31, ending with the rental", () => {
    expect(outlook.upcomingFrom).toBe("2026-12-04");
    expect(outlook.upcomingThrough).toBe("2026-12-31");
    const a = outlook.entries.filter((e) => e.vehicleId === "car-a").reduce((s, e) => s + e.upcomingCents, 0);
    const b = outlook.entries.filter((e) => e.vehicleId === "car-b").reduce((s, e) => s + e.upcomingCents, 0);
    expect(a).toBe(4 * 45000); // Dec 10, 17, 24, 31
    expect(b).toBe(3 * 40000); // Dec 7, 14, 21 (ends Dec 21)
    expect(outlook.upcomingCents).toBe(a + b);
  });

  test("a returned rental expects nothing", () => {
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("r9", "car-c", { status: "returned" })], payments: [] });
    expect(o.upcomingCents).toBe(0);
  });

  test("on Dec 31 only rent due that day is upcoming this year", () => {
    const o = buildEarningsOutlook({ today: "2026-12-31", rentalRows: rentals, payments: [] });
    // car-a is due Dec 31 and it is unpaid; car-b ended Dec 21. Nothing after Dec 31 counts.
    expect(o.upcomingCents).toBe(45000);
    expect(o.entries.every((e) => !e.upcomingCents || e.month === "2026-12")).toBe(true);
  });
});

describe("outlookForYear", () => {
  const outlook = buildEarningsOutlook({ today: TODAY, rentalRows: rentals, payments });
  test("puts each series on its month and narrows by vehicle", () => {
    const all = outlookForYear(outlook, 2026);
    expect(all.upcomingByMonth[11]).toBe(outlook.upcomingCents);
    expect(all.overdueCents).toBe(outlook.overdueCents);
    const a = outlookForYear(outlook, 2026, "car-a");
    expect(a.upcomingCents).toBe(180000);
    expect(a.overdueCents).toBe(0);
  });
  test("an earlier year shows nothing, and null is safe", () => {
    expect(outlookForYear(outlook, 2025).overdueCents).toBe(0);
    expect(outlookForYear(null, 2026).upcomingCents).toBe(0);
  });
});

describe("copy", () => {
  test("labels follow Dolmar's names", () => {
    expect(OUTLOOK_SERIES.map((o) => o.label)).toEqual(["Upcoming", "Overdue"]);
    const all = [CHART_NOTE, ...OUTLOOK_SERIES.map((o) => o.help)].join(" ");
    expect(all).not.toMatch(/Missed|deposit|\u2014|Partner/);
  });
  test("the header reads the outlook and links Overdue to Payments", () => {
    const src = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(src).toContain("useEarningsOutlook");
    expect(src).toContain('onPayments("overdue")');
    expect(src).not.toMatch(/<select/);
    const fn = readFileSync(new URL("../src/lib/earnings-outlook.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain('requireTier(context.userId, "owner")');
    expect(fn).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});

// Dolmar t1058u (Dec 10 2026): a closed rental's unpaid balance on a car is an earlier renter's
// debt. It stays in Payments > Overdue Now and Collections, but never in the car's Projected Net.
describe("projections count only active rentals' overdue", () => {
  const T = "2026-12-10";
  const rows = [
    // car-z: the current renter is paid up (rent Dec 7, next due Dec 14).
    rental("cur", "car-z", { weekly_rate: 350, start_date: "2026-12-07", next_payment_due: "2026-12-14", autopay_next_charge_on: "2026-12-14" }),
    // car-y: an active renter who is behind.
    rental("late", "car-y", { weekly_rate: 350, start_date: "2026-11-02", next_payment_due: "2026-12-16", autopay_next_charge_on: "2026-12-16" }),
    // car-z's earlier renter: closed, still owes $450 rent and a $150 fee.
    rental("old", "car-z", { status: "closed", weekly_rate: 350, start_date: "2026-11-10", end_date: "2026-11-19", balance_due_cents: 60000 }),
  ];
  const pays = [
    pay("c1", "cur", { amount: 300, net_collected: 300, due_date: "2026-12-07", paid_date: "2026-12-07", vehicle_id: "car-z" }),
    pay("y1", "late", { status: "overdue", amount: 350, balance_due: 400, late_fees: 50, net_collected: null, due_date: "2026-12-09", paid_date: null, vehicle_id: "car-y" }),
    pay("o1", "old", { status: "overdue", amount: 350, balance_due: 450, late_fees: 100, net_collected: null, due_date: "2026-11-17", paid_date: null, vehicle_id: "car-z" }),
    pay("o2", "old", { status: "unpaid", type: "fee", reason: "Replacement key", amount: 150, balance_due: 150, net_collected: null, due_date: "2026-11-19", paid_date: null, vehicle_id: "car-z" }),
  ];
  const outlook = buildEarningsOutlook({ today: T, rentalRows: rows, payments: pays });
  const dec = metricsScope({ year: 2026, month: 12, today: T });

  test("the outlook still equals Payments > Overdue Now and marks the closed rental's part", () => {
    const active = rows.filter((r) => r.status === "active").map(ledgerRentalFromRow);
    const snap = buildLedgerSnapshot({ today: T, rentals: active, payments: pays });
    expect(outlook.overdueCents).toBe(Math.round(snap.overdue.total * 100));
    expect(outlook.closedOverdueCents).toBe(60000);
    expect(outlook.entries.filter((e) => e.closed).every((e) => e.vehicleId === "car-z")).toBe(true);
  });

  test("a closed rental's balance is left out of the car's Overdue; the active rental's overdue counts", () => {
    const scoped = scopedOutlook(outlook, dec)!;
    expect(scoped.byCar.get("car-z")?.overdueCents ?? 0).toBe(0);
    expect(scoped.byCar.get("car-y")?.overdueCents).toBe(40000);
    expect(scoped.overdueCents).toBe(40000);
    // Upcoming is unchanged: Dec 14, 21, 28 for car-z.
    expect(scoped.byCar.get("car-z")?.upcomingCents).toBe(3 * 35000);
  });

  test("Projected Net for the car drops by the closed rental's $600 and nothing else", () => {
    const scoped = scopedOutlook(outlook, dec)!;
    const z = scoped.byCar.get("car-z")!;
    const parts = { ...ZERO_PARTS, collectedCents: 39087, vehicleExpenseCents: 8800, upcomingCents: z.upcomingCents, overdueCents: z.overdueCents };
    const m = earningsMetrics(parts);
    expect(m.projectedRevenueCents).toBe(39087 + 105000);
    expect(m.projectedNetCents).toBe(39087 + 105000 - 8800);
    const before = earningsMetrics({ ...parts, overdueCents: 60000 });
    expect(before.projectedNetCents - m.projectedNetCents).toBe(60000);
  });

  test("the Vehicle filter on car-z shows no overdue either", () => {
    const scoped = scopedOutlook(outlook, { ...dec, vehicleId: "car-z" })!;
    expect(scoped.overdueCents).toBe(0);
  });
});
