import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { buildVehicleLifetimePl, vehicleLifetimeRevenue } from "../src/lib/vehicle-lifetime-pl";

const pays = [
  { vehicle_id: "v1", rental_id: "r1", status: "paid", paid_date: "2026-11-02", net_collected: 350, amount: 350, refunded_amount: 0 },
  { vehicle_id: null, rental_id: "r1", status: "paid", paid_date: "2026-11-09", net_collected: null, amount: 350, refunded_amount: 0 },
  { vehicle_id: "v1", rental_id: "r1", status: "refunded", paid_date: "2026-11-16", net_collected: 50, amount: 150, refunded_amount: 100 },
  { vehicle_id: "v1", rental_id: "r1", status: "pending", paid_date: null, net_collected: null, amount: 350, refunded_amount: 0 },
  { vehicle_id: "v2", rental_id: "r9", status: "paid", paid_date: "2026-11-02", net_collected: 999, amount: 999, refunded_amount: 0 },
  { vehicle_id: "v2", rental_id: "r1", status: "paid", paid_date: "2026-11-03", net_collected: 10, amount: 10, refunded_amount: 0 },
];

describe("vehicle lifetime P&L", () => {
  it("counts paid and refunded rows net of refunds, by vehicle or by its rentals", () => {
    expect(vehicleLifetimeRevenue("v1", ["r1"], pays)).toBe(750);
  });
  it("takes linked service out of Maintenance once and recomputes Net", () => {
    const pl = buildVehicleLifetimePl({
      vehicleId: "v1", rentalIds: ["r1"], payments: pays,
      plRow: { vehicle_id: "v1", revenue: 9999, expenses: 120, maintenance: 200, net: 0, days_on_rent: 21 },
      linked: [{ id: "m1", vehicle_id: "v1", company_share: 80, total_cost: 100, performed_on: "2026-11-05", completed_at: null, created_at: "2026-11-05" }],
    });
    expect(pl).toEqual({ revenue: 750, expenses: 120, maintenance: 120, net: 510, days_on_rent: 21 });
  });
  it("keeps vehicle_pl Maintenance when the linked read failed", () => {
    const pl = buildVehicleLifetimePl({ vehicleId: "v1", rentalIds: ["r1"], payments: pays, plRow: { expenses: 0, maintenance: 200, days_on_rent: 0 }, linked: null });
    expect(pl?.maintenance).toBe(200);
    expect(pl?.net).toBe(550);
  });
  it("hides the card when there is nothing to show", () => {
    expect(buildVehicleLifetimePl({ vehicleId: "v3", rentalIds: [], payments: pays, plRow: null, linked: [] })).toBeNull();
  });
  it("server reads revenue through the shared rule and stays Manager only", () => {
    const src = readFileSync("src/lib/vehicles.functions.ts", "utf8");
    const block = src.slice(src.indexOf("let financials"), src.indexOf("// No stripping happens here"));
    expect(block).toContain("if (isManager)");
    expect(block).toContain("buildVehicleLifetimePl(");
    expect(block).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});
