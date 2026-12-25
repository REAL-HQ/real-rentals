// Past/ended renter duration on Vehicle & Renter cells. Synthetic fixtures only.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { formatRentalDurationForRental } from "../src/lib/rental-duration";
import { durationForRow, findRentalForRow, renterRentalForVehicle, type DurationRental } from "../src/lib/rental-renter-lookup";
import { rentalDurationLabel } from "../src/lib/payments-cashflow";

const TODAY = "2026-12-20";

const active: DurationRental = {
  id: "rental-active",
  application_id: "app-active",
  driver_id: "user-active",
  vehicle_id: "car-active",
  status: "active",
  start_date: "2026-10-18",
  end_date: "2027-01-15",
};

const ended: DurationRental = {
  id: "rental-ended",
  application_id: "app-past",
  driver_id: "user-past",
  vehicle_id: "car-past",
  status: "closed",
  start_date: "2026-11-01",
  end_date: "2026-12-13",
};

const older: DurationRental = {
  id: "rental-older",
  application_id: "app-past",
  driver_id: "user-past",
  vehicle_id: "car-past",
  status: "ended",
  start_date: "2026-08-01",
  end_date: "2026-09-15",
};

const rentals = [active, ended, older];

describe("active vs ended rental duration", () => {
  test("active rentals count from start through today, even with a scheduled end date", () => {
    expect(formatRentalDurationForRental(active, TODAY)).toBe("9 wks (2 mos)");
    expect(formatRentalDurationForRental(active, "2026-12-27")).toBe("10 wks (2.5 mos)");
  });

  test("ended rentals freeze on the actual end date", () => {
    expect(formatRentalDurationForRental(ended, TODAY)).toBe("6 wks (1.5 mos)");
    expect(formatRentalDurationForRental(ended, "2027-03-01")).toBe("6 wks (1.5 mos)");
    expect(formatRentalDurationForRental({ ...ended, status: "returned" }, TODAY)).toBe("6 wks (1.5 mos)");
    expect(formatRentalDurationForRental({ ...ended, status: "completed", end_date: null, repossessed_on: "2026-12-13" }, TODAY)).toBe("6 wks (1.5 mos)");
  });

  test("Payments duration labels stay on the shared formatter", () => {
    expect(rentalDurationLabel(active.start_date, active.end_date, TODAY, "active")).toBe("9 wks (2 mos)");
    expect(rentalDurationLabel(ended.start_date, ended.end_date, TODAY, "closed")).toBe("6 wks (1.5 mos)");
  });
});

describe("past renter lookup for Payments and Expenses rows", () => {
  test("a payment rental_id still finds the ended rental", () => {
    const hit = findRentalForRow(rentals, { rentalId: "rental-ended", driverId: "app-past", vehicleId: "car-past", rowDate: "2026-12-10", today: TODAY });
    expect(hit?.id).toBe("rental-ended");
    expect(durationForRow(rentals, { rentalId: "rental-ended", today: TODAY })).toBe("6 wks (1.5 mos)");
  });

  test("rows without rental_id fall back to the rental covering that driver, vehicle, and date", () => {
    const payment = findRentalForRow(rentals, { driverId: "app-past", vehicleId: "car-past", rowDate: "2026-12-10", today: TODAY });
    expect(payment?.id).toBe("rental-ended");
    const expense = findRentalForRow(rentals, { vehicleId: "car-past", rowDate: "2026-08-20", today: TODAY });
    expect(expense?.id).toBe("rental-older");
    expect(durationForRow(rentals, { vehicleId: "car-past", rowDate: "2026-08-20", today: TODAY })).toBe("6 wks (1.5 mos)");
  });

  test("rows without a covering date use the most recent rental for that driver and vehicle", () => {
    const hit = findRentalForRow(rentals, { driverId: "app-past", vehicleId: "car-past", today: TODAY });
    expect(hit?.id).toBe("rental-ended");
  });

  test("idle cars keep the most recent past renter instead of dropping duration", () => {
    expect(renterRentalForVehicle(rentals, "car-active", TODAY)?.id).toBe("rental-active");
    expect(renterRentalForVehicle(rentals, "car-past", TODAY)?.id).toBe("rental-ended");
    expect(formatRentalDurationForRental(renterRentalForVehicle(rentals, "car-past", TODAY), TODAY)).toBe("6 wks (1.5 mos)");
  });

  test("a swap keeps the renter on the old car with a frozen stay", () => {
    const swapped: DurationRental = {
      id: "rental-swap",
      application_id: "app-lisette",
      driver_id: "user-lisette",
      vehicle_id: "ep45ay",
      status: "active",
      start_date: "2026-11-27",
      end_date: null,
    };
    const swaps = [{ rental_id: "rental-swap", from_vehicle_id: "ed40nc", to_vehicle_id: "ep45ay", completed_at: "2026-12-23T19:09:00Z" }];
    expect(renterRentalForVehicle([swapped], "ed40nc", "2026-12-24", swaps)?.id).toBe("rental-swap");
    expect(durationForRow([swapped], { vehicleId: "ed40nc", today: "2026-12-24" }, swaps)).toBe("3 wks");
    expect(durationForRow([swapped], { vehicleId: "ep45ay", today: "2026-12-24" }, swaps)).toBe("1 day");
    expect(durationForRow([active], { vehicleId: "car-active", today: TODAY })).toBe("9 wks (2 mos)");
  });
});

describe("shared Vehicle & Renter wiring", () => {
  test("Payments loads ended rentals for duration and keeps ledger reads on active rentals", () => {
    const panel = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('.eq("status", "active")');
    expect(panel).toContain('.in("status", ["active", "ended", "completed", "closed", "returned", "finished", "terminated"])');
    expect(panel).toContain("durationForRow(durationRentals");
    expect(panel).toContain("previewDurationRentals");
  });

  test("Expenses, Performance, and Pricing read current or past renters through the shared lookup", () => {
    const hook = readFileSync(new URL("../src/lib/use-active-vehicle-renters.ts", import.meta.url), "utf8");
    expect(hook).toContain("useVehicleRenterLookup");
    expect(hook).toContain("renterRentalForVehicle");
    expect(hook).not.toContain('.eq("status", "active")');
    expect(readFileSync(new URL("../src/components/admin/accounting/ExpenseLedger.tsx", import.meta.url), "utf8")).toContain("liveLookup.forRow");
    expect(readFileSync(new URL("../src/components/admin/accounting/FleetPerformancePanel.tsx", import.meta.url), "utf8")).toContain("useActiveVehicleRenters");
    expect(readFileSync(new URL("../src/components/admin/accounting/PricingPanel.tsx", import.meta.url), "utf8")).toContain("useActiveVehicleRenters");
    expect(readFileSync(new URL("../src/components/admin/BookingsPanel.tsx", import.meta.url), "utf8")).toContain("formatRentalDurationForVehicle");
    expect(readFileSync(new URL("../src/components/admin/CollectionsPanel.tsx", import.meta.url), "utf8")).toContain("formatRentalDurationForVehicle");
  });
});
