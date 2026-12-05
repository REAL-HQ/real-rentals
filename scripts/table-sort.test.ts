/**
 * Shared table sort: comparators, the toggle, and the hook's first paint.
 * Fixture rows only.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  compareSortValues,
  sortRows,
  toggleColumnSort,
  vehicleSortText,
} from "../src/lib/admin-table-sort";
import { useTableSort } from "../src/lib/use-table-sort";
import { SortableColumnHeader } from "../src/components/admin/SortableColumnHeader";

type Row = { name: string | null; amount: number | string | null; when: string | null; status: string | null };

const ROWS: Row[] = [
  { name: "zeta", amount: 20, when: "2026-11-02", status: "Paid" },
  { name: "Alpha", amount: null, when: null, status: "open" },
  { name: null, amount: "$1,050", when: "2026-10-31", status: "—" },
  { name: "beta", amount: 3, when: "2026-11-16", status: "Due" },
];

describe("comparators", () => {
  test("status is alphabetical and blanks sort last in both directions", () => {
    const asc = sortRows(ROWS, (r) => r.status, "status", "asc").map((r) => r.status);
    const desc = sortRows(ROWS, (r) => r.status, "status", "desc").map((r) => r.status);
    expect(asc.slice(0, 3)).toEqual(["Due", "open", "Paid"]);
    expect(asc[3]).toBe("—");
    expect(desc.slice(0, 3)).toEqual(["Paid", "open", "Due"]);
    expect(desc[3]).toBe("—");
    expect(compareSortValues("Paid", "open", "status", "asc")).toBeGreaterThan(0);
  });

  test("currency and percents compare as numbers, and non-numbers sort last", () => {
    expect(sortRows(ROWS, (r) => r.amount, "number", "asc").map((r) => r.amount)).toEqual([3, 20, "$1,050", null]);
    expect(sortRows(ROWS, (r) => r.amount, "number", "desc").map((r) => r.amount)).toEqual(["$1,050", 20, 3, null]);
    expect(compareSortValues("50%", "9%", "number", "asc")).toBeGreaterThan(0);
    expect(compareSortValues("None", 10, "number", "asc")).toBeGreaterThan(0);
  });

  test("vehicle columns sort by year make model, not the unit or plate", () => {
    expect(vehicleSortText({ year: 2019, make: "Honda", model: "Civic", plate: "ABC123" })).toBe("2019 Honda Civic");
    expect(vehicleSortText({ label: "Unit 4 · 2013 Ford Fusion · ABC123", unitNumber: "4", plate: "ABC123" })).toBe("2013 Ford Fusion");
    expect(vehicleSortText(null)).toBe("");
    expect(vehicleSortText({})).toBe("");
    const cars = [
      { label: "Unit 9 · 2020 Toyota Camry · ZZZ999" },
      null,
      { year: 2013, make: "Ford", model: "Fusion" },
    ];
    expect(sortRows(cars, (car) => vehicleSortText(car), "text", "asc").map((car) => vehicleSortText(car))).toEqual([
      "2013 Ford Fusion",
      "2020 Toyota Camry",
      "",
    ]);
  });
});

describe("toggle", () => {
  test("first click uses firstDir and the next click flips, without clearing", () => {
    const first = toggleColumnSort(null, "amount", "desc");
    expect(first).toEqual({ key: "amount", dir: "desc" });
    expect(toggleColumnSort(first, "amount", "desc")).toEqual({ key: "amount", dir: "asc" });
    expect(toggleColumnSort({ key: "amount", dir: "asc" }, "amount", "desc")).toEqual({ key: "amount", dir: "desc" });
    expect(toggleColumnSort(first, "name", "asc")).toEqual({ key: "name", dir: "asc" });
  });
});

function Probe() {
  const table = useTableSort(ROWS, {
    name: { kind: "text", get: (row) => row.name },
    amount: { kind: "number", get: (row) => row.amount, firstDir: "desc" },
    status: { kind: "status", get: (row) => row.status },
  });
  return createElement(
    "table",
    null,
    createElement(
      "thead",
      null,
      createElement(
        "tr",
        null,
        createElement(SortableColumnHeader, { label: "Name", ...table.header("name") }),
        createElement(SortableColumnHeader, { label: "Amount", align: "right", ...table.header("amount") }),
      ),
    ),
    createElement(
      "tbody",
      null,
      table.rows.map((row) => createElement("tr", { key: row.name ?? "blank" }, createElement("td", null, row.name ?? ""))),
    ),
  );
}

describe("useTableSort", () => {
  test("keeps the loaded order until a header is clicked, and every header shows the up/down icon", () => {
    const html = renderToStaticMarkup(createElement(Probe));
    const names = [...html.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(names).toEqual(["zeta", "Alpha", "", "beta"]);
    expect(html.match(/aria-sort="none"/g)?.length).toBe(2);
    expect(html).toContain("<button");
    expect(html).toContain("Sort by Name");
    expect(html).toContain("Sort by Amount");
  });

  test("an active header announces its direction", () => {
    const asc = renderToStaticMarkup(
      createElement(SortableColumnHeader, { label: "Phone", active: true, dir: "asc", onClick: () => {} }),
    );
    const idle = renderToStaticMarkup(
      createElement(SortableColumnHeader, { label: "Address", active: false, onClick: () => {} }),
    );
    expect(asc).toContain('aria-sort="ascending"');
    expect(asc).toContain(">Phone<");
    expect(idle).toContain('aria-sort="none"');
    expect(idle).toContain(">Address<");
  });
});
