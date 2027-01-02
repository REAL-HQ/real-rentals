/**
 * Vehicles list CSV (VIB-326, Jan 2 2027). Exports exactly the rows on screen,
 * in the order shown, with the list's columns. Make, model and color are the
 * text as typed (no case changes); Year is its own column. Pure.
 */
import type { VehicleListRow } from "@/lib/vehicles-list";
import { READINESS_LABEL, availabilityLabel, vehicleListDisplayStatus } from "@/lib/vehicles-list";
import { adminUpcomingPill } from "@/lib/listing-availability";
import { vehiclesListModel } from "@/lib/vehicles-list-title";
import { bodyTypeLabel } from "@/lib/vehicle-defaults";
import { escapeCsvCell } from "@/lib/driver-statement";

export const VEHICLES_CSV_HEADER = ["#", "Vehicle", "Plate", "VIN", "Year", "Color", "Type", "Readiness", "Availability", "Weekly Rate"] as const;

const typed = (s: string | null | undefined) => (s ?? "").trim();

/** The Availability pill's label, the same order of checks the list uses. */
export function vehicleAvailabilityText(v: VehicleListRow, now: Date = new Date()): string {
  const display = vehicleListDisplayStatus(v);
  if (display === "retired") return "Retired";
  if (display === "archived") return "Unlisted";
  return adminUpcomingPill(v, now)?.label ?? availabilityLabel(v);
}

export function vehiclesCsv(rows: readonly VehicleListRow[], rowNumber: (index: number) => number, now: Date = new Date()): string {
  const lines = [VEHICLES_CSV_HEADER.map(escapeCsvCell).join(",")];
  rows.forEach((v, i) => {
    const title = [typed(v.make), vehiclesListModel(v) || typed(v.model)].filter(Boolean).join(" ");
    lines.push([
      String(rowNumber(i)),
      title,
      typed(v.license_plate),
      typed(v.vin),
      v.year == null ? "" : String(v.year),
      typed(v.color),
      v.body_type ? bodyTypeLabel(v.body_type) : "",
      READINESS_LABEL[v.readiness] ?? "",
      vehicleAvailabilityText(v, now),
      v.weekly_rate == null ? "" : String(v.weekly_rate),
    ].map(escapeCsvCell).join(","));
  });
  return lines.join("\r\n") + "\r\n";
}

/** vehicles-2027-01-02.csv, on the Eastern calendar. */
export function vehiclesCsvFileName(now: Date = new Date()): string {
  return "vehicles-" + now.toLocaleDateString("en-CA", { timeZone: "America/New_York" }) + ".csv";
}
