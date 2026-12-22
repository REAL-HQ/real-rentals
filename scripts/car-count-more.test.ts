import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { revenueCarCount } from "../src/lib/revenue-card";
import { buildFleetPerformance, isPerformanceVehicle } from "../src/lib/fleet-performance";
import { carCountLabel } from "../src/components/admin/CarCountPill";

const src = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

describe("Car count pills on Home Revenue, Fixed Costs and Performance", () => {
  test("labels read 1 Car or N Cars", () => {
    expect(carCountLabel(1)).toBe("1 Car");
    expect(carCountLabel(0)).toBe("0 Cars");
    expect(carCountLabel(9)).toBe("9 Cars");
  });

  test("Home Revenue counts distinct cars with money kept in the range", () => {
    const rows = [
      { vehicle_id: "a", paid_date: "2026-12-07", amount: 350, refunded_amount: 0 },
      { vehicle_id: "a", paid_date: "2026-12-09", amount: 50, refunded_amount: 0 },
      { vehicle_id: "b", paid_date: "2026-12-13T14:00:00Z", amount: 350, refunded_amount: 0 },
      { vehicle_id: "c", paid_date: "2026-12-10", amount: 100, refunded_amount: 100 },
      { vehicle_id: "d", paid_date: "2026-12-06", amount: 350, refunded_amount: 0 },
      { vehicle_id: null, paid_date: "2026-12-10", amount: 20, refunded_amount: 0 },
    ];
    expect(revenueCarCount(rows, "2026-12-07", "2026-12-13")).toBe(2);
    expect(revenueCarCount([], "2026-12-07", "2026-12-13")).toBe(0);
  });

  test("Home Revenue reads vehicle_id and passes the count to the card", () => {
    const s = src("src/components/admin/OverviewPanel.tsx");
    expect(s).toContain("paid_date, vehicle_id\"");
    expect(s).toContain("cars={revenueCars}");
    expect(s).toContain('help="Cars that brought in revenue this period."');
  });

  test("Commercial Insurance shows carCount, the cars the policy is split across", () => {
    const s = src("src/components/admin/FixedCostsPanel.tsx");
    expect(s).toMatch(/label=\{C\.roamlyTotal\}[^\n]*cars=\{\{ n: t\.carCount/);
    // Title stays on one line: the pill moves under the number in a narrow card.
    expect(s).toContain("@[250px]:hidden");
    expect(s).toContain("hidden @[250px]:inline-flex");
  });

  test("Utilization counts the cars in the Performance table", () => {
    const s = src("src/components/admin/accounting/FleetPerformancePanel.tsx");
    expect(s).toContain('{ label: "Utilization", value: pct(d.fleet.utilizationPct), cars: rows.length, icon: Percent }');
    expect(s).toContain('tone="neutral"');
    expect(s).toContain('help="Cars included in this utilization figure."');
  });

  test("help popovers are one plain sentence with no dollar figures", () => {
    for (const h of ["Cars that brought in revenue this period.", "Cars the commercial policy cost is split across.", "Cars included in this utilization figure."]) {
      expect(h).not.toContain("$");
      expect(h.split(". ").length).toBe(1);
      expect(h).not.toContain("\u2014");
    }
  });
});

describe("Performance leaves archived cars out", () => {
  test("isPerformanceVehicle drops sold and archived cars", () => {
    expect(isPerformanceVehicle({ status: "rented", archived_at: null })).toBe(true);
    expect(isPerformanceVehicle({ status: "maintenance" })).toBe(true);
    expect(isPerformanceVehicle({ status: "pending_reservation", archived_at: null })).toBe(true);
    expect(isPerformanceVehicle({ status: "archived", archived_at: "2026-12-07T12:00:00Z" })).toBe(false);
    expect(isPerformanceVehicle({ status: "rented", archived_at: "2026-12-07T12:00:00Z" })).toBe(false);
    expect(isPerformanceVehicle({ status: "archived", archived_at: null })).toBe(false);
    expect(isPerformanceVehicle({ status: "sold" })).toBe(false);
    expect(isPerformanceVehicle({ status: "retired" })).toBe(false);
    expect(isPerformanceVehicle({ status: "retired", archived_at: "2026-12-07T12:00:00Z" })).toBe(false);
  });

  test("dropping an idle archived car raises fleet utilization", () => {
    const today = "2026-12-04";
    const vehicles = [{ id: "a", status: "rented", archived_at: null }, { id: "z", status: "archived", archived_at: "2026-11-01T00:00:00Z" }];
    const rentals = [{ id: "r1", vehicle_id: "a", status: "active", start_date: "2026-11-05", end_date: null }];
    const all = buildFleetPerformance({ today, period: "last_30", vehicleIds: vehicles.map((v) => v.id), rentals, payments: [] });
    const kept = buildFleetPerformance({ today, period: "last_30", vehicleIds: vehicles.filter(isPerformanceVehicle).map((v) => v.id), rentals, payments: [] });
    expect(kept.rows.length).toBe(1);
    expect(kept.fleet.utilizationPct ?? 0).toBeGreaterThan(all.fleet.utilizationPct ?? 0);
  });

  test("admin Performance, Pricing and the Owner view all use the same filter", () => {
    for (const f of ["src/lib/fleet-performance.functions.ts", "src/lib/pricing-suggestions.functions.ts", "src/lib/partner-portal.functions.ts"]) {
      const s = src(f);
      expect(s).toContain("filter(isPerformanceVehicle)");
      expect(s).toMatch(/select\("id,year,make,model,license_plate,vin,status,archived_at/);
    }
  });
});
