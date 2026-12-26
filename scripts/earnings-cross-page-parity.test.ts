/**
 * Cross-page Earnings math for one fixture month.
 * Prepaid future week, mid-month swap, toll with a fee, due-today failed charge,
 * onboarding car, and a car removed from the fleet policy mid-month.
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { buildOwnerPnlMonth, spanWindow, type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { collectedFullInRange, collectedRevenueInRange, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildRangeCalendar, dayCashBadges, periodProgress } from "../src/lib/week-calendar";
import { isRecentFailure } from "../src/lib/payments-summary";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { periodFixedCosts } from "../src/lib/fixed-cost-period";
import { expensesByCategory } from "../src/lib/expense-category-breakdown";
import { passThroughByPayment } from "../src/lib/pass-through";

const TODAY = "2026-12-24";
const cars: FixedCostVehicle[] = [
  { id: "old", year: 2015, make: "Ford", model: "Fusion", license_plate: "OLD001", vin: "VINOLD001", status: "rented", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
  { id: "new", year: 2015, make: "Ford", model: "Fusion", license_plate: "NEW001", vin: "VINNEW001", status: "rented", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
  { id: "gone", year: 2016, make: "Ford", model: "Fusion", license_plate: "GONE01", vin: "VINGONE01", status: "maintenance", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
  { id: "stay", year: 2014, make: "Ford", model: "Fusion", license_plate: "STAY01", vin: "VINSTAY01", status: "available", archived_at: null, created_at: "2026-10-01T12:00:00Z" },
  { id: "board", year: 2014, make: "Ford", model: "Fusion", license_plate: "BOARD1", vin: "VINBOARD1", status: "onboarding", archived_at: null, created_at: "2026-12-22T16:00:00Z" },
];

const items: FixedCostItem[] = [
  { id: "fleet", kind: "insurance", scope: "fleet", vehicle_id: null, rental_id: null, label: "Roamly Fleet Policy", provider: "Roamly", amount: 310, frequency: "monthly", next_due_on: "2026-12-01", active: true, notes: "adding NEW001, BOARD1 and removing GONE01 eff Dec 22, 2026. Split evenly across the cars." },
  { id: "rent-pol", kind: "insurance", scope: "rental", vehicle_id: null, rental_id: "r-swap", label: "Renter Policy", provider: "Bristol", amount: 310, frequency: "monthly", next_due_on: "2026-12-27", active: true, notes: null },
  { id: "gps", kind: "gps", scope: "default", vehicle_id: null, rental_id: null, label: "Default GPS", provider: "GPS", amount: 10, frequency: "monthly", next_due_on: "2026-12-24", active: true, notes: null },
  { id: "spare", kind: "gps", scope: "fleet", vehicle_id: null, rental_id: null, label: "Spare Trackers", provider: "GPS", amount: 20, frequency: "monthly", next_due_on: "2026-12-24", active: true, notes: "2 spare trackers" },
];

const rentalRows = [
  { id: "r-swap", status: "active", driver_id: "d1", vehicle_id: "new", start_date: "2026-12-01", end_date: null, weekly_rate: 350, next_payment_due: "2027-01-01", autopay_active: true, stripe_subscription_id: "sub1" },
  { id: "r-toll", status: "active", driver_id: "d2", vehicle_id: "stay", start_date: "2026-10-01", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-31", autopay_active: false, stripe_subscription_id: null },
];

const paymentRows = [
  { id: "paid-week", rental_id: "r-swap", driver_id: "d1", vehicle_id: "new", type: "rent", status: "paid", amount: 350, balance_due: 0, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-24", payment_method: "card", stripe_payment_intent_id: "pi_prepaid", stripe_invoice_id: null },
  { id: "toll-open", rental_id: "r-toll", driver_id: "d2", vehicle_id: "stay", type: "toll", status: "overdue", amount: 40, balance_due: 40, net_collected: 0, due_date: "2026-12-23", paid_date: null, notes: "Toll $35 + $5 fee", failure_reason: null },
  { id: "fail-today", rental_id: "r-toll", driver_id: "d2", vehicle_id: "stay", type: "rent", status: "failed", amount: 50, balance_due: 50, net_collected: 0, due_date: "2026-12-24", paid_date: null, failure_reason: "Daily rent charge failed", last_attempt_at: "2026-12-24T15:00:00Z", updated_at: "2026-12-24T15:00:00Z" },
];

describe("fixture month cross-page math", () => {
  const payments = paymentRows.map((p) => ledgerPaymentFromRow(p));
  const rentals = rentalRows.map((r) => ledgerRentalFromRow(r));
  const tolls = [{ id: "t1", paymentId: "toll-open", vehicleId: "stay", chargeType: "toll", amount: 35, adminFee: 5, notes: null, status: "unpaid" }];
  const pass = passThroughByPayment(tolls, payments);

  test("Overview Upcoming matches Payments Upcoming after a prepaid future week", () => {
    const outlook = buildEarningsOutlook({ today: TODAY, rentalRows, payments });
    const dec = outlook.entries.filter((e) => e.month === "2026-12").reduce((s, e) => s + e.upcomingCents, 0);
    const cash = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: paymentRows as never,
      rentals: rentalRows,
      passThrough: pass,
      now: new Date("2026-12-24T20:00:00Z"),
    });
    expect(dec).toBe(Math.round(cash.upcoming * 100));
    expect(outlook.entries.some((e) => e.vehicleId === "new" && e.day === "2026-12-25" && e.upcomingCents > 0)).toBe(false);
  });

  test("Overview Revenue equals Payments Collected minus pass-through, including a 7:59 PM ET charge", () => {
    const window = spanWindow("2026-12-01", TODAY)!;
    const created = Math.floor(Date.parse("2026-12-25T00:59:31Z") / 1000);
    expect(created).toBeGreaterThanOrEqual(window.gte);
    expect(created).toBeLessThan(window.lt);
    const charges: OwnerCharge[] = [{
      id: "ch_prepaid", customerId: null, paymentIntentId: "pi_prepaid", invoiceId: null, subscriptionId: null,
      amountCents: 35000, currency: "usd", succeeded: true, created, paymentIds: ["paid-week"],
    }];
    const dir: OwnerPnlDirectory = {
      payments: [{ id: "paid-week", vehicleId: "new", rentalId: "r-swap", driverId: "d1", type: "rent", status: "paid", paymentMethod: "card", amount: "350", paidDate: "2026-12-24", paymentIntentId: "pi_prepaid", invoiceId: null, subscriptionId: null, netCollected: "350" }],
      rentals: [{ id: "r-swap", vehicleId: "new", customerId: null, subscriptionId: "sub1", startDate: "2026-12-01", status: "active" }],
      expenses: [], maintenance: [], refunds: [], vehicles: cars.map((c) => ({ id: c.id, year: c.year, make: c.make, model: c.model, licensePlate: c.license_plate, status: c.status, createdAt: c.created_at })),
    };
    const withCharge = buildOwnerPnlMonth({ ...dir, month: "2026-12", window, charges, fees: { ok: true, feesCents: 0 } })!;
    const missingCharge = buildOwnerPnlMonth({ ...dir, month: "2026-12", window, charges: [], fees: { ok: true, feesCents: 0 } })!;
    const full = Math.round(collectedFullInRange(payments, "2026-12-01", TODAY).total * 100);
    const revenue = Math.round(collectedRevenueInRange(payments, "2026-12-01", TODAY, pass).total * 100);
    expect(withCharge.revenueCents).toBe(revenue);
    // A Stripe row is not added again when its charge is missing from the list.
    expect(missingCharge.revenueCents).toBe(0);
    expect(full).toBe(revenue);
    expect(withCharge.vehicles.find((v) => v.id === "new")?.incomeCents).toBe(35000);
  });

  test("week Collected counts dues, unpaid links are Overdue, and a due-today failure is not an overdue failed charge", () => {
    const cal = buildRangeCalendar({ today: TODAY, from: "2026-12-20", through: "2026-12-26", rentals, payments, passThrough: pass });
    expect(Math.round((cal.totals.projected - cal.totals.collected) * 100)).toBe(Math.round(cal.totals.remaining * 100));
    const progress = periodProgress(cal.totals.projected, cal.totals.collected);
    expect(progress.remaining).toBe(cal.totals.remaining);
    const wed = cal.days.find((d) => d.date === "2026-12-23")!;
    expect(dayCashBadges(wed).some((b) => b.kind === "overdue")).toBe(true);
    expect(dayCashBadges(wed).some((b) => b.kind === "failed")).toBe(false);
    expect(wed.projected).toBeGreaterThanOrEqual(40);
    expect(isRecentFailure(paymentRows[2] as never, new Date("2026-12-24T20:00:00Z"))).toBe(false);
  });

  test("fleet policy, swap proration, onboarding overhead, and spare stay in Fixed", () => {
    const report = buildFixedCosts({ today: TODAY, vehicles: cars, rentals: [{ id: "r-swap", vehicle_id: "new", status: "active", renter: "Lisette", weekly_rate: 350 }], items });
    expect(report.cars.find((c) => c.vehicleId === "gone")?.roamly).toBe(0);
    expect(report.cars.find((c) => c.vehicleId === "board")?.roamly).toBeGreaterThan(0);
    const period = periodFixedCosts({
      month: "2026-12",
      from: "2026-12-01",
      through: "2026-12-31",
      vehicles: cars,
      cars: report.cars,
      fleetMonthly: 310,
      fleetNotes: items[0]!.notes,
      renterPolicies: [{ rentalId: "r-swap", monthly: 310 }],
      rentals: [{ id: "r-swap", vehicleId: "new", startDate: "2026-12-01", endDate: null, status: "active" }],
      swaps: [{ rentalId: "r-swap", fromVehicleId: "old", toVehicleId: "new", completedAt: "2026-12-23T19:00:00Z" }],
      spareMonthly: 20,
    });
    expect(period.byCar.gone!.commercial).toBeGreaterThan(0);
    expect(period.byCar.board!.commercial).toBe(0);
    expect(period.overheadCommercial).toBeGreaterThan(0);
    expect(period.byCar.old!.renter).toBeGreaterThan(0);
    expect(period.byCar.new!.renter).toBeGreaterThan(0);
    expect(Math.round((period.byCar.old!.renter + period.byCar.new!.renter) * 100)).toBe(31000);
    const carFixed = Object.values(period.byCar).reduce((s, c) => s + c.commercial + c.renter + c.gps, 0);
    const fixedTotal = Math.round((carFixed + period.overheadCommercial + period.overheadGps + period.spare) * 100) / 100;
    const operatingRows = [{ category: "repair", amount: 100 }];
    const donut = expensesByCategory(operatingRows, "operating", Math.round(fixedTotal * 100));
    expect(donut.slices.some((s) => s.key === "fixed")).toBe(true);
    expect(donut.total).toBe(Math.round((100 + fixedTotal) * 100) / 100);
    expect(period.spare).toBe(20);
  });
});
