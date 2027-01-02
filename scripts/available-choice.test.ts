// One "Available" choice in the Vehicles status menu (Dolmar, Jan 2 2027).
// Run: bun test scripts/available-choice.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { planAvailableChoice, availableChoiceStartDay } from "../src/lib/available-choice";
import { decideAvailableFromFlip } from "../src/lib/available-from-flip.server";
import { adminUpcomingPill } from "../src/lib/listing-availability";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const today = "2027-01-02";

describe("Available date choice", () => {
  test("today makes a Maintenance, Unavailable or Needs Setup car Available now and clears the date", () => {
    for (const status of ["maintenance", "unavailable", "onboarding", "for_sale"]) {
      expect(planAvailableChoice({ status, available_from: null }, today, today)).toEqual({
        ok: true, values: { status: "available", available_from: null }, intended: ["status", "available_from"], outcome: "now",
      });
    }
  });

  test("today on an Available car only clears the date", () => {
    expect(planAvailableChoice({ status: "available", available_from: "2027-01-05" }, today, today)).toEqual({
      ok: true, values: { available_from: null }, intended: ["available_from"], outcome: "now",
    });
  });

  test("Reserved and Pending Reservation stay held when today is confirmed", () => {
    for (const status of ["reserved", "pending_reservation"]) {
      const plan = planAvailableChoice({ status, available_from: "2027-01-05" }, today, today);
      expect(plan.ok && plan.values).toEqual({ available_from: null });
    }
  });

  test("a later day keeps the current status and sets available_from", () => {
    for (const status of ["available", "maintenance", "unavailable", "reserved"]) {
      const plan = planAvailableChoice({ status, available_from: null }, "2027-01-05", today);
      expect(plan.ok && plan.values).toEqual({ available_from: "2027-01-05" });
    }
    const pill = adminUpcomingPill({ status: "maintenance", available_from: "2027-01-05" }, new Date("2027-01-02T15:00:00Z"));
    expect(pill?.label).toBe("Available: Tue, Jan 5");
  });

  test("a past day is refused, and clearing removes the date only", () => {
    expect(planAvailableChoice({ status: "available" }, "2027-01-01", today)).toEqual({ ok: false, error: "Choose Today Or A Later Date." });
    expect(planAvailableChoice({ status: "available" }, "not a date", today)).toEqual({ ok: false, error: "Choose A Date." });
    expect(planAvailableChoice({ status: "maintenance", available_from: "2027-01-05" }, null, today)).toEqual({
      ok: true, values: { available_from: null }, intended: ["available_from"], outcome: "clear",
    });
  });

  test("the date box starts on the future date, otherwise today", () => {
    expect(availableChoiceStartDay("2027-01-05", today)).toBe("2027-01-05");
    expect(availableChoiceStartDay("2027-01-02", today)).toBe(today);
    expect(availableChoiceStartDay(null, today)).toBe(today);
  });

  test("the midnight ET auto-flip still turns a dated Maintenance car Available and leaves Reserved held", () => {
    expect(decideAvailableFromFlip({ id: "a", status: "maintenance", available_from: "2027-01-05" }, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ action: "flip", to: "available" });
    expect(decideAvailableFromFlip({ id: "b", status: "reserved", available_from: "2027-01-05" }, { today: "2027-01-05", onRent: false, missing: [] })).toMatchObject({ action: "clear" });
  });
});

describe("Vehicles status menu and profile use one Available", () => {
  test("the separate Available From menu item is gone and Available opens the date box", () => {
    const panel = read("src/components/admin/VehiclesPanel.tsx");
    expect(panel).not.toContain("available-from-menu-item");
    expect(panel).not.toContain(">Available From</DropdownMenuItem>");
    expect(panel).toContain('if (o.value === "available" && onAvailableFrom)');
    expect(panel).toContain("onCloseAutoFocus");
    expect(panel).toContain("setVehicleAvailability");
    expect(panel).toContain("<Availability v={v} menu={availabilityMenu(v)} />");
  });

  test("the date box defaults to today, blocks past days, and offers Clear for a future date", () => {
    const box = read("src/components/admin/AvailableDateEditor.tsx");
    expect(box).toContain("availableChoiceStartDay(current, today)");
    expect(box).toContain("min={today}");
    expect(box).toContain("hasFuture ? (");
    expect(box).toContain(">Available</label>");
    expect(box).not.toContain("\u2014");
  });

  test("the profile editors open the same date box from the Status dropdown, with no separate Available control", () => {
    for (const path of ["src/components/admin/VehicleEditorDrawer.tsx", "src/components/admin/VehicleProfile.tsx"]) {
      const editor = read(path);
      expect(editor).toContain("<StatusChoiceWithAvailable");
      expect(editor).not.toContain("profile-available-button");
      expect(editor).not.toContain('label="Available From"');
    }
    const box = read("src/components/admin/AvailableDateEditor.tsx");
    expect(box).toContain('if (v === "available")');
    expect(box).toContain("startToday");
    expect(box).toContain("key={opens}");
    // The choice only edits the form; the form's Save Changes writes it.
    expect(box).not.toContain("setVehicleAvailability");
  });

  test("the server lets Coordinators use the single Available choice", () => {
    const vf = read("src/lib/vehicles.functions.ts");
    expect(vf).toMatch(/export const setVehicleAvailability[\s\S]{0,600}const actor = await requireStaff\(context\.userId\)/);
  });
});
