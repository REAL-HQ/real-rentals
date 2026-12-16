import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { coveredPaymentNote, coveredRentDisplay, RENT_PAID_FEES_OWED_NOTE, standingFromPayment } from "../src/lib/payments-covered-label.ts";
import { countsAsOwed, displayRowBalance, type SummaryPayment } from "../src/lib/payments-summary.ts";
import { buildLedgerSnapshot, coveredRentIds, ledgerPaymentFromRow, ledgerRentalFromRow, unbilledOwed } from "../src/lib/rental-ledger.ts";
import { coveringPaymentDate, isDailyPlanCharge, isRentRowCovered, type DailyRentPlan, type StandingPayment } from "../src/lib/rent-standing.ts";
import { buildPortalPaymentHistory } from "../src/lib/portal-payment-history.ts";

const PLAN: DailyRentPlan = { dailyRate: 50, startsOn: "2026-11-30" };

const p = (o: Partial<StandingPayment> & { id?: string }): StandingPayment & { id?: string } => ({
  type: "rent",
  status: "paid",
  amount: 50,
  dueDate: null,
  ...o,
});

function ledgerRows(rows: Array<StandingPayment & { id?: string }>, rentalId = "r-regina") {
  return rows.map((row, i) => ledgerPaymentFromRow({
    id: row.id ?? `p${i}`,
    rental_id: rentalId,
    type: row.type,
    status: row.status,
    amount: row.amount,
    balance_due: row.balanceDue ?? (String(row.status) === "paid" ? 0 : row.amount),
    late_fees: row.lateFees ?? 0,
    due_date: row.dueDate,
    paid_date: row.paidDate ?? null,
  }));
}

