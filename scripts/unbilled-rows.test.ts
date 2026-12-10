import { describe, expect, test } from "bun:test";
import { buildLedgerSnapshot, ledgerPaymentFromRow, ledgerRentalFromRow, unbilledOwed } from "../src/lib/rental-ledger";
import { unbilledRows } from "../src/lib/unbilled-rows";

// Regina, Dec 10 2026: a $50 daily-plan day (Dec 9) with no payments row. Overdue Now counts it,
// so Payments lists it as a read-only row and the rows sum to the card (t1050u).
const rental = ledgerRentalFromRow({ id: "r1", status: "active", start_date: "2026-10-17", weekly_rate: 350, next_payment_due: "2026-12-07", autopay_active: true, balance_due_cents: 0 });
const plans = new Map([["r1", { dailyRate: 50, startsOn: "2026-11-30", endsOn: null, note: "" } as any]]);
const paid = (id: string, due: string, amount: number) => ledgerPaymentFromRow({ id, rental_id: "r1", type: "rent", reason: "rent", status: "paid", amount, balance_due: 0, due_date: due, paid_date: due });

const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => { const d = from + i; const ymd = d <= 30 ? `2026-11-${d}` : `2026-12-${String(d - 30).padStart(2, "0")}`; return paid(`d${d}`, ymd, 50); });

describe("unbilledRows", () => {
  const snap = buildLedgerSnapshot({ today: "2026-12-10", rentals: [rental], payments: days(30, 38), dailyPlans: plans });
  const info = new Map([["r1", { driverId: "app1", vehicleId: "veh1" }]]);

  test("rows sum to what unbilledOwed counts, overdue or all", () => {
    for (const overdueOnly of [true, false]) {
      const rows = unbilledRows(snap.rentals, info, { overdueOnly });
      const total = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
      expect(total).toBe(unbilledOwed(snap.rentals, { overdueOnly }).total);
    }
  });

  test("the Dec 9 day shows as an overdue Rent row with its renter and car", () => {
    const rows = unbilledRows(snap.rentals, info, { overdueOnly: true });
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ rentalId: "r1", driverId: "app1", vehicleId: "veh1", kind: "rent", amount: 50, overdue: true });
    expect(rows[0]!.dueDate).toBe("2026-12-09");
  });

  test("a billed day has no unbilled row", () => {
    const billed = buildLedgerSnapshot({ today: "2026-12-10", rentals: [rental], payments: days(30, 39), dailyPlans: plans });
    expect(unbilledRows(billed.rentals, info, { overdueOnly: true })).toEqual([]);
  });

  test("the kinds filter matches unbilledOwed", () => {
    expect(unbilledRows(snap.rentals, info, { kinds: ["toll"] })).toEqual([]);
  });
});
