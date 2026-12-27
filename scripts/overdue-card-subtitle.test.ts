// Earnings > Payments Overdue card subtitle counts every overdue item in the Overdue total,
// not only failed card charges (Damon's unpaid toll bill + Regina's failed daily charges).
// Run: bun test scripts/overdue-card-subtitle.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";

const TODAY = "2026-12-26";
const damon = { id: "damon", status: "active", start_date: "2026-10-01", weekly_rate: 350, next_payment_due: "2026-12-31", driver_id: "d1" };
const regina = { id: "regina", status: "active", start_date: "2026-11-01", weekly_rate: 350, next_payment_due: "2026-12-27", driver_id: "d2" };

const toll = { id: "toll", rental_id: "damon", driver_id: "d1", type: "toll", reason: "FDOT toll", status: "pending", amount: 403.02, balance_due: 403.02, due_date: "2026-12-23" };
const failed = (id: string, due: string) => ({ id, rental_id: "regina", driver_id: "d2", type: "rent", status: "failed", amount: 50, balance_due: 50, due_date: due, last_attempt_at: due + "T15:00:00Z", failure_reason: "declined" });

function summary(rentals: unknown[], payments: unknown[]) {
  return buildPaymentsCashflowSummary({ today: TODAY, payments: payments as never, rentals: rentals as never });
}

function hint(s: { overdueRenters: number; overdueItems: number }) {
  return s.overdueRenters + " " + (s.overdueRenters === 1 ? "Renter" : "Renters") + " · " + s.overdueItems + " Overdue";
}

describe("Overdue card subtitle", () => {
  test("mixed unpaid overdue toll bill and failed charges: 2 Renters · 3 Overdue", () => {
    const s = summary([damon, regina], [toll, failed("r24", "2026-12-24"), failed("r25", "2026-12-25"), failed("r26", "2026-12-26")]);
    expect(s.overdue).toBe(503.02);
    expect(s.overdueRenters).toBe(2);
    expect(s.overdueItems).toBe(3);
    expect(hint(s)).toBe("2 Renters · 3 Overdue");
  });

  test("two unpaid overdue toll bills on one renter both count", () => {
    const s = summary([damon], [
      { id: "t1", rental_id: "damon", driver_id: "d1", type: "toll", status: "pending", amount: 100, balance_due: 100, due_date: "2026-12-20" },
      { id: "t2", rental_id: "damon", driver_id: "d1", type: "toll", status: "pending", amount: 50, balance_due: 50, due_date: "2026-12-22" },
    ]);
    expect(s.overdue).toBe(150);
    expect(hint(s)).toBe("1 Renter · 2 Overdue");
  });

  test("an unpaid overdue toll plus a failed rent charge on the same renter count as two", () => {
    const s = summary([damon], [
      { id: "t1", rental_id: "damon", driver_id: "d1", type: "toll", status: "pending", amount: 100, balance_due: 100, due_date: "2026-12-20" },
      { id: "f1", rental_id: "damon", driver_id: "d1", type: "rent", status: "failed", amount: 350, balance_due: 350, due_date: "2026-12-24" },
    ]);
    expect(s.overdue).toBe(450);
    expect(s.overdueItems).toBe(2);
  });

  test("a late fee stored inside its rent row is not a second overdue item", () => {
    const s = summary([damon], [
      { id: "f1", rental_id: "damon", driver_id: "d1", type: "rent", status: "failed", amount: 350, balance_due: 375, late_fees: 25, due_date: "2026-12-17" },
    ]);
    expect(s.overdue).toBe(375);
    expect(hint(s)).toBe("1 Renter · 1 Overdue");
  });

  test("singular renter and item", () => {
    const s = summary([regina], [failed("r24", "2026-12-24")]);
    expect(s.overdue).toBe(50);
    expect(hint(s)).toBe("1 Renter · 1 Overdue");
  });

  test("zero state", () => {
    const s = summary([], []);
    expect(s.overdue).toBe(0);
    expect(hint(s)).toBe("0 Renters · 0 Overdue");
  });

  test("a charge due today is not overdue until the ET day ends", () => {
    const s = summary([regina], [failed("r26", "2026-12-26")]);
    expect(s.overdue).toBe(0);
    expect(s.overdueItems).toBe(0);
  });

  test("the card renders the overdue item count and no longer says Failed Charges", () => {
    const card = readFileSync(new URL("../src/components/admin/PaymentsCashflowCard.tsx", import.meta.url), "utf8");
    expect(card).toContain("${summary.overdueItems} Overdue");
    expect(card).not.toContain("Failed ${");
    expect(card).not.toContain("summary.failedCharges");
  });
});
