import { describe, expect, test } from "bun:test";
import { buildOwnerPnlMonth, attachInvoiceIdsFromPayments, fillChargeIdsFromDirectory, type OwnerCharge, type OwnerPaymentLink, type OwnerRentalLink } from "../src/lib/owner-pnl";
import { splitInvoiceRentAndLateFees } from "../src/lib/invoice-rent-split";
import { collectedPassThroughCents, earningsConsistency } from "../src/lib/earnings-consistency";
import { passThroughByPayment } from "../src/lib/pass-through";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { collectedFullInRange, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { scopedOutlook, metricsScope } from "../src/lib/earnings-metrics";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { periodFixedCosts } from "../src/lib/fixed-cost-period";

const rental: OwnerRentalLink = { id: "r1", vehicleId: "car", customerId: "cus_1", subscriptionId: "sub_1", driverId: "d1", startDate: "2026-12-01", status: "active" };

function pay(extra: Partial<OwnerPaymentLink> & { id: string }): OwnerPaymentLink {
  return { vehicleId: "car", rentalId: "r1", driverId: "d1", type: "rent", status: "paid", paymentMethod: "card", amount: "50.00", paidDate: "2026-12-07", paymentIntentId: null, invoiceId: null, subscriptionId: null, netCollected: extra.amount ?? "50.00", ...extra };
}

describe("earnings consistency", () => {
  test("invoice-paid rows do not double count once the invoice payment names the charge", () => {
    const payments = [
      pay({ id: "inv-row", invoiceId: "in_1", amount: "50.00", netCollected: "50.00" }),
      pay({ id: "pi-row", paymentIntentId: "pi_2", chargeId: "ch_2", amount: "350.00", netCollected: "350.00", paidDate: "2026-12-09" }),
      pay({ id: "cash-row", paymentMethod: "cash", amount: "40.00", netCollected: "40.00", paidDate: "2026-12-10", status: "paid" }),
    ];
    const charges: OwnerCharge[] = attachInvoiceIdsFromPayments([
      { id: "ch_1", customerId: "cus_1", paymentIntentId: "pi_1", invoiceId: null, subscriptionId: null, amountCents: 5000, currency: "usd", succeeded: true, created: Date.parse("2026-12-07T17:00:00Z") / 1000 },
      { id: "ch_2", customerId: "cus_1", paymentIntentId: "pi_2", invoiceId: null, subscriptionId: null, amountCents: 35000, currency: "usd", succeeded: true, created: Date.parse("2026-12-09T17:00:00Z") / 1000 },
    ], [{ invoiceId: "in_1", intentId: "pi_1", chargeId: null }]);
    const filled = fillChargeIdsFromDirectory(charges, payments, [rental]);
    const month = buildOwnerPnlMonth({
      month: "2026-12",
      payments,
      rentals: [rental],
      charges: filled,
      expenses: [],
      maintenance: [],
      refunds: [],
      vehicles: [{ id: "car", year: 2015, make: "Ford", model: "Fusion", licensePlate: "SIVZ88" }],
    });
    expect(month.revenueCents).toBe(44000);
  });

  test("late fee lines split off the rent amount", () => {
    const split = splitInvoiceRentAndLateFees({
      amount_due: 10000,
      lines: { data: [
        { amount: 5000, description: "Late fee, 1 day (Dec 25) on Dec 24 daily rent", metadata: { late_day: "2026-12-25" } },
        { amount: 5000, description: "1 × Daily Rent" },
      ] },
    });
    expect(split).toEqual({ rent: 50, lateFees: 50, total: 100 });
  });

  test("fixture month pins the cross-page equalities", () => {
    const rentalRow = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-25", start_date: "2026-12-01", vehicle_id: "car", driver_id: "d1" });
    const rent = ledgerPaymentFromRow({ id: "p1", rental_id: "r1", vehicle_id: "car", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-04", paid_date: "2026-12-04" });
    const toll = ledgerPaymentFromRow({ id: "t1", rental_id: "r1", vehicle_id: "car", type: "toll", status: "paid", amount: 32.62, net_collected: 32.62, balance_due: 0, due_date: "2026-12-16", paid_date: "2026-12-16" });
    const cash = ledgerPaymentFromRow({ id: "c1", rental_id: "r1", vehicle_id: "car", type: "rent", status: "paid", amount: 40, net_collected: 40, payment_method: "cash", balance_due: 0, due_date: "2026-12-11", paid_date: "2026-12-11" });
    const links = passThroughByPayment([{ id: "toll1", payment_id: "t1", amount: 30.12, admin_fee: 2.5, charge_type: "toll", status: "paid" }], [toll]);
    const payments = [rent, toll, cash];
    const cal = buildRangeCalendar({ today: "2026-12-20", from: "2026-12-01", through: "2026-12-31", rentals: [rentalRow], payments, passThrough: links });
    const collected = collectedFullInRange(payments, "2026-12-01", "2026-12-20");
    expect(Math.round(cal.totals.cashReceived * 100)).toBe(Math.round(collected.total * 100));
    const covered = buildRangeCalendar({
      today: "2026-12-25",
      from: "2026-12-01",
      through: "2026-12-31",
      rentals: [rentalRow],
      payments: [
        ledgerPaymentFromRow({ id: "a", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-04", paid_date: "2026-12-04" }),
        ledgerPaymentFromRow({ id: "b", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-11", paid_date: "2026-12-11" }),
        ledgerPaymentFromRow({ id: "c", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-18", paid_date: "2026-12-18" }),
        toll,
      ],
      passThrough: links,
    });
    expect(Math.round((covered.totals.projected - covered.totals.collected) * 100)).toBe(Math.round(covered.totals.remaining * 100));
    const mismatches = earningsConsistency({
      revenueCents: 39250,
      passThroughCents: 3012,
      paymentsCollectedCents: Math.round(collected.total * 100),
      stripeGrossCents: 38262,
      manualPaymentsCents: 4000,
      overviewRevenueCents: 100,
      overviewExpensesCents: 10,
      overviewNetCents: 90,
      carTotalRevenueCents: 100,
      carTotalExpensesCents: 10,
      carTotalNetCents: 90,
      expensesPageRevenueCents: 100,
      expensesPageExpensesCents: 10,
      expensesPageNetCents: 90,
      calendarProjectedCents: Math.round(covered.totals.projected * 100),
      calendarCollectedCents: Math.round(covered.totals.collected * 100),
      calendarRemainingCents: Math.round(covered.totals.remaining * 100),
      calendarCashCents: Math.round(cal.totals.cashReceived * 100),
      overviewUpcomingCents: 0,
      paymentsUpcomingCents: 0,
    });
    expect(mismatches.filter((m) => m.check === "Calendar" || m.check === "Collected")).toEqual([]);
  });

  test("a closed rental toll is Upcoming, and Overview counts only the fee", () => {
    const outlook = buildEarningsOutlook({
      today: "2026-12-25",
      rentalRows: [
        { id: "open", status: "closed", vehicle_id: "car", driver_id: "d2", weekly_rate: 350, start_date: "2026-11-01", end_date: "2026-11-25" },
      ],
      payments: [ledgerPaymentFromRow({ id: "toll-closed", rental_id: "open", vehicle_id: "car", driver_id: "d2", type: "toll", status: "pending", amount: 91.22, balance_due: 91.22, due_date: "2026-12-30" })],
      tollCharges: [{ id: "tc", paymentId: "toll-closed", vehicleId: "car", amount: 66.47, adminFee: 24.75, chargeType: "toll", status: "billed" }],
    });
    const scoped = scopedOutlook(outlook, metricsScope({ year: 2026, month: 12, today: "2026-12-25" }));
    expect(outlook.entries.some((e) => e.upcomingCents === 2475)).toBe(true);
    expect(scoped?.upcomingCents).toBe(2475);
    const cash = buildPaymentsCashflowSummary({
      today: "2026-12-25",
      payments: [{ id: "toll-closed", rental_id: "open", vehicle_id: "car", type: "toll", status: "pending", amount: 91.22, balance_due: 91.22, due_date: "2026-12-30" }],
      rentals: [{ id: "open", status: "closed", vehicle_id: "car" }],
    });
    expect(cash.upcoming).toBe(91.22);
  });

  test("a stale payment vehicle loses to the swap-day car", () => {
    const { paymentVehicleId } = require("../src/lib/owner-pnl") as typeof import("../src/lib/owner-pnl");
    const rental = { id: "cfbf", vehicleId: "ep79", customerId: null, subscriptionId: null };
    const swaps = [{ rentalId: "cfbf", fromVehicleId: "sivz", toVehicleId: "ep79", completedAt: "2026-12-23T19:09:43Z" }];
    expect(paymentVehicleId({ id: "old", vehicleId: "sivz", rentalId: "cfbf", type: "rent", dueDate: "2026-12-15", paidDate: "2026-12-15", paymentIntentId: null, invoiceId: null, subscriptionId: null }, [rental], swaps)).toBe("sivz");
    expect(paymentVehicleId({ id: "swap", vehicleId: "sivz", rentalId: "cfbf", type: "rent", dueDate: "2026-12-23", paidDate: "2026-12-23", paymentIntentId: null, invoiceId: null, subscriptionId: null }, [rental], swaps)).toBe("ep79");
  });

  test("calendar cash for an earlier due keeps Projected equal to Collected plus Remaining", () => {
    const rentalRow = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-28", start_date: "2026-12-01", vehicle_id: "car", driver_id: "d1" });
    const payments = [
      ledgerPaymentFromRow({ id: "late", rental_id: "r1", type: "rent", status: "paid", amount: 100, net_collected: 100, balance_due: 0, due_date: "2026-11-30", paid_date: "2026-12-03" }),
      ledgerPaymentFromRow({ id: "w1", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-04", paid_date: "2026-12-04" }),
      ledgerPaymentFromRow({ id: "w2", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-11", paid_date: "2026-12-11" }),
      ledgerPaymentFromRow({ id: "w3", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-18", paid_date: "2026-12-18" }),
      ledgerPaymentFromRow({ id: "w4", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, balance_due: 0, due_date: "2026-12-21", paid_date: "2026-12-21" }),
    ];
    const cal = buildRangeCalendar({ today: "2026-12-25", from: "2026-12-01", through: "2026-12-31", rentals: [rentalRow], payments });
    expect(Math.round(cal.totals.collected * 100)).toBe(150000);
    expect(Math.round(cal.totals.cashReceived * 100)).toBe(150000);
    expect(Math.round((cal.totals.projected - cal.totals.collected) * 100)).toBe(Math.round(cal.totals.remaining * 100));
    const itemized = cal.days.filter((day) => day.projected || day.collected || day.remaining).map((day) => `${day.date} projected ${day.projected} collected ${day.collected} remaining ${day.remaining}`);
    expect(itemized.length).toBeGreaterThan(0);
    expect(Math.round(cal.days.reduce((sum, day) => sum + day.remaining, 0) * 100)).toBe(Math.round(cal.totals.remaining * 100));
  });

  test("a reintroduced duplicate payment fails the revenue check", () => {
    const clean = earningsConsistency({
      revenueCents: 860455,
      passThroughCents: 17508,
      paymentsCollectedCents: 877963,
      stripeGrossCents: 870000,
      manualPaymentsCents: 20000,
      overviewRevenueCents: 860455,
      overviewExpensesCents: 1,
      overviewNetCents: 1,
      carTotalRevenueCents: 860455,
      carTotalExpensesCents: 1,
      carTotalNetCents: 1,
      expensesPageRevenueCents: 860455,
      expensesPageExpensesCents: 1,
      expensesPageNetCents: 1,
      calendarProjectedCents: 100,
      calendarCollectedCents: 40,
      calendarRemainingCents: 60,
      calendarCashCents: 877963,
      overviewUpcomingCents: 190445,
      paymentsUpcomingCents: 200407,
      upcomingPassThroughCents: 9962,
    });
    expect(clean).toEqual([]);
    const doubled = earningsConsistency({
      revenueCents: 1417660,
      passThroughCents: 17508,
      paymentsCollectedCents: 877963,
      stripeGrossCents: 870000,
      manualPaymentsCents: 20000,
      overviewRevenueCents: 1417660,
      overviewExpensesCents: 1,
      overviewNetCents: 1,
      carTotalRevenueCents: 1417660,
      carTotalExpensesCents: 1,
      carTotalNetCents: 1,
      expensesPageRevenueCents: 1417660,
      expensesPageExpensesCents: 1,
      expensesPageNetCents: 1,
      calendarProjectedCents: 100,
      calendarCollectedCents: 40,
      calendarRemainingCents: 60,
      calendarCashCents: 877963,
      overviewUpcomingCents: 190445,
      paymentsUpcomingCents: 200407,
      upcomingPassThroughCents: 9962,
    });
    expect(doubled.some((row) => row.check === "Revenue")).toBe(true);
  });

  test("December live-shaped figures return no mismatch for the month through today and the Month view", () => {
    const rent = ledgerPaymentFromRow({ id: "f6285663", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25", stripe_invoice_id: "in_dec" });
    const toll = ledgerPaymentFromRow({ id: "toll-paid", rental_id: "r1", type: "toll", status: "paid", amount: 32.62, net_collected: 32.62, due_date: "2026-12-16", paid_date: "2026-12-16" });
    const links = passThroughByPayment([{ id: "tc", paymentId: "toll-paid", amount: 30.12, adminFee: 2.5, chargeType: "toll", status: "paid" }], [toll]);
    const payments = [rent, toll];
    const collected = Math.round(collectedFullInRange(payments, "2026-12-01", "2026-12-25").total * 100);
    const passThrough = collectedPassThroughCents(payments, "2026-12-01", "2026-12-25", links);
    const revenue = collected - passThrough;
    const rentalRow = ledgerRentalFromRow({ id: "r1", status: "active", weekly_rate: 350, next_payment_due: "2026-12-25", start_date: "2026-12-01", vehicle_id: "car", driver_id: "d1" });
    for (const through of ["2026-12-25", "2026-12-31"]) {
      const cal = buildRangeCalendar({ today: "2026-12-25", from: "2026-12-01", through, rentals: [rentalRow], payments, passThrough: links });
      const mismatches = earningsConsistency({
        revenueCents: revenue,
        passThroughCents: passThrough,
        paymentsCollectedCents: collected,
        stripeGrossCents: collected,
        manualPaymentsCents: 0,
        overviewRevenueCents: revenue,
        overviewExpensesCents: 46096,
        overviewNetCents: revenue - 46096,
        carTotalRevenueCents: revenue,
        carTotalExpensesCents: 46096,
        carTotalNetCents: revenue - 46096,
        expensesPageRevenueCents: revenue,
        expensesPageExpensesCents: 46096,
        expensesPageNetCents: revenue - 46096,
        calendarProjectedCents: Math.round(cal.totals.projected * 100),
        calendarCollectedCents: Math.round(cal.totals.collected * 100),
        calendarRemainingCents: Math.round(cal.totals.remaining * 100),
        calendarCashCents: Math.round(cal.totals.cashReceived * 100),
        overviewUpcomingCents: 190445,
        paymentsUpcomingCents: 200407,
        upcomingPassThroughCents: 9962,
      });
      expect(passThrough).toBe(3012);
      expect(mismatches).toEqual([]);
    }
  });

  test("duplicate rent rows flag even when Collected rises", () => {
    const base = ledgerPaymentFromRow({ id: "f6285663", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25", stripe_invoice_id: "in_dec", stripe_payment_intent_id: "pi_dec", stripe_charge_id: "ch_dec" });
    const cases = [
      ledgerPaymentFromRow({ id: "dup-invoice", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25", stripe_invoice_id: "in_dec" }),
      ledgerPaymentFromRow({ id: "dup-charge", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25", stripe_charge_id: "ch_dec" }),
      ledgerPaymentFromRow({ id: "dup-cleared", rental_id: "r1", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-25", paid_date: "2026-12-25" }),
    ];
    for (const dup of cases) {
      const payments = [base, dup];
      const collected = Math.round(collectedFullInRange(payments, "2026-12-01", "2026-12-25").total * 100);
      const passThrough = collectedPassThroughCents(payments, "2026-12-01", "2026-12-25", null);
      const mismatches = earningsConsistency({
        revenueCents: 35000,
        passThroughCents: passThrough,
        paymentsCollectedCents: collected,
        stripeGrossCents: 35000,
        manualPaymentsCents: 0,
        overviewRevenueCents: 35000,
        overviewExpensesCents: 0,
        overviewNetCents: 35000,
        carTotalRevenueCents: 35000,
        carTotalExpensesCents: 0,
        carTotalNetCents: 35000,
        expensesPageRevenueCents: 35000,
        expensesPageExpensesCents: 0,
        expensesPageNetCents: 35000,
        calendarProjectedCents: collected,
        calendarCollectedCents: collected,
        calendarRemainingCents: 0,
        calendarCashCents: collected,
        overviewUpcomingCents: 0,
        paymentsUpcomingCents: 0,
      });
      expect(passThrough).toBe(0);
      expect(collected).toBe(70000);
      expect(mismatches.some((row) => row.check === "Revenue")).toBe(true);
    }
  });

  test("December GPS keeps a billed tracker on the car or as a spare", () => {
    const report = periodFixedCosts({
      month: "2026-12",
      from: "2026-12-01",
      through: "2026-12-31",
      vehicles: [
        { id: "old", year: 2015, make: "Ford", model: "Fusion", license_plate: "OLD001", vin: "V1", status: "rented", archived_at: null, created_at: "2026-10-01T12:00:00Z", gps_device_id: "a" },
        { id: "new", year: 2015, make: "Ford", model: "Fusion", license_plate: "NEW001", vin: "V2", status: "rented", archived_at: null, created_at: "2026-12-22T16:00:00Z", gps_device_id: "b" },
      ],
      cars: [{ vehicleId: "old", gps: 13.95, status: "rented", createdAt: "2026-10-01" }, { vehicleId: "new", gps: 13.95, status: "rented", createdAt: "2026-12-22" }],
      fleetMonthly: 748.5,
      fleetNotes: null,
      renterPolicies: [],
      rentals: [],
      swaps: [],
      spareMonthly: 0,
    });
    const carGps = report.byCar.old!.gps + report.byCar.new!.gps;
    expect(Math.round((carGps + report.spare) * 100)).toBe(Math.round(27.9 * 100));
    const roamly = report.byCar.old!.commercial + report.byCar.new!.commercial + report.overheadCommercial;
    expect(Math.round(roamly * 100)).toBe(74850);
  });
});
