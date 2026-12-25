/**
 * Earnings > Month > By Vehicle says why a car's month is partial (Dolmar, Dec 17 and Dec 24 2026):
 * a mid-month rental, a mid-month fleet add, or a mid-month swap onto the car.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultVehicleTableScope, vehicleTablePeriod } from "../src/lib/by-vehicle-period";
import {
  carPartialMonthStart,
  firstRentedDayInRange,
  partialMonthGoalReason,
  type MonthRental,
  type MonthSwap,
} from "../src/lib/partial-month-goal";
import { ProjectedNetCell } from "../src/components/admin/OwnerPnlPanel";

const TODAY = "2026-12-17";
const BASE = defaultVehicleTableScope(TODAY);
const P = (patch: Partial<typeof BASE>) => vehicleTablePeriod({ ...BASE, ...patch }, TODAY);
const DEC = P({});
const FROM = "2026-12-01";
const END = "2026-12-31";
const GOAL = 100_000;
const CAR = "car-sivz89";
const rental = (patch: Partial<MonthRental>): MonthRental => ({
  vehicleId: CAR,
  status: "active",
  startDate: "2026-12-15",
  endDate: null,
  ...patch,
});
const reasonFor = (
  rentals: MonthRental[],
  netCents: number,
  period = DEC,
  createdAt?: string | null,
  swaps: MonthSwap[] = [],
) =>
  partialMonthGoalReason({
    period,
    firstRentedDay: firstRentedDayInRange(rentals, CAR, FROM, END, swaps),
    createdAt,
    netCents,
    goalCents: GOAL,
  });

describe("mid-month start explains a partial month", () => {
  test("a car that went out Dec 15 and is projected short is flagged with Dec 15", () => {
    expect(DEC.kind).toBe("month");
    const reason = reasonFor([rental({})], 96_201);
    expect(reason).toEqual({
      startedOn: "2026-12-15",
      cellText: "Started Dec 15",
      tip: "Reason: Started mid-month on Dec 15, 2026, so this car does not have a full month of income.",
    });
  });

  test("a car out on the 1st, or since last month, is not a mid-month start", () => {
    expect(reasonFor([rental({ startDate: "2026-12-01" })], 96_201)).toBeNull();
    expect(reasonFor([rental({ startDate: "2026-10-20" })], 96_201)).toBeNull();
    expect(firstRentedDayInRange([rental({ startDate: "2026-10-20" })], CAR, FROM, END)).toBe(FROM);
  });

  test("a car swapped mid-month (Dec 1-10 with one renter, Dec 15 with the next) is not flagged", () => {
    const rentals = [
      rental({ status: "returned", startDate: "2026-11-24", endDate: "2026-12-10" }),
      rental({ startDate: "2026-12-15" }),
    ];
    expect(firstRentedDayInRange(rentals, CAR, FROM, END)).toBe(FROM);
    expect(reasonFor(rentals, 80_000)).toBeNull();
  });

  test("an earlier rental that also started mid-month is the start date", () => {
    const rentals = [
      rental({ status: "completed", startDate: "2026-12-05", endDate: "2026-12-10" }),
      rental({ startDate: "2026-12-15" }),
    ];
    expect(reasonFor(rentals, 80_000)?.startedOn).toBe("2026-12-05");
  });

  test("a mid-month start that still beats the goal still shows Started", () => {
    expect(reasonFor([rental({})], 100_000)?.startedOn).toBe("2026-12-15");
    expect(reasonFor([rental({})], 121_941)?.cellText).toBe("Started Dec 15");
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
    for (const period of [
      P({ view: "week" }),
      P({ view: "year" }),
      P({ allTime: true }),
      P({ view: "day" }),
    ]) {
      expect(reasonFor([rental({})], 1_000, period)).toBeNull();
    }
  });

  test("a car with no rental in the month and no mid-month add gets no reason", () => {
    expect(reasonFor([rental({ startDate: "2027-01-05" })], 50_000)).toBeNull();
    expect(reasonFor([], 50_000)).toBeNull();
    expect(
      partialMonthGoalReason({
        period: DEC,
        firstRentedDay: "2026-12-15",
        netCents: null,
        goalCents: GOAL,
      }),
    ).toBeNull();
  });

  test("the cell shows Started Dec 15 under the short line, and the hover gives the reason", () => {
    const projected = {
      netCents: 96_201,
      goalCents: GOAL,
      goalOverridden: false,
      status: "below" as const,
    };
    const html = renderToStaticMarkup(
      <ProjectedNetCell projected={projected} period={DEC} firstRentedDay="2026-12-15" />,
    );
    expect(html).toContain("$37.99 short");
    expect(html).toContain('data-testid="pnl-car-goal-reason"');
    expect(html).toContain(">Started Dec 15<");
    expect(html).toContain(
      "$37.99 short of the goal. Reason: Started mid-month on Dec 15, 2026, so this car does not have a full month of income.",
    );
    expect(html).not.toContain("—");
    const full = renderToStaticMarkup(
      <ProjectedNetCell projected={projected} period={DEC} firstRentedDay="2026-12-01" />,
    );
    expect(full).not.toContain("pnl-car-goal-reason");
    expect(full).not.toContain("Reason:");
  });
});

describe("Dec 24 Overview: mid-month adds, swaps and cars ahead of goal", () => {
  const EP79AY = "car-ep79ay";
  const EP45AY = "car-ep45ay";
  const XLK331 = "car-xlk331";
  const SIVZ89 = "car-sivz89";
  const ED40NC = "car-ed40nc";
  const createdDec22 = "2026-12-22T15:00:00.000Z";

  test("EP79AY beat its prorated goal and still shows Started Dec 22", () => {
    const rentals: MonthRental[] = [
      {
        id: "rent-kameron",
        vehicleId: EP79AY,
        status: "active",
        startDate: "2026-12-15",
        endDate: null,
      },
    ];
    const swaps: MonthSwap[] = [
      {
        rentalId: "rent-kameron",
        fromVehicleId: SIVZ89,
        toVehicleId: EP79AY,
        completedAt: "2026-12-23T16:00:00.000Z",
      },
    ];
    const first = firstRentedDayInRange(rentals, EP79AY, FROM, END, swaps);
    expect(first).toBe("2026-12-23");
    expect(
      carPartialMonthStart({
        createdAt: createdDec22,
        firstRentedDay: first,
        from: FROM,
        through: END,
      }),
    ).toBe("2026-12-22");
    const reason = partialMonthGoalReason({
      period: DEC,
      firstRentedDay: first,
      createdAt: createdDec22,
      netCents: 77_759,
      goalCents: 32_258,
    });
    expect(reason?.cellText).toBe("Started Dec 22");
    const html = renderToStaticMarkup(
      <ProjectedNetCell
        projected={{ netCents: 77_759, goalCents: 32_258, goalOverridden: false, status: "met" }}
        period={DEC}
        firstRentedDay={first}
        createdAt={createdDec22}
      />,
    );
    expect(html).toContain("+$455.01");
    expect(html).toContain(">Started Dec 22<");
  });

  test("EP45AY uses the fleet add date, not Lisette's Nov 27 start on ED40NC", () => {
    const rentals: MonthRental[] = [
      {
        id: "rent-lisette",
        vehicleId: EP45AY,
        status: "active",
        startDate: "2026-11-27",
        endDate: null,
      },
    ];
    const swaps: MonthSwap[] = [
      {
        rentalId: "rent-lisette",
        fromVehicleId: ED40NC,
        toVehicleId: EP45AY,
        completedAt: "2026-12-23T18:00:00.000Z",
      },
    ];
    expect(firstRentedDayInRange(rentals, EP45AY, FROM, END)).toBe(FROM);
    const first = firstRentedDayInRange(rentals, EP45AY, FROM, END, swaps);
    expect(first).toBe("2026-12-23");
    const reason = partialMonthGoalReason({
      period: DEC,
      firstRentedDay: first,
      createdAt: createdDec22,
      netCents: 28_052,
      goalCents: 32_258,
    });
    expect(reason?.startedOn).toBe("2026-12-22");
    expect(reason?.cellText).toBe("Started Dec 22");
  });

  test("XLK331 was added Dec 22 and is unassigned, so Started Dec 22 still shows", () => {
    expect(firstRentedDayInRange([], XLK331, FROM, END)).toBeNull();
    const reason = partialMonthGoalReason({
      period: DEC,
      firstRentedDay: null,
      createdAt: createdDec22,
      netCents: -13_376,
      goalCents: 32_258,
    });
    expect(reason?.cellText).toBe("Started Dec 22");
    const html = renderToStaticMarkup(
      <ProjectedNetCell
        projected={{ netCents: -13_376, goalCents: 32_258, goalOverridden: false, status: "below" }}
        period={DEC}
        firstRentedDay={null}
        createdAt={createdDec22}
      />,
    );
    expect(html).toContain("$456.34 short");
    expect(html).toContain(">Started Dec 22<");
  });

  test("the outgoing car keeps Dec 1 when the renter was already on it that day", () => {
    const rentals: MonthRental[] = [
      {
        id: "rent-lisette",
        vehicleId: EP45AY,
        status: "active",
        startDate: "2026-11-27",
        endDate: null,
      },
    ];
    const swaps: MonthSwap[] = [
      {
        rentalId: "rent-lisette",
        fromVehicleId: ED40NC,
        toVehicleId: EP45AY,
        completedAt: "2026-12-23T18:00:00.000Z",
      },
    ];
    expect(firstRentedDayInRange(rentals, ED40NC, FROM, END, swaps)).toBe(FROM);
  });
});
