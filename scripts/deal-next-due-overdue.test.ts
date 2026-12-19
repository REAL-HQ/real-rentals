// Overview mismatch detector: an overdue rental must not flag Calendar Next Due
// just because the ledger clamps nextDue to today.
// Run: bun test scripts/deal-next-due-overdue.test.ts
import { describe, expect, test } from "bun:test";
import { checkDealConsistency } from "../src/lib/deal-consistency";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";

const rental = ledgerRentalFromRow({
  id: "r-overdue",
  status: "active",
  driver_id: "d1",
  application_id: "d1",
  weekly_rate: 350,
  next_payment_due: "2026-12-09",
  start_date: "2026-11-02",
  autopay_active: false,
} as never);

const payments = [
  ledgerPaymentFromRow({
    id: "p-old",
    rental_id: "r-overdue",
    driver_id: "d1",
    type: "rent",
    status: "overdue",
    amount: 350,
    balance_due: 350,
    late_fees: 0,
    due_date: "2026-12-09",
    paid_date: null,
    net_collected: 0,
  }),
];

describe("Calendar Next Due on an overdue rental", () => {
  test("does not raise a false mismatch when the ledger clamps next due to today", () => {
    const res = checkDealConsistency({ today: "2026-12-19", rentals: [rental], payments });
    expect(res.mismatches.filter((m) => m.field === "Next Due")).toEqual([]);
  });
});
