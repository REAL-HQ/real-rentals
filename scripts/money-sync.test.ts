// Every money figure on every page reads one set of rules (src/lib/money-rules.ts).
// Cross-checks page figures against each other on a fixture shaped like the live
// ledger on Mon Nov 30 2026, when Payments > Collected This Week read $0 while
// the Overview chart showed the $550 paid on Sunday Nov 29 (t865u, t866u).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as rules from "../src/lib/money-rules";
import { buildPaymentsSummary, OWED_STATUSES } from "../src/lib/payments-summary";
import { buildLedgerSnapshot, collectedInRange, coveredRentIds, ledgerPaymentFromRow, ledgerRentalFromRow, rowsOwedTotal, weekStartOf } from "../src/lib/rental-ledger";
import { buildWeeklyBilledCollected, NOT_BILLED_STATUSES, OVERVIEW_REVENUE_TYPES } from "../src/lib/overview-weekly-revenue";
import { sumDriverRevenue } from "../src/lib/driver-revenue";
import { weekRange, buildProjectedRevenueSummary } from "../src/lib/projected-revenue";
import { cashFlowWeeks } from "../src/lib/weekly-cash-flow";
import { forecastWeeks } from "../src/lib/revenue-forecast";
import { resolveRange } from "../src/lib/date-range";

// Noon ET, so the browser-local range picker reads the same day in any TZ.
const NOW = new Date("2026-11-30T17:00:00Z");
const TODAY = "2026-11-30";

type Row = Record<string, unknown>;
let n = 0;
const pay = (o: Row): Row => ({ id: `p${++n}`, type: "rent", status: "paid", amount: 350, balance_due: 0, late_fees: 0, refunded_amount: 0, net_collected: o.status && !["paid", "refunded"].includes(String(o.status)) ? 0 : (o.amount ?? 350), ...o });
const rentals: Row[] = [
  { id: "rD", status: "active", driver_id: "aD", application_id: "aD", weekly_rate: 350, next_payment_due: "2026-12-03", start_date: "2026-10-15", autopay_active: true, stripe_subscription_id: "sub_D", balance_due_cents: 0 },
  { id: "rR", status: "active", driver_id: "aR", application_id: "aR", weekly_rate: 350, next_payment_due: "2026-11-30", start_date: "2026-10-17", autopay_active: false, stripe_subscription_id: null, balance_due_cents: 0 },
  { id: "rS", status: "active", driver_id: "aS", application_id: "aS", weekly_rate: 350, next_payment_due: "2026-12-02", start_date: "2026-11-02", autopay_active: true, stripe_subscription_id: "sub_S", balance_due_cents: 0 },
  // Returned with $600 left: the $450 overdue rent row and the $150 key fee. balance_due_cents is that same $600.
  { id: "rH", status: "closed", driver_id: "aH", application_id: "aH", weekly_rate: 350, next_payment_due: "2026-11-17", start_date: "2026-11-10", end_date: "2026-11-19", autopay_active: false, balance_due_cents: 60000 },
];
const payments: Row[] = [
  pay({ rental_id: "rD", driver_id: "aD", due_date: "2026-11-22", paid_date: "2026-11-22", amount: 1050 }),
  pay({ rental_id: "rD", driver_id: "aD", due_date: "2026-11-26", paid_date: "2026-11-26", status: "void" }),
  pay({ rental_id: "rD", driver_id: "aD", due_date: "2026-11-26", paid_date: "2026-11-29", amount: 450 }), // Sunday
  pay({ rental_id: "rD", driver_id: "aD", type: "toll", status: "current", amount: 135.23, balance_due: 135.23, due_date: "2026-11-30", paid_date: null }),
  pay({ rental_id: "rR", driver_id: "aR", due_date: "2026-11-28", paid_date: "2026-11-28", amount: 100 }),
  pay({ rental_id: "rR", driver_id: "aR", due_date: "2026-11-29", paid_date: "2026-11-29", amount: 100 }), // Sunday 11:03 PM ET
  pay({ rental_id: "rS", driver_id: "aS", due_date: "2026-11-23", paid_date: "2026-11-23" }),
  pay({ rental_id: "rS", driver_id: "aS", type: "fee", status: "void", due_date: "2026-11-18", paid_date: "2026-11-18" }),
  pay({ rental_id: "rH", driver_id: "aH", due_date: "2026-11-10", paid_date: "2026-11-10" }),
  pay({ rental_id: "rH", driver_id: "aH", status: "overdue", amount: 350, late_fees: 100, balance_due: 450, due_date: "2026-11-17", paid_date: null }),
  pay({ rental_id: "rH", driver_id: "aH", type: "fee", status: "unpaid", amount: 150, balance_due: 150, due_date: "2026-11-19", paid_date: null }),
  pay({ rental_id: null, driver_id: "aX", type: "reservation", reason: "reservation_fee", amount: 50, due_date: "2026-11-24", status: "expired", paid_date: null }),
  pay({ rental_id: null, driver_id: "aY", type: "reservation", reason: "reservation_fee", amount: 50, due_date: "2026-11-27", paid_date: "2026-11-27" }),
];
const lp = payments.map(ledgerPaymentFromRow);
const covered = coveredRentIds(lp, null);
const summary = buildPaymentsSummary({ payments: payments as never, coveredIds: covered, rentals: rentals as never, collectionItems: [], now: NOW });
const chart = buildWeeklyBilledCollected({ now: NOW, collected: payments.filter((p) => rules.isCollectedStatus(p.status)) as never, billed: payments as never, label: (d) => d.toDateString() });
const thisWeek = chart.at(-1)!;

