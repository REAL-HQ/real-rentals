/**
 * Vehicle card stats (plan step 6, Dolmar t985u, Dec 4 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildVehicleCardStats, vehicleCardLines } from "../src/lib/vehicle-card-stats";

const TODAY = "2026-12-04";
const rentals = [
  { id: "r1", vehicle_id: "a", status: "active", start_date: "2026-11-20", end_date: null, next_payment_due: "2026-12-10" },
  { id: "r0", vehicle_id: "a", status: "closed", start_date: "2026-10-01", end_date: "2026-11-09", next_payment_due: null },
  { id: "r2", vehicle_id: "b", status: "cancelled", start_date: "2026-11-25", end_date: null, next_payment_due: null },
];
const payments = [
  { vehicle_id: "a", rental_id: "r1", status: "paid", paid_date: "2026-11-20", net_collected: 450, amount: 450, refunded_amount: 0 },
  { vehicle_id: null, rental_id: "r0", status: "paid", paid_date: "2026-10-01", net_collected: 400, amount: 400, refunded_amount: 0 },
  { vehicle_id: "a", rental_id: "r0", status: "paid", paid_date: "2025-12-20", net_collected: 999, amount: 999, refunded_amount: 0 },
  { vehicle_id: "a", rental_id: "r1", status: "failed", paid_date: null, net_collected: null, amount: 450, refunded_amount: 0 },
];

describe("buildVehicleCardStats", () => {
  const [a, b] = buildVehicleCardStats({ today: TODAY, vehicleIds: ["a", "b"], payments, rentals, showMoney: true });
  test("earned this year from recorded payments, by vehicle or through its rental", () => {
    expect(a!.earnedYearCents).toBe(85000);
    expect(b!.earnedYearCents).toBe(0);
  });
  test("utilization counts rented days in the last 30, cancelled never counts", () => {
    // Nov 5 to Nov 9 (closed) and Nov 20 to Dec 4 (active): 5 + 15 days.
    expect(a!.utilizationPct).toBe(Math.round((20 / 30) * 100));
    expect(b!.utilizationPct).toBe(0);
  });
  test("next is on rent with the payment date, or available", () => {
    expect(a!.next).toEqual({ kind: "on_rent", nextPaymentDue: "2026-12-10" });
    expect(b!.next).toEqual({ kind: "available" });
  });
  test("no money for staff below Owner", () => {
    const [x] = buildVehicleCardStats({ today: TODAY, vehicleIds: ["a"], payments, rentals, showMoney: false });
    expect(x!.earnedYearCents).toBeNull();
    expect(vehicleCardLines(x, "2026").map((l) => l.label)).toEqual(["Utilization", "Next Payment"]);
  });
});

describe("card lines", () => {
  test("Title Case labels and Dec 10, 2026 dates", () => {
    const [a] = buildVehicleCardStats({ today: TODAY, vehicleIds: ["a"], payments, rentals, showMoney: true });
    expect(vehicleCardLines(a, "2026")).toEqual([
      { label: "Earned 2026", value: "$850" },
      { label: "Utilization", value: "67%" },
      { label: "Next Payment", value: "Dec 10, 2026" },
    ]);
    expect(vehicleCardLines(null, "2026")).toEqual([]);
  });
  test("server is read only and Owner gates money", () => {
    const fn = readFileSync(new URL("../src/lib/vehicle-card-stats.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain('tierAllows(actor.tier, "owner")');
    expect(fn).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(fn).not.toMatch(/phone/);
    const panel = readFileSync(new URL("../src/components/admin/VehiclesPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('data-testid="vehicle-card-stats"');
  });
});
