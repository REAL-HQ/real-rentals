// Vehicles list titles (Dolmar, Dec 28 2026): the desktop list has a Year
// column, so its Vehicle title drops the year, and hybrid cars get "Hybrid"
// added to the title. Cards and the mobile list keep the year and add "Hybrid".
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isHybridVehicle, vehiclesListModel, vehiclesListTitle } from "../src/lib/vehicles-list-title";
import { vehicleCellParts } from "../src/lib/vehicle-cell";
import { sortRows } from "../src/lib/admin-table-sort";
import { displayVehicleWord } from "../src/lib/display-normalize";

const panel = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
const listFns = readFileSync("src/lib/vehicles-list.functions.ts", "utf8");
const sharedCell = readFileSync("src/components/admin/VehicleCell.tsx", "utf8");

// Sample rows shaped like the fleet (invented plates).
const fusion = { year: 2015, make: "Ford", model: "Fusion", trim: null, fuel_type: "gas" };
const newHybrid = { year: 2014, make: "Ford", model: "Fusion", trim: "Hybrid SE", fuel_type: "hybrid" };
const titaniumHybrid = { year: 2015, make: "Ford", model: "Fusion", trim: "Titanium Hybrid", fuel_type: "hybrid" };
const trimOnlyHybrid = { year: 2015, make: "Ford", model: "Fusion", trim: "Hybrid", fuel_type: "gas" };
const modelHybrid = { year: 2018, make: "Ford", model: "Fusion Hybrid", trim: null, fuel_type: null };
const fuelOnlyHybrid = { year: 2014, make: "Ford", model: "Fusion", trim: "SE", fuel_type: "Hybrid" };
const explorer = { year: 2016, make: "Ford", model: "Explorer", trim: "Police Interceptor Utility", fuel_type: "gas" };

describe("hybrid detection", () => {
  test("fuel type, trim or model saying hybrid marks the car", () => {
    for (const v of [newHybrid, titaniumHybrid, trimOnlyHybrid, modelHybrid, fuelOnlyHybrid]) expect(isHybridVehicle(v)).toBe(true);
  });
  test("gas cars are not hybrids", () => {
    expect(isHybridVehicle(fusion)).toBe(false);
    expect(isHybridVehicle(explorer)).toBe(false);
    expect(isHybridVehicle({ model: "Fusion", trim: "Hybridlike" })).toBe(false);
  });
});

describe("desktop Vehicles list title", () => {
  test("drops the year because the Year column shows it", () => {
    expect(vehiclesListTitle(fusion, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion");
    expect(vehiclesListTitle(explorer, { includeYear: false }, displayVehicleWord)).toBe("Ford Explorer");
  });
  test("hybrid cars read make model Hybrid", () => {
    expect(vehiclesListTitle(newHybrid, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
    expect(vehiclesListTitle(titaniumHybrid, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
    expect(vehiclesListTitle(trimOnlyHybrid, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
    expect(vehiclesListTitle(fuelOnlyHybrid, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
  });
  test("Hybrid is not doubled when the model already says Hybrid", () => {
    expect(vehiclesListModel(modelHybrid, displayVehicleWord)).toBe("Fusion Hybrid");
    expect(vehiclesListTitle(modelHybrid, { includeYear: false }, displayVehicleWord)).toBe("Ford Fusion Hybrid");
  });
});

describe("views without a Year column keep the year", () => {
  test("Cards title keeps the year and adds Hybrid", () => {
    expect(vehiclesListTitle(fusion, { includeYear: true }, displayVehicleWord)).toBe("2015 Ford Fusion");
    expect(vehiclesListTitle(newHybrid, { includeYear: true }, displayVehicleWord)).toBe("2014 Ford Fusion Hybrid");
  });
});

describe("shared Vehicle & Renter cell elsewhere is unchanged", () => {
  test("shared cell still shows year make model", () => {
    expect(vehicleCellParts({ year: 2014, make: "Ford", model: "Fusion" }).title).toBe("2014 Ford Fusion");
    expect(sharedCell).not.toContain("vehicles-list-title");
    expect(sharedCell).not.toContain("omitYear");
  });
});

describe("Vehicles panel wiring", () => {
  const table = panel.slice(panel.indexOf("data-vehicles-table-scroller"), panel.indexOf("</table>", panel.indexOf("data-vehicles-table-scroller")));
  test("the Year column is still between Vehicle and Color", () => {
    expect(table).toContain('label="Year"');
    expect(table).toContain("data-vehicle-year");
    expect(table.indexOf('label="Vehicle"')).toBeLessThan(table.indexOf('label="Year"'));
    expect(table.indexOf('label="Year"')).toBeLessThan(table.indexOf('label="Color"'));
  });
  test("only the desktop table cell omits the year; the mobile list card keeps it", () => {
    expect(table).toMatch(/<VehicleListCell\s+vehicle=\{v\}\s+omitYear/);
    expect([...panel.matchAll(/omitYear$/gm)].length).toBe(1);
    expect(panel).toContain("year: omitYear ? null : vehicle.year,");
  });
  test("the list cell adds Hybrid through the shared helper", () => {
    expect(panel).toContain("model: vehiclesListModel(vehicle, displayVehicleWord) || vehicle.model,");
  });
  test("Cards view title adds Hybrid and keeps the year", () => {
    expect(panel).toContain("{vehicleCardName(v)}");
    expect(panel).toContain("vehiclesListTitle(v, { includeYear: true }, displayVehicleWord)");
  });
  test("the list query loads fuel_type so hybrids are detected", () => {
    expect(listFns).toContain("trim,fuel_type,color");
    expect(listFns).toContain("fuel_type: r.fuel_type ?? null,");
  });
  test("sorting by Vehicle goes by make and model, then year, keeping hybrids with the same model", () => {
    expect(panel).toContain('vehicle: { kind: "text", get: (v) => [displayVehicleWord(v.make ?? ""), displayVehicleWord(v.model ?? ""), v.year ?? ""].filter(Boolean).join(" ") },');
    const rows = [
      { id: "explorer", ...explorer },
      { id: "fusion-2015", ...fusion },
      { id: "hybrid-2014", ...newHybrid },
      { id: "edge", year: 2011, make: "Ford", model: "Edge", trim: "Limited", fuel_type: "gas" },
      { id: "fusion-2013", year: 2013, make: "Ford", model: "Fusion", trim: null, fuel_type: "gas" },
      { id: "cx9", year: 2014, make: "Mazda", model: "CX-9", trim: "Touring", fuel_type: "gas" },
    ];
    const key = (v: (typeof rows)[number]) => [displayVehicleWord(v.make ?? ""), displayVehicleWord(v.model ?? ""), v.year ?? ""].filter(Boolean).join(" ");
    expect(sortRows(rows, key, "text", "asc").map((v) => v.id)).toEqual(["edge", "explorer", "fusion-2013", "hybrid-2014", "fusion-2015", "cx9"]);
  });
});
