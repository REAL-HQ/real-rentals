// Display helpers for the Add Payment Driver/Renter picker.
// Title Case and search are presentation only: stored names and driver ids never change.

export type AddPaymentDriver = {
  id: string;
  full_name?: string | null;
};

/** "RICHARD LANE" -> "Richard Lane", "mary Schneider" -> "Mary Schneider". Mixed-case words stay as written. */
export function titleCaseDriverName(value: string | null | undefined): string {
  const raw = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!raw) return "Unnamed Driver";
  if (raw.toLowerCase() === "none") return "None";
  return raw.split(" ").map(titleCaseNameWord).join(" ");
}

function titleCaseNameWord(word: string): string {
  if (!word) return word;
  const letters = word.replace(/[^A-Za-z]/g, "");
  if (!letters) return word;
  const isLower = letters === letters.toLowerCase();
  const isUpper = letters === letters.toUpperCase();
  if (!isLower && !isUpper) return word;
  return word
    .toLowerCase()
    .replace(/(^|['’-])(\p{L})/gu, (_match, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function sortAddPaymentDrivers<T extends AddPaymentDriver>(drivers: readonly T[]): T[] {
  return [...drivers].sort((a, b) =>
    titleCaseDriverName(a.full_name).localeCompare(titleCaseDriverName(b.full_name), undefined, { sensitivity: "base" }),
  );
}

/** Case-insensitive substring match against the displayed Title Case name and the stored name. */
export function driverMatchesQuery(driver: AddPaymentDriver, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const display = titleCaseDriverName(driver.full_name).toLowerCase();
  const stored = String(driver.full_name ?? "").toLowerCase();
  return display.includes(needle) || stored.includes(needle);
}

export function noneMatchesDriverQuery(query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || "none".includes(needle);
}

/** Sorted drivers (None is rendered separately at the top) filtered by the live search query. */
export function filterAddPaymentDrivers<T extends AddPaymentDriver>(drivers: readonly T[], query: string): T[] {
  return sortAddPaymentDrivers(drivers).filter((driver) => driverMatchesQuery(driver, query));
}
