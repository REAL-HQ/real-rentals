// Driver balance card figures. Amounts here are made up.
import { describe, expect, test } from "bun:test";
import {
  CREDIT_WINDOW_DAYS,
  creditUsable,
  driverBalanceSummary,
  openChargeAmount,
  type BalanceCreditInput,
} from "../src/lib/driver-balance";
import { creditExpiresAt } from "../src/lib/rental-hold";
import { rentalLedger, type LedgerPayment, type LedgerRental } from "../src/lib/rental-ledger";

const TODAY = "2026-06-15";
const NOW = new Date(`${TODAY}T15:00:00.000Z`);

const rental = (over: Partial<LedgerRental> = {}): LedgerRental => ({
  id: "r-sample",
  status: "active",
  startDate: "2026-05-01",
  weeklyRate: 200,
  nextPaymentDue: "2026-06-18",
  ...over,
});

const pay = (over: Partial<LedgerPayment> & Pick<LedgerPayment, "status" | "amount" | "dueDate">): LedgerPayment => ({
  rentalId: "r-sample",
  type: "rent",
  ...over,
});

describe("openChargeAmount", () => {
  test("a balance_due of 0 is settled, including when status still looks open", () => {
    expect(openChargeAmount({ status: "paid", amount: 80, balance_due: 0, late_fees: 10 })).toBe(0);
    expect(openChargeAmount({ status: "refunded", amount: 80, balanceDue: 0 })).toBe(0);
    expect(openChargeAmount({ status: "void", amount: 80, balance_due: 0 })).toBe(0);
    expect(openChargeAmount({ status: "failed", amount: 40, balance_due: 0 })).toBe(0);
    expect(openChargeAmount({ status: "unpaid", amount: 40, balanceDue: 0 })).toBe(0);
    expect(openChargeAmount({ status: "collections", amount: 40, balance_due: 40 })).toBe(0);
  });

  test("a blank balance includes the late fee", () => {
    expect(openChargeAmount({ status: "unpaid", amount: 50, late_fees: 15 })).toBe(65);
    expect(openChargeAmount({ status: "failed", amount: 50, lateFees: 15 })).toBe(65);
    expect(openChargeAmount({ status: "unpaid", amount: 50, balance_due: "", late_fees: 15 })).toBe(65);
  });

  test("a positive balance is the amount still open", () => {
    expect(openChargeAmount({ status: "overdue", amount: 50, balance_due: 65, late_fees: 15 })).toBe(65);
    expect(openChargeAmount({ status: "current", amount: 20 })).toBe(20);
  });
});

describe("driverBalanceSummary", () => {
  test("settled rows are excluded and the total is the shared ledger", () => {
    const payments: LedgerPayment[] = [
      pay({ id: "paid", status: "paid", amount: 80, balanceDue: 0, lateFees: 10, dueDate: "2026-06-01", paidDate: "2026-06-01" }),
      pay({ id: "zero", type: "fee", status: "failed", amount: 40, balanceDue: 0, dueDate: "2026-06-10" }),
      pay({ id: "toll", type: "toll", status: "unpaid", amount: 18, balanceDue: 18, dueDate: "2026-06-12" }),
    ];
    const args = { today: TODAY, rental: rental({ status: "closed", endDate: "2026-06-14" }), payments, now: NOW };
    const summary = driverBalanceSummary(args);
    const ledger = rentalLedger(args);
    expect(summary.balanceDueNow).toBe(ledger.owedNow);
    expect(summary.balanceDueNow).toBe(18);
    expect(summary.items.map((line) => line.label)).toEqual(["Toll"]);
    expect(summary.items.some((line) => line.amount === 80 || line.amount === 40)).toBe(false);
  });

  test("a late fee is included in the balance and itemized", () => {
    const payments: LedgerPayment[] = [
      pay({ id: "paid", status: "paid", amount: 200, balanceDue: 0, dueDate: "2026-06-04", paidDate: "2026-06-04" }),
      pay({ id: "fee", type: "late_fee", status: "unpaid", amount: 15, balanceDue: 15, dueDate: "2026-06-10" }),
    ];
    const args = { today: TODAY, rental: rental(), payments, now: NOW };
    const summary = driverBalanceSummary(args);
    const ledger = rentalLedger(args);
    expect(summary.balanceDueNow).toBe(ledger.owedNow);
    const late = summary.items.find((line) => line.label === "Late Fee");
    expect(late?.amount).toBe(15);
    expect(summary.balanceDueNow).toBe(15);
    expect(summary.nextPayment).toEqual({ date: "2026-06-18", amount: 200 });
    expect(summary.nextPayment).toEqual(ledger.upcoming);
  });

  test("a daily plan due today is the ledger figure, not a settled row", () => {
    const plan = { dailyRate: 50, startsOn: TODAY };
    const payments: LedgerPayment[] = [
      pay({ id: "settled", status: "paid", amount: 50, balanceDue: 0, dueDate: "2026-06-14", paidDate: "2026-06-14" }),
    ];
    const args = {
      today: TODAY,
      rental: rental({ nextPaymentDue: TODAY, weeklyRate: 350 }),
      payments,
      dailyPlan: plan,
      now: NOW,
    };
    const summary = driverBalanceSummary(args);
    expect(summary.balanceDueNow).toBe(rentalLedger(args).owedNow);
    expect(summary.balanceDueNow).toBe(50);
    expect(openChargeAmount(payments[0])).toBe(0);
    expect(summary.items.some((line) => line.label === "Daily Rent" && line.amount === 50)).toBe(true);
  });
});

describe("credit expiry", () => {
  const paidAt = "2026-06-01T12:00:00.000Z";
  const openCredit = (over: Partial<BalanceCreditInput> = {}): BalanceCreditInput => ({
    amount: 40,
    status: "available",
    paidAt,
    reason: "Reservation Fee",
    ...over,
  });

  test("a credit is open through 90 days and closed at the expiry instant", () => {
    expect(CREDIT_WINDOW_DAYS).toBe(90);
    const expires = creditExpiresAt(paidAt, 90);
    const atExpiry = new Date(expires);
    const justBefore = new Date(atExpiry.getTime() - 1000);
    expect(creditUsable(openCredit(), justBefore)).toBe(true);
    expect(creditUsable(openCredit(), atExpiry)).toBe(false);
    expect(creditUsable(openCredit({ expiresAt: expires }), justBefore)).toBe(true);
    expect(creditUsable(openCredit({ expiresAt: expires }), atExpiry)).toBe(false);
  });

  test("applied, void and expired credits are left out", () => {
    const soon = new Date("2026-06-02T12:00:00.000Z");
    expect(creditUsable(openCredit({ status: "applied" }), soon)).toBe(false);
    expect(creditUsable(openCredit({ status: "void" }), soon)).toBe(false);
    expect(creditUsable(openCredit({ status: "expired" }), soon)).toBe(false);
  });

  test("the summary lists a live Reservation Fee credit and drops one past 90 days", () => {
    const live = openCredit();
    const expired = openCredit({ id: "old", paidAt: "2025-01-01T12:00:00.000Z" });
    const summary = driverBalanceSummary({
      today: TODAY,
      now: NOW,
      rental: rental({ status: "closed", endDate: "2026-06-14", nextPaymentDue: null }),
      payments: [],
      credits: [live, expired],
    });
    expect(summary.credits).toEqual([{ label: "Reservation Fee", amount: 40 }]);
    expect(summary.creditsTotal).toBe(40);
    expect(summary.balanceDueNow).toBe(0);
  });
});
