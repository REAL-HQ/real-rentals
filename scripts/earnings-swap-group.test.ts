/**
 * Earnings > By Vehicle keeps a renter's swap cars next to each other under every
 * column sort (Dolmar, Dec 26 2026).
 */
import { describe, expect, test } from "bun:test";
import { groupSwapRows, type SwapGroupableRow } from "../src/lib/earnings-swap-group";
import { sortRows, vehicleSortText } from "../src/lib/admin-table-sort";

type Row = SwapGroupableRow & {
  label: string;
  plate: string;
  weeklyRate: number | null;
  revenueCents: number;
  expenseCents: number;
  fixedCents: number;
  feesCents: number | null;
  netCents: number;
  projectedNetCents: number;
  reserveBalanceCents: number;
};

const mark = (role: "in" | "out", other: string, rentalId: string, on = "2026-12-23") => ({
  role,
  on,
  otherVehicleId: other,
  rentalId,
  renterName: null,
});

function row(
  id: string,
  plate: string,
  nums: Partial<Row>,
  periodSwap: Row["periodSwap"] = null,
): Row {
  return {
    id,
    plate,
    label: "2015 Ford Fusion",
    periodSwap,
    weeklyRate: 35000,
    revenueCents: 0,
    expenseCents: 0,
    fixedCents: 0,
    feesCents: 0,
    netCents: 0,
    projectedNetCents: 0,
    reserveBalanceCents: 0,
    ...nums,
  };
}

// December order from Dolmar's screenshot (Actual Net desc), plus Kameron's returned car SIVZ89.
const rows: Row[] = [
  row("arielle", "FQJP48", {
    netCents: 125883,
    revenueCents: 140000,
    projectedNetCents: 125883,
    fixedCents: 9937,
    feesCents: 4180,
    reserveBalanceCents: 6387,
  }),
  row("regina", "SIVZ88", {
    netCents: 108340,
    revenueCents: 122750,
    projectedNetCents: 148340,
    fixedCents: 9927,
    feesCents: 4483,
    reserveBalanceCents: 18387,
  }),
  row("adam", "CZO7DA", {
    netCents: 49574,
    revenueCents: 80000,
    expenseCents: 17900,
    projectedNetCents: 84574,
    fixedCents: 9937,
    feesCents: 2589,
  }),
  row(
    "lisette-old",
    "ED40NC",
    {
      netCents: 37662,
      revenueCents: 102205,
      expenseCents: 27025,
      projectedNetCents: 71162,
      fixedCents: 34434,
      feesCents: 3084,
    },
    mark("out", "lisette-new", "rent-lisette"),
  ),
  row("jayson", "EC20LK", {
    netCents: 36825,
    revenueCents: 105000,
    expenseCents: 21818,
    projectedNetCents: 77270,
    fixedCents: 43222,
    feesCents: 3135,
  }),
  row(
    "kameron-new",
    "EP79AY",
    {
      netCents: 30299,
      revenueCents: 40000,
      projectedNetCents: 70299,
      fixedCents: 8511,
      feesCents: 1190,
      weeklyRate: 40000,
    },
    mark("in", "kameron-old", "rent-kameron"),
  ),
  row(
    "lisette-new",
    "EP45AY",
    {
      netCents: 21283,
      revenueCents: 35000,
      projectedNetCents: 21283,
      fixedCents: 12672,
      feesCents: 1045,
    },
    mark("in", "lisette-old", "rent-lisette"),
  ),
  row(
    "kameron-old",
    "SIVZ89",
    {
      netCents: 15000,
      revenueCents: 30000,
      projectedNetCents: 20000,
      fixedCents: 9000,
      feesCents: 900,
      reserveBalanceCents: 1000,
    },
    mark("out", "kameron-new", "rent-kameron"),
  ),
];

type Key =
  | "weeklyRate"
  | "revenueCents"
  | "expenseCents"
  | "fixedCents"
  | "feesCents"
  | "netCents"
  | "projectedNetCents"
  | "reserveBalanceCents";
const KEYS: Key[] = [
  "weeklyRate",
  "revenueCents",
  "expenseCents",
  "fixedCents",
  "feesCents",
  "netCents",
  "projectedNetCents",
  "reserveBalanceCents",
];

function sortLikeTable(list: Row[], key: Key | "label", desc: boolean): Row[] {
  if (key === "label")
    return sortRows(
      list,
      (r) => vehicleSortText({ label: r.label, plate: r.plate }),
      "text",
      desc ? "desc" : "asc",
    );
  const copy = [...list].sort((a, b) => {
    const av = typeof a[key] === "number" ? (a[key] as number) : Number.NEGATIVE_INFINITY;
    const bv = typeof b[key] === "number" ? (b[key] as number) : Number.NEGATIVE_INFINITY;
    return av - bv;
  });
  return desc ? copy.reverse() : copy;
}

const ids = (list: readonly { id: string }[]) => list.map((r) => r.id);
function adjacent(list: readonly { id: string }[], a: string, b: string) {
  return Math.abs(list.findIndex((r) => r.id === a) - list.findIndex((r) => r.id === b)) === 1;
}

