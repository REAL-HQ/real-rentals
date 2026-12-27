/**
 * Earnings > Overview > By Vehicle: the cars of one renter's swap stay next to
 * each other under every column sort (Dolmar, Dec 26 2026), so nobody has to
 * hunt for the car a renter returned and the car they swapped into.
 *
 * A swap pair (or a longer chain, when a renter swapped more than once) is one
 * sortable unit. The unit sits where its best-ranked car would sit in the
 * chosen sort. Inside the unit the current car (the one swapped into, marked
 * Swapped) comes first and the returned car (or cars, latest return first)
 * follows directly underneath. Pure, so the table and the tests share one rule.
 */
import type { PeriodSwapMark } from "./earnings-swap-row";

export type SwapGroupableRow = {
  id: string;
  periodSwap?: PeriodSwapMark | null | undefined;
};

export type SwapGroupPosition = {
  /** Stable id for the unit (its first car in chain order). */
  groupId: string;
  /** 0-based place inside the unit, current car first. */
  index: number;
  size: number;
  first: boolean;
  last: boolean;
};

type Mark = Pick<PeriodSwapMark, "role" | "on" | "otherVehicleId" | "rentalId">;

/**
 * Links between the swap-marked cars on screen. Two cars link when one names
 * the other as its swap partner and both marks belong to the same rental, so a
 * car that was returned by one renter and later swapped into by another renter
 * never glues two different renters' swaps together. Cars of the same rental
 * that are both marked also link, which keeps a chain whole.
 */
function swapLinks(rows: readonly SwapGroupableRow[]): Map<string, Set<string>> {
  const marked = new Map<string, Mark>();
  for (const row of rows) if (row.periodSwap) marked.set(row.id, row.periodSwap);
  const links = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a)!.add(b);
    links.get(b)!.add(a);
  };
  const byRental = new Map<string, string[]>();
  for (const [id, mark] of marked) {
    const other = marked.get(mark.otherVehicleId);
    if (other && other.rentalId === mark.rentalId) link(id, mark.otherVehicleId);
    const list = byRental.get(mark.rentalId) ?? [];
    list.push(id);
    byRental.set(mark.rentalId, list);
  }
  for (const ids of byRental.values()) {
    for (let i = 1; i < ids.length; i++) link(ids[0]!, ids[i]!);
  }
  return links;
}

/** Connected swap units of two or more visible cars, keyed by car id. */
function swapUnits(rows: readonly SwapGroupableRow[]): Map<string, string[]> {
  const links = swapLinks(rows);
  const units = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const members: string[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const id = stack.pop()!;
      members.push(id);
      for (const next of links.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    if (members.length < 2) continue;
    for (const id of members) units.set(id, members);
  }
  return units;
}

/** Current car (Swapped) first, then returned cars with the latest return first. Ties keep the sorted order. */
function chainOrder<T extends SwapGroupableRow>(
  members: readonly T[],
  rank: Map<string, number>,
): T[] {
  const key = (row: T) => (row.periodSwap?.role === "in" ? 0 : 1);
  return [...members].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return ka - kb;
    if (ka === 1) {
      const byDate = String(b.periodSwap?.on ?? "").localeCompare(String(a.periodSwap?.on ?? ""));
      if (byDate) return byDate;
    }
    return (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
  });
}

export type SwapGrouped<T> = {
  rows: T[];
  /** Where each grouped car sits inside its swap unit. Cars outside a unit are absent. */
  positions: Map<string, SwapGroupPosition>;
};

/**
 * Regroup an already sorted list so each swap unit is adjacent. The unit takes
 * the place of its best-ranked car (the first of its cars in the sorted list),
 * which is the highest value when sorting descending and the lowest when
 * sorting ascending. Rows outside any unit keep their relative order.
 */
export function groupSwapRows<T extends SwapGroupableRow>(sorted: readonly T[]): SwapGrouped<T> {
  const units = swapUnits(sorted);
  const positions = new Map<string, SwapGroupPosition>();
  if (units.size === 0) return { rows: [...sorted], positions };
  const byId = new Map(sorted.map((row) => [row.id, row]));
  const rank = new Map(sorted.map((row, index) => [row.id, index]));
  const placed = new Set<string>();
  const rows: T[] = [];
  for (const row of sorted) {
    if (placed.has(row.id)) continue;
    const members = units.get(row.id);
    if (!members) {
      rows.push(row);
      placed.add(row.id);
      continue;
    }
    const ordered = chainOrder(
      members.map((id) => byId.get(id)!),
      rank,
    );
    const groupId = ordered[0]!.id;
    ordered.forEach((member, index) => {
      rows.push(member);
      placed.add(member.id);
      positions.set(member.id, {
        groupId,
        index,
        size: ordered.length,
        first: index === 0,
        last: index === ordered.length - 1,
      });
    });
  }
  return { rows, positions };
}
