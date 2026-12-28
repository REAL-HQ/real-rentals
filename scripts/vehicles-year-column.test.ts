// Vehicles list: a sortable Year column sits between Vehicle and Color
// (Dolmar, Dec 28 2026). Year sorts numerically, missing years stay last,
// and every cell in the row is top-aligned with the Vehicle title line.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { sortRows, toggleColumnSort, type ColumnSort } from "../src/lib/admin-table-sort";

const src = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
const table = src.slice(src.indexOf("data-vehicles-table-scroller"), src.indexOf("</table>", src.indexOf("data-vehicles-table-scroller")));

type Row = { id: string; year: number | null };
const fleet: Row[] = [
  { id: "explorer", year: 2013 },
  { id: "edge", year: 2011 },
  { id: "unknown", year: null },
  { id: "cx9", year: 2014 },
  { id: "fusion", year: 2013 },
  { id: "mkx", year: 2013 },
];
const byYear = (dir: "asc" | "desc") => sortRows(fleet, (v) => v.year, "number", dir).map((v) => v.id);

describe("Vehicles list Year column", () => {
  test("header order is #, Vehicle, Year, Color, Type, Readiness, Availability, Weekly Rate, actions", () => {
    const head = table.slice(table.indexOf("<thead"), table.indexOf("</thead>"));
    const labels = [...head.matchAll(/<SortableColumnHeader label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Vehicle", "Year", "Color", "Type", "Readiness", "Availability", "Weekly Rate"]);
    expect(head.indexOf('aria-label="Row Number"')).toBeLessThan(head.indexOf('label="Vehicle"'));
    expect(head.indexOf('label="Weekly Rate"')).toBeLessThan(head.indexOf('aria-label="Actions"'));
  });

  test("Year header uses the same sortable header style as Color", () => {
    expect(table).toContain('<SortableColumnHeader label="Year" className="px-3 py-2 font-medium" {...sortedVehicles.header("year")} />');
    expect(table).toContain('<SortableColumnHeader label="Color" className="px-3 py-2 font-medium" {...sortedVehicles.header("color")} />');
  });

  test("Year sorts numerically on vehicle.year", () => {
    expect(src).toContain('year: { kind: "number", get: (v) => v.year },');
  });

  test("Year cell shows the year in tabular numerals, or a dash when missing, and sits before Color", () => {
    const body = table.slice(table.indexOf("<tbody"));
    const yearCell = body.indexOf("data-vehicle-year");
    const vehicleCell = body.indexOf("<VehicleListCell");
    const colorCell = body.indexOf("displayVehicleWord(v.color");
    expect(vehicleCell).toBeGreaterThan(-1);
    expect(yearCell).toBeGreaterThan(vehicleCell);
    expect(colorCell).toBeGreaterThan(yearCell);
    expect(body).toMatch(/<td className="[^"]*whitespace-nowrap tabular-nums" data-vehicle-year>\{v\.year \?\? <span className="text-muted-foreground">—<\/span>\}<\/td>/);
  });

  test("every body cell is top-aligned so it lines up with the Vehicle title line", () => {
    const body = table.slice(table.indexOf("<tbody"));
    const row = body.match(/<tr key=\{v\.id\} className="([^"]+)"/);
    expect(row?.[1].split(/\s+/)).toContain("align-top");
    const cells = [...body.matchAll(/<td\b[^>]*>/g)].map((m) => m[0]);
    expect(cells.length).toBe(9);
    for (const cell of cells) expect(cell).toContain("align-top");
    expect(body).not.toContain("align-middle");
  });

  test("the table has no colSpan rows that could drift from the column count", () => {
    expect(table).not.toMatch(/colSpan/i);
  });

  test("the top Sort dropdown keeps its existing Sort: Year option", () => {
    expect(src).toContain('<SelectItem value="year">Sort: Year</SelectItem>');
  });

  test("ascending year order is numeric, ties keep their order, missing years last", () => {
    expect(byYear("asc")).toEqual(["edge", "explorer", "fusion", "mkx", "cx9", "unknown"]);
  });

  test("descending year order is numeric, ties keep their order, missing years still last", () => {
    expect(byYear("desc")).toEqual(["cx9", "explorer", "fusion", "mkx", "edge", "unknown"]);
  });

  test("clicking Year sorts ascending first, then descending", () => {
    const first = toggleColumnSort<"year" | "color">(null, "year");
    expect(first).toEqual({ key: "year", dir: "asc" });
    const second = toggleColumnSort<"year" | "color">(first as ColumnSort<"year" | "color">, "year");
    expect(second).toEqual({ key: "year", dir: "desc" });
    const fromColor = toggleColumnSort<"year" | "color">({ key: "color", dir: "desc" }, "year");
    expect(fromColor).toEqual({ key: "year", dir: "asc" });
  });
});
