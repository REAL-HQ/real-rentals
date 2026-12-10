// isRentPeriodCovered: the one "already paid?" check before every automatic rent notice.
// Run: bun test scripts/rent-period-covered.test.ts
import { describe, expect, test } from "bun:test";
import { isRentPeriodCovered } from "../src/lib/rent-period-covered";

const row = (over: Record<string, unknown> = {}) => ({ amount: 350, type: "rent", status: "paid", due_date: "2026-12-11", stripe_invoice_id: null, ...over });
const base = { dueDate: "2026-12-11", weeklyRate: 350, stage: "upcoming" as const };

describe("isRentPeriodCovered", () => {
  test("an early one-time payment for the week covers it (Lisette)", () => {
    expect(isRentPeriodCovered({ ...base, rows: [row()] })).toEqual({ covered: true, reason: "paid_rows", paid: 350 });
  });
  test("partial, void, refunded, failed, other-type and prior-week rows do not", () => {
    expect(isRentPeriodCovered({ ...base, rows: [row({ amount: 200 })] }).covered).toBe(false);
    for (const status of ["void", "refunded", "failed", "waived", "pending"]) expect(isRentPeriodCovered({ ...base, rows: [row({ status })] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, rows: [row({ refunded_amount: 100 })] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, rows: [row({ type: "toll" })] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, rows: [row({ due_date: "2026-12-04" })] }).covered).toBe(false);
  });
  test("two partial payments in the window add up", () => {
    expect(isRentPeriodCovered({ ...base, rows: [row({ amount: 150, due_date: "2026-12-09" }), row({ amount: 200, due_date: "2026-12-12" })] }).covered).toBe(true);
  });
  test("a paid Stripe invoice for the week (incl. paid out of band) covers it; never the invoice being decided on", () => {
    const inv = { id: "in_1", status: "paid", amountPaid: 350, createdOn: "2026-12-11" };
    expect(isRentPeriodCovered({ ...base, invoices: [inv] })).toMatchObject({ covered: true, reason: "paid_invoices" });
    expect(isRentPeriodCovered({ ...base, invoices: [inv], excludeInvoiceId: "in_1" }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, invoices: [{ ...inv, status: "open" }] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, invoices: [{ ...inv, amountPaid: 0 }] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, rows: [row({ stripe_invoice_id: "in_1" })], excludeInvoiceId: "in_1" }).covered).toBe(false);
  });
  test("an invoice already recorded as a row is not counted twice", () => {
    const r = isRentPeriodCovered({ ...base, rows: [row({ amount: 200, stripe_invoice_id: "in_1" })], invoices: [{ id: "in_1", status: "paid", amountPaid: 200, createdOn: "2026-12-11" }] });
    expect(r).toMatchObject({ covered: false, paid: 200 });
  });
  test("a $0 balance counts only for owed notices, never for an upcoming week", () => {
    expect(isRentPeriodCovered({ ...base, balanceOwed: 0 }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, stage: "owed", balanceOwed: 0 })).toMatchObject({ covered: true, reason: "zero_balance" });
    expect(isRentPeriodCovered({ ...base, stage: "owed", balanceOwed: 350 }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, stage: "owed", balanceOwed: null }).covered).toBe(false);
  });
  test("no due date or no rate: not covered", () => {
    expect(isRentPeriodCovered({ ...base, dueDate: null, rows: [row()] }).covered).toBe(false);
    expect(isRentPeriodCovered({ ...base, weeklyRate: 0, rows: [row()] }).covered).toBe(false);
  });
});
