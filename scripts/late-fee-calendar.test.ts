// Late fees stored on weekly rent rows (payments.late_fees) are expected on the calendar and in
// expectedInRange (Damon Sykes: Dec 31 $350 rent + late fee showed only $350 on the calendar).
// Run: bun test scripts/late-fee-calendar.test.ts
import { describe, expect, test } from "bun:test";
import { expectedInRange, type LedgerPayment, type LedgerRental } from "../src/lib/rental-ledger";
import { expectedItemsInRange } from "../src/lib/week-calendar";

const rental: LedgerRental = { id: "r1", status: "active", startDate: "2026-12-03", weeklyRate: 350, nextPaymentDue: "2026-12-31" };
const rentRow = (over: Partial<LedgerPayment> = {}): LedgerPayment => ({
  id: "p-dec31", rentalId: "r1", type: "rent", reason: "rent", status: "overdue", amount: 350, lateFees: 100, balanceDue: 450, dueDate: "2026-12-31", ...over,
} as LedgerPayment);
const range = { rental, from: "2026-12-28", through: "2027-01-03" };
const sum = (xs: { amount: number }[]) => Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100) / 100;

describe("rent-row late fees on the calendar", () => {
  test("Damon: the Dec 31 week shows $350 rent + $100 late fee", () => {
    const items = expectedItemsInRange({ ...range, payments: [rentRow()] });
    const dec31 = items.filter((i) => i.date === "2026-12-31");
    expect(sum(dec31)).toBe(450);
    expect(dec31.find((i) => i.kind === "fee")).toMatchObject({ label: "Late Fee", amount: 100, paymentId: "p-dec31" });
    const exp = expectedInRange({ ...range, payments: [rentRow()] });
    expect(exp.total).toBe(sum(items));
    expect(exp.byKind.fee).toBe(100);
  });

  test("a paid rent row's fee is not expected again (already in collected)", () => {
    const items = expectedItemsInRange({ ...range, payments: [rentRow({ status: "paid", balanceDue: 0, paidDate: "2027-01-02" })] });
    expect(items.filter((i) => i.kind === "fee")).toHaveLength(0);
  });

  test("a rent-row fee that also has its own late_fee row is counted once", () => {
    const payments = [rentRow(), { id: "fee2", rentalId: "r1", type: "late_fee", reason: "Late Fee", status: "overdue", amount: 100, lateFees: 0, balanceDue: 100, dueDate: "2027-01-02" } as LedgerPayment];
    const items = expectedItemsInRange({ ...range, payments });
    expect(items.filter((i) => i.kind === "fee")).toHaveLength(1);
    expect(expectedInRange({ ...range, payments }).total).toBe(sum(items));
  });

  test("a fee split onto its own late_fee row is counted once", () => {
    const payments = [
      rentRow({ status: "paid", lateFees: 0, balanceDue: 0, paidDate: "2027-01-02" }),
      { id: "fee1", rentalId: "r1", type: "late_fee", reason: "Late Fee", status: "overdue", amount: 100, lateFees: 0, balanceDue: 100, dueDate: "2026-12-31" } as LedgerPayment,
    ];
    const items = expectedItemsInRange({ ...range, payments });
    expect(items.filter((i) => i.kind === "fee")).toHaveLength(1);
    expect(sum(items.filter((i) => i.date === "2026-12-31"))).toBe(450);
    expect(expectedInRange({ ...range, payments }).total).toBe(sum(items));
  });

  test("void rent rows and rows with no late fee add nothing", () => {
    expect(expectedItemsInRange({ ...range, payments: [rentRow({ status: "void" })] }).filter((i) => i.kind === "fee")).toHaveLength(0);
    expect(expectedItemsInRange({ ...range, payments: [rentRow({ lateFees: 0 })] }).filter((i) => i.kind === "fee")).toHaveLength(0);
  });
});
