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

  test("Upcoming is scheduled rent from tomorrow through Dec 31, ending with the rental", () => {
    expect(outlook.upcomingFrom).toBe("2026-12-05");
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

  test("on Dec 31 nothing is upcoming this year", () => {
    const o = buildEarningsOutlook({ today: "2026-12-31", rentalRows: rentals, payments: [] });
    expect(o.upcomingCents).toBe(0);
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
