// Vehicles list Availability caret: every editor status, current checked,
// editor save path and rules. Run: bun test scripts/vehicle-status-menu.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { VEHICLE_STATUSES } from "../src/lib/vehicles.functions";
import {
  VEHICLE_STATUS_MENU_OPTIONS,
  vehicleStatusMenuChoice,
  vehicleStatusMenuCurrent,
  vehicleStatusMenuRestore,
} from "../src/lib/vehicle-status-menu";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("Vehicles list status dropdown", () => {
  test("offers every status the editor Status select offers, same order and labels", () => {
    expect(VEHICLE_STATUS_MENU_OPTIONS.map((o) => [o.value, o.label])).toEqual(
      VEHICLE_STATUSES.map((s) => [s.value, s.label]),
    );
    expect(VEHICLE_STATUS_MENU_OPTIONS.map((o) => o.label)).toEqual([
      "Needs Setup",
      "Available",
      "Rented",
      "Maintenance",
      "Unavailable",
      "Reserved",
      "Pending Reservation",
      "Archived",
      "Sold",
      "For Sale",
      "Retired",
    ]);
    const editor = read("src/components/admin/VehicleEditorDrawer.tsx");
    expect(editor).toContain("options={VEHICLE_STATUSES.map((s) => ({ value: s.value, label: s.label }))}");
  });

  test("labels are Title Case with no em dash", () => {
    for (const o of VEHICLE_STATUS_MENU_OPTIONS) {
      expect(o.label).not.toContain("\u2014");
      for (const word of o.label.split(" ")) expect(word[0]).toBe(word[0].toUpperCase());
    }
  });

  test("checks the status the pill shows", () => {
    expect(vehicleStatusMenuCurrent({ status: "maintenance", on_rent: false })).toBe("maintenance");
    expect(vehicleStatusMenuCurrent({ status: "available", on_rent: false })).toBe("available");
    expect(vehicleStatusMenuCurrent({ status: "rented", on_rent: true })).toBe("rented");
    expect(vehicleStatusMenuCurrent({ status: "available", on_rent: true })).toBe("rented");
    expect(vehicleStatusMenuCurrent({ status: "archived", on_rent: false })).toBe("archived");
    expect(vehicleStatusMenuCurrent({ status: "maintenance", archived_at: "2026-12-01T00:00:00Z", on_rent: false })).toBe("archived");
    expect(vehicleStatusMenuCurrent({ status: "retired", archived_at: "2026-12-01T00:00:00Z", on_rent: false })).toBe("retired");
  });

  test("picking the current status does nothing, Archived opens the Unlist dialog, others save", () => {
    expect(vehicleStatusMenuChoice("maintenance", "maintenance")).toEqual({ kind: "none" });
    expect(vehicleStatusMenuChoice("archived", "archived")).toEqual({ kind: "none" });
    expect(vehicleStatusMenuChoice("maintenance", "archived")).toEqual({ kind: "archive" });
    expect(vehicleStatusMenuChoice("available", "maintenance")).toEqual({ kind: "save", status: "maintenance" });
    expect(vehicleStatusMenuChoice("maintenance", "rented")).toEqual({ kind: "save", status: "rented" });
  });

  test("Unlisted and Retired cars keep Relist and Return To Fleet", () => {
    expect(vehicleStatusMenuRestore({ status: "archived", on_rent: false })).toBe("Relist");
    expect(vehicleStatusMenuRestore({ status: "retired", on_rent: false })).toBe("Return To Fleet");
    expect(vehicleStatusMenuRestore({ status: "maintenance", on_rent: false })).toBeNull();
  });

  test("the list saves through the editor's section save and refreshes the list", () => {
    const panel = read("src/components/admin/VehiclesPanel.tsx");
    expect(panel).toContain("useServerFn(updateVehicleSection)");
    expect(panel).toContain('section: "identity", values: { status: next }, intended: ["status"]');
    expect(panel).toContain("toast.error(result.error ?? \"Could not change this vehicle's status.\")");
    const change = panel.slice(panel.indexOf("async function changeStatus"), panel.indexOf("const listingMenu"));
    expect(change).toContain("load();");
    // The Listed (Readiness) caret keeps its Unlist / Relist / Return To Fleet menu.
    expect(panel).toContain('return menu ? <ListingPillMenu v={v} menu={menu} name="Readiness">');
    expect(panel).toContain(">Unlisted</DropdownMenuItem>");
  });

  test("the editor save still refuses archive, restore, and leaving the fleet on an active rental", () => {
    const fn = read("src/lib/vehicles.functions.ts");
    expect(fn).toContain("Use Archive Vehicle to archive.");
    expect(fn).toContain("Use Restore Vehicle to bring this vehicle back.");
    expect(fn).toContain("This vehicle is on an active rental. End the rental first.");
  });
});