describe("one business week everywhere: Sunday through Saturday, Eastern Time", () => {
  test("every week helper starts on the same Sunday", () => {
    expect(rules.weekStart(TODAY)).toBe("2026-11-29");
    expect(weekStartOf(TODAY)).toBe("2026-11-29");
    expect(summary.collectedThisWeek.weekStart).toBe("2026-11-29");
    expect(thisWeek.iso).toBe("2026-11-29");
    expect(weekRange(TODAY)).toEqual({ from: "2026-11-29", through: "2026-12-05" });
    expect(resolveRange("this_week", NOW).from).toBe("2026-11-29");
    expect(cashFlowWeeks(NOW)!.at(-1)!.from).toBe("2026-11-29");
    expect(forecastWeeks(TODAY)![0]!.from).toBe("2026-11-29");
    expect(buildLedgerSnapshot({ today: TODAY, rentals: rentals.map(ledgerRentalFromRow), payments: lp }).thisWeek.from).toBe("2026-11-29");
  });
  test("a Saturday stays in its week and a Sunday starts the next", () => {
    expect(rules.businessWeek("2026-11-28")).toEqual({ from: "2026-11-22", through: "2026-11-28" });
    expect(rules.businessWeek("2026-11-29")).toEqual({ from: "2026-11-29", through: "2026-12-05" });
    // 11:03 PM ET Sunday is still Sunday in ET (04:03 UTC Monday).
    expect(rules.etDay("2026-11-30T04:03:00Z")).toBe("2026-11-29");
  });
});

describe("Collected This Week matches across pages", () => {
  test("Payments card, Overview chart and Overview Revenue card (This Week) agree, Sunday payments included", () => {
    const range = resolveRange("this_week", NOW);
    const revenueCard = collectedInRange(lp, range.from, range.to).total;
    expect(summary.collectedThisWeek.collected).toBe(550);
    expect(thisWeek.collected).toBe(550);
    expect(revenueCard).toBe(550);
  });
  test("Overview projected card counts rent in the same week window", () => {
    const projected = buildProjectedRevenueSummary({
      today: TODAY,
      rentals: rentals.map((r) => ({ id: String(r.id), status: String(r.status), weeklyRate: Number(r.weekly_rate), nextPaymentDue: (r.next_payment_due as string) ?? null, startDate: (r.start_date as string) ?? null, endDate: (r.end_date as string) ?? null })) as never,
      collected: payments.filter((p) => rules.isCollectedStatus(p.status)).map((p) => ({ paidDate: p.paid_date as string, netCollected: Number(p.net_collected), type: String(p.type) })),
    })!;
    expect(projected.week.from).toBe(summary.collectedThisWeek.weekStart);
    expect(projected.week.collectedCents).toBe(55000);
  });
});

describe("all-time totals match", () => {
  test("Bookings Revenue per driver adds up to everything collected (deposits out on both)", () => {
    const withDeposit = [...payments, pay({ rental_id: "rS", driver_id: "aS", type: "deposit", amount: 500, due_date: "2026-11-02", paid_date: "2026-11-02" })];
    const perDriver = sumDriverRevenue(withDeposit as never);
    const sum = Math.round(Object.values(perDriver).reduce((a, b) => a + b, 0) * 100) / 100;
    expect(sum).toBe(collectedInRange(withDeposit.map(ledgerPaymentFromRow), "1900-01-01", "2999-12-31").total);
    expect(perDriver.aD).toBe(1500);
    expect(perDriver.aR).toBe(200);
  });
  test("chart Collected over all weeks equals the all-time collected total in range", () => {
    const chartSum = chart.reduce((a, w) => a + w.collected, 0);
    expect(chartSum).toBe(collectedInRange(lp, chart[0]!.iso, TODAY).total);
  });
});

describe("owed matches across pages", () => {
  test("a returned rental's balance is not counted twice (Bookings Past and driver profile)", () => {
    const rows = lp.filter((p) => p.rentalId === "rH");
    expect(rowsOwedTotal(rows, { balanceDueCents: 60000, rentalId: "rH" })).toBe(600);
  });
  test("Overdue Now and Outstanding read the same open rows", () => {
    expect(summary.overdue.total).toBe(600);
    const outstanding = payments.filter((p) => OWED_STATUSES.has(String(p.status)) && p.type !== "reservation").reduce((a, p) => a + Number(p.balance_due), 0);
    expect(Math.round(outstanding * 100) / 100).toBe(735.23);
  });
});

