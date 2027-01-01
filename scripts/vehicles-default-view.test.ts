// Default Vehicles view: Unlisted and Retired stay off the working list, keep
// interactive status pills when filtered back in, and Needs Setup stays visible.
// Run: bun test scripts/vehicles-default-view.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  availabilityLabel,
  isHiddenFromDefaultVehiclesView,
  isUnlistedVehicle,
  readinessBand,
  vehiclesListShowsInactive,
  vehiclesPageTitle,
} from "../src/lib/vehicles-list";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const READY = { year: 2013, make: "Ford", model: "Fusion", vin: "1HGCM82633A004352", weekly_rate: 350 };

describe("Unlisted and Retired status pills", () => {
  const panel = read("src/components/admin/VehiclesPanel.tsx");

  test("keep the dropdown caret and stay interactive", () => {
    expect(panel).not.toContain("menu && !retired");
    expect(panel).toContain('<StatusPillMenu v={v} menu={menu} status={menu.status} name="Availability">{pill}</StatusPillMenu>');
    expect(panel).toContain('return menu ? <ListingPillMenu v={v} menu={menu} name="Readiness">');
    expect(panel).toContain('<ChevronDown className="h-3 w-3 text-muted-foreground"');
    expect(panel).toContain('aria-label={`Change ${name}`}');
    expect(panel).toContain(">Relist</DropdownMenuItem>");
    expect(panel).toContain(">Return To Fleet</DropdownMenuItem>");
    expect(panel).toContain('label="Unlisted"');
    expect(panel).toContain('label="Retired"');
  });
});

describe("default Vehicles view membership", () => {
  test("hides Retired and Unlisted, and keeps Needs Setup visible", () => {
    expect(isHiddenFromDefaultVehiclesView({ status: "retired" })).toBe(true);
    expect(isHiddenFromDefaultVehiclesView({ status: "archived" })).toBe(true);
    expect(isHiddenFromDefaultVehiclesView({ status: "available" })).toBe(false);
    expect(isHiddenFromDefaultVehiclesView({ status: "maintenance" })).toBe(false);
    expect(isHiddenFromDefaultVehiclesView({ status: "onboarding" })).toBe(false);
    expect(isUnlistedVehicle({ status: "onboarding", vin: null, weekly_rate: null })).toBe(false);
    expect(readinessBand({ status: "onboarding", year: 2019, make: "Honda", model: "Civic", vin: null, weekly_rate: null }, false)).toBe("not_ready");
    expect(availabilityLabel({ on_rent: false, status: "onboarding" })).toBe("Needs Setup");
    expect(readinessBand({ ...READY, status: "retired", archived_at: "2026-01-01T00:00:00Z" }, true)).toBe("retired");
    expect(readinessBand({ ...READY, status: "onboarding" }, true)).toBe("not_ready");
    expect(availabilityLabel({ on_rent: false, status: "retired", archived_at: "2026-01-01T00:00:00Z" })).toBe("Retired");
  });

  test("explicit Retired or Unlisted filters still show those cars", () => {
    expect(vehiclesListShowsInactive("all", "all")).toBe(false);
    expect(vehiclesListShowsInactive("all", "unlisted")).toBe(true);
    expect(vehiclesListShowsInactive("all", "retired")).toBe(true);
    expect(vehiclesListShowsInactive("archived", "all")).toBe(true);
    expect(vehiclesListShowsInactive("retired", "all")).toBe(true);
    expect(vehiclesListShowsInactive("available", "all")).toBe(false);
    expect(vehiclesListShowsInactive("onboarding", "all")).toBe(false);
  });

  test("list, cards, and calendar share the filtered rows, and counts stay scoped", () => {
    const list = read("src/lib/vehicles-list.functions.ts");
    const panel = read("src/components/admin/VehiclesPanel.tsx");
    expect(list).toContain('.neq("status", "archived").neq("status", "retired")');
    expect(list).toContain('visibility === "only-inactive"');
    expect(list).toContain('if (data.status === "all") grade(inactiveRows)');
    expect(panel).toContain("VehiclesCalendar vehicles={rows as never}");
    expect(panel).toContain("Showing {firstShown}–{lastShown} of {total}");
    expect(panel).toContain("Excludes Unlisted & Retired");
    expect(panel).toContain('data-band={band}');
    expect(panel).toContain('onClick={() => setList({ ready: active ? "all" : band })}');
  });
});

describe("Vehicles page title overall total", () => {
  test("shows every vehicle in the database, including archived, retired, and unlisted", () => {
    expect(vehiclesPageTitle(12)).toBe("Vehicles (12)");
    expect(vehiclesPageTitle(0)).toBe("Vehicles (0)");
    expect(vehiclesPageTitle(null)).toBe("Vehicles");
    const admin = read("src/routes/admin.tsx");
    const list = read("src/lib/vehicles-list.functions.ts");
    const panel = read("src/components/admin/VehiclesPanel.tsx");
    expect(admin).toContain('tab === "vehicles" ? vehiclesPageTitle(vehiclesFleetTotal) : workspace.label');
    expect(admin).toContain("onFleetTotal={onVehiclesFleetTotal}");
    expect(panel).toContain("onFleetTotal?.(Math.max(0, (result.fleetStats.total ?? 0) - (result.fleetStats.archived ?? 0) - (result.fleetStats.retired ?? 0)))");
    expect(list).toContain('from("vehicles").select("id,status,body_type", { count: "exact" })');
    expect(list).toContain("fleetTotal: facets.count ?? null");
    expect(list).not.toMatch(/from\("vehicles"\)\.select\("id,status,body_type", \{ count: "exact" \}\)[\s\S]{0,80}\.neq\("status"/);
  });
});
