import { describe, expect, test } from "bun:test";
import { buildFleetPerformance, isPerformanceVehicle, rentedDaysAndRates } from "../src/lib/fleet-performance";
import { buildPricingSuggestions } from "../src/lib/pricing-suggestions";
import { bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildFixedCosts, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { estPaybackLabel, vehicleEarningPotential } from "../src/lib/vehicle-earning-potential";
import { buildVehicleRoi } from "../src/lib/vehicle-roi";
import { isPastDueDay } from "../src/lib/due-today";

describe("audit follow-ups", () => {
  test("swaps split rented days and rate per car", () => {
    const { days, rates } = rentedDaysAndRates(
      [{ id: "r1", vehicle_id: "new", status: "active", start_date: "2026-12-15", weekly_rate: 400 }],
      { from: "2026-12-01", through: "2026-12-24" },
      "2026-12-24",
      [{ rental_id: "r1", from_vehicle_id: "old", to_vehicle_id: "new", completed_at: "2026-12-23T19:09:43Z", weekly_rate: 400 }],
      { old: 350, new: 400 },
    );
    expect(days.get("old")?.size).toBe(8); // Dec 15-22
    expect(days.get("new")?.size).toBe(2); // Dec 23-24
    expect(rates.get("old")?.weighted! / rates.get("old")!.days).toBe(350);
    expect(rates.get("new")?.weighted! / rates.get("new")!.days).toBe(400);
  });

  test("onboarding cars stay out of Performance and utilization uses in-fleet days", () => {
    expect(isPerformanceVehicle({ status: "onboarding" })).toBe(false);
    const perf = buildFleetPerformance({
      today: "2026-12-24",
      period: "last_90",
      vehicleIds: ["new"],
      rentals: [],
      payments: [],
      createdAt: { new: "2026-12-22T16:00:00Z" },
    });
    expect(perf.rows[0]!.windowDays).toBe(3);
    expect(perf.rows[0]!.daysIdle).toBe(3);
  });

  test("Pricing holds a car with fewer than 30 in-fleet days and names the window", () => {
    const { rows } = buildPricingSuggestions({
      vehicles: [{ id: "new", weeklyRate: 350, dailyPlanRate: null }],
      premium: 1,
      performance: [{ vehicleId: "new", utilizationPct: 10, daysRented: 1, avgDailyRate: 50, windowDays: 3 } as never],
    });
    expect(rows[0]).toMatchObject({ signal: "hold", suggestedWeekly: 350 });
    expect(rows[0]!.reason).toContain("3 days");
  });

  test("booking balance ignores void rows and a due-today row is not overdue", () => {
    const rental = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-24", start_date: "2026-12-01", vehicle_id: "v1" });
    const payments = [
      ledgerPaymentFromRow({ id: "void", rental_id: "r1", type: "fee", status: "void", amount: 75, balance_due: 75, due_date: "2026-12-20" }),
      ledgerPaymentFromRow({ id: "today", rental_id: "r1", type: "rent", status: "failed", amount: 50, balance_due: 50, due_date: "2026-12-24" }),
    ];
    expect(bookingBalance({ today: "2026-12-24", rental, payments })).toBe(50);
    expect(isPastDueDay("2026-12-24", "2026-12-24")).toBe(false);
  });

  test("reserve leaves out onboarding and prorates a mid-month car", () => {
    const cars: FixedCostVehicle[] = [
      { id: "old", year: 2014, make: "Ford", model: "Fusion", license_plate: "OLD001", vin: "V1", status: "available", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
      { id: "new", year: 2014, make: "Ford", model: "Fusion", license_plate: "NEW001", vin: "V2", status: "available", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
      { id: "board", year: 2014, make: "Ford", model: "Fusion", license_plate: "BOARD1", vin: "V3", status: "onboarding", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
    ];
    const report = buildFixedCosts({ today: "2026-12-24", vehicles: cars, rentals: [], items: [] });
    expect(report.cars.find((c) => c.vehicleId === "board")?.reserve).toBe(0);
    expect(report.cars.find((c) => c.vehicleId === "old")?.reserve).toBe(100);
    expect(report.cars.find((c) => c.vehicleId === "new")?.reserve).toBe(Math.round(100 * (10 / 31) * 100) / 100);
  });

  test("payback uses net monthly potential after fixed costs", () => {
    const gross = vehicleEarningPotential(350)!;
    const net = vehicleEarningPotential(350, 20_000)!;
    expect(net.monthlyCents).toBe(gross.monthlyCents - 20_000);
    expect(estPaybackLabel(300_000, net.monthlyCents)).not.toBe(estPaybackLabel(300_000, gross.monthlyCents));
  });

  test("ROI company costs take only unrepaid tolls", () => {
    const view = {
      cars: [],
      current: { revenueCents: 0, refundsCents: 0, feesCents: 0, vehicles: [] },
      fixed: { current: { spareCents: 0 } },
    } as never;
    expect(buildVehicleRoi(view, 36802).companyOperatingCents).toBe(36802);
    expect(buildVehicleRoi(view, 0).companyOperatingCents).toBe(0);
  });

  test("a failed charge due today does not make the rental past due", () => {
    expect(isPastDueDay("2026-12-24", "2026-12-24")).toBe(false);
    expect(isPastDueDay("2026-12-24", "2026-12-25")).toBe(true);
  });
});
