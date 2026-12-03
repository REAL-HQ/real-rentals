// Accounting > Expenses > Ledger paging (t871u/t873u). Pure helpers shared by
// the server function and tests: search text cleanup, the PostgREST "or"
// filter, sort keys, and page math. The browser only ever holds one page.

export const EXPENSE_SORTS = ["date", "amount", "category", "source", "vendor", "vehicle"] as const;
export type ExpenseSort = (typeof EXPENSE_SORTS)[number];
export const EXPENSE_PAGE_SIZE = 25;
/** Ids-only scan cap for vehicle/vendor sorts and totals. Past this the list still pages, by date. */
export const EXPENSE_SCAN_CAP = 10_000;

/** Strip the characters PostgREST treats as syntax inside or=(...), and wildcards. */
export function cleanSearch(q: string | null | undefined): string {
  return (q ?? "").replace(/[%_,()*\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * The or= filter for an expense search. Text columns match directly; vehicles
 * and vendors that matched the same words are passed in as id lists.
 */
export function expenseSearchOr(q: string, vehicleIds: readonly string[], vendorIds: readonly string[]): string | null {
  const term = cleanSearch(q);
  if (!term) return null;
  const like = `%${term}%`;
  const parts = [
    `description.ilike.${like}`,
    `reference.ilike.${like}`,
    `notes.ilike.${like}`,
    `receipt_name.ilike.${like}`,
  ];
  if (vehicleIds.length) parts.push(`vehicle_id.in.(${vehicleIds.join(",")})`);
  if (vendorIds.length) parts.push(`vendor_id.in.(${vendorIds.join(",")})`);
  return parts.join(",");
}

/** Vehicle text search columns (year, make, model, plate, VIN or suffix, car number). */
export function vehicleSearchOr(q: string): string | null {
  const term = cleanSearch(q);
  if (!term) return null;
  const like = `%${term}%`;
  const compact = term.replace(/\s+/g, "");
  const parts = [`make.ilike.${like}`, `model.ilike.${like}`, `license_plate.ilike.%${compact}%`, `vin.ilike.%${compact}%`, `unit_number.ilike.${like}`];
  if (/^\d{4}$/.test(term)) parts.push(`year.eq.${term}`);
  return parts.join(",");
}

/** "2015 ford fusion" style searches: every word must hit the same vehicle. */
export function vehicleWordsMatch(text: string, q: string): boolean {
  const hay = text.toLowerCase();
  return cleanSearch(q).toLowerCase().split(" ").filter(Boolean).every((w) => hay.includes(w));
}

export function pageBounds(total: number, page: number | null | undefined, pageSize: number | null | undefined): { page: number; pageSize: number; offset: number; pages: number } {
  const size = Math.min(100, Math.max(5, pageSize ?? EXPENSE_PAGE_SIZE));
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(pages, Math.max(1, page ?? 1));
  return { page: p, pageSize: size, offset: (p - 1) * size, pages };
}

/** Which page holds the row at a 0-based position in the filtered, sorted list. */
export function pageOfIndex(index: number, pageSize: number): number {
  return Math.floor(Math.max(0, index) / Math.max(1, pageSize)) + 1;
}
