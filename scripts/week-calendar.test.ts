// Accounting > Revenue > This Week (src/lib/week-calendar.ts) reconciles with the
// Payments cards (buildPaymentsSummary / buildLedgerSnapshot) for the current week:
// Projected = Collected This Week's Expected, Collected = Collected This Week, to the cent.
// Run: bun test scripts/week-calendar.test.ts
import { describe, expect, test } from "bun:test";
import { RENTERS, ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import { buildLedgerSnapshot, coveredRentIds, expectedInRange, collectedInRange, comparableCollected, CHARGE_KINDS, type LedgerPayment, type LedgerRental } from "../src/lib/rental-ledger";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import { buildWeekCalendar, expectedItemsInRange, monthDay, weekdayShort } from "../src/lib/week-calendar";
import { addDays } from "../src/lib/money-rules";

const noonET = (day: string) => new Date(`${day}T17:00:00Z`);
const cents = (v: number) => Math.round(v * 100);
const DAYS = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-03", "2026-12-05"] as const;

/** Ledger rows back to the raw snake_case shape PaymentsPanel passes to buildPaymentsSummary. */
const row = (p: LedgerPayment) => ({
  id: p.id, rental_id: p.rentalId, driver_id: p.driverId, type: p.type, reason: p.reason, notes: p.notes, status: p.status,
  amount: p.amount, balance_due: p.balanceDue, late_fees: p.lateFees, net_collected: p.netCollected, refunded_amount: p.refundedAmount,
  due_date: p.dueDate, paid_date: p.paidDate, created_at: p.createdAt, stripe_invoice_id: p.stripeInvoiceId, stripe_payment_intent_id: p.stripePaymentIntentId,
});
const rentalRow = (r: LedgerRental) => ({
  id: r.id, status: r.status, start_date: r.startDate, end_date: r.endDate, next_payment_due: r.nextPaymentDue, weekly_rate: r.weeklyRate,
  autopay_active: r.autopayActive, stripe_subscription_id: r.stripeSubscriptionId, balance_due_cents: r.balanceDueCents ?? 0,
});

function reconcile(today: string, rentals: LedgerRental[], payments: LedgerPayment[], plans = PLANS) {
  const snapshot = buildLedgerSnapshot({ today, rentals, payments, dailyPlans: plans });
  const summary = buildPaymentsSummary({
    payments: payments.map(row) as any,
    coveredIds: coveredRentIds(payments, plans),
    rentals: rentals.map(rentalRow) as any,
    collectionItems: [],
    now: noonET(today),
    dailyPlans: plans,
  });
  const cal = buildWeekCalendar({ today, day: today, rentals, payments, dailyPlans: plans });
  return { snapshot, summary, cal };
}

describe("This Week reconciles with the Payments cards", () => {
  for (const today of DAYS) {
    test(`${today}: Projected = Expected and Collected = Collected This Week, to the cent`, () => {
      const { snapshot, summary, cal } = reconcile(today, ALL_RENTALS, ALL_PAYMENTS);
      expect(cal.isCurrentWeek).toBe(true);
      expect(cal.from).toBe(summary.collectedThisWeek.weekStart);
      expect(cents(cal.totals.projected)).toBe(cents(summary.collectedThisWeek.expected));
      expect(cents(cal.totals.collected)).toBe(cents(summary.collectedThisWeek.collected));
      expect(cal.totals.projectedByKind).toEqual(summary.collectedThisWeek.expectedByKind);
      expect(cal.totals.collectedByKind).toEqual(summary.collectedThisWeek.collectedByKind);
      expect(cents(cal.totals.projected)).toBe(cents(snapshot.thisWeek.expected.total));
      // The tiles add up to the header (no item on two days, none dropped).
      expect(cents(cal.days.reduce((s, d) => s + d.projected, 0))).toBe(cents(cal.totals.projected));
      expect(cents(cal.days.reduce((s, d) => s + d.collected, 0))).toBe(cents(cal.totals.collected));
      // Each drawer's rows add up to its tile.
      for (const d of cal.days) {
        expect(cents(d.scheduled.reduce((s, x) => s + x.amount, 0))).toBe(cents(d.projected));
        expect(cents(d.received.reduce((s, x) => s + x.amount, 0))).toBe(cents(d.collected));
        expect(d.isToday).toBe(d.date === today);
      }
      // Remaining is the scheduled money not paid yet.
      const unpaid = cal.days.flatMap((d) => d.scheduled).filter((x) => x.status !== "paid").reduce((s, x) => s + x.amount, 0);
      expect(cents(cal.totals.remaining)).toBe(cents(unpaid));
    });
  }

  test("itemized days equal expectedInRange for every rental, any window", () => {
    for (const r of RENTERS) {
      for (const from of ["2026-11-15", "2026-11-22", "2026-11-29", "2026-12-06"]) {
        const through = addDays(from, 6);
        const e = expectedInRange({ rental: r.rental, payments: r.payments, from, through, dailyPlan: r.plan });
        const items = expectedItemsInRange({ rental: r.rental, payments: r.payments, from, through, dailyPlan: r.plan });
        for (const k of CHARGE_KINDS) expect(cents(items.filter((i) => i.kind === k).reduce((s, i) => s + i.amount, 0))).toBe(cents(e.byKind[k]));
        for (const i of items) expect(i.date >= from && i.date <= through).toBe(true);
      }
    }
  });

  test("a past week totals collectedInRange and a future week projects scheduled rent with nothing collected", () => {
    const today = "2026-11-30";
    const past = buildWeekCalendar({ today, day: "2026-11-22", rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
    expect(past.isCurrentWeek).toBe(false);
    expect(cents(past.totals.collected)).toBe(cents(comparableCollected(collectedInRange(ALL_PAYMENTS, "2026-11-22", "2026-11-28")).total));
    expect(past.days.every((d) => d.isPast)).toBe(true);
    const next = buildWeekCalendar({ today, day: "2026-12-06", rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
    expect(next.totals.collected).toBe(0);
    expect(next.totals.projected).toBeGreaterThan(0);
    expect(next.days.flatMap((d) => d.scheduled).every((x) => x.status === "due")).toBe(true);
    // Weekly autopay rent is marked Autopay.
    expect(next.days.flatMap((d) => d.scheduled).filter((x) => x.label === "Rent").every((x) => x.autopay)).toBe(true);
  });
});

describe("paid charges, void rows and no double counting", () => {
  const rid = "aaaaaaaa-0000-4000-8000-000000000000";
  const rental: LedgerRental = { id: rid, status: "active", startDate: "2026-11-01", endDate: null, weeklyRate: 400, nextPaymentDue: "2026-12-02", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0 };
  const base = { rentalId: rid, driverId: "drv-a", notes: null, lateFees: 0, refundedAmount: 0, stripeInvoiceId: null, stripePaymentIntentId: null };
  const payments: LedgerPayment[] = [
    // Last week's rent, paid.
    { ...base, id: "r1", type: "rent", reason: null, status: "paid", amount: 400, balanceDue: 0, netCollected: 400, dueDate: "2026-11-25", paidDate: "2026-11-25", createdAt: "2026-11-25T12:00:00Z" },
    // A toll posted as Due, then paid through a link on a separate row: one toll, Paid.
    { ...base, id: "t-open", type: "toll", reason: "Toll 1234567", status: "pending", amount: 135.23, balanceDue: 135.23, netCollected: 0, dueDate: "2026-12-01", paidDate: null, createdAt: "2026-11-29T12:00:00Z" },
    { ...base, id: "t-paid", type: "toll", reason: "Toll 1234567", status: "paid", amount: 135.23, balanceDue: 0, netCollected: 135.23, dueDate: "2026-12-01", paidDate: "2026-11-30", createdAt: "2026-11-30T12:00:00Z" },
    // A void fee never counts.
    { ...base, id: "f-void", type: "fee", reason: "Cleaning", status: "void", amount: 75, balanceDue: 75, netCollected: 0, dueDate: "2026-12-03", paidDate: null, createdAt: "2026-11-29T12:00:00Z" },
    // An open fee due Wednesday counts once.
    { ...base, id: "f-open", type: "fee", reason: "Key", status: "pending", amount: 50, balanceDue: 50, netCollected: 0, dueDate: "2026-12-02", paidDate: null, createdAt: "2026-11-29T12:00:00Z" },
  ];
  const plans = new Map();

  test("the paid toll settles its Due row; the void fee is gone; totals still match Payments", () => {
    const { summary, cal } = reconcile("2026-11-30", [rental], payments, plans);
    expect(cents(cal.totals.projected)).toBe(cents(summary.collectedThisWeek.expected));
    expect(cents(cal.totals.collected)).toBe(cents(summary.collectedThisWeek.collected));
    const all = cal.days.flatMap((d) => d.scheduled);
    const tolls = all.filter((x) => x.kind === "toll");
    expect(tolls.length).toBe(1);
    expect(tolls[0]!.status).toBe("paid");
    expect(tolls[0]!.paymentId).toBe("t-paid");
    expect(all.some((x) => x.paymentId === "f-void" || x.paymentId === "t-open")).toBe(false);
    // Projected: rent $400 on Dec 2, fee $50 on Dec 2, toll $135.23 on Dec 1.
    expect(cal.totals.projected).toBe(585.23);
    const dec2 = cal.days.find((d) => d.date === "2026-12-02")!;
    expect(dec2.projected).toBe(450);
    expect(dec2.renters).toBe(1);
    expect(dec2.scheduled.map((x) => [x.label, x.status, x.autopay])).toEqual([["Rent", "due", false], ["Fee", "due", false]]);
    // Collected: the toll on Monday Nov 30, once.
    const mon = cal.days.find((d) => d.date === "2026-11-30")!;
    expect(mon.collected).toBe(135.23);
    expect(cal.totals.collected).toBe(135.23);
    expect(cal.totals.remaining).toBe(450);
  });

  test("an unpaid rent date in the past is Overdue", () => {
    const late = { ...rental, nextPaymentDue: "2026-11-30" };
    const cal = buildWeekCalendar({ today: "2026-12-02", day: "2026-12-02", rentals: [late], payments: payments.filter((p) => p.type !== "rent"), dailyPlans: plans });
    const rent = cal.days.flatMap((d) => d.scheduled).find((x) => x.label === "Rent")!;
    expect(rent.date).toBe("2026-11-30");
    expect(rent.status).toBe("overdue");
  });
});

test("R on Nov 30: daily plan payments do not pay the Nov 30 week (Due, Autopay); last week's paid rent shows Paid", () => {
  const r = RENTERS.find((x) => x.key === "R")!;
  const cal = buildWeekCalendar({ today: "2026-11-30", day: "2026-11-30", rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
  const rent = cal.days.find((d) => d.date === "2026-11-30")!.scheduled.find((x) => x.rentalId === r.rental.id)!;
  expect([rent.label, rent.status, rent.autopay]).toEqual(["Rent", "due", true]);
  const past = buildWeekCalendar({ today: "2026-11-30", day: "2026-11-22", rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
  const statuses = past.days.flatMap((d) => d.scheduled).map((x) => x.status);
  expect(statuses.includes("paid")).toBe(true);
  expect(statuses.includes("due")).toBe(false);
});

test("labels", () => {
  expect(monthDay("2026-12-01")).toBe("Dec 1");
  expect(weekdayShort("2026-12-01")).toBe("Tue");
  expect(weekdayShort("2026-11-29")).toBe("Sun");
});
