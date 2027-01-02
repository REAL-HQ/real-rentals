// Payments calendar counts late fees stored on open weekly rent rows (Damon Sykes, Dec 31 2026: $350 + $100 = $450),
// without the double counts that held PR #919 had. Run: bun test scripts/calendar-rent-row-late-fees.test.ts
import { describe, expect, test } from "bun:test";
import { expectedInRange, ledgerPaymentFromRow, ledgerRentalFromRow, rentRowLateFeesInRange } from "../src/lib/rental-ledger";
import { buildRangeCalendar, expectedItemsInRange } from "../src/lib/week-calendar";

const rental = ledgerRentalFromRow({ id: "r-damon", status: "active", start_date: "2026-10-15", weekly_rate: 350, next_payment_due: "2026-12-31" });
const row = (o: Record<string, unknown>) => ledgerPaymentFromRow({ rental_id: "r-damon", type: "rent", reason: "rent", late_fees: "0.00", net_collected: "0", paid_date: null, ...o });
const damonDec31 = row({ id: "0743c0de", status: "overdue", amount: "350.00", late_fees: "100.00", balance_due: "450.00", due_date: "2026-12-31" });
const sum = (xs: { amount: number }[]) => Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100) / 100;

describe("rent-row late fees on the Payments calendar", () => {
  test("Damon: Dec 31 shows $350 rent + $100 Late Fee, overdue", () => {
    const items = expectedItemsInRange({ rental, payments: [damonDec31], from: "2026-12-01", through: "2026-12-31" });
    const dec31 = items.filter((i) => i.date === "2026-12-31");
    expect(sum(dec31)).toBe(450);
    expect(dec31.find((i) => i.kind === "fee")).toMatchObject({ label: "Late Fee", amount: 100, paymentId: "0743c0de" });
    const cal = buildRangeCalendar({ today: "2027-01-02", from: "2026-12-01", through: "2026-12-31", rentals: [rental], payments: [damonDec31] });
    const day = cal.days.find((d) => d.date === "2026-12-31")!;
    expect(day.scheduled.find((i) => i.label === "Late Fee")).toMatchObject({ amount: 100, status: "overdue" });
    expect(day.remaining).toBe(450);
    expect(cal.totals.remaining).toBe(450);
  });

  test("expectedInRange counts the same fee, and never folds it into rent", () => {
    const e = expectedInRange({ rental, payments: [damonDec31], from: "2026-12-01", through: "2026-12-31" });
    expect(e.byKind.fee).toBe(100);
    const items = expectedItemsInRange({ rental, payments: [damonDec31], from: "2026-12-01", through: "2026-12-31" });
    expect(e.total).toBe(sum(items));
  });

  test("Damon Dec 15 capture: the $200 on the Dec 10 row is already its own late_fee row on Dec 19, counted once", () => {
    const payments = [
      row({ id: "afd47ea0", status: "overdue", amount: "350.00", late_fees: "200.00", balance_due: "550.00", due_date: "2026-12-10" }),
      row({ id: "9c66b2bf", type: "late_fee", reason: "Late Fee", status: "pending", amount: "200.00", balance_due: "200.00", due_date: "2026-12-19", notes: "Late fees for the Dec 10, 2026 rent week (4 days, Dec 11-14)." }),
    ];
    expect(rentRowLateFeesInRange({ rental, payments, from: "2026-12-01", through: "2026-12-31" })).toHaveLength(0);
  });

  test("a void late_fee row for that week still carries it: the fee is not brought back from the rent row", () => {
    const payments = [
      row({ id: "rent-x", status: "overdue", amount: "350.00", late_fees: "200.00", balance_due: "550.00", due_date: "2026-12-10" }),
      row({ id: "fee-void", type: "late_fee", reason: "Late Fee", status: "void", amount: "200.00", balance_due: "0.00", due_date: "2026-12-19" }),
    ];
    expect(rentRowLateFeesInRange({ rental, payments, from: "2026-12-01", through: "2026-12-31" })).toHaveLength(0);
  });

  test("Heather's closed rental adds nothing", () => {
    const closed = ledgerRentalFromRow({ id: "r-heather", status: "closed", start_date: "2026-11-10", end_date: "2026-11-19", weekly_rate: 350, next_payment_due: "2026-11-17" });
    const wk2 = ledgerPaymentFromRow({ id: "wk2", rental_id: "r-heather", type: "rent", reason: "rent", status: "overdue", amount: "350.00", late_fees: "100.00", balance_due: "450.00", due_date: "2026-11-17" });
    expect(rentRowLateFeesInRange({ rental: closed, payments: [wk2], from: "2026-11-01", through: "2026-11-30" })).toHaveLength(0);
  });

  test("paid rows, Collections rows, deal rows and void rows add nothing", () => {
    const range = { rental, from: "2026-12-01", through: "2026-12-31" };
    expect(rentRowLateFeesInRange({ ...range, payments: [row({ id: "p", status: "paid", amount: "350.00", late_fees: "100.00", balance_due: "0", due_date: "2026-12-31", paid_date: "2027-01-02" })] })).toHaveLength(0);
    expect(rentRowLateFeesInRange({ ...range, payments: [row({ id: "c", status: "collections", amount: "350.00", late_fees: "100.00", balance_due: "450.00", due_date: "2026-12-31" })] })).toHaveLength(0);
    expect(rentRowLateFeesInRange({ ...range, payments: [row({ id: "v", status: "void", amount: "350.00", late_fees: "100.00", balance_due: "450.00", due_date: "2026-12-31" })] })).toHaveLength(0);
    expect(rentRowLateFeesInRange({ ...range, payments: [row({ id: "d", status: "overdue", amount: "350.00", late_fees: "150.00", balance_due: "500.00", due_date: "2026-12-09", notes: "[late-fee-deal total=500.00 fees=150.00 date=2026-12-13]" })] })).toHaveLength(0);
  });
});
