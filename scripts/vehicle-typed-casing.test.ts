// Vehicle make/model/trim show exactly as typed, in any case (Dolmar, Dec 30 2026):
// the 2013 Lincoln MKX (RR-033) showed "Lincoln Mkx" on the Vehicles list.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { displayVehicleWord, displayPersonName, displayTitleCase } from "../src/lib/display-normalize";
import { vehiclesListModel, vehiclesListTitle } from "../src/lib/vehicles-list-title";
import { vehicleCellParts } from "../src/lib/vehicle-cell";
import { normalizeAutoValue } from "../src/lib/safe-autofill";

const mkx = { year: 2013, make: "Lincoln", model: "MKX", trim: "Base", fuel_type: "gas" };

describe("typed casing is preserved", () => {
  test("displayVehicleWord returns the text as entered", () => {
    for (const s of ["MKX", "CX-9", "Lincoln", "mkx", "Mkx", "RAV4", "e-Golf", "GT", "XLT"]) {
      expect(displayVehicleWord(s)).toBe(s);
    }
    expect(displayVehicleWord("  MKX ")).toBe("MKX");
  });

  test("Vehicles list title keeps MKX in caps", () => {
    expect(vehiclesListTitle(mkx, { includeYear: false }, displayVehicleWord)).toBe("Lincoln MKX");
    expect(vehiclesListTitle(mkx, { includeYear: true }, displayVehicleWord)).toBe("2013 Lincoln MKX");
    expect(vehiclesListModel(mkx, displayVehicleWord)).toBe("MKX");
    const cell = vehicleCellParts({ year: null, make: mkx.make, model: vehiclesListModel(mkx, displayVehicleWord) || mkx.model });
    expect(cell.title).toBe("Lincoln MKX");
  });

  test("other cases are kept too", () => {
    expect(vehiclesListTitle({ year: 2014, make: "mazda", model: "cx-9" }, { includeYear: true }, displayVehicleWord)).toBe("2014 mazda cx-9");
    expect(vehiclesListTitle({ year: 2014, make: "MAZDA", model: "CX-9" }, { includeYear: false }, displayVehicleWord)).toBe("MAZDA CX-9");
  });

  test("hybrid suffix still added", () => {
    expect(vehiclesListTitle({ year: 2014, make: "Ford", model: "Fusion", trim: "Hybrid SE" }, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
  });

  test("person names and UI labels keep their own casing rules", () => {
    expect(displayPersonName("khalique branch")).toBe("Khalique Branch");
    expect(displayTitleCase("ready to start")).toBe("Ready To Start");
  });

  test("autofill trim keeps the document casing", () => {
    expect(normalizeAutoValue("trim", "XLT", { model: "Explorer" })).toBe("XLT");
    expect(normalizeAutoValue("trim", "MKX", { model: "MKX" })).toBe("MKX");
  });
});

describe("saving a vehicle keeps the typed casing", () => {
  test("create, spreadsheet import and document apply no longer re-case make/model/trim", () => {
    const create = readFileSync("src/lib/vehicles.functions.ts", "utf8");
    expect(create).not.toMatch(/make: normalizeDisplayText\(data\.make\)/);
    expect(create).not.toMatch(/model: normalizeDisplayText\(data\.model\)/);
    expect(create).not.toMatch(/trim: data\.trim \? normalizeDisplayText/);
    const imp = readFileSync("src/lib/vehicle-import.functions.ts", "utf8");
    expect(imp).not.toContain("normalizeDisplayText");
    const inbox = readFileSync("src/lib/fleet-inbox.functions.ts", "utf8");
    expect(inbox).not.toMatch(/make: normalizeDisplayText\(String\(entry/);
  });
  test("Vehicles list passes the model through without re-casing", () => {
    const panel = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
    expect(panel).toContain("vehiclesListModel(vehicle, displayVehicleWord)");
  });
});
