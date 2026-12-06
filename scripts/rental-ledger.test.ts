// The shared ledger (src/lib/rental-ledger.ts) for five renters shaped on live data
// (scripts/fixtures/rental-ledger-five.ts, Sun Nov 29 2026 ET).
import { describe, expect, test } from "bun:test";
import { RENTERS, TODAY, ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import {
  bookingBalance,
  buildLedgerSnapshot,
  collectedInRange,
  coveredRentIds,
  dueInWindow,
  expectedInRange,
  fleetOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  owedBreakdownLabel,
  rentalLedger,
  scheduledRent,
  unbilledOwed,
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
    expect(snap.overdue).toEqual({ total: 0, renters: 0, rows: 0, oldestDaysLate: null, lateFees: 0 });
    expect(coveredRentIds(ALL_PAYMENTS, PLANS).size).toBe(0);
  });
  test("every rental's due items add up to the card", () => {
    const sum = RENTERS.map((r) => dueInWindow(ledgerOf(r.key), "2026-11-29", "2026-12-05").reduce((s, i) => s + i.amount, 0)).reduce((a, b) => a + b, 0);
    expect(Math.round(sum * 100) / 100).toBe(snap.dueThisWeek.total);
  });
});

describe("daily catch-up does not cover a later failed day (Dec 3 2026)", () => {
  const today = "2026-12-03";
  const plan = { dailyRate: 50, startsOn: "2026-11-30" };
  const regina = ledgerRentalFromRow({
    id: "r-regina", status: "active", next_payment_due: "2026-11-30", weekly_rate: 350,
    autopay_active: true, stripe_subscription_id: "sub_daily", start_date: "2026-10-17",
  });
  const other = ledgerRentalFromRow({
    id: "r-other", status: "active", next_payment_due: "2026-11-20", weekly_rate: 350,
    autopay_active: false, start_date: "2026-10-01",
  });
  const weekly = ledgerRentalFromRow({
    id: "r-week", status: "active", next_payment_due: "2026-12-09", weekly_rate: 350,
    autopay_active: true, stripe_subscription_id: "sub_week", start_date: "2026-10-01",
  });
  const pay = (row: Record<string, unknown>) => ledgerPaymentFromRow(row);
  const payments = [
    pay({ id: "nov30", rental_id: "r-regina", type: "rent", status: "paid", amount: 100, balance_due: 0, due_date: "2026-11-30", paid_date: "2026-12-03" }),
    pay({ id: "dec2", rental_id: "r-regina", type: "rent", status: "failed", amount: 50, balance_due: 50, due_date: "2026-12-02", paid_date: null, last_attempt_at: "2026-12-02T15:00:00Z" }),
    pay({ id: "a450", rental_id: "r-other", type: "rent", status: "overdue", amount: 450, balance_due: 450, due_date: "2026-11-20" }),
    pay({ id: "a150", rental_id: "r-other", type: "rent", status: "failed", amount: 150, balance_due: 150, due_date: "2026-11-27" }),
    pay({ id: "w-open", rental_id: "r-week", type: "rent", status: "failed", amount: 350, balance_due: 350, due_date: "2026-12-02" }),
    pay({ id: "w-paid", rental_id: "r-week", type: "rent", status: "paid", amount: 350, balance_due: 0, due_date: "2026-12-03", paid_date: "2026-12-03" }),
  ];
  const plans = new Map([["r-regina", plan]]);

  test("Dec 2 stays a $50 overdue charge, and today's $50 is unbilled and not overdue", () => {
    const ledger = rentalLedger({ today, rental: regina, payments, dailyPlan: plan });
    const dec2 = ledger.charges.find((c) => c.paymentId === "dec2");
    expect(dec2).toMatchObject({ amount: 50, dueDate: "2026-12-02", overdue: true });
    expect(ledger.overdueNow).toBe(50);
    expect(ledger.owedNow).toBe(100);
    const todayCharge = ledger.charges.find((c) => c.paymentId == null && c.dueDate === today);
    expect(todayCharge).toMatchObject({ amount: 50, overdue: false });
    const covered = coveredRentIds(payments, plans);
    expect(covered.has("dec2")).toBe(false);
    expect(covered.has("w-open")).toBe(true);
    const snap = buildLedgerSnapshot({ today, rentals: [regina, other, weekly], payments, dailyPlans: plans });
    expect(unbilledOwed(snap.rentals, { overdueOnly: true }).total).toBe(0);
    expect(unbilledOwed(snap.rentals).total).toBe(50);
    expect(fleetOverdue(snap.rentals, payments, covered, today).total).toBe(650);
    expect(snap.overdue.total).toBe(650);
  });
});

describe("closed rental leftover next week", () => {
  test("James Smith Jr does not owe $375 for Nov 26 after a Nov 25 return", () => {
    const rental = {
      id: "r-james",
      status: "closed",
      startDate: "2026-11-12",
      endDate: "2026-11-25",
      weeklyRate: 375,
      nextPaymentDue: "2026-11-26",
      balanceDueCents: 0,
    };
    const payments = [
      { id: "w1", rentalId: "r-james", type: "rent", status: "paid", amount: 350, balanceDue: 0, dueDate: "2026-11-12", paidDate: "2026-11-12" },
      { id: "w2", rentalId: "r-james", type: "rent", status: "paid", amount: 375, balanceDue: 0, dueDate: "2026-11-19", paidDate: "2026-11-19" },
    ];
    const today = "2026-12-03";
    const closed = rentalLedger({ today, rental, payments });
    const stillActive = rentalLedger({ today, rental: { ...rental, status: "active" }, payments });
    expect(stillActive.owedNow).toBe(375);
    expect(closed.owedNow).toBe(0);
    expect(closed.charges.filter((c) => c.kind === "rent")).toEqual([]);
    expect(closed.upcoming).toBeNull();
    expect(bookingBalance({ today, rental, payments })).toBe(0);
  });
});
