import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildFleetPerformance, isPerformanceVehicle, rentedDaysAndRates } from "../src/lib/fleet-performance";
import { buildPricingSuggestions } from "../src/lib/pricing-suggestions";
import { bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildFixedCosts, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { estPaybackLabel, vehicleEarningPotential } from "../src/lib/vehicle-earning-potential";
import { buildVehicleRoi } from "../src/lib/vehicle-roi";
import { isPastDueDay } from "../src/lib/due-today";
import { decideCharge, fillChargeIdsFromDirectory } from "../src/lib/owner-pnl";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { passThroughByPayment } from "../src/lib/pass-through";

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

  test("a swapped renter's payment-intent charge stays on the car for that day", () => {
    const rental = { id: "r-swap", vehicleId: "new-car", customerId: "cus", subscriptionId: "sub_1" };
    const payments = [
      { id: "before", vehicleId: "old-car", rentalId: "r-swap", type: "rent", paymentIntentId: "pi_before", invoiceId: null, subscriptionId: "sub_1", paidDate: "2026-12-18", dueDate: "2026-12-18" },
      { id: "after", vehicleId: "new-car", rentalId: "r-swap", type: "rent", paymentIntentId: "pi_after", invoiceId: null, subscriptionId: null, paidDate: "2026-12-24", dueDate: "2026-12-25" },
    ];
    const swaps = [{ rentalId: "r-swap", fromVehicleId: "old-car", toVehicleId: "new-car", completedAt: "2026-12-23T19:09:46Z" }];
    const before = { id: "ch-before", customerId: "cus", paymentIntentId: "pi_before", invoiceId: null, subscriptionId: null, amountCents: 35000, currency: "usd", succeeded: true, created: Date.parse("2026-12-18T16:00:00Z") / 1000, paymentIds: [] as string[] };
    const after = { id: "ch-after", customerId: "cus", paymentIntentId: "pi_after", invoiceId: null, subscriptionId: null, amountCents: 35000, currency: "usd", succeeded: true, created: Date.parse("2026-12-24T20:00:00Z") / 1000, paymentIds: [] as string[] };
    const filledBefore = fillChargeIdsFromDirectory([before], payments, [rental])[0]!;
    const filledAfter = fillChargeIdsFromDirectory([after], payments, [rental])[0]!;
    expect(decideCharge(filledBefore, payments, [rental], swaps)).toEqual({ kind: "vehicle", vehicleId: "old-car" });
    expect(decideCharge(filledAfter, payments, [rental], swaps)).toEqual({ kind: "vehicle", vehicleId: "new-car" });
    const subOnly = { ...after, paymentIntentId: null, subscriptionId: "sub_1", created: Date.parse("2026-12-24T20:00:00Z") / 1000 };
    expect(decideCharge(subOnly, payments, [rental], swaps)).toEqual({ kind: "vehicle", vehicleId: "new-car" });
  });

  test("month Collected uses full toll and ticket amounts and equals Projected minus Remaining", () => {
    const rental = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-25", start_date: "2026-12-01" });
    const rent = (id: string, due: string) => ledgerPaymentFromRow({ id, rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: due, paid_date: due });
    const toll = ledgerPaymentFromRow({ id: "t1", rental_id: "r1", type: "toll", status: "paid", amount: 32.62, net_collected: 32.62, balance_due: 0, due_date: "2026-12-16", paid_date: "2026-12-16", notes: "Toll" });
    const ticket = ledgerPaymentFromRow({ id: "c1", rental_id: "r1", type: "fee", reason: "citation", status: "paid", amount: 125, net_collected: 125, balance_due: 0, due_date: "2026-12-08", paid_date: "2026-12-08" });
    const links = passThroughByPayment(
      [{ id: "toll1", payment_id: "t1", amount: 30.12, admin_fee: 2.5, charge_type: "toll", status: "paid" }, { id: "cit1", payment_id: "c1", amount: 100, admin_fee: 25, charge_type: "citation", status: "paid" }],
      [toll, ticket],
    );
    const cal = buildRangeCalendar({
      today: "2026-12-25",
      from: "2026-12-01",
      through: "2026-12-31",
      rentals: [rental],
      payments: [rent("a", "2026-12-04"), rent("b", "2026-12-11"), rent("c", "2026-12-18"), toll, ticket],
      passThrough: links,
    });
    expect(cal.totals.collectedByKind.toll).toBe(32.62);
    expect(cal.totals.collectedByKind.fee).toBe(125);
    expect(Math.round((cal.totals.projected - cal.totals.collected) * 100)).toBe(Math.round(cal.totals.remaining * 100));
  });

  test("a daily plan counts one on-time due per rent week", () => {
    const days = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
    const payments = days.map((due, i) => ({
      id: "d" + i, rental_id: "r-daily", vehicle_id: "car", type: "rent", reason: "daily_50", status: "paid",
      amount: 50, net_collected: 50, balance_due: 0, due_date: due, paid_date: due === "2026-12-19" ? "2026-12-20" : due,
    }));
    const perf = buildFleetPerformance({
      today: "2026-12-21",
      period: "last_30",
      vehicleIds: ["car"],
      rentals: [{ id: "r-daily", vehicle_id: "car", status: "active", start_date: "2026-12-13", weekly_rate: 350 }],
      payments,
      dailyPlans: new Map([["r-daily", { dailyRate: 50, startsOn: "2026-12-13" }]]),
    });
    expect(perf.rows[0]).toMatchObject({ rentDue: 1, paidOnTime: 0, onTimePct: 0 });
    const onTime = buildFleetPerformance({
      today: "2026-12-21",
      period: "last_30",
      vehicleIds: ["car"],
      rentals: [{ id: "r-daily", vehicle_id: "car", status: "active", start_date: "2026-12-13", weekly_rate: 350 }],
      payments: payments.map((p) => ({ ...p, paid_date: p.due_date })),
      dailyPlans: new Map([["r-daily", { dailyRate: 50, startsOn: "2026-12-13" }]]),
    });
    expect(onTime.rows[0]).toMatchObject({ rentDue: 1, paidOnTime: 1, onTimePct: 100 });
  });

  test("a billed toll reads as billed, and a citation payment is a Ticket", async () => {
    const { paymentCategoryLabel } = await import("../src/lib/payment-category");
    expect(paymentCategoryLabel({ type: "fee", reason: "school_zone_ticket" })).toBe("Ticket");
    const charges = readFileSync(new URL("../src/lib/charges.functions.ts", import.meta.url), "utf8");
    expect(charges).toContain('["rebilled", "billed"]');
    const panel = readFileSync(new URL("../src/components/admin/ChargesPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("STATUS_COLORS.red");
    expect(panel).not.toContain('label="Overdue" bg={STATUS_COLORS.orange}');
  });

  test("paid late fees use the recorded amounts and spread a lump across weeks", async () => {
    const { recordedLateFeesByWeek, buildLedger } = await import("../src/lib/late-fee-ledger");
    const paid = recordedLateFeesByWeek([
      { type: "rent", status: "paid", amount: 450, late_fees: 0, due_date: "2026-11-26", notes: "" },
      { type: "rent", status: "paid", amount: 650, late_fees: 300, due_date: "2026-12-17", notes: "covers the Dec 17 rent week ($350 rent) + $300 late fees ($100 Dec 17 week + $200 Dec 10 week)" },
    ], 350);
    expect(paid.get("2026-11-26")).toBe(100);
    expect(paid.get("2026-12-10")).toBe(200);
    expect(paid.get("2026-12-17")).toBe(100);
    const ledger = buildLedger({
      policy: { daily: 50, flat: 0, grace: 0, cap: 0 },
      weeks: [
        { dueDate: "2026-11-26", asOf: "2026-11-29", owing: false, settled: true, recordedPaid: 100 },
        { dueDate: "2026-12-10", asOf: "2026-12-14", owing: false, settled: true, recordedPaid: 200 },
        { dueDate: "2026-12-17", asOf: "2026-12-19", owing: false, settled: true, recordedPaid: 100 },
      ],
    });
    expect(ledger.totalPaid).toBe(400);
  });

  test("booking payment status follows the open row, and due today stays Due Today", async () => {
    const { derivePaymentStatus } = await import("../src/lib/driver-payment-status");
    const rental = { id: "r1", status: "active", deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null };
    expect(derivePaymentStatus([rental], [{ rental_id: "r1", type: "toll", amount: 403.02, balance_due: 403.02, net_collected: 0, refunded_amount: 0, status: "pending", due_date: "2026-12-20" }], new Date("2026-12-25T16:00:00Z"))).toBe("not_due"); // rent only: an unpaid toll never makes the renter Overdue (Dolmar, Dec 30 2026)
    expect(derivePaymentStatus([rental], [{ rental_id: "r1", type: "rent", amount: 50, balance_due: 50, net_collected: 0, refunded_amount: 0, status: "failed", due_date: "2026-12-25" }], new Date("2026-12-25T16:00:00Z"))).toBe("due_today");
  });

  test("vehicle cards split swaps and count only in-fleet days", async () => {
    const { buildVehicleCardStats } = await import("../src/lib/vehicle-card-stats");
    const { summarizeVehicleFleetStats } = await import("../src/lib/vehicles-list");
    const stats = buildVehicleCardStats({
      today: "2026-12-24",
      vehicleIds: ["old", "new"],
      payments: [],
      rentals: [{ id: "r1", vehicle_id: "new", status: "active", start_date: "2026-11-27", end_date: null }],
      showMoney: false,
      swaps: [{ rental_id: "r1", from_vehicle_id: "old", to_vehicle_id: "new", completed_at: "2026-12-23T19:09:46Z" }],
      createdAt: { old: "2026-11-08T20:47:32Z", new: "2026-12-22T16:38:33Z" },
    });
    const oldCar = stats.find((s) => s.vehicleId === "old")!;
    const newCar = stats.find((s) => s.vehicleId === "new")!;
    expect(oldCar.utilizationPct).toBeGreaterThan(70);
    expect(newCar.utilizationPct).toBeLessThan(80);
    const header = summarizeVehicleFleetStats(
      [{ id: "a", status: "rented" }, { id: "b", status: "onboarding" }],
      new Set(["a"]),
    );
    expect(header.rented).toBe(1);
    expect(header.utilizationPct).toBe(100);
  });

  test("GPS charges only cars with a tracker, and spares are billed minus installed", () => {
    const cars: FixedCostVehicle[] = [
      { id: "a", year: 2015, make: "Ford", model: "Fusion", license_plate: "AAA111", vin: "VINA", status: "rented", archived_at: null, gps_device_id: "dev-a" },
      { id: "b", year: 2015, make: "Ford", model: "Fusion", license_plate: "BBB222", vin: "VINB", status: "available", archived_at: null },
    ];
    const report = buildFixedCosts({
      today: "2026-12-24",
      vehicles: cars,
      rentals: [],
      items: [
        { id: "gps", kind: "gps", scope: "default", vehicle_id: null, rental_id: null, label: "Default GPS", provider: "One Step", amount: 13.95, frequency: "monthly", next_due_on: null, active: true, notes: null },
        { id: "spare", kind: "gps", scope: "fleet", vehicle_id: null, rental_id: null, label: "Spare Trackers", provider: "One Step", amount: 83.7, frequency: "monthly", next_due_on: null, active: true, notes: null, quantity: 17 },
      ],
    });
    expect(report.cars.find((c) => c.vehicleId === "a")?.gps).toBe(13.95);
    expect(report.cars.find((c) => c.vehicleId === "b")?.gps).toBe(0);
    expect(report.totals.gpsCars).toBe(1);
    expect(report.totals.spareCount).toBe(16);
    expect(report.totals.spareMonthly).toBe(Math.round(16 * 13.95 * 100) / 100);
    expect(report.totals.gpsMonthly).toBe(Math.round((13.95 + 16 * 13.95) * 100) / 100);
  });
});
