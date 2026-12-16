// Live cross-page checks, Dec 15 2026 11:45 PM ET (screenshots in /workspace/screenshots-live-1215).
// Run: bun test scripts/live-crosspage-fixes.test.ts
import { describe, expect, test } from "bun:test";
import { assembleLedger } from "../src/lib/accounting-expense-ledger";
import { lateFeeDealChips } from "../src/lib/late-fee-deals";
import { dueTotalLine } from "../src/lib/active-rentals";
import { cashGapNote } from "../src/lib/week-calendar";
import { usdCents } from "../src/lib/usd-cents";
import { stripeCollectionsQuery } from "../src/lib/stripe-collections-query";
import { withLedgerTolls, type AccountingKpis } from "../src/lib/accounting-kpis";

describe("1. A toll the renter owes back is not our expense, on every card", () => {
  const damon = { id: "t-damon", vehicle_id: "v-damon", charge_type: "toll", amount: "3.23", admin_fee: "2.50", payment_id: "p-damon", agency: "FDOT", agency_due_date: "2026-12-07", created_at: "2026-12-16T01:00:00Z", status: "unpaid", notes: "FDOT Toll-By-Plate" };
  const unpaid = { id: "p-damon", status: "unpaid", amount: "5.73", net_collected: "0", refunded_amount: "0", notes: "$3.23 toll + $2.50 FDOT fee" };
  const filters = { from: "2026-12-01", through: "2026-12-15" };
  test("Damon's unpaid $5.73 toll adds $0 to the toll total the Overview and the tabs both add", () => {
    const ledger = assembleLedger({ expenses: [], tolls: [damon], tollPayments: [unpaid], feeTxns: [], feeWindow: null, filters, today: "2026-12-15" });
    expect(ledger.tollsCents).toBe(0);
    expect(ledger.rows[0]?.statusNote).toBe("Renter Owes");
    const kpis = { basis: "owner_pnl", revenueCents: 462500, refundsCents: 0, operatingCents: 0, fixedCents: 0, reserveCents: 0, feesCents: 0, expensesCents: 239184, profitCents: 223316, tollsCents: 0 } as AccountingKpis;
    const withTolls = withLedgerTolls(kpis, ledger.tollsCents);
    expect(withTolls.expensesCents).toBe(239184);
    expect(withTolls.profitCents).toBe(223316);
    // Projected Net = revenue + upcoming - expenses, with no reimbursable offset.
    expect(462500 + 725000 - withTolls.expensesCents!).toBe(948316);
  });
  test("the same bill voided is a cost again, in full", () => {
    const ledger = assembleLedger({ expenses: [], tolls: [damon], tollPayments: [{ ...unpaid, status: "void" }], feeTxns: [], feeWindow: null, filters, today: "2026-12-15" });
    expect(ledger.tollsCents).toBe(323);
  });
  test("a bill with no payments row is a cost", () => {
    expect(assembleLedger({ expenses: [], tolls: [{ ...damon, payment_id: null }], tollPayments: [], feeTxns: [], feeWindow: null, filters, today: "2026-12-15" }).tollsCents).toBe(323);
  });
});

describe("2. Schrita: one deal, one story", () => {
  const base = { today: "2026-12-15", dueDates: ["2026-12-09"], policy: { daily: 50, flat: 0, grace: 0, cap: 0 }, waivers: [], deals: [], caps: [] };
  const notes = [
    "[late-fee-deal total=500.00 fees=150.00 date=2026-12-13] Deal approved Dec 11",
    "[payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00] Dec 9 rent and late fees moved to Dec 16",
  ].join("\n");
  test("the chip reads the $850 deal, not the $500 on the Dec 9 row", () => {
    expect(lateFeeDealChips({ ...base, dealRows: [{ notes, lateFees: 150 }] }).map((c) => c.label)).toEqual(["Deal $850"]);
  });
  test("without a payment deal the chip still reads the row's deal", () => {
    expect(lateFeeDealChips({ ...base, dealRows: [{ notes: "[late-fee-deal total=500.00 fees=150.00 date=2026-12-13]", lateFees: 150 }] }).map((c) => c.label)).toEqual(["Deal $500"]);
  });
  test("Owes $532.62 today, and the Due line says $882.62 on Dec 16 (850 deal plus the 32.62 toll)", () => {
    expect(dueTotalLine({ owedNow: 532.62, rentOwed: 350, nextDue: { date: "2026-12-16", amount: 882.62 } }, "2026-12-15")).toEqual({ date: "2026-12-16", amount: 882.62 });
  });
  test("no extra line when Owes already says it, nothing is owed, or the date has passed", () => {
    expect(dueTotalLine({ owedNow: 50, rentOwed: 50, nextDue: { date: "2026-12-15", amount: 50 } }, "2026-12-15")).toBeNull();
    expect(dueTotalLine({ owedNow: 0, rentOwed: 0, nextDue: { date: "2026-12-16", amount: 100 } }, "2026-12-15")).toBeNull();
    expect(dueTotalLine({ owedNow: 205.73, rentOwed: 0, nextDue: { date: "2026-12-15", amount: 5.73 } }, "2026-12-15")).toBeNull();
  });
});

describe("3. Cents on the Overview cards", () => {
  test("$605.73 shows its cents, whole dollars stay whole", () => {
    expect(usdCents(605.73)).toBe("$605.73");
    expect(usdCents(606)).toBe("$606");
    expect(usdCents(2150)).toBe("$2,150");
    expect(usdCents(null)).toBe("—");
  });
});

describe("4. Cash received vs Collected on the week calendar", () => {
  test("the $50 gap is named, short", () => {
    expect(cashGapNote("week", 1150, 1100)).toBe("$50 For Earlier Dates");
    expect(cashGapNote("week", 1100, 1150)).toBe("$50 Paid Earlier");
    expect(cashGapNote("week", 1100, 1100)).toBeNull();
    expect(cashGapNote("month", 1150.5, 1100)).toBe("$50.50 For Earlier Dates");
  });
});

describe("6. The Stripe check never waits forever", () => {
  test("a read that never answers becomes an error", async () => {
    const q = stripeCollectionsQuery(() => new Promise(() => {}), "live", "2026-12-01", "2026-12-15", true, 20);
    await expect(q.queryFn()).rejects.toThrow("timed out");
  });
  test("a fast read still returns its report", async () => {
    const report = { collectionsComplete: true } as any;
    const q = stripeCollectionsQuery(async () => ({ report }), "live", "2026-12-01", "2026-12-15", true, 1000);
    expect(await q.queryFn()).toBe(report);
  });
});
