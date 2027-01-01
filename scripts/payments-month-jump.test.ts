// Payments calendar month/year jump (Earnings > Payments).
// Picking a month lands on the 1st: Month shows that month, Week the week that
// contains the 1st (the first week of that month), Day the 1st.
// Run: bun test scripts/payments-month-jump.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { revenueMonthJumpAnchor, revenueMonthOf, revenueRange } from "../src/lib/week-calendar";

describe("revenueMonthJumpAnchor", () => {
  test("returns the 1st of the picked month", () => {
    expect(revenueMonthJumpAnchor(2026, 3)).toBe("2026-03-01");
    expect(revenueMonthJumpAnchor(2026, 12)).toBe("2026-12-01");
    expect(revenueMonthJumpAnchor(2027, 1)).toBe("2027-01-01");
  });

  test("month mode shows the picked month", () => {
    expect(revenueRange("month", revenueMonthJumpAnchor(2026, 3))).toEqual({ from: "2026-03-01", through: "2026-03-31" });
    expect(revenueRange("month", revenueMonthJumpAnchor(2028, 2))).toEqual({ from: "2028-02-01", through: "2028-02-29" });
  });

  test("week mode shows the first week of the picked month", () => {
    // Mar 1, 2026 is a Sunday, so the first week starts on the 1st.
    expect(revenueRange("week", revenueMonthJumpAnchor(2026, 3))).toEqual({ from: "2026-03-01", through: "2026-03-07" });
    // Apr 1, 2026 is a Wednesday, so the first week starts Sunday Mar 29 and holds Apr 1.
    expect(revenueRange("week", revenueMonthJumpAnchor(2026, 4))).toEqual({ from: "2026-03-29", through: "2026-04-04" });
    // Jan 1, 2027 is a Friday.
    expect(revenueRange("week", revenueMonthJumpAnchor(2027, 1))).toEqual({ from: "2026-12-27", through: "2027-01-02" });
  });

  test("day mode shows the 1st of the picked month", () => {
    expect(revenueRange("day", revenueMonthJumpAnchor(2026, 3))).toEqual({ from: "2026-03-01", through: "2026-03-01" });
  });

  test("clamps a month outside 1 to 12", () => {
    expect(revenueMonthJumpAnchor(2026, 0)).toBe("2026-01-01");
    expect(revenueMonthJumpAnchor(2026, 13)).toBe("2026-12-01");
  });
});

describe("revenueMonthOf", () => {
  test("reads the year and month of a day", () => {
    expect(revenueMonthOf("2026-12-31")).toEqual({ year: 2026, month: 12 });
    expect(revenueMonthOf("2027-01-01")).toEqual({ year: 2027, month: 1 });
  });
});

describe("Payments calendar label", () => {
  const src = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
  test("the date label opens the month/year popover and Prev, Next and Today stay", () => {
    expect(src).toContain("<MonthJumpPicker");
    expect(src).toContain("onJump={(next) => setDay(next)}");
    expect(src).toContain('data-testid="week-calendar-prev"');
    expect(src).toContain('data-testid="week-calendar-next"');
    expect(src).toContain('data-testid="week-calendar-this"');
    expect(src).toContain("grid-cols-4");
  });
});
