/**
 * Client-side column sorting for staff and portal data tables.
 *
 * Payments keeps a three-click cycle (firstDir, flip, clear back to the
 * table's default order) via cycleColumnSort. Every other sheet uses
 * toggleColumnSort: the list stays in its current order until a header is
 * clicked, then that click flips ascending and descending.
 *
 * Numbers and currency compare numerically, dates chronologically, text and
 * status alphabetically (case-insensitive, locale). Blank values (null,
 * empty, "—", a number that is not a number) always sort last.
 *
 * Sorting runs on the rows already loaded, after filters. It does not ask
 * the server for a new order. A server-paginated sheet therefore orders the
 * current page only, unless that sheet already sorts the full filtered set.
 */

import { vehicleCellParts, type VehicleCellInput } from "@/lib/vehicle-cell";

export type SortDir = "asc" | "desc";
export type SortValueKind = "text" | "number" | "date" | "status";
export type ColumnSort<K extends string = string> = { key: K; dir: SortDir };

const BLANK_MARKERS = new Set(["", "—", "–", "-", "—"]);

export function isBlankSortValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "number") return Number.isNaN(value);
  if (typeof value === "string") return BLANK_MARKERS.has(value.trim());
  return false;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isNaN(value) ? null : value;
  if (typeof value === "string") {
    const n = Number(value.replace(/[$,%\s]/g, "").trim());
    return Number.isNaN(n) ? null : n;
  }
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

/** Year, make and model, the same title VehicleCell shows. Blank when the car is unknown. */
export function vehicleSortText(vehicle: VehicleCellInput | null | undefined): string {
  if (!vehicle) return "";
  const title = vehicleCellParts(vehicle).title;
  return title === "Vehicle Not Listed" ? "" : title;
}

function dateValue(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const raw = String(value).trim();
  // Date-only ISO stays lexicographic-safe and avoids UTC-midnight shifts.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Date.parse(`${raw}T00:00:00`);
  const t = Date.parse(raw);
  return Number.isNaN(t) ? 0 : t;
}

export function compareSortValues(a: unknown, b: unknown, kind: SortValueKind, dir: SortDir): number {
  const aBlank = isBlankSortValue(a);
  const bBlank = isBlankSortValue(b);
  if (aBlank && bBlank) return 0;
  if (aBlank) return 1;
  if (bBlank) return -1;

  let cmp = 0;
  if (kind === "number") {
    const an = numberValue(a);
    const bn = numberValue(b);
    if (an == null && bn == null) return 0;
    if (an == null) return 1;
    if (bn == null) return -1;
    cmp = an - bn;
  } else if (kind === "date") {
    cmp = dateValue(a) - dateValue(b);
  } else {
    // text and status: alphabetical, case-insensitive, so "paid" and "Paid" tie.
    cmp = String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
  }
  if (cmp === 0) return 0;
  return dir === "asc" ? (cmp < 0 ? -1 : 1) : cmp < 0 ? 1 : -1;
}

/** First click uses firstDir. Each later click on the same column flips direction. */
export function toggleColumnSort<K extends string>(
  current: ColumnSort<K> | null,
  key: K,
  firstDir: SortDir = "asc",
): ColumnSort<K> {
  if (!current || current.key !== key) return { key, dir: firstDir };
  return { key, dir: current.dir === "asc" ? "desc" : "asc" };
}

export function cycleColumnSort<K extends string>(
  current: ColumnSort<K> | null,
  key: K,
  firstDir: SortDir = "asc",
): ColumnSort<K> | null {
  if (!current || current.key !== key) return { key, dir: firstDir };
  const flipped: SortDir = firstDir === "asc" ? "desc" : "asc";
  if (current.dir === firstDir) return { key, dir: flipped };
  return null;
}

export function sortRows<T>(
  rows: readonly T[],
  getValue: (row: T) => unknown,
  kind: SortValueKind,
  dir: SortDir,
): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const cmp = compareSortValues(getValue(a.row), getValue(b.row), kind, dir);
      return cmp !== 0 ? cmp : a.index - b.index;
    })
    .map((entry) => entry.row);
}

export function ariaSortValue(active: boolean, dir: SortDir | undefined): "ascending" | "descending" | "none" {
  if (!active || !dir) return "none";
  return dir === "asc" ? "ascending" : "descending";
}
