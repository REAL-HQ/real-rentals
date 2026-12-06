// Accounting > Overview search and sort (t873u). The Overview tables are
// per-car / per-category / per-renter aggregates the P&L read already returns
// (bounded by fleet size), so search filters those rows; totals, cards and the
// P&L statement are never filtered by search.
import { cleanSearch, vehicleWordsMatch } from "./accounting-expense-query";
import { etDay } from "@/lib/money-rules";

export type VehicleSearchSource = {
  id: string; unit_number?: string | null; year?: number | null; make?: string | null; model?: string | null;
  license_plate?: string | null; vin?: string | null;
};

/** vehicle id -> "2021 Toyota Camry CZO6DA 4T1B... #12": what a car search matches against. */
export function vehicleTextMap(vehicles: readonly VehicleSearchSource[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of vehicles) out.set(v.id, [v.year, v.make, v.model, v.license_plate, v.vin, v.unit_number ? `#${v.unit_number} ${v.unit_number}` : ""].filter(Boolean).join(" "));
  return out;
}

export function searchRows<T>(rows: readonly T[], q: string | null | undefined, text: (row: T) => string): T[] {
  const term = cleanSearch(q);
  if (!term) return [...rows];
  return rows.filter((row) => vehicleWordsMatch(text(row), term));
}

/** Cars by label plus plate, VIN and car number when the vehicle list knows them. */
export function searchCars<T extends { id: string | null; label: string }>(rows: readonly T[], q: string | null | undefined, vehicles?: Map<string, string>): T[] {
  return searchRows(rows, q, (row) => `${row.label} ${(row.id && vehicles?.get(row.id)) || ""}`);
}

export const VEHICLE_PL_SORTS = ["vehicle", "revenue", "expenses", "maintenance", "profit", "days"] as const;
export type VehiclePlSort = (typeof VEHICLE_PL_SORTS)[number];
type PlRow = { vehicle_id: string; label: string; revenue: number; expenses: number; maintenance: number; net: number; days_on_rent: number };

/** Manager Overview table sort. Profit = the row's net. Ties fall back to the label so the order is stable. */
export function sortVehiclePl<T extends PlRow>(rows: readonly T[], sort: VehiclePlSort, dir: "asc" | "desc"): T[] {
  const key = (r: T): number | string => sort === "vehicle" ? r.label : sort === "revenue" ? r.revenue : sort === "expenses" ? r.expenses : sort === "maintenance" ? r.maintenance : sort === "days" ? r.days_on_rent : r.net;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const ka = key(a), kb = key(b);
    const cmp = typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
    return cmp * sign || a.label.localeCompare(b.label) || a.vehicle_id.localeCompare(b.vehicle_id);
  });
}

export type LinkedMaintenance = { id: string; vehicle_id: string | null; company_share: number | string | null; total_cost: number | string | null; performed_on: string | null; completed_at: string | null; created_at: string | null };

/** The same day vehicle_pl places a maintenance record on: performed_on, else completed_at, else created_at. */
export function maintenanceDay(m: Pick<LinkedMaintenance, "performed_on" | "completed_at" | "created_at">): string | null {
  return etDay(m.performed_on) ?? etDay(m.completed_at) ?? etDay(m.created_at);
}

/**
 * Manager Overview display fix (Dolmar, Nov 30 2026). vehicle_pl adds a
 * maintenance record's company share AND its linked vehicle_expense, so linked
 * service is counted twice. The Owner P&L counts the linked expense once; this
 * takes the linked records back out of the Maintenance column for the same
 * window vehicle_pl used. Read only: nothing stored changes, and the SQL
 * function is untouched.
 */
export function dedupeLinkedMaintenance<T extends PlRow>(rows: readonly T[], linked: readonly LinkedMaintenance[], from: string | null, to: string | null): { rows: T[]; removed: number } {
  const byCar = new Map<string, number>();
  for (const m of linked) {
    if (!m.vehicle_id) continue;
    const day = maintenanceDay(m);
    if (!day || (from && day < from) || (to && day > to)) continue;
    const amount = Number(m.company_share ?? m.total_cost ?? 0);
    if (!Number.isFinite(amount) || amount === 0) continue;
    byCar.set(m.vehicle_id, (byCar.get(m.vehicle_id) ?? 0) + amount);
  }
  let removed = 0;
  const out = rows.map((r) => {
    const take = byCar.get(r.vehicle_id);
    if (!take) return r;
    removed += take;
    const maintenance = Math.round((r.maintenance - take) * 100) / 100;
    return { ...r, maintenance, net: Math.round((r.revenue - r.expenses - maintenance) * 100) / 100 };
  });
  return { rows: out, removed: Math.round(removed * 100) / 100 };
}
