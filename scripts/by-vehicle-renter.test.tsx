/**
 * Earnings > By Vehicle first column: plate · VIN last 6, renter · tenure,
 * mid-period turnover, and Unassigned. Run: bun test scripts/by-vehicle-renter.test.tsx
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { rentalTenureLabel, weeksIn } from "../src/lib/active-rentals";
import { periodRentersByCar, plateVinLine, previousRentersLabel } from "../src/lib/by-vehicle-renter";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { CurrentRenter, searchCarRows } from "../src/components/admin/OwnerPnlPanel";
import { vehicleCellParts } from "../src/lib/vehicle-cell";

const TODAY = "2026-12-19";
const people = [
  { driverId: "d1", name: "Damon T Sykes" },
  { driverId: "d2", name: "Prior Driver" },
  { driverId: "d3", name: "Older Driver" },
];
const rental = (id: string, vehicleId: string, driverId: string, status: string, startDate: string, endDate: string | null = null) => ({
  id, vehicleId, customerId: null, subscriptionId: null, driverId, applicationId: `app-${driverId}`, status, startDate, endDate,
});

describe("rentalTenureLabel matches Bookings day counts", () => {
  test("whole weeks use the same floor as weeksIn", () => {
    expect(weeksIn("2026-10-24", TODAY)).toBe(8);
    expect(rentalTenureLabel("2026-10-24", TODAY)).toBe("8 wks (2 mos)");
    expect(rentalTenureLabel("2026-12-12", TODAY)).toBe("1 wk");
    expect(rentalTenureLabel("2026-12-18", TODAY)).toBe("1 day");
    expect(rentalTenureLabel("2026-12-16", TODAY)).toBe("3 days");
    expect(rentalTenureLabel("2026-12-19", TODAY)).toBe("0 days");
  });
});

describe("plateVinLine", () => {
  test("joins plate and last 6, and never leaves a dangling separator", () => {
    expect(plateVinLine("CZO6DA", "123456")).toBe("CZO6DA · 123456");
    expect(plateVinLine("CZO6DA", null)).toBe("CZO6DA");
    expect(plateVinLine(null, "123456")).toBe("123456");
    expect(plateVinLine("", "")).toBeNull();
    expect(plateVinLine("  ", null)).toBeNull();
  });
  test("vehicleCellParts still exposes last 6 for the compact line", () => {
    const parts = vehicleCellParts({ year: 2014, make: "Ford", model: "Fusion", plate: "CZO6DA", vin: "1FADP3F2XDL123456" });
    expect(parts.title).toBe("2014 Ford Fusion");
    expect(plateVinLine(parts.plate, parts.vinLast6)).toBe("CZO6DA · 123456");
    expect(plateVinLine(vehicleCellParts({ year: 2014, make: "Ford", model: "Fusion", plate: "CZO6DA" }).plate, null)).toBe("CZO6DA");
  });
});

describe("periodRentersByCar", () => {
  test("an active renter carries name and tenure", () => {
    const map = periodRentersByCar({
      people,
      rentals: [rental("r1", "v1", "d1", "active", "2026-10-24")] as OwnerPnlDirectory["rentals"],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.get("v1")).toEqual({
      name: "Damon T Sykes",
      applicationId: "app-d1",
      rentalId: "r1",
      tenure: "8 wks (2 mos)",
      previousCount: 0,
      previousNames: [],
    });
  });

  test("a mid-month turnover shows the current renter and +1 prev", () => {
    const map = periodRentersByCar({
      people,
      rentals: [
        rental("r1", "v1", "d2", "completed", "2026-11-01", "2026-12-10"),
        rental("r2", "v1", "d1", "active", "2026-12-11"),
      ] as OwnerPnlDirectory["rentals"],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.get("v1")?.name).toBe("Damon T Sykes");
    expect(map.get("v1")?.tenure).toBe("1 wk");
    expect(map.get("v1")?.previousCount).toBe(1);
    expect(previousRentersLabel(map.get("v1")!.previousCount)).toBe("+1 prev");
  });

  test("two earlier renters read +2 prev", () => {
    const map = periodRentersByCar({
      people,
      rentals: [
        rental("r1", "v1", "d3", "completed", "2026-12-01", "2026-12-05"),
        rental("r2", "v1", "d2", "completed", "2026-12-06", "2026-12-10"),
        rental("r3", "v1", "d1", "active", "2026-12-11"),
      ] as OwnerPnlDirectory["rentals"],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.get("v1")?.previousCount).toBe(2);
    expect(previousRentersLabel(2)).toBe("+2 prev");
    expect(map.get("v1")?.previousNames.sort()).toEqual(["Older Driver", "Prior Driver"]);
  });

  test("a swap puts the renter on the car they had that day", () => {
    const map = periodRentersByCar({
      people,
      rentals: [rental("r1", "v2", "d1", "active", "2026-12-01")] as OwnerPnlDirectory["rentals"],
      swaps: [{ rentalId: "r1", fromVehicleId: "v1", toVehicleId: "v2", status: "completed", completedAt: "2026-12-10T15:00:00Z" }],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.get("v1")?.name).toBe("Damon T Sykes");
    expect(map.get("v2")?.name).toBe("Damon T Sykes");
  });

  test("a swap freezes the old car duration and starts the new car on the swap date", () => {
    const today = "2026-12-24";
    const peopleSwap = [
      { driverId: "lisette", name: "Lisette Ponce" },
      { driverId: "kameron", name: "Kameron Atkinson" },
    ];
    const map = periodRentersByCar({
      people: peopleSwap,
      rentals: [
        rental("r-lisette", "ep45ay", "lisette", "active", "2026-11-27"),
        rental("r-kameron", "ep79ay", "kameron", "active", "2026-12-15"),
      ] as OwnerPnlDirectory["rentals"],
      swaps: [
        { rentalId: "r-lisette", fromVehicleId: "ed40nc", toVehicleId: "ep45ay", completedAt: "2026-12-23T19:09:00Z" },
        { rentalId: "r-kameron", fromVehicleId: "sivz89", toVehicleId: "ep79ay", completedAt: "2026-12-23T19:09:00Z" },
      ],
    }, "2026-12-01", today, today);
    expect(map.get("ed40nc")?.tenure).toBe("3 wks");
    expect(map.get("ep45ay")?.tenure).toBe("1 day");
    expect(map.get("sivz89")?.tenure).toBe("1 wk");
    expect(map.get("ep79ay")?.tenure).toBe("1 day");
  });

  test("a rental with no swap keeps the whole-rental tenure", () => {
    const map = periodRentersByCar({
      people,
      rentals: [rental("r1", "v1", "d1", "active", "2026-10-24")] as OwnerPnlDirectory["rentals"],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.get("v1")?.tenure).toBe("8 wks (2 mos)");
  });

  test("an idle car has no period renter", () => {
    const map = periodRentersByCar({
      people,
      rentals: [rental("r1", "v1", "d1", "completed", "2026-10-01", "2026-10-20")] as OwnerPnlDirectory["rentals"],
    }, "2026-12-01", TODAY, TODAY);
    expect(map.has("v1")).toBe(false);
  });
});

describe("By Vehicle row and cell", () => {
  test("buildOwnerPnlView stores the period renter without changing money fields", () => {
    const directory: OwnerPnlDirectory = {
      payments: [{ id: "p1", vehicleId: "v1", driverId: "d1", rentalId: "r1", type: "rent", status: "paid", paymentMethod: "zelle", amount: "350.00", paidDate: "2026-12-03", paymentIntentId: null, invoiceId: null, subscriptionId: null }] as OwnerPnlDirectory["payments"],
      rentals: [rental("r1", "v1", "d1", "active", "2026-10-24")] as OwnerPnlDirectory["rentals"],
      expenses: [], maintenance: [], refunds: [], people, purchases: [],
      vehicles: [
        { id: "v1", year: 2014, make: "Ford", model: "Fusion", licensePlate: "CZO6DA", vin: "1FADP3F2XDL123456" },
        { id: "v2", year: 2015, make: "Ford", model: "Fusion", licensePlate: "IDLE01", vin: "1FADP3F2XDL999999", status: "available" },
      ],
    };
    const range = resolvePnlRange({ preset: "this_month", now: new Date("2026-12-19T15:00:00Z") })!;
    const view = buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true })!;
    const busy = view.cars.find((row) => row.id === "v1")!;
    const idle = view.cars.find((row) => row.id === "v2");
    expect(busy.vinLast6).toBe("123456");
    expect(busy.periodRenter).toMatchObject({ name: "Damon T Sykes", tenure: "8 wks (2 mos)", previousCount: 0 });
    expect(busy.revenueCents).toBe(35_000);
    if (idle) expect(idle.periodRenter).toBeNull();
  });

  test("CurrentRenter markup covers active, turnover and idle", () => {
    const active = renderToStaticMarkup(<CurrentRenter renter={{ name: "Damon T Sykes", applicationId: null, tenure: "8 wks", previousCount: 0, previousNames: [] }} />);
    expect(active).toContain("Damon T Sykes");
    expect(active).toContain("8 wks");
    const turnover = renderToStaticMarkup(<CurrentRenter renter={{ name: "Damon T Sykes", applicationId: null, tenure: "1 wk", previousCount: 1, previousNames: ["Prior Driver"] }} />);
    expect(turnover).toContain("+1 prev");
    const many = renderToStaticMarkup(<CurrentRenter renter={{ name: "Damon T Sykes", applicationId: null, tenure: "1 wk", previousCount: 2, previousNames: ["A", "B"] }} />);
    expect(many).toContain("+2 prev");
    expect(renderToStaticMarkup(<CurrentRenter renter={null} />)).toContain("Unassigned");
  });

  test("search matches plate, VIN last 6 and renter name", () => {
    const rows = [
      { id: "v1", label: "2014 Ford Fusion", plate: "CZO6DA", vinLast6: "123456", periodRenter: { name: "Damon T Sykes", previousNames: [] as string[] } },
    ];
    expect(searchCarRows(rows, "fusion")).toHaveLength(1);
    expect(searchCarRows(rows, "czo6da")).toHaveLength(1);
    expect(searchCarRows(rows, "123456")).toHaveLength(1);
    expect(searchCarRows(rows, "damon")).toHaveLength(1);
    expect(searchCarRows(rows, "nobody")).toHaveLength(0);
  });
});
