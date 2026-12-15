/**
 * Projected Net shows what is expected (Dolmar, Dec 14 2026): unpaid rent due
 * today counts in Upcoming, a paid week is not counted twice, and weeks inside
 * a rent pause (Stripe pause_collection) are left out.
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { isRentPaused, rentPauseFromSubscription, type RentPause } from "../src/lib/rent-pause";

const TODAY = "2026-12-14";
const rental = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: `d-${id}`, application_id: null, vehicle_id: `car-${id}`,
  start_date: "2026-12-07", end_date: null, weekly_rate: 350, next_payment_due: TODAY,
  autopay_active: true, stripe_subscription_id: `sub_${id}`, autopay_next_charge_on: TODAY, balance_due_cents: null, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown>) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: `d-${rentalId}`, type: "rent", reason: null, notes: null, status: "paid",
  amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, refunded_amount: 0, due_date: "2026-12-07", paid_date: "2026-12-07",
  stripe_paid_at: null, created_at: "2026-12-07T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});
const firstWeek = (r: string) => pay(`${r}-w1`, r, {});
const upcomingOf = (o: ReturnType<typeof buildEarningsOutlook>, car: string) => o.entries.filter((e) => e.vehicleId === car).reduce((s, e) => s + e.upcomingCents, 0);
const overdueOf = (o: ReturnType<typeof buildEarningsOutlook>, car: string) => o.entries.filter((e) => e.vehicleId === car).reduce((s, e) => s + e.overdueCents, 0);

describe("rent due today", () => {
  test("unpaid rent due today counts in Upcoming (Dec 14, 21, 28)", () => {
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a")], payments: [firstWeek("a")] });
    expect(o.upcomingFrom).toBe(TODAY);
    expect(upcomingOf(o, "car-a")).toBe(3 * 35000);
    expect(overdueOf(o, "car-a")).toBe(0);
  });

  test("rent due today that is already paid is not counted twice", () => {
    // The charge went through: a paid row for Dec 14 and next_payment_due moved to Dec 21.
    const paid = pay("a-w2", "a", { due_date: TODAY, paid_date: TODAY });
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a", { next_payment_due: "2026-12-21", autopay_next_charge_on: "2026-12-21" })], payments: [firstWeek("a"), paid] });
    expect(upcomingOf(o, "car-a")).toBe(2 * 35000); // Dec 21, 28 only
  });

  test("paid today but next_payment_due not moved yet: still not counted twice", () => {
    const paid = pay("a-w2", "a", { due_date: TODAY, paid_date: TODAY });
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a")], payments: [firstWeek("a"), paid] });
    expect(upcomingOf(o, "car-a")).toBe(2 * 35000);
  });

  test("a failed charge due today stays in Upcoming, not Overdue, until the ET day ends (Dolmar, Dec 15 2026)", () => {
    const failed = pay("a-w2", "a", { status: "failed", due_date: TODAY, paid_date: null, net_collected: null, balance_due: 350 });
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a")], payments: [firstWeek("a"), failed] });
    // Dec 14, 21, 28 upcoming; nothing overdue. Dec 14 lands in exactly one of the two series.
    expect(upcomingOf(o, "car-a")).toBe(3 * 35000);
    expect(overdueOf(o, "car-a")).toBe(0);
    // The next ET day it is overdue, and no longer upcoming.
    const next = buildEarningsOutlook({ today: "2026-12-15", rentalRows: [rental("a")], payments: [firstWeek("a"), failed] });
    expect(overdueOf(next, "car-a")).toBe(35000);
  });

  test("no week is in both Upcoming and Overdue: overdue last week stays Overdue, today is Upcoming", () => {
    const r = rental("b", { start_date: "2026-11-30", next_payment_due: "2026-12-07" });
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [r], payments: [pay("b-w1", "b", { due_date: "2026-11-30", paid_date: "2026-11-30" })] });
    // Dec 7 overdue; Dec 14 (today), 21, 28 upcoming.
    expect(overdueOf(o, "car-b")).toBe(35000);
    expect(upcomingOf(o, "car-b")).toBe(3 * 35000);
  });
});

describe("rent pauses", () => {
  const pauses = new Map<string, RentPause>([["a", { through: "2026-12-21", behavior: "void" }]]);

  test("weeks inside the pause are skipped, weeks after it count", () => {
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a")], payments: [firstWeek("a")], rentPauses: pauses });
    expect(upcomingOf(o, "car-a")).toBe(35000); // Dec 28 only
    expect(o.pausedCents).toBe(2 * 35000); // Dec 14 and Dec 21
  });

  test("other rentals are untouched by one rental's pause", () => {
    const o = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("a"), rental("c")], payments: [firstWeek("a"), firstWeek("c")], rentPauses: pauses });
    expect(upcomingOf(o, "car-c")).toBe(3 * 35000);
  });

  test("a pause does not change Overdue", () => {
    const r = rental("a", { start_date: "2026-11-30", next_payment_due: "2026-12-07" });
    const p = [pay("a-w1", "a", { due_date: "2026-11-30", paid_date: "2026-11-30" })];
    const without = buildEarningsOutlook({ today: TODAY, rentalRows: [r], payments: p });
    const withPause = buildEarningsOutlook({ today: TODAY, rentalRows: [r], payments: p, rentPauses: pauses });
    expect(withPause.overdueCents).toBe(without.overdueCents);
  });

  test("Stripe pause_collection: void until resumes_at; keep_as_draft is not a pause", () => {
    // resumes_at 2026-12-22 00:00 ET
    const resumes = Date.parse("2026-12-22T05:00:00Z") / 1000;
    expect(rentPauseFromSubscription({ status: "active", pause_collection: { behavior: "void", resumes_at: resumes } }, TODAY)).toEqual({ through: "2026-12-21", behavior: "void" });
    expect(rentPauseFromSubscription({ status: "active", pause_collection: { behavior: "mark_uncollectible", resumes_at: null } }, TODAY)).toEqual({ through: null, behavior: "mark_uncollectible" });
    expect(rentPauseFromSubscription({ status: "active", pause_collection: { behavior: "keep_as_draft", resumes_at: resumes } }, TODAY)).toBeNull();
    expect(rentPauseFromSubscription({ status: "active", pause_collection: null }, TODAY)).toBeNull();
    // A pause that already ended is ignored.
    expect(rentPauseFromSubscription({ status: "active", pause_collection: { behavior: "void", resumes_at: Date.parse("2026-12-10T05:00:00Z") / 1000 } }, TODAY)).toBeNull();
  });

  test("isRentPaused: inclusive through, never before today", () => {
    expect(isRentPaused(pauses, "a", "2026-12-21", TODAY)).toBe(true);
    expect(isRentPaused(pauses, "a", "2026-12-22", TODAY)).toBe(false);
    expect(isRentPaused(pauses, "a", "2026-12-07", TODAY)).toBe(false);
    expect(isRentPaused(pauses, "z", TODAY, TODAY)).toBe(false);
    expect(isRentPaused(null, "a", TODAY, TODAY)).toBe(false);
  });
});
