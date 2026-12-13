/**
 * Earnings By Vehicle: the gray line under a car nobody has shows its Vehicles page status, so a car
 * in the shop (vehicles.status = maintenance) reads Maintenance, not Available (Dolmar, Dec 13 2026, CZ47ER).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import type { OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { availabilityLabel, idleVehicleLabel } from "../src/lib/vehicles-list";
import { CurrentRenter } from "../src/components/admin/OwnerPnlPanel";

describe("idleVehicleLabel matches the Vehicles page", () => {
  test("maintenance reads Maintenance", () => {
    expect(idleVehicleLabel("maintenance")).toBe("Maintenance");
    expect(idleVehicleLabel(" Maintenance ")).toBe("Maintenance");
  });
  test("every other status reads the Vehicles page label", () => {
    for (const status of ["available", "maintenance", "onboarding", "for_sale", "pending_reservation", "reserved", "sold", "retired", "totaled", "rented"]) {
      expect(idleVehicleLabel(status)).toBe(availabilityLabel({ on_rent: false, status }));
    }
    expect(idleVehicleLabel("available")).toBe("Available");
    expect(idleVehicleLabel("onboarding")).toBe("Needs Setup");
    expect(idleVehicleLabel("for_sale")).toBe("For Sale");
    expect(idleVehicleLabel("pending_reservation")).toBe("Pending Reservation");
    expect(idleVehicleLabel("sold")).toBe("Sold");
    expect(idleVehicleLabel("totaled")).toBe("Totaled");
  });
  test("archived reads Unlisted, as on the Vehicles page; no status reads Available", () => {
    expect(idleVehicleLabel("archived")).toBe("Unlisted");
    expect(idleVehicleLabel(null)).toBe("Available");
    expect(idleVehicleLabel(undefined)).toBe("Available");
    expect(idleVehicleLabel("  ")).toBe("Available");
  });
});

describe("CurrentRenter", () => {
  test("a car in the shop with nobody on it reads Maintenance", () => {
    expect(renderToStaticMarkup(<CurrentRenter renter={null} status="maintenance" />)).toContain(">Maintenance<");
    expect(renderToStaticMarkup(<CurrentRenter renter={null} status="available" />)).toContain(">Available<");
  });
  test("a renter still wins over the status", () => {
    const html = renderToStaticMarkup(<CurrentRenter renter={{ name: "Sample Renter", applicationId: null }} status="pending_reservation" />);
    expect(html).toContain(">Sample Renter<");
    expect(html).not.toContain("Pending Reservation");
  });
  test("the table and the export both use the status", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("<CurrentRenter renter={row.currentRenter} status={row.vehicleStatus} />");
    expect(panel).toContain('renter: row.currentRenter?.name ?? (row.inFleet === false ? null : idleVehicleLabel(row.vehicleStatus))');
    const server = readFileSync(new URL("../src/lib/owner-pnl.server.ts", import.meta.url), "utf8");
    expect(server).toContain('select("id,year,make,model,license_plate,vin,status")');
  });
});

describe("buildOwnerPnlView carries vehicles.status to each car row", () => {
  test("vehicleStatus comes from the directory vehicle", () => {
    const pay = (id: string, vehicleId: string) => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount: "100.00", paidDate: "2026-12-03", paymentIntentId: null, invoiceId: null, subscriptionId: null });
    const directory: OwnerPnlDirectory = {
      payments: [pay("p1", "v1"), pay("p2", "v2")] as OwnerPnlDirectory["payments"],
      rentals: [], expenses: [], maintenance: [], refunds: [], people: [], purchases: [],
      vehicles: [
        { id: "v1", year: 2016, make: "Ford", model: "Fusion", licensePlate: "CZ47ER", status: "maintenance" },
        { id: "v2", year: 2015, make: "Ford", model: "Fusion", licensePlate: "EC20LK" },
      ],
    };
    const range = resolvePnlRange({ preset: "this_month", now: new Date("2026-12-13T15:00:00Z") })!;
    const view = buildOwnerPnlView({ directory, charges: [], feeTxns: [], range: { preset: "this_month", ...range }, filter: {}, today: "2026-12-13", revenueKnown: true, allTimeRevenueKnown: true, fixed: null })!;
    expect(view.cars.find((c) => c.id === "v1")?.vehicleStatus).toBe("maintenance");
    expect(view.cars.find((c) => c.id === "v2")?.vehicleStatus).toBeNull();
  });
});
