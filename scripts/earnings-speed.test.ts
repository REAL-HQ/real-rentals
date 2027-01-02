// Earnings speed (Dolmar t1527u, Jan 1 2027): tabs that never show the P&L skip its reads, and the
// expected-rows loader starts its independent reads together. Synthetic data only, no database or Stripe.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { accountingViewReadsPnl } from "../src/lib/accounting-nav";
import { loadExpectedRows } from "../src/lib/expected-charges.server";

describe("accountingViewReadsPnl", () => {
  test("Overview and Expenses read the P&L", () => {
    expect(accountingViewReadsPnl("overview", false)).toBe(true);
    expect(accountingViewReadsPnl("expenses", false)).toBe(true);
  });
  test("Payments reads it only for the Collected history", () => {
    expect(accountingViewReadsPnl("payments", true)).toBe(false);
    expect(accountingViewReadsPnl("payments", false)).toBe(true);
  });
  test("Performance, Pricing and ROI never read it", () => {
    for (const view of ["performance", "pricing", "vehicle_roi", "tax"] as const) expect(accountingViewReadsPnl(view, false)).toBe(false);
  });
});

function fakeAdmin(rows: Record<string, Record<string, unknown>[]>, delayMs = 20) {
  const started: string[] = [];
  let inflight = 0;
  let maxInflight = 0;
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "not", "limit", "gte", "lt", "lte"]) q[m] = () => q;
    q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
      started.push(table);
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      return new Promise((r) => setTimeout(r, delayMs)).then(() => { inflight--; return { data: rows[table] ?? [], error: null }; }).then(res, rej);
    };
    return q;
  };
  return { admin: { from }, started, max: () => maxInflight };
}

describe("loadExpectedRows", () => {
  test("reads scheduled charges and tolls alongside the reserved rentals and returns the same rows", async () => {
    const fake = fakeAdmin({
      rentals: [{ id: "r1", status: "reserved", application_id: "a1", reservation_deposit_payment_id: "p9" }],
      payments: [{ id: "p1", rental_id: "r1", amount: 350, status: "pending" }],
      scheduled_charges: [{ id: "s1", rental_id: "r1", amount: 50, charge_on: "2027-01-05", status: "scheduled" }],
      toll_charges: [{ id: "t1", payment_id: "p1", amount: 5, admin_fee: 2.5, created_at: "2027-01-01T15:00:00Z" }],
      agreements: [],
    });
    const out = await loadExpectedRows(fake.admin);
    expect(out.reservedRows.map((r) => r.id)).toEqual(["r1"]);
    expect(out.reservedPayments.map((p) => p.id)).toEqual(["p1"]);
    expect(out.scheduledCharges).toHaveLength(1);
    expect(out.tollCharges.map((t) => t.id)).toEqual(["t1"]);
    // rentals, scheduled_charges and toll_charges are in flight at the same time.
    expect(fake.max()).toBeGreaterThanOrEqual(3);
  });
});

describe("Payments Month calendar", () => {
  const src = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
  test("reads the week Projected Net separately so the cells do not wait for it", () => {
    expect(src).toContain("getWeekProjectedNet");
    expect(src).toContain("projectedNet: false");
  });
});
