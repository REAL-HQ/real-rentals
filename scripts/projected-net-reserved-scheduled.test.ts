/**
 * Projected Net counts what is expected (Dolmar t1110u, Dec 14 2026): a reserved
 * rental from its pickup date, and a scheduled one-off charge before it runs.
 * Neither is ever counted twice once the money exists.
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { scheduledChargeFromRow, type ScheduledCharge } from "../src/lib/earnings-expected";

const TODAY = "2026-12-14";
const active = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: `d-${id}`, application_id: null, vehicle_id: `car-${id}`,
  start_date: "2026-12-07", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-21",
  autopay_active: true, stripe_subscription_id: `sub_${id}`, autopay_next_charge_on: "2026-12-21", balance_due_cents: null, ...extra,
});
const reserved = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "reserved", driver_id: `d-${id}`, application_id: null, vehicle_id: `car-${id}`,
  start_date: "2026-12-15", end_date: null, weekly_rate: 350, next_payment_due: null,
  autopay_active: false, stripe_subscription_id: null, autopay_next_charge_on: null, balance_due_cents: null,
  reservation_deposit_amount: 50, reservation_deposit_status: "applied", reservation_deposit_payment_id: `${id}-fee`, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown> = {}) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: `d-${rentalId}`, type: "rent", reason: null, notes: null, status: "paid",
  amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, refunded_amount: 0, due_date: "2026-12-07", paid_date: "2026-12-07",
  stripe_paid_at: null, created_at: "2026-12-07T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});
const fee = (rentalId: string, extra: Record<string, unknown> = {}) => pay(`${rentalId}-fee`, rentalId, {
  type: "reservation", reason: "reservation_fee", notes: "reservation_fee:a13c173b-3947-4622-a745-5a6d6110a65f", amount: 50, net_collected: 50, due_date: "2026-12-09", paid_date: "2026-12-09", created_at: "2026-12-09T22:42:17Z", ...extra,
});
const sched = (id: string, rentalId: string, extra: Record<string, unknown> = {}): ScheduledCharge => scheduledChargeFromRow({
  id, rental_id: rentalId, amount: "250.00", charge_on: "2026-12-16", status: "scheduled", reason: "rent", for_date: null, payment_id: null, stripe_payment_intent_id: null, ...extra,
});
const upcomingOf = (o: ReturnType<typeof buildEarningsOutlook>, car: string) => o.entries.filter((e) => e.vehicleId === car).reduce((s, e) => s + e.upcomingCents, 0);
const base = (extra: Partial<Parameters<typeof buildEarningsOutlook>[0]> = {}) => buildEarningsOutlook({ today: TODAY, rentalRows: [], payments: [], ...extra });

describe("reserved rentals", () => {
  test("Kameron: first week net of the paid Reservation Fee on pickup, then weekly rent (Dec 15, 22, 29)", () => {
    const o = base({ reservedRows: [reserved("k")], reservedPayments: [fee("k")] });
    expect(upcomingOf(o, "car-k")).toBe(30000 + 35000 + 35000);
    expect(o.reservedCents).toBe(100000);
    expect(o.upcomingCents).toBe(100000);
    expect(o.entries.every((e) => e.month === "2026-12" && e.driverId === "d-k")).toBe(true);
  });

  test("the fee is credited once: a fee already credited to week 1 reduces nothing", () => {
    const o = base({ reservedRows: [reserved("k")], reservedPayments: [fee("k", { notes: "reservation_fee:x credited_week1:k" })] });
    expect(upcomingOf(o, "car-k")).toBe(3 * 35000);
  });

  test("no fee row loaded: the rental's applied fee amount is used; no fee at all counts the full week", () => {
    expect(upcomingOf(base({ reservedRows: [reserved("k")] }), "car-k")).toBe(30000 + 70000);
    expect(upcomingOf(base({ reservedRows: [reserved("k", { reservation_deposit_status: null, reservation_deposit_payment_id: null })] }), "car-k")).toBe(3 * 35000);
  });

  test("a first week already paid before pickup is not projected again", () => {
    const o = base({ reservedRows: [reserved("k")], reservedPayments: [fee("k", { notes: "reservation_fee:x credited_week1:k" }), pay("k-w1", "k", { amount: 300, due_date: "2026-12-15", paid_date: "2026-12-12" })] });
    expect(upcomingOf(o, "car-k")).toBe(70000); // Dec 22 and 29
  });

  test("pickup today counts today; a later pickup counts from its date; the year ends Dec 31", () => {
    expect(upcomingOf(base({ reservedRows: [reserved("a", { start_date: TODAY })], reservedPayments: [fee("a")] }), "car-a")).toBe(30000 + 2 * 35000); // 14, 21, 28
    expect(upcomingOf(base({ reservedRows: [reserved("a", { start_date: "2026-12-30" })], reservedPayments: [fee("a")] }), "car-a")).toBe(30000);
    expect(upcomingOf(base({ reservedRows: [reserved("a", { start_date: "2027-01-04" })] }), "car-a")).toBe(0);
  });

  test("end_date stops the weeks", () => {
    expect(upcomingOf(base({ reservedRows: [reserved("a", { end_date: "2026-12-22" })], reservedPayments: [fee("a")] }), "car-a")).toBe(30000 + 35000);
  });

  test("no pickup date, a pickup date already passed, or no rate: left out and reported", () => {
    const o = base({ reservedRows: [reserved("n", { start_date: null }), reserved("p", { start_date: "2026-12-13" }), reserved("z", { weekly_rate: null })] });
    expect(o.upcomingCents).toBe(0);
    expect(o.reservedSkipped.map((s) => s.why).sort()).toEqual(["no_pickup_date", "no_rate", "pickup_passed"]);
  });

  test("cancelled and active rows are never projected as reservations", () => {
    const o = base({ rentalRows: [active("b")], payments: [pay("b-w1", "b")], reservedRows: [reserved("c", { status: "cancelled" }), reserved("b")] });
    // b is active (its schedule), c is cancelled: only b's own Dec 21 and 28.
    expect(o.reservedCents).toBe(0);
    expect(upcomingOf(o, "car-b")).toBe(2 * 35000);
    expect(upcomingOf(o, "car-c")).toBe(0);
  });

  test("once the rental is active the reservation projection is gone: pickup week is Revenue, later weeks come from the schedule", () => {
    const k = active("k", { start_date: "2026-12-15", next_payment_due: "2026-12-22", autopay_next_charge_on: "2026-12-22" });
    const o = buildEarningsOutlook({ today: "2026-12-15", rentalRows: [k], payments: [fee("k", { notes: "reservation_fee:x credited_week1:k" }), pay("k-w1", "k", { amount: 300, due_date: "2026-12-15", paid_date: "2026-12-15" })], reservedRows: [] });
    expect(upcomingOf(o, "car-k")).toBe(2 * 35000); // Dec 22, 29 only
  });

  test("the car's Upcoming follows the Vehicle and Renter filters through the entries", () => {
    const o = base({ rentalRows: [active("b")], payments: [pay("b-w1", "b")], reservedRows: [reserved("k")], reservedPayments: [fee("k")] });
    expect(o.entries.filter((e) => e.driverId === "d-k").reduce((s, e) => s + e.upcomingCents, 0)).toBe(100000);
    expect(upcomingOf(o, "car-b")).toBe(70000);
  });
});

describe("scheduled one-off charges", () => {
  const adam = active("adam", { vehicle_id: "CZO7DA-car" });
  const adamPay = [pay("adam-w1", "adam")];

  test("Adam's $250 on Dec 16 counts in Upcoming next to his Dec 21 and Dec 28 rent", () => {
    const o = base({ rentalRows: [adam], payments: adamPay, scheduledCharges: [sched("s1", "adam")] });
    expect(upcomingOf(o, "CZO7DA-car")).toBe(25000 + 2 * 35000);
    expect(o.scheduledCents).toBe(25000);
  });

  test("it counts through its own day, until a row for it exists", () => {
    const onDay = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [adam], payments: adamPay, scheduledCharges: [sched("s1", "adam")] });
    expect(onDay.scheduledCents).toBe(25000);
  });

  test("the charge ran: a paid row for the same amount on or after the day replaces it (Revenue, not Upcoming)", () => {
    const paid = pay("adam-250", "adam", { amount: 250, net_collected: 250, due_date: "2026-12-16", paid_date: "2026-12-16", created_at: "2026-12-16T15:31:00Z" });
    const o = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [adam], payments: [...adamPay, paid], scheduledCharges: [sched("s1", "adam")] });
    expect(o.scheduledCents).toBe(0);
    expect(o.scheduledSkipped.map((s) => s.why)).toEqual(["already_recorded"]);
  });

  test("the charge failed: its failed row is Overdue, so Upcoming drops it", () => {
    const failed = pay("adam-250", "adam", { amount: 250, status: "failed", balance_due: 250, net_collected: null, due_date: "2026-12-16", paid_date: null, created_at: "2026-12-16T15:31:00Z" });
    const o = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [adam], payments: [...adamPay, failed], scheduledCharges: [sched("s1", "adam")] });
    expect(o.scheduledCents).toBe(0);
  });

  test("same amount paid before the charge day does not clear it; one row clears one charge", () => {
    const earlier = pay("adam-earlier", "adam", { amount: 250, net_collected: 250, due_date: "2026-12-10", paid_date: "2026-12-10", created_at: "2026-12-10T12:00:00Z" });
    expect(base({ rentalRows: [adam], payments: [...adamPay, earlier], scheduledCharges: [sched("s1", "adam")] }).scheduledCents).toBe(25000);
    const paid = pay("adam-250", "adam", { amount: 250, net_collected: 250, due_date: "2026-12-16", paid_date: "2026-12-16", created_at: "2026-12-16T15:31:00Z" });
    const o = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [adam], payments: [...adamPay, paid], scheduledCharges: [sched("s1", "adam"), sched("s2", "adam")] });
    expect(o.scheduledCents).toBe(25000);
  });

  test("a payment id or intent id on the charge ties it to its row exactly", () => {
    const row = pay("adam-pi", "adam", { amount: 249, net_collected: 249, paid_date: "2026-12-16", stripe_payment_intent_id: "pi_adam" });
    const o = buildEarningsOutlook({ today: "2026-12-16", rentalRows: [adam], payments: [...adamPay, row], scheduledCharges: [sched("s1", "adam", { stripe_payment_intent_id: "pi_adam" })] });
    expect(o.scheduledCents).toBe(0);
  });

  test("past its day, not scheduled, canceled or on an unknown rental: not counted", () => {
    const o = buildEarningsOutlook({
      today: "2026-12-17", rentalRows: [adam], payments: adamPay,
      scheduledCharges: [sched("old", "adam"), sched("done", "adam", { status: "done", charge_on: "2026-12-20" }), sched("x", "ghost", { charge_on: "2026-12-20" }), sched("next-year", "adam", { charge_on: "2027-01-02" })],
    });
    expect(o.scheduledCents).toBe(0);
    expect(o.scheduledSkipped.map((s) => s.why).sort()).toEqual(["after_year", "day_passed", "no_rental", "not_scheduled"]);
  });

  test("a scheduled charge in a later month lands in that month", () => {
    const o = base({ rentalRows: [adam], payments: adamPay, scheduledCharges: [sched("s1", "adam", { charge_on: "2026-12-31" })] });
    expect(o.entries.filter((e) => e.month === "2026-12").reduce((s, e) => s + e.upcomingCents, 0)).toBe(25000 + 70000);
  });

  test("a reserved rental can carry a scheduled charge too", () => {
    const o = base({ reservedRows: [reserved("k")], reservedPayments: [fee("k")], scheduledCharges: [sched("s1", "k")] });
    expect(upcomingOf(o, "car-k")).toBe(100000 + 25000);
  });

  test("Overdue is untouched by either source", () => {
    const withBoth = base({ rentalRows: [adam], payments: adamPay, reservedRows: [reserved("k")], reservedPayments: [fee("k")], scheduledCharges: [sched("s1", "adam")] });
    const without = base({ rentalRows: [adam], payments: adamPay });
    expect(withBoth.overdueCents).toBe(without.overdueCents);
  });
});
