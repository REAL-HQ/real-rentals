// The shared ledger (src/lib/rental-ledger.ts) for five renters shaped on live data
// (scripts/fixtures/rental-ledger-five.ts, Sun Nov 29 2026 ET).
import { describe, expect, test } from "bun:test";
import { RENTERS, TODAY, ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import {
  buildLedgerSnapshot,
  collectedInRange,
  coveredRentIds,
  dueInWindow,
  expectedInRange,
  owedBreakdownLabel,
  rentalLedger,
  scheduledRent,
} from "../src/lib/rental-ledger";

const ledgerOf = (key: string, today = TODAY) => {
  const r = RENTERS.find((x) => x.key === key)!;
  return rentalLedger({ today, rental: r.rental, payments: r.payments, dailyPlan: r.plan });
};

describe("one renter at a time", () => {
  test("R: weekly autopay resumes Nov 30; the $100 balance row due today is owed now as Other", () => {
    const l = ledgerOf("R");
    expect(l.cadence).toBe("weekly");
    expect(l.owedNow).toBe(100);
    expect(l.overdueNow).toBe(0);
    expect(l.owedByKind).toEqual({ rent: 0, fee: 0, toll: 0, other: 100 });
    expect(l.nextRentDue).toBe("2026-11-30");
    expect(l.upcoming).toEqual({ date: "2026-11-30", amount: 350 });
    expect(l.nextDue).toEqual({ date: "2026-11-29", amount: 100 });
    expect(l.rentStatus).toBe("upcoming");
    expect(owedBreakdownLabel(l.owedByKind)).toBe("Other $100");
  });
  test("R on Nov 30: the daily-plan payments do not count toward the Nov 30 week; rent $350 is due today and the Nov 29 Other row turns overdue", () => {
    const l = ledgerOf("R", "2026-11-30");
    expect(l.owedByKind.rent).toBe(350);
    expect(l.owedByKind.other).toBe(100);
    expect(l.overdueNow).toBe(100);
    expect(l.rentStatus).toBe("due");
  });
  test("S: paid through the Nov 23 week; next week (Dec 2) is Upcoming, not Unpaid", () => {
    const l = ledgerOf("S");
    expect(l.owedNow).toBe(0);
    expect(l.nextRentDue).toBe("2026-12-02");
    expect(l.rentStatus).toBe("upcoming");
    expect(l.upcoming).toEqual({ date: "2026-12-02", amount: 350 });
  });
  test("D: the open toll is owed now (not overdue until Nov 30 passes); rent is Upcoming Dec 3", () => {
    const l = ledgerOf("D");
    expect(l.owedNow).toBe(135.23);
    expect(l.owedByKind.toll).toBe(135.23);
    expect(l.overdueNow).toBe(0);
    expect(l.nextDue).toEqual({ date: "2026-11-30", amount: 135.23 });
    expect(l.upcoming).toEqual({ date: "2026-12-03", amount: 350 });
    expect(ledgerOf("D", "2026-12-01").overdueByKind.toll).toBe(135.23);
  });
  test("A and L: week 1 paid ($50 Reservation Fee + $300); next week Dec 4 is Upcoming", () => {
    for (const key of ["A", "L"]) {
      const l = ledgerOf(key);
      expect(l.owedNow).toBe(0);
      expect(l.holds).toBe(0);
      expect(l.nextRentDue).toBe("2026-12-04");
      expect(l.rentStatus).toBe("upcoming");
    }
  });
});

describe("money in and expected", () => {
  test("collected uses net_collected once (refunds are already netted) and leaves deposits out", () => {
    const c = collectedInRange(
      [
        { status: "refunded", type: "rent", amount: 350, netCollected: 150, refundedAmount: 200, dueDate: "2026-11-23", paidDate: "2026-11-24" },
        { status: "paid", type: "deposit", amount: 500, netCollected: 500, dueDate: "2026-11-23", paidDate: "2026-11-24" },
      ],
      "2026-11-23",
      "2026-11-29",
    );
    expect(c.total).toBe(150);
  });
  test("scheduled rent charges a daily plan by the day (R: Nov 23-28 is 6 x $50)", () => {
    const r = RENTERS.find((x) => x.key === "R")!;
    expect(scheduledRent(r.rental, "2026-11-23", "2026-11-29", r.plan)).toEqual({ amount: 300, dates: [], dailyDays: 6 });
    expect(scheduledRent(r.rental, "2026-11-30", "2026-12-06", r.plan).amount).toBe(350);
  });
  test("A: week 1 expected $350 rent; collected $300 rent + $50 Reservation Fee", () => {
    const r = RENTERS.find((x) => x.key === "A")!;
    expect(expectedInRange({ rental: r.rental, payments: r.payments, from: "2026-11-23", through: "2026-11-29" }).total).toBe(350);
    const c = collectedInRange(r.payments, "2026-11-23", "2026-11-29");
    expect(c.byKind.rent + c.byKind.reservation).toBe(350);
  });
});

describe("fleet snapshot", () => {
  const snap = buildLedgerSnapshot({ today: TODAY, rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
  test("Due This Week is today..Dec 5 and itemizes one-off charges", () => {
    expect(snap.dueThisWeek.from).toBe("2026-11-29");
    expect(snap.dueThisWeek.through).toBe("2026-12-05");
    expect(snap.dueThisWeek.byKind).toEqual({ rent: 1750, fee: 0, toll: 135.23, other: 100 });
    expect(snap.dueThisWeek.total).toBe(1985.23);
    expect(snap.dueThisWeek.autopay).toBe(1750);
    expect(snap.dueThisWeek.manual).toBe(235.23);
  });
  test("This Week compares like for like: all money in vs scheduled rent + one-off charges due", () => {
    // Sunday Nov 29 2026 starts the business week (money-rules.ts, t866u): the
    // $450 Damon paid that Sunday is in This Week; Monday weeks left it out.
    expect(snap.thisWeek.from).toBe("2026-11-29");
    expect(snap.thisWeek.through).toBe("2026-12-05");
    expect(snap.thisWeek.collected.total).toBe(450);
    expect(snap.thisWeek.comparable.total).toBe(450);
    expect(snap.thisWeek.expected.byKind).toEqual({ rent: 1750, fee: 0, toll: 135.23, other: 100 });
  });
  test("no one is overdue today; covered rent rows are recognised with the daily plan", () => {
    expect(snap.overdue).toEqual({ total: 0, renters: 0, rows: 0, oldestDaysLate: null });
    expect(coveredRentIds(ALL_PAYMENTS, PLANS).size).toBe(0);
  });
  test("every rental's due items add up to the card", () => {
    const sum = RENTERS.map((r) => dueInWindow(ledgerOf(r.key), "2026-11-29", "2026-12-05").reduce((s, i) => s + i.amount, 0)).reduce((a, b) => a + b, 0);
    expect(Math.round(sum * 100) / 100).toBe(snap.dueThisWeek.total);
  });
});
