/**
 * Earnings > Month > By Vehicle says why a car is short of its monthly net goal when its rental
 * started mid-month (Dolmar, Dec 17 2026): Kameron's SIVZ89 went out Dec 15, 2026, so it has no
 * full month of income and is projected $37.99 short of the $1,000 goal.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultVehicleTableScope, vehicleTablePeriod } from "../src/lib/by-vehicle-period";
import { firstRentedDayInRange, partialMonthGoalReason, type MonthRental } from "../src/lib/partial-month-goal";
import { ProjectedNetCell } from "../src/components/admin/OwnerPnlPanel";

const TODAY = "2026-12-17";
const BASE = defaultVehicleTableScope(TODAY);
const P = (patch: Partial<typeof BASE>) => vehicleTablePeriod({ ...BASE, ...patch }, TODAY);
const DEC = P({});
const FROM = "2026-12-01";
const END = "2026-12-31";
const GOAL = 100_000;
const CAR = "car-sivz89";
const rental = (patch: Partial<MonthRental>): MonthRental => ({ vehicleId: CAR, status: "active", startDate: "2026-12-15", endDate: null, ...patch });
const reasonFor = (rentals: MonthRental[], netCents: number, period = DEC) =>
  partialMonthGoalReason({ period, firstRentedDay: firstRentedDayInRange(rentals, CAR, FROM, END), netCents, goalCents: GOAL });

describe("mid-month start explains a short goal", () => {
  test("a car that went out Dec 15 and is projected short is flagged with Dec 15", () => {
    expect(DEC.kind).toBe("month");
    const reason = reasonFor([rental({})], 96_201);
    expect(reason).toEqual({
      startedOn: "2026-12-15",
      cellText: "Started Dec 15",
      tip: "Reason: Rental started mid-month on Dec 15, 2026, so this car does not have a full month of income.",
    });
  });

  test("a car out on the 1st, or since last month, is not a mid-month start", () => {
    expect(reasonFor([rental({ startDate: "2026-12-01" })], 96_201)).toBeNull();
    expect(reasonFor([rental({ startDate: "2026-10-20" })], 96_201)).toBeNull();
    expect(firstRentedDayInRange([rental({ startDate: "2026-10-20" })], CAR, FROM, END)).toBe(FROM);
  });

  test("a car swapped mid-month (Dec 1-10 with one renter, Dec 15 with the next) is not flagged", () => {
    const rentals = [rental({ status: "returned", startDate: "2026-11-24", endDate: "2026-12-10" }), rental({ startDate: "2026-12-15" })];
    expect(firstRentedDayInRange(rentals, CAR, FROM, END)).toBe(FROM);
    expect(reasonFor(rentals, 80_000)).toBeNull();
  });

  test("an earlier rental that also started mid-month is the start date", () => {
    const rentals = [rental({ status: "completed", startDate: "2026-12-05", endDate: "2026-12-10" }), rental({ startDate: "2026-12-15" })];
    expect(reasonFor(rentals, 80_000)?.startedOn).toBe("2026-12-05");
  });

  test("a mid-month start that still beats the goal is not short, so no reason", () => {
    expect(reasonFor([rental({})], 100_000)).toBeNull();
    expect(reasonFor([rental({})], 121_941)).toBeNull();
  });

  test("cancelled, void and reserved rentals are ignored when finding the first rental in the month", () => {
    const rentals = [
      rental({ status: "cancelled", startDate: "2026-12-01", endDate: "2026-12-14" }),
      rental({ status: "void", startDate: "2026-11-20", endDate: "2026-12-20" }),
      rental({ status: "reserved", startDate: "2026-12-02", endDate: null }),
      rental({ startDate: "2026-12-15" }),
      { vehicleId: "other-car", status: "active", startDate: "2026-11-01", endDate: null },
    ];
    expect(reasonFor(rentals, 96_201)?.startedOn).toBe("2026-12-15");
  });

  test("only Month view: Week, Year and All Time never show the reason", () => {
    for (const period of [P({ view: "week" }), P({ view: "year" }), P({ allTime: true }), P({ view: "day" })]) {
      expect(reasonFor([rental({})], 1_000, period)).toBeNull();
    }
  });

  test("a car with no rental in the month, or no projection, gets no reason", () => {
    expect(reasonFor([rental({ startDate: "2027-01-05" })], 50_000)).toBeNull();
    expect(reasonFor([], 50_000)).toBeNull();
    expect(partialMonthGoalReason({ period: DEC, firstRentedDay: "2026-12-15", netCents: null, goalCents: GOAL })).toBeNull();
  });

  test("the cell shows Started Dec 15 under the short line, and the hover gives the reason", () => {
    const projected = { netCents: 96_201, goalCents: GOAL, goalOverridden: false, status: "below" as const };
    const html = renderToStaticMarkup(<ProjectedNetCell projected={projected} period={DEC} firstRentedDay="2026-12-15" />);
    expect(html).toContain("$37.99 short");
    expect(html).toContain('data-testid="pnl-car-goal-reason"');
    expect(html).toContain(">Started Dec 15<");
    expect(html).toContain("$37.99 short of the goal. Reason: Rental started mid-month on Dec 15, 2026, so this car does not have a full month of income.");
    expect(html).not.toContain("—");
    const full = renderToStaticMarkup(<ProjectedNetCell projected={projected} period={DEC} firstRentedDay="2026-12-01" />);
    expect(full).not.toContain("pnl-car-goal-reason");
    expect(full).not.toContain("Reason:");
  });
});
