/**
 * Returning ("2nd Rental") and swapped renter tags (VIB-15).
 * Run: bun test scripts/renter-history.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildRenterHistory,
  hasRenterTag,
  lifetimeLine,
  ordinal,
  pastRentalLines,
  rentalTagLabel,
  swapLines,
  swapTagLabel,
  totalWeeksLine,
  type HistoryRental,
  type HistorySwap,
} from "../src/lib/renter-history";
import { sumDriverRevenue, sumRentalRevenue, formatRevenue } from "../src/lib/driver-revenue";
import { loadRenterHistory, vehicleHistoryLabel } from "../src/lib/renter-history.server";
import { RenterTags } from "../src/components/admin/RenterTags";

const TODAY = "2026-12-07";
const ADAM = "app-adam";
const JAMES = "app-james";
const labels = new Map([
  ["car-fusion13", "2013 Ford Fusion"],
  ["car-fusion15", "2015 Ford Fusion"],
  ["car-adam", "2014 Toyota Camry"],
]);

// Adam: rented Oct 15 to Oct 29 (closed), came back Dec 7.
const adamRentals: HistoryRental[] = [
  { id: "r-old", applicationId: ADAM, status: "closed", startDate: "2026-10-15", endDate: "2026-10-29", vehicleId: "car-adam", createdAt: "2026-11-10" },
  { id: "r-new", applicationId: ADAM, status: "active", startDate: "2026-12-07", endDate: null, vehicleId: "car-adam", createdAt: "2026-12-06" },
];
const adamPayments = [
  { id: "p1", driver_id: ADAM, rental_id: "r-old", type: "rent", net_collected: "350.00" },
  { id: "p2", driver_id: ADAM, rental_id: "r-old", type: "rent", net_collected: "350.00" },
  { id: "p3", driver_id: ADAM, rental_id: "r-old", type: "toll", net_collected: "40.87" },
  { id: "p4", driver_id: ADAM, rental_id: "r-new", type: "reservation", net_collected: "50.00" },
  { id: "p5", driver_id: ADAM, rental_id: "r-new", type: "rent", net_collected: "300.00" },
  // Not money collected: a void row and a deposit never count.
  { id: "p6", driver_id: ADAM, rental_id: "r-new", type: "rent", net_collected: "0" },
  { id: "p7", driver_id: ADAM, rental_id: "r-new", type: "deposit", net_collected: "200.00" },
];

// James: one rental, one completed swap and one voided swap request.
const jamesRentals: HistoryRental[] = [
  { id: "r-james", applicationId: JAMES, status: "closed", startDate: "2026-11-12", endDate: "2026-11-25", vehicleId: "car-fusion15", createdAt: "2026-11-13" },
];
const jamesSwaps: HistorySwap[] = [
  { rentalId: "r-james", fromVehicleId: "car-fusion13", toVehicleId: "car-fusion15", status: "completed", completedAt: "2026-11-22T14:28:02Z" },
  { rentalId: "r-james", fromVehicleId: "car-fusion15", toVehicleId: "car-fusion13", status: "voided", completedAt: null },
];

function adamHistory(money = true) {
  return buildRenterHistory({
    rentals: adamRentals,
    swaps: [],
    vehicleLabels: labels,
    today: TODAY,
    ...(money ? { paidByRental: sumRentalRevenue(adamPayments), lifetimeByApplication: sumDriverRevenue(adamPayments) } : {}),
  });
}

describe("returning renter", () => {
  it("tags Adam 2nd Rental with $350 on this rental and $1,091 lifetime", () => {
    const tags = adamHistory().byRental["r-new"]!;
    assert.equal(rentalTagLabel(tags), "2nd Rental");
    assert.equal(swapTagLabel(tags), null);
    assert.equal(tags.rentalRevenue, 350);
    assert.equal(tags.lifetimeRevenue, 1090.87);
    assert.equal(formatRevenue(tags.rentalRevenue), "$350");
    assert.equal(lifetimeLine(tags.rentalRevenue, tags.lifetimeRevenue), "$1,091 lifetime");
    assert.equal(tags.weeks, 0);
    assert.equal(totalWeeksLine(tags), "2 wks total · 2 rentals");
    assert.deepEqual(pastRentalLines(tags), ["1st Rental: 2014 Toyota Camry · Oct 15, 2026 to Oct 29, 2026 · $741 Paid"]);
    assert.equal(adamHistory().byApplication[ADAM]?.rentalId, "r-new");
  });

  it("keeps a payment with no rental on it with the rental on screen", () => {
    const rows = [...adamPayments, { id: "p8", driver_id: ADAM, rental_id: null, type: "fee", net_collected: "25" }];
    const h = buildRenterHistory({ rentals: adamRentals, swaps: [], vehicleLabels: labels, today: TODAY, paidByRental: sumRentalRevenue(rows), lifetimeByApplication: sumDriverRevenue(rows) });
    assert.equal(h.byRental["r-new"]!.rentalRevenue, 375);
  });

  it("sends no amounts when money is not allowed", () => {
    const tags = adamHistory(false).byRental["r-new"]!;
    assert.equal(tags.rentalRevenue, undefined);
    assert.equal(tags.lifetimeRevenue, undefined);
    assert.deepEqual(pastRentalLines(tags), ["1st Rental: 2014 Toyota Camry · Oct 15, 2026 to Oct 29, 2026"]);
  });

  it("does not count a cancelled, reserved or future row as a rental", () => {
    const h = buildRenterHistory({
      rentals: [
        { id: "x1", applicationId: "a", status: "cancelled", startDate: "2026-11-27", endDate: null, vehicleId: null },
        { id: "x2", applicationId: "a", status: "active", startDate: "2026-11-27", endDate: null, vehicleId: null },
        { id: "y1", applicationId: "b", status: "closed", startDate: "2026-10-01", endDate: "2026-10-15", vehicleId: null },
        { id: "y2", applicationId: "b", status: "pending_reservation", startDate: "2026-12-07", endDate: null, vehicleId: null },
      ],
      swaps: [],
      vehicleLabels: labels,
      today: TODAY,
    });
    assert.equal(h.byRental["x2"]!.rentalNumber, 1);
    assert.equal(hasRenterTag(h.byRental["x2"]), false);
    assert.equal(h.byApplication["a"], undefined);
    assert.equal(h.byRental["y2"], undefined);
    assert.equal(h.byApplication["b"], undefined);
    assert.equal(totalWeeksLine(h.byRental["x2"]!), null);
  });

  it("names a 3rd rental and lists both earlier ones", () => {
    const h = buildRenterHistory({
      rentals: [
        { id: "a1", applicationId: "a", status: "closed", startDate: "2026-01-01", endDate: "2026-01-29", vehicleId: null },
        { id: "a2", applicationId: "a", status: "closed", startDate: "2026-03-01", endDate: "2026-03-15", vehicleId: null },
        { id: "a3", applicationId: "a", status: "active", startDate: "2026-11-30", endDate: null, vehicleId: null },
      ],
      swaps: [],
      vehicleLabels: labels,
      today: TODAY,
    });
    const tags = h.byRental["a3"]!;
    assert.equal(rentalTagLabel(tags), "3rd Rental");
    assert.equal(tags.pastRentals.length, 2);
    assert.equal(totalWeeksLine(tags), "7 wks total · 3 rentals");
    assert.equal(ordinal(11), "11th");
    assert.equal(ordinal(22), "22nd");
  });
});

describe("swapped renter", () => {
  it("tags James Swapped from the completed swap only, with no new rental", () => {
    const h = buildRenterHistory({ rentals: jamesRentals, swaps: jamesSwaps, vehicleLabels: labels, today: TODAY });
    const tags = h.byApplication[JAMES]!;
    assert.equal(swapTagLabel(tags), "Swapped");
    assert.equal(rentalTagLabel(tags), null);
    assert.equal(tags.rentalNumber, 1);
    assert.deepEqual(swapLines(tags), ["2013 Ford Fusion → 2015 Ford Fusion on Nov 22, 2026"]);
  });

  it("keeps Weeks and revenue running from the original start date across swaps", () => {
    const rentals: HistoryRental[] = [{ id: "s1", applicationId: "s", status: "active", startDate: "2026-11-09", endDate: null, vehicleId: "car-fusion13" }];
    const swaps: HistorySwap[] = [
      { rentalId: "s1", fromVehicleId: "car-fusion13", toVehicleId: "car-fusion15", status: "completed", completedAt: "2026-11-20T15:00:00Z" },
      { rentalId: "s1", fromVehicleId: "car-fusion15", toVehicleId: "car-fusion13", status: "completed", completedAt: "2026-12-01T15:00:00Z" },
    ];
    const pay = [
      { id: "1", driver_id: "s", rental_id: "s1", type: "rent", net_collected: 375 },
      { id: "2", driver_id: "s", rental_id: "s1", type: "rent", net_collected: 375 },
    ];
    const h = buildRenterHistory({ rentals, swaps, vehicleLabels: labels, today: TODAY, paidByRental: sumRentalRevenue(pay), lifetimeByApplication: sumDriverRevenue(pay) });
    const tags = h.byRental["s1"]!;
    assert.equal(swapTagLabel(tags), "Swapped ×2");
    assert.equal(tags.weeks, 4);
    assert.equal(tags.rentalRevenue, 750);
    assert.equal(lifetimeLine(tags.rentalRevenue, tags.lifetimeRevenue), null);
    assert.equal(totalWeeksLine(tags), null);
  });

  it("shows both tags together", () => {
    const h = buildRenterHistory({
      rentals: [...adamRentals],
      swaps: [{ rentalId: "r-new", fromVehicleId: "car-adam", toVehicleId: "car-fusion15", status: "completed", completedAt: "2026-12-07T15:00:00Z" }],
      vehicleLabels: labels,
      today: TODAY,
    });
    const html = renderToStaticMarkup(createElement(RenterTags, { tags: h.byApplication[ADAM] }));
    assert.match(html, /data-testid="returning-renter-tag"[^>]*>2nd Rental</);
    assert.match(html, /data-testid="swapped-renter-tag"[^>]*>Swapped</);
    assert.equal(renderToStaticMarkup(createElement(RenterTags, { tags: null })), "");
  });
});

// A tiny PostgREST stand-in: filters by eq / in / gt, returns an exact count.
function fakeDb(tables: Record<string, Record<string, unknown>[]>, broken: string[] = []) {
  const reads: string[] = [];
  return {
    reads,
    from(table: string) {
      reads.push(table);
      let rows = (tables[table] ?? []).slice();
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return q; },
        gt: (c: string, v: number) => { rows = rows.filter((r) => Number(r[c]) > v); return q; },
        order: () => q,
        range: (from: number, to: number) =>
          Promise.resolve(broken.includes(table) ? { data: null, error: { message: "down" }, count: null } : { data: rows.slice(from, to + 1), error: null, count: rows.length }),
      };
      return q;
    },
  };
}

const tables = {
  rentals: [
    ...adamRentals.map((r) => ({ id: r.id, application_id: r.applicationId, status: r.status, start_date: r.startDate, end_date: r.endDate, vehicle_id: r.vehicleId, created_at: r.createdAt })),
    ...jamesRentals.map((r) => ({ id: r.id, application_id: r.applicationId, status: r.status, start_date: r.startDate, end_date: r.endDate, vehicle_id: r.vehicleId, created_at: r.createdAt })),
    { id: "r-solo", application_id: "app-solo", status: "active", start_date: "2026-11-01", end_date: null, vehicle_id: "car-adam", created_at: "2026-11-01" },
  ],
  rental_vehicle_swaps: jamesSwaps.map((s, i) => ({ id: `sw${i}`, rental_id: s.rentalId, from_vehicle_id: s.fromVehicleId, to_vehicle_id: s.toVehicleId, status: s.status, completed_at: s.completedAt })),
  vehicles: [
    { id: "car-fusion13", year: 2013, make: "Ford", model: "Fusion" },
    { id: "car-fusion15", year: 2015, make: "Ford", model: "Fusion" },
    { id: "car-adam", year: 2014, make: "Toyota", model: "Camry" },
  ],
  payments: adamPayments,
};

describe("loadRenterHistory", () => {
  it("returns only tagged renters, with money for a Manager", async () => {
    const h = await loadRenterHistory(fakeDb(tables), { today: TODAY, money: true });
    assert.deepEqual(Object.keys(h.byApplication).sort(), [ADAM, JAMES].sort());
    assert.equal(h.byApplication[ADAM]!.rentalRevenue, 350);
    assert.equal(h.byApplication[ADAM]!.lifetimeRevenue, 1090.87);
    assert.equal(h.byApplication[ADAM]!.pastRentals[0]!.paid, 740.87);
    assert.equal(swapTagLabel(h.byApplication[JAMES]!), "Swapped");
  });

  it("adds the plate so two cars of the same year and model read differently", () => {
    assert.equal(vehicleHistoryLabel({ year: 2015, make: "Ford", model: "Fusion", license_plate: "EC20LK" }), "2015 Ford Fusion (EC20LK)");
    assert.equal(vehicleHistoryLabel({ year: 2015, make: "Ford", model: "Fusion" }), "2015 Ford Fusion");
  });

  it("never reads payments for a Coordinator", async () => {
    const db = fakeDb(tables);
    const h = await loadRenterHistory(db, { today: TODAY, money: false });
    assert.equal(db.reads.includes("payments"), false);
    assert.equal(h.byApplication[ADAM]!.rentalRevenue, undefined);
    assert.equal(rentalTagLabel(h.byApplication[ADAM]!), "2nd Rental");
  });

  it("shows no tags when rentals or swaps cannot be read, and tags without money when payments cannot", async () => {
    assert.deepEqual(await loadRenterHistory(fakeDb(tables, ["rentals"]), { today: TODAY, money: true }), { byRental: {}, byApplication: {} });
    assert.deepEqual(await loadRenterHistory(fakeDb(tables, ["rental_vehicle_swaps"]), { today: TODAY, money: true }), { byRental: {}, byApplication: {} });
    const h = await loadRenterHistory(fakeDb(tables, ["payments"]), { today: TODAY, money: true });
    assert.equal(rentalTagLabel(h.byApplication[ADAM]!), "2nd Rental");
    assert.equal(h.byApplication[ADAM]!.rentalRevenue, undefined);
  });
});

describe("wiring", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  it("Bookings Active shows this rental on top and lifetime under it", () => {
    const panel = read("src/components/admin/ActiveRentalsPanel.tsx");
    assert.match(panel, /<RenterTags tags=\{row\.renterTags\}/);
    assert.match(panel, /data-testid="total-weeks-line"/);
    assert.match(panel, /data-testid="lifetime-revenue-line"/);
    assert.match(panel, /lifetimeLine\(row\.rentalRevenue, row\.driverRevenue\)/);
  });
  it("Drivers list rows and the profile header show the tags", () => {
    const drivers = read("src/components/admin/DriversPanel.tsx");
    assert.match(drivers, /<RenterTags tags=\{renterTags\[a\.id\]\} \/>/);
    assert.match(drivers, /<RenterTags tags=\{profileRenterTags\} \/>/);
  });
  it("the staff read gates money on the tier and the pills use the shared palette", () => {
    const fn = read("src/lib/renter-history.functions.ts");
    assert.match(fn, /requireStaff\(context\.userId\)/);
    assert.match(fn, /money: actor\.tier !== "coordinator"/);
    const pills = read("src/components/admin/RenterTags.tsx");
    assert.match(pills, /STATUS_TEXT\.gray/);
    assert.match(pills, /STATUS_TINT\.gray/);
  });
});
