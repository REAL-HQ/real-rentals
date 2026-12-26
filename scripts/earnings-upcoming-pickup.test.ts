/**
 * Live Earnings Upcoming: reservation fees stay out of the prepaid subtraction,
 * and reserved / pending_reservation pickup balances count once on Overview and
 * Payments. Run: bun test scripts/earnings-upcoming-pickup.test.ts
 */
import { describe, expect, test } from "bun:test";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { pickupBalanceCents, reservedExpectedRent } from "../src/lib/earnings-expected";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { earningsConsistency } from "../src/lib/earnings-consistency";
import { scopedOutlook, metricsScope } from "../src/lib/earnings-metrics";
import { buildRangeCalendar } from "../src/lib/week-calendar";

const TODAY = "2026-12-26";

const active = {
  id: "r-active",
  status: "active",
  driver_id: "d-active",
  vehicle_id: "car-active",
  start_date: "2026-12-01",
  end_date: null,
  weekly_rate: 350,
  next_payment_due: "2026-12-29",
  autopay_active: true,
  stripe_subscription_id: "sub_active",
};

const pending = {
  id: "r-pending",
  status: "pending_reservation",
  driver_id: "d-pending",
  application_id: "app-pending",
  vehicle_id: "car-pending",
  start_date: "2026-12-29",
  end_date: null,
  weekly_rate: 385,
  next_payment_due: null,
  reservation_deposit_amount: 50,
  reservation_deposit_status: "applied",
  reservation_deposit_payment_id: "fee-pending",
  agreement_balance_due: "$335.00",
  agreement_weekly_amount: 385,
};

const reserved = { ...pending, id: "r-reserved", status: "reserved", driver_id: "d-reserved", vehicle_id: "car-reserved", reservation_deposit_payment_id: "fee-reserved" };

const fee = (id: string, rentalId: string, extra: Record<string, unknown> = {}) => ({
  id,
  rental_id: rentalId,
  driver_id: `d-${rentalId.replace("r-", "")}`,
  type: "reservation",
  reason: "reservation_fee",
  notes: "reservation_fee:pending",
  status: "paid",
  amount: 50,
  balance_due: 0,
  net_collected: 50,
  due_date: TODAY,
  paid_date: TODAY,
  ...extra,
});

const rentDue = {
  id: "rent-due",
  rental_id: "r-active",
  type: "rent",
  status: "pending",
  amount: 350,
  balance_due: 350,
  due_date: "2026-12-29",
  paid_date: null,
};

describe("reservation fee is not subtracted from Payments Upcoming", () => {
  test("a paid $50 reservation fee due today does not reduce Upcoming", () => {
    const withoutFee = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [rentDue],
      rentals: [active],
    });
    const withFee = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [rentDue, fee("fee-pending", "r-pending")],
      rentals: [active],
    });
    expect(withoutFee.upcoming).toBe(350);
    expect(withFee.upcoming).toBe(350);
  });

  test("a paid deposit due today is not subtracted either", () => {
    const withDeposit = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [rentDue, { id: "dep", rental_id: "r-pending", type: "deposit", status: "paid", amount: 200, balance_due: 0, net_collected: 200, due_date: TODAY, paid_date: TODAY }],
      rentals: [active],
    });
    expect(withDeposit.upcoming).toBe(350);
  });

  test("prepaid rent due later this month is still subtracted", () => {
    const prepaid = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [{ id: "prepaid", rental_id: "r-active", type: "rent", status: "paid", amount: 350, balance_due: 0, net_collected: 350, due_date: "2026-12-29", paid_date: TODAY }],
      rentals: [active],
    });
    expect(prepaid.upcoming).toBe(0);
  });
});

describe("pickup balance helper", () => {
  test("signed agreement Balance Due At Pickup is preferred: $385 week − $50 fee = $335", () => {
    const payments = [ledgerPaymentFromRow(fee("fee-pending", "r-pending"))];
    expect(pickupBalanceCents(pending, payments)).toBe(33500);
    const { dates } = reservedExpectedRent(pending, payments, TODAY, "2026-12-31");
    expect(dates).toEqual([{ date: "2026-12-29", cents: 33500 }]);
  });

  test("without a stored balance, weekly rate including waiver minus the paid fee", () => {
    const row = { ...pending, agreement_balance_due: null };
    const payments = [ledgerPaymentFromRow(fee("fee-pending", "r-pending"))];
    expect(pickupBalanceCents(row, payments)).toBe(33500);
  });
});