describe("groupSwapRows", () => {
  test("baseline Actual Net desc: swap cars become neighbors, current car on top", () => {
    const sorted = sortLikeTable(rows, "netCents", true);
    expect(ids(sorted)).toEqual([
      "arielle",
      "regina",
      "adam",
      "lisette-old",
      "jayson",
      "kameron-new",
      "lisette-new",
      "kameron-old",
    ]);
    const grouped = groupSwapRows(sorted);
    expect(ids(grouped.rows)).toEqual([
      "arielle",
      "regina",
      "adam",
      "lisette-new",
      "lisette-old",
      "jayson",
      "kameron-new",
      "kameron-old",
    ]);
    expect(grouped.positions.get("lisette-new")).toMatchObject({
      index: 0,
      size: 2,
      first: true,
      last: false,
    });
    expect(grouped.positions.get("lisette-old")).toMatchObject({
      index: 1,
      size: 2,
      first: false,
      last: true,
    });
    expect(grouped.positions.has("jayson")).toBe(false);
  });

  for (const key of [...KEYS, "label" as const]) {
    for (const desc of [true, false]) {
      test(
        "pairs stay adjacent and keep every row once: " + key + (desc ? " desc" : " asc"),
        () => {
          const grouped = groupSwapRows(sortLikeTable(rows, key, desc));
          expect(grouped.rows.length).toBe(rows.length);
          expect(new Set(ids(grouped.rows)).size).toBe(rows.length);
          expect(adjacent(grouped.rows, "lisette-new", "lisette-old")).toBe(true);
          expect(adjacent(grouped.rows, "kameron-new", "kameron-old")).toBe(true);
          expect(ids(grouped.rows).indexOf("lisette-new")).toBeLessThan(
            ids(grouped.rows).indexOf("lisette-old"),
          );
          expect(ids(grouped.rows).indexOf("kameron-new")).toBeLessThan(
            ids(grouped.rows).indexOf("kameron-old"),
          );
        },
      );
    }
  }

  test("a unit takes the place of its best-ranked car", () => {
    const asc = groupSwapRows(sortLikeTable(rows, "revenueCents", false));
    // Ascending revenue: kameron-old (30000) is the lowest, so Kameron's pair leads.
    expect(ids(asc.rows).slice(0, 2)).toEqual(["kameron-new", "kameron-old"]);
    const desc = groupSwapRows(sortLikeTable(rows, "revenueCents", true));
    const at = ids(desc.rows).indexOf("lisette-new");
    expect(ids(desc.rows).slice(at, at + 2)).toEqual(["lisette-new", "lisette-old"]);
    expect(ids(desc.rows).slice(0, at)).toEqual(["arielle", "regina", "jayson"]);
  });

  test("non-swap rows keep their relative order", () => {
    for (const key of KEYS) {
      const sorted = sortLikeTable(rows, key, true);
      const grouped = groupSwapRows(sorted);
      const plain = (list: readonly Row[]) => ids(list.filter((r) => !r.periodSwap));
      expect(plain(grouped.rows)).toEqual(plain(sorted));
    }
  });

  test("two swap pairs never merge", () => {
    const grouped = groupSwapRows(sortLikeTable(rows, "netCents", true));
    expect(grouped.positions.get("lisette-new")!.groupId).not.toBe(
      grouped.positions.get("kameron-new")!.groupId,
    );
    expect(grouped.positions.get("lisette-new")!.groupId).toBe(
      grouped.positions.get("lisette-old")!.groupId,
    );
  });

  test("same renter with a separate non-swap rental is not pulled in", () => {
    const extra = row("lisette-other", "ZZZ111", { netCents: 999999 });
    const grouped = groupSwapRows(sortLikeTable([...rows, extra], "netCents", true));
    expect(ids(grouped.rows)[0]).toBe("lisette-other");
    expect(grouped.positions.has("lisette-other")).toBe(false);
  });

  test("a partner hidden by search or filter leaves the lone car ungrouped", () => {
    const only = rows.filter((r) => r.id !== "lisette-old");
    const grouped = groupSwapRows(sortLikeTable(only, "netCents", true));
    expect(grouped.positions.has("lisette-new")).toBe(false);
    expect(ids(grouped.rows)).toEqual([
      "arielle",
      "regina",
      "adam",
      "jayson",
      "kameron-new",
      "kameron-old",
      "lisette-new",
    ]);
  });

  test("3-car chain: current car first, then returns latest first", () => {
    const chain: Row[] = [
      row("a", "AAA111", { netCents: 50000 }, mark("out", "b", "rent-chain", "2026-12-05")),
      row("x", "XXX111", { netCents: 40000 }),
      row("b", "BBB111", { netCents: 30000 }, mark("out", "c", "rent-chain", "2026-12-20")),
      row("y", "YYY111", { netCents: 20000 }),
      row("c", "CCC111", { netCents: 10000 }, mark("in", "b", "rent-chain", "2026-12-20")),
    ];
    const grouped = groupSwapRows(sortLikeTable(chain, "netCents", true));
    expect(ids(grouped.rows)).toEqual(["c", "b", "a", "x", "y"]);
    expect(grouped.positions.get("b")).toMatchObject({
      index: 1,
      size: 3,
      first: false,
      last: false,
    });
    expect(grouped.positions.get("a")).toMatchObject({ index: 2, size: 3, last: true });
  });

  test("a car returned by one renter and later swapped into by another does not glue the two renters", () => {
    const mixed: Row[] = [
      row("a", "AAA111", { netCents: 50000 }, mark("out", "b", "rent-1", "2026-12-03")),
      row("b", "BBB111", { netCents: 40000 }, mark("out", "c", "rent-2", "2026-12-18")),
      row("c", "CCC111", { netCents: 30000 }, mark("in", "b", "rent-2", "2026-12-18")),
    ];
    const grouped = groupSwapRows(sortLikeTable(mixed, "netCents", true));
    expect(grouped.positions.has("a")).toBe(false);
    expect(grouped.positions.get("c")).toMatchObject({ index: 0, size: 2 });
    expect(ids(grouped.rows)).toEqual(["a", "c", "b"]);
  });

  test("no swaps: order unchanged", () => {
    const plain = rows.map((r) => ({ ...r, periodSwap: null }));
    const sorted = sortLikeTable(plain, "netCents", true);
    expect(ids(groupSwapRows(sorted).rows)).toEqual(ids(sorted));
  });
});
