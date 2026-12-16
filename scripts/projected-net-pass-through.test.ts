/**
 * Projected Net counts every dollar we expect to net (Dolmar t1153u to t1155u, Dec 15 2026):
 * deals, late fees, rent that is only autopay-paused, and only OUR fee on toll and ticket bills.
 * Schrita (deal + open-ended pause + toll) and Damon (scheduled $200 late fee) are the live cases.
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { feePortionCents, splitPassThrough, tollExpenseMonth } from "../src/lib/pass-through";
import { earningsMetrics, metricsScope, scopedOutlook, ZERO_PARTS } from "../src/lib/earnings-metrics";
import { scheduledChargeFromRow } from "../src/lib/earnings-expected";
import type { RentPause } from "../src/lib/rent-pause";

const TODAY = "2026-12-15";
const rental = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: `d-${id}`, application_id: null, vehicle_id: `car-${id}`,
  start_date: "2026-11-02", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-17",
  autopay_active: true, stripe_subscription_id: `sub_${id}`, autopay_next_charge_on: "2026-12-17", balance_due_cents: null, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown> = {}) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: `d-${rentalId}`, type: "rent", reason: "rent", notes: null, status: "paid",
  amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, refunded_amount: 0, due_date: "2026-12-10", paid_date: "2026-12-10",
  stripe_paid_at: null, created_at: "2026-12-10T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, vehicle_id: `car-${rentalId}`, ...extra,
});
const upcoming = (o: ReturnType<typeof buildEarningsOutlook>, car: string) => o.entries.filter((e) => e.vehicleId === car).reduce((s, e) => s + e.upcomingCents, 0);
const overdue = (o: ReturnType<typeof buildEarningsOutlook>, car: string) => o.entries.filter((e) => e.vehicleId === car && !e.closed).reduce((s, e) => s + e.overdueCents, 0);

// Schrita: Dec 9 week open ($350 + $150 late fees) moved to Dec 16 under an $850 deal, a $32.62 toll due Dec 16,
// subscription paused with no end date, weeks through Dec 31 at $350.
const schrita = () => ({
  rental: rental("s", { next_payment_due: "2026-12-09", autopay_active: false, autopay_next_charge_on: null }),
  deal: pay("s-deal", "s", { status: "overdue", amount: 350, balance_due: 500, late_fees: 150, net_collected: 0, due_date: "2026-12-09", paid_date: null,
    notes: "[payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00] Dec 9 rent + late fees moved to Dec 16." }),
  toll: pay("s-toll", "s", { type: "toll", reason: "Toll: FDOT notice", notes: "FDOT notice (plate X): $30.12 tolls + $2.50 FDOT fee = $32.62", status: "unpaid", amount: 32.62, balance_due: 32.62, net_collected: 0, due_date: "2026-12-16", paid_date: null }),
  tollCharge: { id: "t1", paymentId: "s-toll", vehicleId: "car-s", chargeType: "toll", amount: "32.62", adminFee: "0", notes: "FDOT tolls Nov 2-15: $32.62.", status: "unpaid", agencyDueDate: "2026-12-16", createdOn: "2026-12-15" },
  paused: new Map<string, RentPause>([["s", { through: null, behavior: "void" }]]),
});

describe("pass-through split", () => {
  test("toll with the fee written inside the amount", () => {
    expect(splitPassThrough({ chargeType: "toll", amount: "32.62", adminFee: "0", notes: null }, "Toll: $30.12 tolls + $2.50 FDOT fee = $32.62")).toEqual({ billedCents: 3262, feeCents: 250, expenseCents: 3262 });
    expect(splitPassThrough({ chargeType: "toll", amount: "3.36", adminFee: "0", notes: "FDOT toll Oct 28: $0.86 toll + $2.50 FDOT fee = $3.36." })).toEqual({ billedCents: 336, feeCents: 250, expenseCents: 336 });
  });
  test("ticket: the $100 ticket is not revenue, the $25 fee is", () => {
    expect(splitPassThrough({ chargeType: "citation", amount: "100", adminFee: "25", notes: "$100 ticket + $25 admin fee = $125" })).toEqual({ billedCents: 12500, feeCents: 2500, expenseCents: 10000 });
  });
  test("a toll or ticket with no fee adds $0", () => {
    expect(splitPassThrough({ chargeType: "toll", amount: "12.00", adminFee: "0", notes: "plain toll" }).feeCents).toBe(0);
    expect(splitPassThrough({ chargeType: "citation", amount: "100", adminFee: "0", notes: "a ticket + $2.50 fee" }).feeCents).toBe(0);
  });
  test("a part payment counts its share of the fee; the whole bill counts the whole fee", () => {
    const split = { billedCents: 3262, feeCents: 250, expenseCents: 3262 };
    expect(feePortionCents(split, 3262)).toBe(250);
    expect(feePortionCents(split, 1631)).toBe(125);
    expect(feePortionCents(split, 0)).toBe(0);
  });
  test("the expense month follows the toll ledger date", () => {
    expect(tollExpenseMonth({ agencyDueDate: "2027-01-03", createdOn: "2026-12-15" })).toBe("2027-01");
    expect(tollExpenseMonth({ agencyDueDate: null, createdOn: "2026-12-15" })).toBe("2026-12");
  });
});

describe("Schrita: deal, toll and open-ended pause", () => {
  const s = schrita();
  const base = { today: TODAY, rentalRows: [s.rental], payments: [pay("s-w1", "s", { due_date: "2026-12-02", paid_date: "2026-12-02" }), s.deal, s.toll], rentPauses: s.paused };

  test("every dollar she owes through Dec 31 is expected: $850 deal, Dec 23 and Dec 30 rent, and our $2.50 on the toll", () => {
    const o = buildEarningsOutlook({ ...base, tollCharges: [s.tollCharge] });
    // 500 balance (350 rent + 150 late fees) + 350 deal week + 350 (Dec 23) + 350 (Dec 30) + 2.50 toll fee
    expect(upcoming(o, "car-s")).toBe(50000 + 35000 + 35000 + 35000 + 250);
    expect(overdue(o, "car-s")).toBe(0);
    expect(o.pausedCents).toBe(0);
  });

  test("the toll principal is not revenue: without a fee on the bill it adds $0", () => {
    const o = buildEarningsOutlook({ ...base, tollCharges: [{ ...s.tollCharge, notes: "plain" }], payments: [base.payments[0]!, s.deal, { ...s.toll, notes: "FDOT notice" }] });
    expect(upcoming(o, "car-s")).toBe(50000 + 35000 + 35000 + 35000);
  });

  test("a toll dated after today is not an expense yet, so there is nothing to take back until its date", () => {
    const o = buildEarningsOutlook({ ...base, tollCharges: [s.tollCharge] });
    expect(o.entries.reduce((sum, e) => sum + (e.reimbursableCents ?? 0), 0)).toBe(0);
    const dec16 = buildEarningsOutlook({ ...base, today: "2026-12-16", tollCharges: [s.tollCharge] });
    expect(dec16.entries.reduce((sum, e) => sum + (e.reimbursableCents ?? 0), 0)).toBe(3262);
  });

  test("the toll expense is reimbursable, so Projected Net holds only the fee", () => {
    const o = buildEarningsOutlook({ ...base, tollCharges: [{ ...s.tollCharge, agencyDueDate: "2026-12-14" }] });
    expect(o.entries.reduce((sum, e) => sum + (e.reimbursableCents ?? 0), 0)).toBe(3262);
    const scope = metricsScope({ year: 2026, month: 12, today: TODAY });
    const scoped = scopedOutlook(o, scope)!;
    expect(scoped.reimbursableCents).toBe(3262);
    // Expenses so far hold the whole $32.62 toll bill (Tolls And Tickets). Revenue so far is $0.
    const m = earningsMetrics({ ...ZERO_PARTS, companyCents: 3262, upcomingCents: 250, reimbursableCents: scoped.reimbursableCents });
    expect(m.projectedNetCents).toBe(250); // +$2.50 fee, nothing else
    expect(m.actualNetCents).toBe(-3262);
  });

  test("a car or renter filter leaves company costs, and their reimbursable part, out", () => {
    const o = buildEarningsOutlook({ ...base, tollCharges: [{ ...s.tollCharge, agencyDueDate: "2026-12-14" }] });
    expect(scopedOutlook(o, metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "car-s" }))!.reimbursableCents).toBe(0);
    expect(scopedOutlook(o, metricsScope({ year: 2026, month: 11, today: TODAY }))!.reimbursableCents).toBe(0);
    expect(scopedOutlook(o, metricsScope({ year: 2026, month: null, today: TODAY }))!.reimbursableCents).toBe(3262);
  });

  test("a pause with a resume date is still a rent holiday; only an open-ended pause keeps the weeks", () => {
    const holiday = new Map<string, RentPause>([["s", { through: "2026-12-23", behavior: "void" }]]);
    const o = buildEarningsOutlook({ ...base, rentPauses: holiday, tollCharges: [s.tollCharge] });
    // Dec 16 (deal week) still counts, Dec 23 is in the holiday, Dec 30 counts.
    expect(upcoming(o, "car-s")).toBe(50000 + 35000 + 35000 + 250);
  });

  test("an overdue toll bill counts only the fee and Overdue still ties to Payments", () => {
    const late = { ...s.toll, dueDate: "2026-12-10" };
    const o = buildEarningsOutlook({ ...base, payments: [base.payments[0]!, s.deal, late], tollCharges: [s.tollCharge] });
    expect(overdue(o, "car-s")).toBe(250);
    expect(o.overdueCents).toBe(250);
  });
});

describe("Damon: the $200 late fee due Dec 19", () => {
  const damon = rental("d", { next_payment_due: "2026-12-17", autopay_next_charge_on: "2026-12-17" });
  const lateFee = pay("d-lf", "d", { type: "late_fee", reason: "Late Fee", status: "pending", amount: 200, balance_due: 200, net_collected: 0, due_date: "2026-12-19", paid_date: null });
  const scheduled = scheduledChargeFromRow({ id: "sc1", rental_id: "d", amount: "200.00", charge_on: "2026-12-19", for_date: "2026-12-10", status: "scheduled", reason: "late_fee", payment_id: null, stripe_payment_intent_id: null });
  const paid = pay("d-w1", "d", { due_date: "2026-12-10", paid_date: "2026-12-14" });

  test("counts once in Upcoming, with the weekly rent on Dec 17, 24 and 31", () => {
    const withRow = buildEarningsOutlook({ today: TODAY, rentalRows: [damon], payments: [paid, lateFee] });
    expect(upcoming(withRow, "car-d")).toBe(3 * 35000 + 20000);
    const withBoth = buildEarningsOutlook({ today: TODAY, rentalRows: [damon], payments: [paid, lateFee], scheduledCharges: [scheduled] });
    expect(upcoming(withBoth, "car-d")).toBe(3 * 35000 + 20000);
    const onlyScheduled = buildEarningsOutlook({ today: TODAY, rentalRows: [damon], payments: [paid], scheduledCharges: [scheduled] });
    expect(upcoming(onlyScheduled, "car-d")).toBe(3 * 35000 + 20000);
  });
});

describe("the cards, the By Vehicle table and Upcoming use one set of numbers", () => {
  test("Upcoming is the sum of the cars, and Projected Net is Actual Net + Upcoming + Overdue + repaid bills", () => {
    const s = schrita();
    const d = rental("d");
    const o = buildEarningsOutlook({
      today: TODAY, rentalRows: [s.rental, d], payments: [pay("s-w1", "s", { due_date: "2026-12-02", paid_date: "2026-12-02" }), s.deal, s.toll, pay("d-w1", "d", { due_date: "2026-12-10", paid_date: "2026-12-14" })],
      rentPauses: s.paused, tollCharges: [{ ...s.tollCharge, agencyDueDate: "2026-12-14" }],
    });
    const scoped = scopedOutlook(o, metricsScope({ year: 2026, month: 12, today: TODAY }))!;
    const carSum = [...scoped.byCar.values()].reduce((sum, v) => sum + v.upcomingCents, 0);
    expect(carSum).toBe(scoped.upcomingCents);
    expect(scoped.upcomingCents).toBe(o.upcomingCents);
    const m = earningsMetrics({ ...ZERO_PARTS, collectedCents: 100000, vehicleExpenseCents: 20000, companyCents: 3262, upcomingCents: scoped.upcomingCents, overdueCents: scoped.overdueCents, reimbursableCents: scoped.reimbursableCents });
    expect(m.projectedNetCents).toBe(m.actualNetCents + scoped.upcomingCents + scoped.overdueCents + scoped.reimbursableCents);
  });
});
