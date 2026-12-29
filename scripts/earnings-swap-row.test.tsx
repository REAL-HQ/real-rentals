/**
 * Earnings > Month > By Vehicle marks both cars of a completed swap (Dolmar, Dec 25 2026):
 * a Swap tag, Returned/Swapped under Projected Net, and a hover with the renter's combined nets.
 * Goal math stays per car, prorated by in-fleet days, with the swap day on one car only.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultVehicleTableScope, vehicleTablePeriod } from "../src/lib/by-vehicle-period";
import { periodSwapsByCar, swapCellText, swapProjectedTip } from "../src/lib/earnings-swap-row";
import { overviewMonthShare } from "../src/lib/overview-car-share";
import { periodFixedCosts } from "../src/lib/fixed-cost-period";
import { rentedDaysAndRates } from "../src/lib/fleet-performance";
import { remainingFixedCentsForCar } from "../src/lib/earnings-metrics";
import { ProjectedNetCell, SwapTag, goalGap, swapTagLabel, swapTipFor } from "../src/components/admin/OwnerPnlPanel";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import type { EarningsMetrics } from "../src/lib/earnings-metrics";
import type { FixedCostVehicle } from "../src/lib/fixed-costs";

const TODAY = "2026-12-24";
const DEC = vehicleTablePeriod(defaultVehicleTableScope(TODAY), TODAY);
const FROM = "2026-12-01";
const END = "2026-12-31";
const GOAL = 100_000;

const ED40NC = "car-ed40nc";
const EP45AY = "car-ep45ay";
const SIVZ89 = "car-sivz89";
const EP79AY = "car-ep79ay";
const XLK331 = "car-xlk331";

const lisetteSwap = {
  rentalId: "rent-lisette",
  fromVehicleId: ED40NC,
  toVehicleId: EP45AY,
  completedAt: "2026-12-23T19:09:00.000Z",
};
const kameronSwap = {
  rentalId: "rent-kameron",
  fromVehicleId: SIVZ89,
  toVehicleId: EP79AY,
  completedAt: "2026-12-23T19:09:00.000Z",
};

const directory = {
  people: [
    { driverId: "lisette", name: "Lisette Ponce" },
    { driverId: "kameron", name: "Kameron Atkinson" },
  ],
  rentals: [
    { id: "rent-lisette", vehicleId: EP45AY, customerId: null, subscriptionId: null, driverId: "lisette", startDate: "2026-11-27", status: "active" },
    { id: "rent-kameron", vehicleId: EP79AY, customerId: null, subscriptionId: null, driverId: "kameron", startDate: "2026-12-15", status: "active" },
  ],
  swaps: [lisetteSwap, kameronSwap],
};

const cars = [
  { id: ED40NC, plate: "ED40NC", label: "2015 Ford Fusion" },
  { id: EP45AY, plate: "EP45AY", label: "2015 Ford Fusion" },
  { id: SIVZ89, plate: "SIVZ89", label: "2013 Ford Fusion" },
  { id: EP79AY, plate: "EP79AY", label: "2016 Ford Explorer" },
];

function metrics(actual: number, projected: number): EarningsMetrics {
  return {
    revenueCents: 0,
    expensesCents: 0,
    actualNetCents: actual,
    upcomingCents: 0,
    overdueCents: 0,
    projectedRevenueCents: 0,
    projectedExpensesCents: 0,
    projectedNetCents: projected,
    vehicleExpenseCents: 0,
    fixedCents: 0,
    companyCents: 0,
    remainingFixedCents: 0,
    reimbursableCents: 0,
  };
}

describe("swap marks on both cars", () => {
  test("December swaps mark the car left and the car moved into", () => {
    const marks = periodSwapsByCar(directory, FROM, END);
    expect(marks.get(ED40NC)).toMatchObject({ role: "out", on: "2026-12-23", otherVehicleId: EP45AY, renterName: "Lisette Ponce" });
    expect(marks.get(EP45AY)).toMatchObject({ role: "in", on: "2026-12-23", otherVehicleId: ED40NC, renterName: "Lisette Ponce" });
    expect(swapCellText(marks.get(EP45AY)!)).toBe("Swapped Dec 23");
    expect(swapCellText(marks.get(EP79AY)!)).toBe("Swapped Dec 23");
    expect(marks.get(SIVZ89)).toMatchObject({ role: "out", on: "2026-12-23", otherVehicleId: EP79AY, renterName: "Kameron Atkinson" });
    expect(marks.get(EP79AY)).toMatchObject({ role: "in", on: "2026-12-23", otherVehicleId: SIVZ89, renterName: "Kameron Atkinson" });
    expect(marks.get(XLK331)).toBeUndefined();
  });

  test("a swap-out car that later got a new renter still shows Returned", () => {
    const marks = periodSwapsByCar({
      ...directory,
      rentals: [
        ...directory.rentals,
        { id: "rent-next", vehicleId: ED40NC, customerId: null, subscriptionId: null, driverId: "next", startDate: "2026-12-28", status: "active" },
      ],
    }, FROM, END);
    expect(swapCellText(marks.get(ED40NC)!)).toBe("Returned Dec 23");
  });

  test("a car swapped in and later swapped out shows Returned", () => {
    const marks = periodSwapsByCar({
      people: directory.people,
      rentals: directory.rentals,
      swaps: [
        { rentalId: "rent-lisette", fromVehicleId: ED40NC, toVehicleId: EP45AY, completedAt: "2026-12-10T15:00:00.000Z" },
        { rentalId: "rent-other", fromVehicleId: EP45AY, toVehicleId: XLK331, completedAt: "2026-12-20T15:00:00.000Z" },
      ],
    }, FROM, END);
    expect(marks.get(EP45AY)?.role).toBe("out");
    expect(swapCellText(marks.get(EP45AY)!)).toBe("Returned Dec 20");
  });
});

describe("Swap tag, Returned/Swapped labels, and tooltip totals", () => {
  test("the Vehicle cell keeps Swap on one line with the title", () => {
    const html = renderToStaticMarkup(<SwapTag />);
    expect(html).toContain('data-testid="pnl-car-swap"');
    expect(html).toContain(">Swap<");
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("shrink-0");
    expect(html).not.toContain("—");
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("titleExtra={row.periodSwap ? <SwapTag role={row.periodSwap.role} /> : null}");
    const cell = readFileSync(new URL("../src/components/admin/VehicleCell.tsx", import.meta.url), "utf8");
    expect(cell).toContain('className="flex min-w-0 items-center gap-1.5"');
    expect(cell).toContain("{titleExtra}");
  });

  test("the car swapped into keeps Swap and the previous returned car reads Returned", () => {
    expect(swapTagLabel("in")).toBe("Swap");
    expect(swapTagLabel("out")).toBe("Returned");
    expect(swapTagLabel(null)).toBe("Swap");
    const marks = periodSwapsByCar(directory, FROM, END);
    const into = renderToStaticMarkup(<SwapTag role={marks.get(EP45AY)!.role} />);
    const back = renderToStaticMarkup(<SwapTag role={marks.get(ED40NC)!.role} />);
    expect(into).toContain(">Swap<");
    expect(into).not.toContain("Returned");
    expect(back).toContain(">Returned<");
    expect(back).not.toContain(">Swap<");
    // Same pill on both rows: only the word changes.
    const pill = (html: string) => html.match(/class="([^"]*)"/)?.[1];
    expect(pill(back)).toBe(pill(into));
    expect(back).toContain("rounded-full");
    expect(back).toContain("whitespace-nowrap");
    expect(swapCellText(marks.get(ED40NC)!)).toBe("Returned Dec 23");
  });

  test("buildOwnerPnlView marks both swap cars and leaves revenue on the car that earned it", () => {
    const dir: OwnerPnlDirectory = {
      payments: [
        { id: "before", vehicleId: ED40NC, driverId: "lisette", rentalId: "rent-lisette", type: "rent", status: "paid", paymentMethod: "zelle", amount: "350.00", paidDate: "2026-12-18", paymentIntentId: null, invoiceId: null, subscriptionId: null },
        { id: "after", vehicleId: EP45AY, driverId: "lisette", rentalId: "rent-lisette", type: "rent", status: "paid", paymentMethod: "zelle", amount: "350.00", paidDate: "2026-12-24", paymentIntentId: null, invoiceId: null, subscriptionId: null },
      ],
      rentals: directory.rentals as OwnerPnlDirectory["rentals"],
      expenses: [],
      maintenance: [],
      refunds: [],
      people: directory.people,
      vehicles: [
        { id: ED40NC, year: 2015, make: "Ford", model: "Fusion", licensePlate: "ED40NC", status: "available", createdAt: "2026-10-01T12:00:00Z" },
        { id: EP45AY, year: 2015, make: "Ford", model: "Fusion", licensePlate: "EP45AY", status: "rented", createdAt: "2026-12-22T16:00:00Z" },
      ],
      swaps: [lisetteSwap],
    };
    const range = resolvePnlRange({ preset: "this_month", now: new Date("2026-12-24T15:00:00Z") })!;
    const view = buildOwnerPnlView({ directory: dir, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
    const oldCar = view.cars.find((row) => row.id === ED40NC)!;
    const newCar = view.cars.find((row) => row.id === EP45AY)!;
    expect(oldCar.periodSwap).toMatchObject({ role: "out", on: "2026-12-23", otherVehicleId: EP45AY });
    expect(newCar.periodSwap).toMatchObject({ role: "in", on: "2026-12-23", otherVehicleId: ED40NC });
    expect(oldCar.revenueCents).toBe(35_000);
    expect(newCar.revenueCents).toBe(35_000);
    expect(oldCar.revenueCents + newCar.revenueCents).toBe(70_000);
    expect(view.current.revenueCents).toBe(70_000);
  });

  test("a new swap-in car shows Swapped Dec 23 in place of Started Dec 22", () => {
    const mark = periodSwapsByCar(directory, FROM, END).get(EP45AY)!;
    const html = renderToStaticMarkup(
      <ProjectedNetCell
        projected={{ netCents: 21_403, goalCents: 32_258, goalOverridden: false, status: "below" }}
        period={DEC}
        firstRentedDay="2026-12-23"
        createdAt="2026-12-22T15:00:00.000Z"
        periodSwap={mark}
        swapTip="Lisette Ponce moved from ED40NC to EP45AY on Dec 23. Combined Actual Net $839.50. Combined Projected Net $839.50."
      />,
    );
    expect(html).toContain(">Swapped Dec 23<");
    expect(html).toContain("whitespace-nowrap");
    expect(html).not.toContain(">In Dec 23<");
    expect(html).not.toContain("Started Dec 22");
    expect(html).toContain("Lisette Ponce moved from ED40NC to EP45AY on Dec 23.");
    expect(html).toContain("Combined Actual Net $839.50.");
    expect(html).toContain("Combined Projected Net $839.50.");
    expect(html).not.toContain("—");
  });

  test("a swap-out car shows Returned Dec 23 and keeps its shortfall against the full-month goal", () => {
    const mark = periodSwapsByCar(directory, FROM, END).get(ED40NC)!;
    const projected = { netCents: 62_547, goalCents: GOAL, goalOverridden: false, status: "below" as const };
    const gap = goalGap(projected)!;
    expect(gap.text).toBe("$374.53 short");
    expect(62_547 + 37_453).toBe(GOAL);
    const html = renderToStaticMarkup(
      <ProjectedNetCell
        projected={projected}
        period={DEC}
        firstRentedDay={FROM}
        periodSwap={mark}
        swapTip="Lisette Ponce moved from ED40NC to EP45AY on Dec 23. Combined Actual Net $839.50. Combined Projected Net $839.50."
      />,
    );
    expect(html).toContain(">Returned Dec 23<");
    expect(html).toContain("$374.53 short");
    expect(html).toContain("whitespace-nowrap");
    expect(html).not.toContain("Started");
    expect(html).not.toContain(">Out Dec 23<");
  });

  test("the hover adds both cars' Actual Net and Projected Net", () => {
    const marks = periodSwapsByCar(directory, FROM, END);
    const rows = [
      { car: cars[0]!, metrics: metrics(62_547, 62_547), periodSwap: marks.get(ED40NC) },
      { car: cars[1]!, metrics: metrics(21_403, 21_403), periodSwap: marks.get(EP45AY) },
    ];
    const tip = swapTipFor({ id: ED40NC, periodSwap: marks.get(ED40NC), metrics: rows[0]!.metrics }, rows);
    expect(tip).toBe("Lisette Ponce moved from ED40NC to EP45AY on Dec 23. Combined Actual Net $839.50. Combined Projected Net $839.50.");
    const inbound = swapProjectedTip({
      mark: marks.get(EP45AY)!,
      vehicleId: EP45AY,
      cars,
      actualNetCents: 21_403,
      projectedNetCents: 56_403,
      otherActualNetCents: 62_547,
      otherProjectedNetCents: 62_547,
    });
    expect(inbound).toContain("moved from ED40NC to EP45AY on Dec 23.");
    expect(inbound).toContain("Combined Actual Net $839.50.");
    expect(inbound).toContain("Combined Projected Net $1,189.50.");
  });

  test("Week view keeps the Swap mark off the Projected Net line", () => {
    const week = vehicleTablePeriod({ ...defaultVehicleTableScope(TODAY), view: "week" }, TODAY);
    const html = renderToStaticMarkup(
      <ProjectedNetCell
        projected={{ netCents: 21_403, goalCents: 32_258, goalOverridden: false, status: "below" }}
        period={week}
        periodSwap={periodSwapsByCar(directory, FROM, END).get(EP45AY)}
      />,
    );
    expect(html).not.toContain("In Dec 23");
    expect(html).not.toContain("Swapped Dec 23");
    expect(html).not.toContain("Returned Dec 23");
    expect(html).not.toContain("Out Dec 23");
  });
});

describe("swap-row goal and day consistency", () => {
  const fleet: FixedCostVehicle[] = [
    { id: ED40NC, year: 2015, make: "Ford", model: "Fusion", license_plate: "ED40NC", vin: "VINED40NC", status: "available", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
    { id: EP45AY, year: 2015, make: "Ford", model: "Fusion", license_plate: "EP45AY", vin: "VINEP45AY", status: "rented", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
    { id: SIVZ89, year: 2013, make: "Ford", model: "Fusion", license_plate: "SIVZ89", vin: "VINSIVZ89", status: "available", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
    { id: EP79AY, year: 2016, make: "Ford", model: "Explorer", license_plate: "EP79AY", vin: "VINEP79AY", status: "rented", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
  ];

  test("the swap day belongs to the new car only, and rented days do not overlap", () => {
    const { days } = rentedDaysAndRates(
      [
        { id: "rent-lisette", vehicle_id: EP45AY, status: "active", start_date: "2026-11-27", weekly_rate: 350 },
        { id: "rent-kameron", vehicle_id: EP79AY, status: "active", start_date: "2026-12-15", weekly_rate: 400 },
      ],
      { from: FROM, through: TODAY },
      TODAY,
      [
        { rental_id: "rent-lisette", from_vehicle_id: ED40NC, to_vehicle_id: EP45AY, completed_at: lisetteSwap.completedAt },
        { rental_id: "rent-kameron", from_vehicle_id: SIVZ89, to_vehicle_id: EP79AY, completed_at: kameronSwap.completedAt },
      ],
    );
    expect(days.get(ED40NC)?.has("2026-12-22")).toBe(true);
    expect(days.get(ED40NC)?.has("2026-12-23")).toBe(false);
    expect(days.get(EP45AY)?.has("2026-12-22")).toBe(false);
    expect(days.get(EP45AY)?.has("2026-12-23")).toBe(true);
    expect([...(days.get(ED40NC) ?? [])].filter((day) => days.get(EP45AY)?.has(day))).toEqual([]);
    expect(days.get(SIVZ89)?.has("2026-12-23")).toBe(false);
    expect(days.get(EP79AY)?.has("2026-12-23")).toBe(true);
  });

  test("renter insurance is on one car each day, the two cars add up to the rental's days, and the rest of the month is overhead", () => {
    const period = periodFixedCosts({
      month: "2026-12",
      from: FROM,
      through: END,
      vehicles: fleet,
      cars: fleet.map((car) => ({ vehicleId: car.id, gps: 10, status: car.status, createdAt: car.created_at })),
      fleetMonthly: 0,
      fleetNotes: null,
      renterPolicies: [
        { rentalId: "rent-lisette", monthly: 310 },
        { rentalId: "rent-kameron", monthly: 310 },
      ],
      rentals: [
        { id: "rent-lisette", vehicleId: EP45AY, startDate: "2026-11-27", endDate: null, status: "active" },
        { id: "rent-kameron", vehicleId: EP79AY, startDate: "2026-12-15", endDate: null, status: "active" },
      ],
      swaps: [lisetteSwap, kameronSwap],
      spareMonthly: 0,
    });
    const lisette = period.byCar[ED40NC]!.renter + period.byCar[EP45AY]!.renter;
    const kameron = period.byCar[SIVZ89]!.renter + period.byCar[EP79AY]!.renter;
    expect(Math.round(lisette * 100)).toBe(31_000);
    expect(Math.round(kameron * 100)).toBe(Math.round(310 * (17 / 31) * 100));
    expect(period.byCar[ED40NC]!.renter).toBeGreaterThan(0);
    expect(period.byCar[EP45AY]!.renter).toBeGreaterThan(0);
    // Dec 1-14, before Kameron's rental starts, is still a billed policy day: overhead, so cars + overhead = Monthly Fixed.
    expect(period.overheadCommercial).toBe(Math.round(310 * (14 / 31) * 100) / 100);
    expect(Math.round((lisette + kameron + period.overheadCommercial) * 100)).toBe(62_000);
  });

  test("each car's goal stays prorated by in-fleet days, and short/over matches Projected Net minus that goal", () => {
    const oldShare = overviewMonthShare({ month: "2026-12", createdAt: "2026-10-01T12:00:00Z", status: "available" });
    const newShare = overviewMonthShare({ month: "2026-12", createdAt: "2026-12-22T16:00:00Z", status: "rented" });
    expect(oldShare).toBe(1);
    expect(newShare).toBe(10 / 31);
    const oldGoal = Math.round(GOAL * oldShare);
    const newGoal = Math.round(GOAL * newShare);
    expect(oldGoal).toBe(100_000);
    expect(newGoal).toBe(32_258);
    const out = goalGap({ netCents: 62_547, goalCents: oldGoal })!;
    const inn = goalGap({ netCents: 21_403, goalCents: newGoal })!;
    expect(out).toEqual({ text: "$374.53 short", met: false });
    expect(inn).toEqual({ text: "$108.55 short", met: false });
    expect(62_547 - oldGoal).toBe(-37_453);
    expect(21_403 - newGoal).toBe(-10_855);
  });

  test("December remaining fixed costs are already in the month, so Projected Net uses the same full-month costs as Actual Net", () => {
    const scope = { fromMonth: "2026-12", endMonth: "2026-12", today: TODAY };
    const oldCar = { inFleet: true, vehicleStatus: "available", createdAt: "2026-10-01T12:00:00Z", fixedMonthly: { gpsCents: 1000, commercialCents: 6633, renterCents: 0 } };
    const newCar = { inFleet: true, vehicleStatus: "rented", createdAt: "2026-12-22T16:00:00Z", fixedMonthly: { gpsCents: 1000, commercialCents: 6633, renterCents: 31_000 } };
    expect(remainingFixedCentsForCar(oldCar, scope)).toBe(0);
    expect(remainingFixedCentsForCar(newCar, scope)).toBe(0);
  });
});