describe("a payment applies to its due on the This Week strip", () => {
  const late = {
    status: "paid",
    due_date: "2026-12-02",
    paid_date: "2026-12-03",
    stripe_paid_at: "2026-12-03T05:20:56Z",
    amount: 350,
    net_collected: 350,
  };

  test("due Wed Dec 2, paid Thu Dec 3 12:20 AM ET, credits Wednesday and is 1 day late", () => {
    const credit = rules.creditedOn(late);
    expect(credit).toEqual({ day: "2026-12-02", net: 350, paidDay: "2026-12-03", paidAt: "2026-12-03T05:20:56Z", daysFromDue: 1 });
    expect(rules.formatPaidOn(credit!)).toBe("Paid Thu Dec 3, 12:20 AM ET");
    expect(rules.paymentCreditNote(credit!.daysFromDue)).toBe("1 Day Late");
    // Cash-basis collectedOn stays on the paid day.
    expect(rules.collectedOn(late)).toEqual({ day: "2026-12-03", net: 350 });
  });

  test("paid early credits the due and says Paid Early", () => {
    const credit = rules.creditedOn({
      status: "paid", due_date: "2026-12-04", paid_date: "2026-12-01", stripe_paid_at: "2026-12-01T15:00:00Z", amount: 400, net_collected: 400,
    });
    expect(credit).toMatchObject({ day: "2026-12-04", net: 400, paidDay: "2026-12-01", daysFromDue: -3 });
    expect(rules.formatPaidOn(credit!)).toBe("Paid Tue Dec 1, 10:00 AM ET");
    expect(rules.paymentCreditNote(credit!.daysFromDue)).toBe("Paid Early");
    expect(rules.collectedOn({ status: "paid", paid_date: "2026-12-01", amount: 400, net_collected: 400 })).toEqual({ day: "2026-12-01", net: 400 });
  });

  test("an unlinked receipt, with no due date, counts on the paid day", () => {
    const credit = rules.creditedOn({ status: "paid", due_date: null, paid_date: "2026-12-03", amount: 20, net_collected: 20 });
    expect(credit).toEqual({ day: "2026-12-03", net: 20, paidDay: "2026-12-03", paidAt: null, daysFromDue: null });
    expect(rules.paymentCreditNote(null)).toBeNull();
    expect(rules.formatPaidOn(credit!)).toBe("Paid Thu Dec 3");
  });

  test("a partial payment credits net collected, and two days late is plural", () => {
    const credit = rules.creditedOn({ status: "paid", dueDate: "2026-12-02", paidDate: "2026-12-02", amount: 400, netCollected: 200 });
    expect(credit).toMatchObject({ day: "2026-12-02", net: 200, daysFromDue: 0 });
    expect(rules.paymentCreditNote(0)).toBeNull();
    expect(rules.paymentCreditNote(2)).toBe("2 Days Late");
  });

  test("unpaid and void rows do not credit", () => {
    expect(rules.creditedOn({ status: "pending", due_date: "2026-12-02", paid_date: null, amount: 400 })).toBeNull();
    expect(rules.creditedOn({ status: "void", due_date: "2026-12-02", paid_date: "2026-12-02", amount: 400, net_collected: 400 })).toBeNull();
  });
});

describe("one status and type list", () => {
  test("Overview, Payments and the ledger share money-rules.ts", () => {
    expect([...NOT_BILLED_STATUSES].sort()).toEqual([...rules.NOT_BILLED_STATUSES].sort());
    expect([...OWED_STATUSES].sort()).toEqual([...rules.OWED_STATUSES].sort());
    expect([...OVERVIEW_REVENUE_TYPES]).toEqual([...rules.REVENUE_TYPES]);
  });
  test("vehicle_pl (Expenses, vehicle profile) uses the same revenue types and falls back to the rental's car", () => {
    const sql = readFileSync(new URL("../supabase/migrations/20261130061500_vehicle_pl_shared_money_rules.sql", import.meta.url), "utf8");
    expect(sql).toContain(`p.type IN (${rules.REVENUE_TYPES.map((t) => `'${t}'`).join(", ")})`);
    expect(sql).toContain("COALESCE(p.vehicle_id, r.vehicle_id)");
  });
  test("no money screen carries its own Monday week", () => {
    for (const f of ["lib/rental-ledger.ts", "lib/payments-summary.ts", "lib/projected-revenue.ts", "lib/weekly-cash-flow.ts", "lib/revenue-forecast.ts", "lib/overview-weekly-revenue.ts", "components/admin/PaymentSummaryCards.tsx"]) {
      const src = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
      expect({ f, monday: /\(\s*(dow|weekday)\s*\+\s*6\s*\)\s*%\s*7|weekday === 0 \? -6|since Monday/.test(src) }).toEqual({ f, monday: false });
    }
  });
});
