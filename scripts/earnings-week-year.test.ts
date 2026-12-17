/**
 * Earnings > Overview, Week mode Year dropdown (Dolmar, Dec 17 2026: "shouldn't the year filter be at the top also
 * like it is when on monthly view?"). The Week dropdown lists only the weeks of the year picked beside it; a
 * week that crosses New Year sits in exactly one year.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { earningsWeekLabel, earningsWeekOptions, earningsWeekOptionsForYear, earningsWeekYear, weekEndOf, weekStartOf } from "../src/lib/earnings-week";
import { earningsPageScope, earningsPageSearch, withPageMode, withPageWeek, withPageWeekYear, withPageYear, defaultEarningsPageScope } from "../src/lib/earnings-page-scope";

const TODAY = "2026-12-17"; // a Thursday
const values = (year: number, today = TODAY) => earningsWeekOptionsForYear(year, today).map((o) => o.value);

describe("weeks of one year", () => {
  test("this year starts at this week, newest first, Sunday through Saturday", () => {
    const options = earningsWeekOptionsForYear(2026, TODAY);
    expect(options[0]).toEqual({ value: "2026-12-13", label: "Dec 13 \u2013 Dec 19" });
    expect(options[1]?.value).toBe("2026-12-06");
    expect(options.every((o) => weekStartOf(o.value) === o.value && o.label === earningsWeekLabel(o.value))).toBe(true);
    expect(options.every((o, i) => i === 0 || o.value < options[i - 1]!.value)).toBe(true);
    expect(options.some((o) => o.value > "2026-12-13")).toBe(false);
  });

  test("a week that crosses New Year is filed under the year it ends in, never both", () => {
    // Dec 28 2025 - Jan 3 2026 ends in 2026.
    expect(values(2026).at(-1)).toBe("2025-12-28");
    expect(values(2025)[0]).toBe("2025-12-21");
    expect(values(2025)).not.toContain("2025-12-28");
    expect(earningsWeekLabel("2025-12-28")).toBe("Dec 28 \u2013 Jan 3");
    // A past year: Dec 27 2026 - Jan 2 2027 belongs to 2027 once 2027 is here.
    const later = "2027-03-10";
    expect(values(2026, later)[0]).toBe("2026-12-20");
    expect(values(2027, later).at(-1)).toBe("2026-12-27");
  });

  test("a year whose Dec 31 is a Saturday keeps that week", () => {
    // Dec 31 2022 was a Saturday: Dec 25 - Dec 31 2022 is 2022's last week; Jan 1 2023 starts 2023.
    expect(values(2022, "2026-12-17")[0]).toBe("2022-12-25");
    expect(values(2023, "2026-12-17").at(-1)).toBe("2023-01-01");
  });

  test("every week from 2021 through this week is in exactly one year, with no gaps", () => {
    const all = [2021, 2022, 2023, 2024, 2025, 2026].flatMap((y) => values(y)).sort();
    expect(new Set(all).size).toBe(all.length);
    for (let i = 1; i < all.length; i++) expect(weekStartOf(all[i]!) === all[i] && weekEndOf(all[i - 1]!) < all[i]!).toBe(true);
    const first = all[0]!;
    const last = all.at(-1)!;
    expect(last).toBe("2026-12-13");
    const expected = Math.round((Date.parse(last) - Date.parse(first)) / (7 * 86_400_000)) + 1;
    expect(all.length).toBe(expected);
    // Same weeks as the old all-years list over the same span.
    expect(earningsWeekOptions(TODAY, 2021).map((o) => o.value).filter((v) => v >= first).sort()).toEqual(all);
  });

  test("the week now running is filed under today's year, even across New Year", () => {
    // Monday Dec 28 2026, inside Dec 27 - Jan 2: still 2026 while it runs in 2026.
    expect(earningsWeekYear("2026-12-27", "2026-12-28")).toBe(2026);
    expect(values(2026, "2026-12-28")[0]).toBe("2026-12-27");
    expect(values(2027, "2026-12-28")).toEqual([]);
    // On Jan 1 2027 the same week is 2027's first, and 2026 ends the week before.
    expect(earningsWeekYear("2026-12-27", "2027-01-01")).toBe(2027);
    expect(values(2027, "2027-01-01")).toEqual(["2026-12-27"]);
    expect(values(2026, "2027-01-01")[0]).toBe("2026-12-20");
  });

  test("a year that has not started has no weeks; bad input has none", () => {
    expect(values(2027)).toEqual([]);
    expect(earningsWeekOptionsForYear(Number.NaN, TODAY)).toEqual([]);
    expect(earningsWeekOptionsForYear(2026, "nope")).toEqual([]);
  });
});

describe("Year dropdown in Week mode", () => {
  const week = withPageMode(defaultEarningsPageScope(TODAY), "week", TODAY);

  test("Week opens this week with this year", () => {
    expect(week).toMatchObject({ week: "2026-12-13", year: 2026 });
  });

  test("an earlier year picks its last week and stays in Week mode", () => {
    const next = withPageWeekYear(week, 2025, TODAY);
    expect(next).toMatchObject({ week: "2025-12-21", year: 2025, month: 12 });
    expect(earningsPageSearch(next, TODAY)).toMatchObject({ ew: "2025-12-21", em: undefined, ey: undefined });
  });

  test("back to this year picks this week", () => {
    const back = withPageWeekYear(withPageWeekYear(week, 2025, TODAY), 2026, TODAY);
    expect(back).toMatchObject({ week: "2026-12-13", year: 2026 });
  });

  test("the year already shown keeps its week", () => {
    const older = withPageWeek(week, "2026-03-08", TODAY);
    expect(withPageWeekYear(older, 2026, TODAY)).toBe(older);
  });

  test("a year with no weeks yet changes nothing", () => {
    expect(withPageWeekYear(week, 2027, TODAY)).toBe(week);
  });

  test("an ew link shows its week's year, including a week that crosses New Year", () => {
    expect(earningsPageScope({ ew: "2025-06-10" }, TODAY)).toMatchObject({ week: "2025-06-08", year: 2025 });
    expect(earningsPageScope({ ew: "2025-12-30" }, TODAY)).toMatchObject({ week: "2025-12-28", year: 2026 });
    const scope = earningsPageScope({ ew: "2025-12-30" }, TODAY);
    expect(values(scope.year!)).toContain(scope.week!);
  });

  test("the scope's year always lists the scope's week", () => {
    for (const day of ["2026-01-01", "2025-12-28", "2025-01-04", "2024-12-31", "2026-12-17"]) {
      const scope = withPageWeek(week, day, TODAY);
      expect(values(scope.year!)).toContain(scope.week!);
    }
  });

  test("Month mode still leaves Week for the month the week was in", () => {
    const month = withPageMode(withPageWeekYear(week, 2025, TODAY), "month", TODAY);
    expect(month).toEqual({ year: 2025, month: 12, vehicleId: "" });
    expect(withPageYear(month, 2024)).toEqual({ year: 2024, month: 12, vehicleId: "" });
  });
});

describe("the bar", () => {
  const filters = readFileSync(new URL("../src/components/admin/accounting/EarningsScopeFilters.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");

  test("Week mode draws the Week dropdown, then the shared white Year dropdown with no All Years", () => {
    const weekAt = filters.indexOf('aria-label="Week"');
    const weekYear = filters.indexOf("allowAll={false}");
    expect(weekAt).toBeGreaterThan(0);
    expect(weekYear).toBeGreaterThan(weekAt);
    expect(filters.indexOf('aria-label="Month"')).toBeGreaterThan(weekYear);
    expect(filters).not.toMatch(/<select\b/);
  });

  test("the panel scopes the weeks to the Year and keeps Week mode when the Year changes", () => {
    expect(panel).toContain("earningsWeekOptionsForYear(weekYear, day)");
    expect(panel).toContain("pageScope.week && year !== null ? withPageWeekYear(pageScope, year, day) : withPageYear(pageScope, year)");
  });
});
