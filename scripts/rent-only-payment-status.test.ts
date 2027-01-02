// Renter status (Current, Due Today, Overdue) is based on rent only (Dolmar, Dec 30 2026).
// Run: bun test scripts/rent-only-payment-status.test.ts
import { describe, expect, test } from "bun:test";
import { derivePaymentStatus, isSeparateBill, type PayRow } from "../src/lib/driver-payment-status";

const rental = { id: "r-james", status: "closed", deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null };
const P = (o: Partial<PayRow>): PayRow => ({ id: "p", rental_id: "r-james", type: "rent", amount: 350, balance_due: 0, net_collected: 350, refunded_amount: 0, status: "paid", due_date: "2026-11-19", paid_date: "2026-11-19", ...o });
const today = new Date("2027-01-02T16:00:00Z");
const jamesToll = P({ id: "toll", type: "toll", status: "pending", amount: 66.47, balance_due: 66.47, net_collected: 0, due_date: "2026-12-30", paid_date: null });

describe("rent-only renter status", () => {
  test("James: paid rent plus an unpaid $66.47 toll is Current, not Overdue", () => {
    expect(derivePaymentStatus([rental], [P({}), jamesToll], today)).toBe("current");
  });
  test("an unpaid ticket, citation or violation does not make the renter overdue", () => {
    expect(derivePaymentStatus([rental], [P({}), P({ id: "t", type: "fee", reason: "school_zone_ticket", status: "overdue", amount: 125, balance_due: 125, due_date: "2026-12-20", paid_date: null })], today)).toBe("current");
    expect(isSeparateBill({ type: "fee", notes: "Parking violation" })).toBe(true);
    expect(isSeparateBill({ type: "toll" })).toBe(true);
    expect(isSeparateBill({ type: "rent", reason: "rent" })).toBe(false);
    expect(isSeparateBill({ type: "late_fee", reason: "Late Fee" })).toBe(false);
  });
  test("unpaid rent still makes the renter Overdue, and rent due today is not Overdue", () => {
    const active = { ...rental, status: "active" };
    expect(derivePaymentStatus([active], [P({ id: "r", status: "overdue", balance_due: 350, net_collected: 0, due_date: "2026-12-31", paid_date: null }), jamesToll], today)).toBe("overdue");
    expect(derivePaymentStatus([active], [P({}), P({ id: "r", status: "pending", balance_due: 350, net_collected: 0, due_date: "2027-01-02", paid_date: null })], today)).toBe("due");
  });
  test("a failed toll attempt does not mark the renter Failed", () => {
    expect(derivePaymentStatus([rental], [P({}), P({ id: "tf", type: "toll", status: "failed", amount: 20, balance_due: 20, net_collected: 0, due_date: "2026-12-28", paid_date: null })], today)).toBe("current");
  });
});
