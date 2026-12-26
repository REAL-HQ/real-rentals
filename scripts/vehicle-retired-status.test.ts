// Retired is a settable vehicle status with a red badge. Scrap cars such as
// RR-004 keep status retired even when archived_at is set, and they stay out
// of active fleet counts, utilization, and the public catalog.
// Run: bun test scripts/vehicle-retired-status.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { VEHICLE_STATUSES } from "../src/lib/vehicles.functions";
import {
  availabilityLabel,
  idleVehicleLabel,
  readinessBand,
  readinessGaps,
  summarizeVehicleFleetStats,
  vehicleListDisplayStatus,
} from "../src/lib/vehicles-list";
import { formatStatusLabel } from "../src/lib/ui-display-labels";
import { isPerformanceVehicle } from "../src/lib/fleet-performance";
import { isRetiredVehicleStatus, summarizeFleet } from "../src/lib/fleet-summary";
import { partnerVehicleStatus, PARTNER_STATUS_LABELS } from "../src/lib/partner-portal";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("Retired vehicle status", () => {
  test("is a Title Case choice in the edit dropdown", () => {
    expect(VEHICLE_STATUSES.find((status) => status.value === "retired")).toEqual({
      value: "retired",
      label: "Retired",
    });
    expect(formatStatusLabel("retired")).toBe("Retired");
    expect(availabilityLabel({ on_rent: false, status: "retired" })).toBe("Retired");
    expect(idleVehicleLabel("retired")).toBe("Retired");
    expect(isRetiredVehicleStatus("Retired")).toBe(true);
  });

  test("retired wins over archived_at so Availability never reads Unlisted", () => {
    expect(vehicleListDisplayStatus({ status: "retired", archived_at: "2026-01-01T00:00:00Z" })).toBe("retired");
    expect(vehicleListDisplayStatus({ status: "archived", archived_at: "2026-01-01T00:00:00Z" })).toBe("archived");
    expect(availabilityLabel({ on_rent: false, status: "retired", archived_at: "2026-01-01T00:00:00Z" })).toBe("Retired");
    const panel = read("src/components/admin/VehiclesPanel.tsx");
    expect(panel).toContain('status="retired" label="Retired"');
    expect(panel).toContain("vehicleListDisplayStatus");
    expect(panel.indexOf('display === "retired"')).toBeLessThan(panel.indexOf('display === "archived"'));
  });

  test("Readiness shows Retired for a retired car, matching the Fleet Readiness count", () => {
    const ready = { year: 2013, make: "Ford", model: "Fusion", vin: "3FA6P0HRXDR153036", weekly_rate: 325, status: "retired", archived_at: "2026-01-15T00:00:00Z" };
    expect(readinessBand(ready, true)).toBe("retired");
    expect(readinessGaps(ready, true)).toEqual([]);
    expect(read("src/components/admin/VehicleProfile.tsx")).toContain("readinessBand(v,");
  });

  test("uses a red badge", () => {
    const badge = read("src/components/VehicleStatusBadge.tsx");
    expect(badge).toContain('key === "retired" ? "attention"');
    expect(badge).toContain('key === "retired" ? "Retired"');
    expect(read("src/components/ui/badge.tsx")).toContain("attention: { backgroundColor: STATUS_TINT.red }");
  });

  test("stays out of working-fleet counts, utilization, and Performance", () => {
    const page = summarizeVehicleFleetStats(
      [
        { id: "open", status: "available" },
        { id: "scrap", status: "retired" },
      ],
      new Set(),
    );
    expect(page.available).toBe(1);
    expect(page.retired).toBe(1);
    expect(page.other).toBe(0);
    expect(page.utilizationPct).toBe(0);

    const snapshot = summarizeFleet([
      { status: "available" },
      { status: "retired", archived_at: "2026-01-01T00:00:00Z" },
    ]);
    expect(snapshot.total).toBe(1);
    expect(isPerformanceVehicle({ status: "retired", archived_at: "2026-01-01T00:00:00Z" })).toBe(false);
  });

  test("Owner portal labels a retired car Retired", () => {
    expect(partnerVehicleStatus("retired", false)).toBe("retired");
    expect(PARTNER_STATUS_LABELS.retired).toBe("Retired");
    expect(read("src/routes/owner.tsx")).toContain('retired: "bg-[#FEE2E2] text-[#DC2626] border border-[#FCA5A5]"');
  });

  test("public fleet, sitemap, and status filters keep Retired available", () => {
    expect(read("src/routes/fleet.index.tsx")).toContain('.neq("status", "retired")');
    expect(read("src/routes/sitemap[.]xml.ts")).toContain('.neq("status", "retired")');
    expect(read("src/lib/vehicles-list.functions.ts")).toContain('"retired"');
    expect(read("src/components/admin/VehicleProfile.tsx")).toContain("VEHICLE_STATUSES.map");
    expect(read("src/components/admin/VehicleEditorDrawer.tsx")).toContain("VEHICLE_STATUSES.map");
  });

  test("default Vehicles view hides Retired, and the Status filter can still show it", () => {
    const list = read("src/lib/vehicles-list.functions.ts");
    expect(list).toContain('.neq("status", "archived").neq("status", "retired")');
    expect(list).toContain('x.in("status", ["archived", "retired"])');
    expect(list).toContain('(ready === "unlisted" || ready === "retired") && data.status === "all" ? "include" : "hide"');
    expect(read("src/components/admin/VehiclesPanel.tsx")).toContain('name="Availability"');
    expect(read("src/lib/vehicles.functions.ts")).toContain('fromStatus !== "archived" && fromStatus !== "retired"');
  });
});
