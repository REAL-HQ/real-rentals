/**
 * Earnings > Overview > By Renter: sortable Rental Length column (Dolmar, Dec 27 2026).
 * Run: bun test scripts/by-renter-rental-length.test.tsx
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { buildOwnerPnlView, resolvePnlRange, type PnlRenterRow } from "../src/lib/owner-pnl-range";
import { renterApplicationIds, renterLengthLabel, renterTenureDays } from "../src/lib/renter-tenure";
import { renterExportRows, renterPillRows } from "../src/lib/earnings-pill-export";
import { sortRows } from "../src/lib/admin-table-sort";
import { OwnerPnlReport } from "../src/components/admin/OwnerPnlPanel";

const TODAY = "2026-12-27";

const rental = (id: string, driverId: string, applicationId: string, status: string, startDate: string, endDate: string | null = null, vehicleId = "v1") => ({
  id, vehicleId, customerId: null, subscriptionId: null, driverId, applicationId, status, startDate, endDate,
});
const paid = (id: string, driverId: string, rentalId: string, amount: string, paidDate: string, type = "rent") => ({
  id, vehicleId: "v1", driverId, rentalId, type, status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null,
});

function directory(): OwnerPnlDirectory {
  return {
    payments: [
      paid("p-damon", "d-damon", "r-damon", "400.00", "2026-12-04"),
      paid("p-adam1", "d-adam", "r-adam1", "300.00", "2026-10-20"),
      paid("p-adam2", "d-adam", "r-adam2", "350.00", "2026-12-21"),
      paid("p-lis", "d-lis", "r-lis", "350.00", "2026-12-24"),
      paid("p-schr", "d-schr", "r-schr", "350.00", "2026-12-03"),
      paid("p-shelbi", "app-shelbi", "r-shelbi", "50.00", "2026-12-26", "reservation"),
      paid("p-fabio", "app-fabio", "r-fabio", "50.00", "2026-11-23", "reservation"),
    ],
    rentals: [
      rental("r-damon", "d-damon", "app-damon", "active", "2026-10-15"),
      // Returning renter: two separate rentals.
      rental("r-adam1", "d-adam", "app-adam", "closed", "2026-10-15", "2026-10-29"),
      rental("r-adam2", "d-adam", "app-adam", "active", "2026-12-07"),
      // Swap on the same rental: the row stays active, plus a cancelled leftover row on the old car.
      rental("r-lis", "d-lis", "app-lis", "active", "2026-11-27", null, "v3"),
      rental("r-lis-old", "d-lis", "app-lis", "cancelled", "2026-11-27", null, "v2"),
      rental("r-schr", "d-schr", "app-schr", "closed", "2026-11-02", "2026-12-16"),
      // Reservation only / cancelled: never rented.
      rental("r-shelbi", "d-shelbi", "app-shelbi", "pending_reservation", "2026-12-29"),
      rental("r-fabio", "d-fabio", "app-fabio", "cancelled", "2026-11-25"),
    ],
    expenses: [],
    maintenance: [],
    refunds: [],
    vehicles: [
      { id: "v1", year: 2014, make: "Ford", model: "Fusion", licensePlate: "AAA111" },
      { id: "v2", year: 2015, make: "Ford", model: "Fusion", licensePlate: "BBB222" },
      { id: "v3", year: 2015, make: "Ford", model: "Fusion", licensePlate: "CCC333" },
    ],
    people: [
      { driverId: "d-damon", name: "Damon T Sykes" },
      { driverId: "d-adam", name: "Adam Waez" },
      { driverId: "d-lis", name: "Lisette Ponce" },
      { driverId: "d-schr", name: "Schrita Thomas" },
      { driverId: "d-shelbi", name: "Shelbi Kennedy" },
      { driverId: "d-fabio", name: "Fabio Arlei Da Silva" },
    ],
    applications: [
      { id: "app-damon", userId: "d-damon" },
      { id: "app-adam", userId: "d-adam" },
      { id: "app-lis", userId: "d-lis" },
      { id: "app-schr", userId: "d-schr" },
      { id: "app-shelbi", userId: null },
      { id: "app-fabio", userId: null },
    ],
    swaps: [{ rentalId: "r-lis", fromVehicleId: "v2", toVehicleId: "v3", completedAt: "2026-12-23T19:09:46Z" }],
  };
}

function view(preset: "all_time" | "this_month" = "all_time", filter: { vehicleId?: string } = {}) {
  const now = new Date("2026-12-27T15:00:00Z");
  const range = resolvePnlRange({ preset, now });
  if (!range) throw new Error("range");
  const built = buildOwnerPnlView({ directory: directory(), charges: [], feeTxns: null, range, filter, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true });
  if (!built) throw new Error("view");
  return built;
}

describe("renter tenure (all-time days)", () => {
  const days = renterTenureDays(directory(), TODAY);
  test("active rental counts start through today", () => {
    expect(days.get("d-damon")).toBe(73);
  });
  test("ended rental stops on its end date", () => {
    expect(days.get("d-schr")).toBe(44);
  });
  test("returning renter adds separate rentals", () => {
    expect(days.get("d-adam")).toBe(14 + 20);
  });
  test("a swap on the same rental is one continuous span, and the cancelled leftover row is not counted", () => {
    expect(days.get("d-lis")).toBe(30);
  });
  test("reservation-only and cancelled renters have no length", () => {
    expect(days.has("app-shelbi")).toBe(false);
    expect(days.has("d-shelbi")).toBe(false);
    expect(days.has("app-fabio")).toBe(false);
    expect(days.has("d-fabio")).toBe(false);
  });
  test("overlapping rentals of one renter count shared days once", () => {
    const dir = directory();
    dir.rentals.push(rental("r-damon-dup", "d-damon", "app-damon", "closed", "2026-10-20", "2026-11-01"));
    expect(renterTenureDays(dir, TODAY).get("d-damon")).toBe(73);
  });
});

describe("duration format", () => {
  test("shared Real Rentals format", () => {
    expect(renterLengthLabel(3)).toBe("3 days");
    expect(renterLengthLabel(12)).toBe("1 wk");
    expect(renterLengthLabel(30)).toBe("4 wks");
    expect(renterLengthLabel(44)).toBe("6 wks (1.5 mos)");
    expect(renterLengthLabel(73)).toBe("10 wks (2.5 mos)");
    expect(renterLengthLabel(400)).toBe("1 yr 1 mo");
    expect(renterLengthLabel(null)).toBe("-");
  });
});

describe("By Renter rows carry tenure and profile id", () => {
  test("All Time rows", () => {
    const rows = view().renters;
    const by = new Map(rows.map((row) => [row.name, row]));
    expect(by.get("Damon T Sykes")?.rentalLengthDays).toBe(73);
    expect(by.get("Adam Waez")?.rentalLengthDays).toBe(34);
    expect(by.get("Lisette Ponce")?.rentalLengthDays).toBe(30);
    expect(by.get("Shelbi Kennedy")?.rentalLengthDays).toBeNull();
    expect(by.get("Damon T Sykes")?.applicationId).toBe("app-damon");
    expect(by.get("Shelbi Kennedy")?.applicationId).toBe("app-shelbi");
  });
  test("a single month keeps all-time tenure", () => {
    const by = new Map(view("this_month").renters.map((row) => [row.name, row]));
    expect(by.get("Damon T Sykes")?.rentalLengthDays).toBe(73);
    expect(by.get("Adam Waez")?.rentalLengthDays).toBe(34);
  });
  test("application ids map user keys back to the application", () => {
    const ids = renterApplicationIds(directory());
    expect(ids.get("d-adam")).toBe("app-adam");
    expect(ids.get("app-fabio")).toBe("app-fabio");
  });
});

describe("sorting", () => {
  const rows = (): PnlRenterRow[] => renterPillRows(view(), "", null);
  test("by Rental Length, longest first, no-length renters last", () => {
    const sorted = sortRows(rows(), (row) => row.rentalLengthDays ?? null, "number", "desc");
    expect(sorted.map((row) => row.name)).toEqual(["Damon T Sykes", "Schrita Thomas", "Adam Waez", "Lisette Ponce", "Fabio Arlei Da Silva", "Shelbi Kennedy"]);
    const asc = sortRows(rows(), (row) => row.rentalLengthDays ?? null, "number", "asc");
    expect(asc.slice(0, 4).map((row) => row.name)).toEqual(["Lisette Ponce", "Adam Waez", "Schrita Thomas", "Damon T Sykes"]);
    expect(asc.slice(4).every((row) => row.rentalLengthDays == null)).toBe(true);
  });
  test("by Revenue, highest first", () => {
    const sorted = sortRows(rows(), (row) => row.revenueCents, "number", "desc");
    expect(sorted[0]!.name).toBe("Adam Waez");
  });
});

describe("CSV export", () => {
  test("includes Rental Length in the given order", () => {
    const rows = sortRows(renterPillRows(view(), "", null), (row) => row.rentalLengthDays ?? null, "number", "desc");
    const csv = renterExportRows(rows);
    expect(csv[0]).toEqual(["Renter", "Rental Length", "Revenue"]);
    expect(csv[1]).toEqual(["Damon T Sykes", "10 wks (2.5 mos)", "400.00"]);
    expect(csv.find((row) => row[0] === "Shelbi Kennedy")?.[1]).toBe("-");
    expect(csv[csv.length - 1]![0]).toBe("Total");
    expect(csv[csv.length - 1]![1]).toBe("");
  });
});

describe("rendering", () => {
  test("By Renter shows Rental Length, opens on Revenue descending, and links the renter name", () => {
    const html = renderToStaticMarkup(<OwnerPnlReport view={view()} pnlView="by_renter" />);
    expect(html).toContain("Rental Length");
    expect(html).toContain("10 wks (2.5 mos)");
    expect(html).toContain("6 wks (1.5 mos)");
    expect(html).toContain('href="/admin?tab=drivers&amp;id=app-damon"');
    const heads = [...html.matchAll(/<th[^>]*aria-sort="([^"]*)"[^>]*>([\s\S]*?)<\/th>/g)].map((m) => [m[2]!.replace(/<[^>]+>/g, "").trim(), m[1]]);
    expect(heads.find(([label]) => label?.startsWith("Revenue"))?.[1]).toBe("descending");
    expect(heads.find(([label]) => label?.startsWith("Rental Length"))?.[1]).toBe("none");
    const body = html.slice(html.indexOf("<tbody"), html.indexOf("</tbody>"));
    const order = [...body.matchAll(/pnl-by-renter-link">([^<]+)</g)].map((m) => m[1]);
    const revenue = renterPillRows(view(), "", null).slice().sort((a, b) => b.revenueCents - a.revenueCents).map((r) => r.name);
    expect(order).toEqual(revenue);
    expect(html).not.toContain("—");
  });
});
