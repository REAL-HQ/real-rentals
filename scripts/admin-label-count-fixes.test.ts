// Follow-up label and count fixes: overdue failed charges, Vehicles readiness,
// and the Commercial Insurance car badge.
// Run: bun test scripts/admin-label-count-fixes.test.ts
import { describe, expect, test } from "bun:test";
import { paymentStatusLabel } from "../src/components/admin/PaymentsPanel";
import { unpaidChargeStatus } from "../src/lib/due-today";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { emptyReadinessCounts, readinessBand, summarizeVehicleFleetStats } from "../src/lib/vehicles-list";
import { buildRangeCalendar, dayCashBadges } from "../src/lib/week-calendar";
import type { LedgerPayment, LedgerRental } from "../src/lib/rental-ledger";

const READY = { year: 2014, make: "Ford", model: "Fusion", vin: "1FA6P0G78E5380195", weekly_rate: 350 };

describe("unpaid charges after the due day", () => {
  test("a past-due failed charge is Overdue on the calendar badge, popup status, and Payments table", () => {
    expect(unpaidChargeStatus("2026-12-24", "2026-12-26")).toBe("overdue");
    expect(paymentStatusLabel({ id: "529a2aea", status: "failed", type: "rent", due_date: "2026-12-24" })).toBe("Overdue");
    const rental: LedgerRental = {
      id: "r-regina", status: "active", startDate: "2026-11-30", endDate: null, weeklyRate: 350,
      nextPaymentDue: "2026-12-25", autopayActive: true, stripeSubscriptionId: null, balanceDueCents: 5000,
    };
    const failed: LedgerPayment = {
      id: "529a2aea", rentalId: "r-regina", driverId: "d1", type: "rent", reason: "Daily Rent", notes: null,
      status: "failed", amount: 50, balanceDue: 50, lateFees: 0, netCollected: 0, refundedAmount: 0,
      dueDate: "2026-12-24", paidDate: null, createdAt: "2026-12-24T14:00:00Z",
      stripeInvoiceId: null, stripePaymentIntentId: null, failureReason: "Daily rent charge failed",
    };
    const cal = buildRangeCalendar({
      today: "2026-12-26",
      from: "2026-12-20",
      through: "2026-12-26",
      rentals: [rental],
      payments: [failed],
      dailyPlans: new Map([["r-regina", { dailyRate: 50, startsOn: "2026-11-30", endsOn: null }]]),
    });
    const thu = cal.days.find((d) => d.date === "2026-12-24")!;
    expect(thu.scheduled.some((item) => item.status === "overdue" && item.chargeFailed)).toBe(true);
    expect(dayCashBadges(thu)[0]).toMatchObject({ kind: "overdue", label: "$50 Overdue" });
    expect(dayCashBadges(thu).some((b) => b.kind === "failed")).toBe(false);
  });

  test("on the due day a failed attempt stays Due, with Failed only as a secondary note", () => {
    expect(unpaidChargeStatus("2026-12-24", "2026-12-24")).toBe("due");
    const badges = dayCashBadges({
      collected: 0,
      remaining: 50,
      scheduled: [{ status: "due", amount: 50, applied: [], chargeFailed: true } as never],
      received: [],
    });
    expect(badges[0]).toMatchObject({ kind: "due", label: "$50 Due" });
    expect(badges[1]).toMatchObject({ kind: "failed", label: "Failed" });
    expect(badges.some((b) => b.kind === "overdue")).toBe(false);
  });
});

describe("Vehicles readiness matches the cards and header", () => {
  test("onboarding EP80AY is Needs Setup, Unlisted is archived only, Retired is separate", () => {
    expect(readinessBand({ ...READY, status: "onboarding" }, true)).toBe("not_ready");
    expect(readinessBand({ ...READY, status: "archived", archived_at: "2026-12-17T00:00:00Z" }, true)).toBe("unlisted");
    expect(readinessBand({ ...READY, status: "retired", archived_at: "2026-12-07T00:00:00Z" }, true)).toBe("retired");

    const fleet = [
      { id: "rented-1", status: "rented" },
      { id: "avail-1", status: "available" },
      { id: "setup-1", status: "onboarding" },
      { id: "shop-1", status: "maintenance" },
      { id: "gone-1", status: "archived" },
      { id: "gone-2", status: "archived" },
      { id: "scrap-1", status: "retired" },
    ];
    const stats = summarizeVehicleFleetStats(fleet, new Set(["rented-1"]));
    expect(stats.needsSetup).toBe(1);
    expect(stats.archived).toBe(2);
    expect(stats.retired).toBe(1);

    const counts = emptyReadinessCounts();
    for (const row of fleet) {
      const band = readinessBand({ ...READY, ...row, archived_at: row.status === "archived" || row.status === "retired" ? "2026-12-01T00:00:00Z" : null }, true);
      counts[band] += 1;
    }
    expect(counts.not_ready).toBe(stats.needsSetup);
    expect(counts.unlisted).toBe(stats.archived);
    expect(counts.retired).toBe(stats.retired);
    expect(counts.listed).toBe(3);
  });
});

describe("Commercial Insurance badge counts cars carrying a share", () => {
  test("onboarding and a car removed from the policy are left out of the badge", () => {
    const vehicles: FixedCostVehicle[] = [
      { id: "a", year: 2015, make: "Ford", model: "Fusion", license_plate: "SIVZ88", vin: "VINAAAA", status: "rented", archived_at: null, weekly_rate: 350 },
      { id: "b", year: 2016, make: "Ford", model: "Fusion", license_plate: "CZ47ER", vin: "VINBBBB", status: "maintenance", archived_at: null, weekly_rate: 375 },
      { id: "c", year: 2014, make: "Ford", model: "Fusion", license_plate: "EP80AY", vin: "VINCCCC", status: "onboarding", archived_at: null, weekly_rate: 350 },
    ];
    const items: FixedCostItem[] = [{
      id: "fleet", kind: "insurance", scope: "fleet", vehicle_id: null, rental_id: null, label: "Fleet Policy",
      provider: "Roamly", amount: 300, frequency: "monthly", next_due_on: "2026-12-22", active: true,
      notes: "adding EP80AY and removing CZ47ER eff Dec 22, 2026. Split evenly across the cars.",
    }];
    const report = buildFixedCosts({ today: "2026-12-26", vehicles, rentals: [], items });
    expect(report.totals.carCount).toBe(3);
    expect(report.cars.find((c) => c.vehicleId === "c")?.roamly).toBe(0);
    expect(report.cars.find((c) => c.vehicleId === "b")?.roamly).toBe(0);
    expect(report.cars.find((c) => c.vehicleId === "a")?.roamly).toBeGreaterThan(0);
    expect(report.totals.commercialCars).toBe(1);
    expect(report.totals.commercialCars).toBe(report.cars.filter((c) => (c.roamly ?? 0) > 0).length);
  });
});