describe("pending_reservation pickup counts once on Overview and Payments", () => {
  const payments = [rentDue, fee("fee-pending", "r-pending")];
  const ledgerPays = payments.map((p) => ledgerPaymentFromRow(p));

  test("Overview and Payments both add the $335 pickup on Dec 29", () => {
    const outlook = buildEarningsOutlook({
      today: TODAY,
      rentalRows: [active],
      payments: ledgerPays,
      reservedRows: [pending],
      reservedPayments: ledgerPays,
    });
    expect(outlook.reservedCents).toBe(33500);
    expect(outlook.entries.some((e) => e.vehicleId === "car-pending" && e.day === "2026-12-29" && e.upcomingCents === 33500)).toBe(true);
    const cash = buildPaymentsCashflowSummary({
      today: TODAY,
      payments,
      rentals: [active, pending],
      reservedRows: [pending],
    });
    expect(cash.upcoming).toBe(685);
    const scoped = scopedOutlook(outlook, metricsScope({ year: 2026, month: 12, today: TODAY }));
    expect(scoped?.upcomingCents).toBe(68500);
    const mismatches = earningsConsistency({
      revenueCents: 0,
      passThroughCents: 0,
      paymentsCollectedCents: 5000,
      stripeGrossCents: 5000,
      manualPaymentsCents: 0,
      overviewRevenueCents: 0,
      overviewExpensesCents: 0,
      overviewNetCents: 0,
      carTotalRevenueCents: 0,
      carTotalExpensesCents: 0,
      carTotalNetCents: 0,
      expensesPageRevenueCents: 0,
      expensesPageExpensesCents: 0,
      expensesPageNetCents: 0,
      calendarProjectedCents: 100,
      calendarCollectedCents: 40,
      calendarRemainingCents: 60,
      calendarCashCents: 5000,
      overviewUpcomingCents: scoped?.upcomingCents ?? 0,
      paymentsUpcomingCents: Math.round(cash.upcoming * 100),
      upcomingPassThroughCents: 0,
    });
    expect(mismatches.filter((m) => m.check === "Upcoming")).toEqual([]);
  });

  test("reserved status uses the same pickup helper", () => {
    const outlook = buildEarningsOutlook({
      today: TODAY,
      rentalRows: [],
      payments: [],
      reservedRows: [reserved],
      reservedPayments: [ledgerPaymentFromRow(fee("fee-reserved", "r-reserved"))],
    });
    expect(outlook.reservedCents).toBe(33500);
    const cash = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [fee("fee-reserved", "r-reserved")],
      rentals: [reserved],
    });
    expect(cash.upcoming).toBe(335);
  });

  test("the week calendar lists the pickup on the start date", () => {
    const cal = buildRangeCalendar({
      today: TODAY,
      from: "2026-12-27",
      through: "2026-12-31",
      rentals: [ledgerRentalFromRow(active)],
      payments: ledgerPays,
      reservedRows: [pending],
      reservedPayments: ledgerPays,
    });
    const day = cal.days.find((d) => d.date === "2026-12-29");
    expect(day?.scheduled.some((s) => s.rentalId === "r-pending" && s.amount === 335)).toBe(true);
    expect(Math.round((cal.totals.projected - cal.totals.collected) * 100)).toBe(Math.round(cal.totals.remaining * 100));
  });
});

describe("no double count after activation", () => {
  test("once the rental is active, pickup projection is gone and the rent row is counted once", () => {
    const activated = { ...pending, status: "active", next_payment_due: "2027-01-05", weekly_rate: 385 };
    const week1 = {
      id: "week1",
      rental_id: "r-pending",
      type: "rent",
      status: "pending",
      amount: 335,
      balance_due: 335,
      due_date: "2026-12-29",
      paid_date: null,
      reason: "Week 1 rent balance due at pickup (applied $50 reservation fee)",
    };
    const outlook = buildEarningsOutlook({
      today: TODAY,
      rentalRows: [activated],
      payments: [ledgerPaymentFromRow(week1), ledgerPaymentFromRow(fee("fee-pending", "r-pending", { notes: "reservation_fee:pending credited_week1:r-pending" }))],
      reservedRows: [pending],
      reservedPayments: [ledgerPaymentFromRow(fee("fee-pending", "r-pending"))],
    });
    expect(outlook.reservedCents).toBe(0);
    const pickupEntries = outlook.entries.filter((e) => e.vehicleId === "car-pending" && e.day === "2026-12-29");
    // Active schedule holds week 1 once. The $335 hold projection is not added on top.
    expect(pickupEntries.reduce((s, e) => s + e.upcomingCents, 0)).toBeLessThanOrEqual(38500);
    expect(pickupEntries.reduce((s, e) => s + e.upcomingCents, 0)).toBeGreaterThan(0);
    const cash = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [week1, fee("fee-pending", "r-pending")],
      rentals: [activated],
      reservedRows: [],
    });
    expect(cash.upcoming).toBe(335);
    const stillHeld = buildPaymentsCashflowSummary({
      today: TODAY,
      payments: [week1, fee("fee-pending", "r-pending")],
      rentals: [activated, pending],
      reservedRows: [pending],
    });
    // reservedRows still names the old hold, but the rental is active: count week 1 once.
    expect(stillHeld.upcoming).toBe(cash.upcoming);
  });
});