describe("covered payment label", () => {
  test("the note is Title Case with no em dash: Covered Dec 2, 2026", () => {
    expect(coveredPaymentNote("2026-12-02")).toBe("Covered Dec 2, 2026");
    expect(coveredPaymentNote("2026-12-02")?.includes("—")).toBe(false);
    expect(coveredPaymentNote(null)).toBeNull();
  });

  test("Regina's failed Dec 2 $50 is not covered when the $150 link is still unpaid", () => {
    const rows = [
      p({ id: "nov29", amount: 100, dueDate: "2026-11-29", paidDate: "2026-11-29", status: "paid", balanceDue: 0 }),
      p({ id: "dec2", amount: 50, dueDate: "2026-12-02", status: "failed", balanceDue: 50 }),
    ];
    const plan = { dailyPlan: PLAN };
    expect(isRentRowCovered(rows[1], rows, plan)).toBe(false);
    expect(coveringPaymentDate(rows[1], rows, plan)).toBeNull();
    expect(coveredRentDisplay(rows[1], rows, plan)).toEqual({
      coveredByPayment: false,
      feesOnly: false,
      statusLabel: null,
      note: null,
      coveredOn: null,
    });
    const covered = coveredRentIds(ledgerRows(rows), new Map([["r-regina", PLAN]]));
    expect(covered.has("dec2")).toBe(false);
    const failed: SummaryPayment = { id: "dec2", type: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-02" };
    expect(countsAsOwed(failed, covered)).toBe(true);
    expect(displayRowBalance(failed, covered)).toBe(50);
  });

  test("once a $150 payment covers Nov 30 through Dec 2, the failed $50 reads Paid and Covered Dec 2, 2026, with $0 owed", () => {
    const rows = [
      p({ id: "dec2", amount: 50, dueDate: "2026-12-02", status: "failed", balanceDue: 50 }),
      p({ id: "catchup", amount: 150, dueDate: "2026-12-02", paidDate: "2026-12-02", status: "paid", balanceDue: 0 }),
    ];
    const plan = { dailyPlan: PLAN };
    expect(isRentRowCovered(rows[0], rows, plan)).toBe(true);
    expect(coveringPaymentDate(rows[0], rows, plan)).toBe("2026-12-02");
    const display = coveredRentDisplay(rows[0], rows, plan);
    expect(display.statusLabel).toBe("Paid");
    expect(display.note).toBe("Covered Dec 2, 2026");
    const covered = coveredRentIds(ledgerRows(rows), new Map([["r-regina", PLAN]]));
    expect(covered.has("dec2")).toBe(true);
    const failed: SummaryPayment = { id: "dec2", type: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-02" };
    expect(countsAsOwed(failed, covered)).toBe(false);
    expect(displayRowBalance(failed, covered)).toBe(0);
  });


  test("Regina on Dec 2: Outstanding is $150 for Nov 30 to Dec 2, and an unpaid $150 link is not counted twice", () => {
    const rental = ledgerRentalFromRow({
      id: "r-regina",
      status: "active",
      next_payment_due: "2026-11-30",
      weekly_rate: 350,
      autopay_active: true,
      stripe_subscription_id: "sub_daily",
      start_date: "2026-10-17",
      end_date: null,
    });
    const rows = ledgerRows([
      p({ id: "nov29", amount: 100, dueDate: "2026-11-29", paidDate: "2026-11-29", status: "paid", balanceDue: 0 }),
      p({ id: "dec2", amount: 50, dueDate: "2026-12-02", status: "failed", balanceDue: 50 }),
    ]);
    const plans = new Map([["r-regina", PLAN]]);
    const snap = buildLedgerSnapshot({ today: "2026-12-02", rentals: [rental], payments: rows, dailyPlans: plans });
    const covered = coveredRentIds(rows, plans);
    const failed: SummaryPayment = { id: "dec2", type: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-02", rental_id: "r-regina" };
    const paidNov29: SummaryPayment = { id: "nov29", type: "rent", status: "paid", amount: 100, balance_due: 0, late_fees: 0, due_date: "2026-11-29", rental_id: "r-regina" };
    const payments = [paidNov29, failed];
    const unbilled = unbilledOwed(snap.rentals).total;
    // The Dec 2 invoice is a billed row ($50). Nov 30 and Dec 1 have no row, so they stay unbilled ($100).
    expect(covered.has("dec2")).toBe(false);
    expect(countsAsOwed(failed, covered)).toBe(true);
    expect(displayRowBalance(failed, covered)).toBe(50);
    expect(unbilled).toBe(100);
    const afterRows = payments.filter((row) => countsAsOwed(row, covered)).reduce((s, row) => s + displayRowBalance(row, covered), 0);
    expect(afterRows).toBe(50);
    expect(afterRows + unbilled).toBe(150);
    expect(snap.rentals[0].owedNow).toBe(150);
    expect(snap.rentals[0].charges.some((c: { paymentId?: string | null; amount: number }) => c.paymentId === "dec2" && c.amount === 50)).toBe(true);
    // The unpaid $150 payment link is not a payments row, so it cannot add a second $150.
    expect(payments.reduce((s, row) => s + Number(row.amount ?? 0), 0)).toBe(150);
  });

  test("Schrita's failed Dec 2 $350 is not covered when no later payment settled that week", () => {
    const rows = [
      p({ id: "nov23", amount: 350, dueDate: "2026-11-23", paidDate: "2026-11-23", status: "paid", balanceDue: 0 }),
      p({ id: "dec2", amount: 350, dueDate: "2026-12-02", status: "failed", balanceDue: 350 }),
    ];
    expect(isRentRowCovered(rows[1], rows)).toBe(false);
    expect(coveredRentDisplay(rows[1], rows).note).toBeNull();
    const covered = coveredRentIds(ledgerRows(rows, "r-schrita"));
    expect(covered.has("dec2")).toBe(false);
    const failed: SummaryPayment = { id: "dec2", type: "rent", status: "failed", amount: 350, balance_due: 350, due_date: "2026-12-02" };
    expect(countsAsOwed(failed, covered)).toBe(true);
    expect(displayRowBalance(failed, covered)).toBe(350);
  });

  test("a weekly $350 invoice during a daily plan is superseded, but a daily $50 invoice is not", () => {
    const weekly = p({ id: "week", amount: 350, dueDate: "2026-11-30", status: "failed", balanceDue: 350 });
    const daily = p({ id: "day", amount: 50, dueDate: "2026-12-02", status: "failed", balanceDue: 50 });
    expect(isDailyPlanCharge(weekly, PLAN)).toBe(false);
    expect(isDailyPlanCharge(daily, PLAN)).toBe(true);
    const covered = coveredRentIds(ledgerRows([weekly, daily]), new Map([["r-regina", PLAN]]));
    expect(covered.has("week")).toBe(true);
    expect(covered.has("day")).toBe(false);
    expect(coveredRentDisplay(weekly, [weekly, daily], { dailyPlan: PLAN }).note).toBeNull();
    expect(displayRowBalance({ id: "week", status: "failed", amount: 350, balance_due: 350 }, covered)).toBe(0);
    expect(displayRowBalance({ id: "day", status: "failed", amount: 50, balance_due: 50 }, covered)).toBe(50);
  });

  test("late fees left on a covered rent row keep the Rent Paid note and still owe the fees", () => {
    const row = p({ id: "fees", amount: 350, dueDate: "2026-11-16", status: "overdue", balanceDue: 150, lateFees: 150 });
    const display = coveredRentDisplay(row, []);
    expect(display.feesOnly).toBe(true);
    expect(display.statusLabel).toBeNull();
    expect(display.note).toBe(RENT_PAID_FEES_OWED_NOTE);
    const covered = new Set(["fees"]);
    const summary: SummaryPayment = { id: "fees", type: "rent", status: "overdue", amount: 350, balance_due: 150, late_fees: 150, due_date: "2026-11-16" };
    expect(countsAsOwed(summary, covered)).toBe(true);
    expect(displayRowBalance(summary, covered)).toBe(150);
  });

  test("admin Payments, the booking Payments table, and the driver portal no longer say Paid On Another Row", () => {
    for (const file of [
      "src/components/admin/PaymentsPanel.tsx",
      "src/components/admin/BookingDetails.tsx",
      "src/lib/portal-payment-history.ts",
      "src/lib/payments-covered-label.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src.includes("Paid On Another Row")).toBe(false);
      if (file.endsWith("PaymentsPanel.tsx") || file.endsWith("BookingDetails.tsx")) {
        expect(src).toContain("coveredRentDisplay");
        expect(src).toContain('data-testid="payment-covered-note"');
      }
    }
    const panel = readFileSync("src/components/admin/PaymentsPanel.tsx", "utf8");
    expect(panel).toContain("cover.statusLabel ?? paymentStatusLabel(p, movedDue)");
    expect(panel).toContain("displayRowBalance(p as any, coveredIds)");
  });

  test("the driver portal marks a covered failed row Paid with a Covered note and $0 balance", () => {
    const history = buildPortalPaymentHistory({
      truncated: false,
      rows: [
        {
          id: "dec2",
          rental_id: "r-regina",
          type: "rent",
          status: "failed",
          amount: 50,
          balance_due: 50,
          net_collected: 0,
          refunded_amount: 0,
          due_date: "2026-12-02",
          paid_date: null,
          created_at: "2026-12-02T14:00:00.000Z",
          payment_method: "card",
        },
        {
          id: "catchup",
          rental_id: "r-regina",
          type: "rent",
          status: "paid",
          amount: 150,
          balance_due: 0,
          net_collected: 150,
          refunded_amount: 0,
          due_date: "2026-12-02",
          paid_date: "2026-12-02",
          created_at: "2026-12-02T18:00:00.000Z",
          payment_method: "cash",
        },
      ],
    });
    const failed = history.charges.find((c) => c.id === "dec2");
    expect(failed?.statusLabel).toBe("Paid · Covered Dec 2, 2026");
    expect(failed?.balanceDueCents).toBe(0);
    expect(history.balanceDueCents).toBe(0);
  });
});

describe("standingFromPayment", () => {
  test("reads snake_case or camelCase payment rows", () => {
    const s = standingFromPayment({ type: "rent", status: "failed", amount: 50, due_date: "2026-12-02", balance_due: 50, late_fees: 0 });
    expect(s.dueDate).toBe("2026-12-02");
    expect(s.balanceDue).toBe(50);
  });
});
