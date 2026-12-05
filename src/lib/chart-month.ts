/**
 * Whether a chart category (one month on the earnings bars) has anything to
 * show. Every series must be 0 or null for the month to be empty: the hover
 * band and the tooltip stay hidden. A negative amount still counts.
 */
export function monthHasData(
  row: object | null | undefined,
  series: readonly string[],
): boolean {
  if (!row) return false;
  const record = row as Record<string, unknown>;
  return series.some((key) => {
    const value = record[key];
    return typeof value === "number" && Number.isFinite(value) && value !== 0;
  });
}
