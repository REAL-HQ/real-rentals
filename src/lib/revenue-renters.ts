/**
 * Earnings > Overview, Revenue card: the renters behind the Revenue number.
 * Distinct renters with counted revenue in the selected period, from the same Revenue rows
 * (view.revenueLines) that add up to the card. A renter who paid on two cars (a swap) counts once,
 * past renters who paid in the period count, and rows with no renter do not count.
 * Pass-through toll and ticket money with $0 of our fee is never a counted row, so it adds no renter.
 */
export type RevenueRenterLine = { status: string; driverId: string | null; amountCents: number };

/** Null when the Revenue rows are not on this read (unknown). */
export function revenueRenterCount(lines: readonly RevenueRenterLine[] | null | undefined): number | null {
  if (!lines) return null;
  const ids = new Set<string>();
  for (const line of lines) {
    if (line.status !== "counted") continue;
    if (!(line.amountCents > 0)) continue;
    const id = (line.driverId ?? "").trim();
    if (!id || id === "none") continue;
    ids.add(id);
  }
  return ids.size;
}

/** "1 Renter" or "N Renters". */
export const rentersLabel = (n: number) => (n === 1 ? "1 Renter" : String(n) + " Renters");
