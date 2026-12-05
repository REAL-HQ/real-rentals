/**
 * Empty months on the earnings bars hide the tooltip and the hover band.
 * A month has data when any series is a finite number other than zero.
 */
import { describe, expect, test } from "bun:test";
import { monthHasData } from "../src/lib/chart-month";

const series = ["rent", "reservation", "reimbursements", "other", "upcoming", "overdue"] as const;

describe("monthHasData", () => {
  test("an all-zero month, including upcoming and overdue, is empty", () => {
    expect(monthHasData({ rent: 0, reservation: 0, reimbursements: 0, other: 0, upcoming: 0, overdue: 0 }, series)).toBe(false);
  });

  test("null, missing and non-finite series are empty", () => {
    expect(monthHasData(null, series)).toBe(false);
    expect(monthHasData(undefined, series)).toBe(false);
    expect(monthHasData({}, series)).toBe(false);
    expect(monthHasData({ rent: null, reservation: undefined, upcoming: null, overdue: null }, series)).toBe(false);
    expect(monthHasData({ rent: 0, upcoming: null, overdue: undefined }, series)).toBe(false);
    expect(monthHasData({ rent: Number.NaN, upcoming: Number.POSITIVE_INFINITY }, series)).toBe(false);
    expect(monthHasData({ label: "Mar", month: "2026-03" }, series)).toBe(false);
  });

  test("any non-zero series, including only upcoming or overdue, counts", () => {
    expect(monthHasData({ rent: 1, reservation: 0, reimbursements: 0, other: 0, upcoming: 0, overdue: 0 }, series)).toBe(true);
    expect(monthHasData({ rent: 0, reservation: 0, reimbursements: 0, other: 0, upcoming: 500, overdue: 0 }, series)).toBe(true);
    expect(monthHasData({ rent: 0, upcoming: 0, overdue: 250 }, series)).toBe(true);
    expect(monthHasData({ reimbursements: -100 }, series)).toBe(true);
    expect(monthHasData({ shareCents: 0 }, ["shareCents"])).toBe(false);
    expect(monthHasData({ shareCents: 100 }, ["shareCents"])).toBe(true);
  });
});
