// Accounting > Revenue > This Week (src/lib/week-calendar.ts).
// Projected still matches Payments > Collected This Week's Expected.
// Collected on the strip applies a payment to its due at the full amount the renter paid.
// Cash received, by paid date, stays on totals.cashReceived.
// Run: bun test scripts/week-calendar.test.ts
import { describe, expect, test } from "bun:test";
import { RENTERS, ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import { buildLedgerSnapshot, coveredRentIds, expectedInRange, collectedInRange, comparableCollected, CHARGE_KINDS, type LedgerPayment, type LedgerRental } from "../src/lib/rental-ledger";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import { buildWeekCalendar, capDayCalendarRows, dayCalendarRows, expectedItemsInRange, monthDay, morePaymentsLabel, MONTH_DAY_ROW_CAP, WEEK_DAY_ROW_CAP, weekdayShort } from "../src/lib/week-calendar";
import { addDays, formatPaidOn, paymentCreditNote } from "../src/lib/money-rules";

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
    test(`${today}: Projected = Expected and Collected counts this week's dues, to the cent`, () => {
      const { snapshot, summary, cal } = reconcile(today, ALL_RENTALS, ALL_PAYMENTS);
      expect(cal.isCurrentWeek).toBe(true);
      expect(cal.from).toBe(summary.collectedThisWeek.weekStart);
      expect(cents(cal.totals.collected)).toBe(cents(cal.totals.cashReceived));
      expect(cents(cal.totals.cashReceived)).toBe(cents(comparableCollected(collectedInRange(ALL_PAYMENTS, cal.from, today)).total));
      expect(cents(cal.totals.projected - cal.totals.collected)).toBe(cents(cal.totals.remaining));
      expect(cal.totals.projectedByKind).toEqual(summary.collectedThisWeek.expectedByKind);
      expect(cents(cal.totals.collected)).toBeLessThanOrEqual(cents(cal.totals.projected));
      // Day tiles stay on the due. Each day still adds up on that basis.
      for (const d of cal.days) {
        expect(cents(d.projected - d.collected)).toBe(cents(d.remaining));
      }
      // Each drawer's rows add up to its tile.
      for (const d of cal.days) {
        expect(cents(d.scheduled.reduce((s, x) => s + x.amount, 0))).toBe(cents(d.projected));
        expect(cents(d.received.reduce((s, x) => s + x.amount, 0))).toBe(cents(d.collected));
        expect(d.isToday).toBe(d.date === today);
      }
      // Remaining is the unpaid portion of each due, so a partial payment reduces it.
      const portion = (x: { status: string; amount: number; applied: { amount: number }[] }) =>
        x.status === "paid" ? 0 : Math.max(0, x.amount - x.applied.reduce((s, a) => s + a.amount, 0));
      const unpaid = cal.days.flatMap((d) => d.scheduled).reduce((s, x) => s + portion(x), 0);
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
    expect(cents(past.totals.cashReceived)).toBe(cents(comparableCollected(collectedInRange(ALL_PAYMENTS, "2026-11-22", "2026-11-28")).total));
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
    expect(cents(cal.totals.projected - cal.totals.collected)).toBe(cents(cal.totals.remaining));
    // Payments Collected counts the full toll the renter paid.
    expect(cents(cal.totals.collected)).toBe(13523);
    expect(cents(cal.totals.cashReceived)).toBe(13523);
    const all = cal.days.flatMap((d) => d.scheduled);
    const tolls = all.filter((x) => x.kind === "toll");
    expect(tolls.length).toBe(1);
    expect(tolls[0]!.status).toBe("paid");
    expect(tolls[0]!.paymentId).toBe("t-paid");
    expect(all.some((x) => x.paymentId === "f-void" || x.paymentId === "t-open")).toBe(false);
    // Projected: rent $400 on Dec 2, fee $50 on Dec 2, toll $135.23 on Dec 1.
    expect(cal.totals.projected).toBe(cal.totals.collected + cal.totals.remaining);
    const dec2 = cal.days.find((d) => d.date === "2026-12-02")!;
    expect(dec2.projected).toBe(450);
    expect(dec2.renters).toBe(1);
    expect(dec2.scheduled.map((x) => [x.label, x.status, x.autopay])).toEqual([["Rent", "due", false], ["Fee", "due", false]]);
    // The toll is due Tuesday and was paid Monday, so Tuesday gets the credit.
    const mon = cal.days.find((d) => d.date === "2026-11-30")!;
    const tue = cal.days.find((d) => d.date === "2026-12-01")!;
    expect(mon.collected).toBe(0);
    expect(tue.collected).toBe(135.23);
    expect(tue.scheduled.find((x) => x.kind === "toll")!.applied[0]!.daysFromDue).toBe(-1);
    expect(cal.totals.collected).toBe(135.23);
    expect(cal.totals.cashReceived).toBe(135.23);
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

describe("payments apply to the due they pay", () => {
  const rid = "bbbbbbbb-0000-4000-8000-000000000001";
  const rental: LedgerRental = {
    id: rid, status: "active", startDate: "2026-11-01", endDate: null, weeklyRate: 400,
    nextPaymentDue: "2026-12-02", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0,
  };
  const base = { rentalId: rid, driverId: "drv-b", notes: null, lateFees: 0, refundedAmount: 0, stripeInvoiceId: null, stripePaymentIntentId: null, balanceDue: 0 };
  const pay = (p: Partial<LedgerPayment> & { id: string }): LedgerPayment => ({
    ...base, type: "rent", reason: null, status: "paid", amount: 0, netCollected: 0, dueDate: null, paidDate: null, createdAt: "2026-12-03T05:20:56Z", ...p,
  });

  test("due 2026-12-02, paid at 2026-12-03T05:20:56Z, lands on Thursday when cash arrived", () => {
    const late = pay({ id: "late-350", amount: 350, netCollected: 350, dueDate: "2026-12-02", paidDate: "2026-12-03", stripePaidAt: "2026-12-03T05:20:56Z" });
    // Paid this week for a due last week: cash and collected both count it on the paid day.
    const prior = pay({ id: "prior-100", amount: 100, netCollected: 100, dueDate: "2026-11-20", paidDate: "2026-12-03" });
    const cal = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals: [rental], payments: [late, prior], dailyPlans: new Map() });
    const wed = cal.days.find((d) => d.date === "2026-12-02")!;
    const thu = cal.days.find((d) => d.date === "2026-12-03")!;
    expect(wed.projected).toBe(400);
    expect(wed.collected).toBe(350);
    expect(wed.remaining).toBe(50);
    expect(thu.collected).toBe(0);
    expect(wed.received.some((r) => r.amount === 350)).toBe(true);
    const applied = wed.scheduled.find((s) => s.label === "Rent")!.applied;
    expect(applied).toEqual([{ paymentId: "late-350", amount: 350, paidDay: "2026-12-03", paidAt: "2026-12-03T05:20:56Z", daysFromDue: 1 }]);
    expect(formatPaidOn(applied[0]!)).toBe("Paid Thu Dec 3, 12:20 AM ET");
    expect(paymentCreditNote(applied[0]!.daysFromDue)).toBe("1 Day Late");
    expect(cal.totals.collected).toBe(450);
    expect(cal.totals.remaining).toBe(50);
    expect(cal.totals.projected).toBe(500);
    expect(cal.totals.cashReceived).toBe(450);
  });

  test("paid early lands on the paid day, not the due day", () => {
    const early = pay({
      id: "early", amount: 400, netCollected: 400, dueDate: "2026-12-04", paidDate: "2026-12-01", stripePaidAt: "2026-12-01T15:00:00Z",
    });
    const fridayRental = { ...rental, nextPaymentDue: "2026-12-04" };
    const cal = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals: [fridayRental], payments: [early], dailyPlans: new Map() });
    const fri = cal.days.find((d) => d.date === "2026-12-04")!;
    const tue = cal.days.find((d) => d.date === "2026-12-01")!;
    expect(fri.collected).toBe(400);
    expect(fri.remaining).toBe(0);
    expect(tue.collected).toBe(0);
    expect(fri.scheduled[0]!.applied[0]).toMatchObject({ paidDay: "2026-12-01", daysFromDue: -3 });
    expect(paymentCreditNote(-3)).toBe("Paid Early");
  });

  test("an unlinked receipt stays on its paid day", () => {
    const loose = pay({ id: "loose-20", type: "other", reason: "Counter", amount: 20, netCollected: 20, dueDate: null, paidDate: "2026-12-03" });
    const cal = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals: [rental], payments: [loose], dailyPlans: new Map() });
    const wed = cal.days.find((d) => d.date === "2026-12-02")!;
    const thu = cal.days.find((d) => d.date === "2026-12-03")!;
    expect(wed.collected).toBe(0);
    expect(wed.scheduled.find((s) => s.label === "Rent")!.applied).toEqual([]);
    expect(thu.collected).toBe(20);
    expect(thu.received[0]).toMatchObject({ amount: 20, dueDate: null, paidDay: "2026-12-03", daysFromDue: null });
    expect(cal.totals.collected).toBe(20);
    expect(cal.totals.cashReceived).toBe(20);
  });

  test("partial payments stack on one due, and a second due the same day is separate", () => {
    const payments = [
      pay({ id: "p200", amount: 200, netCollected: 200, dueDate: "2026-12-02", paidDate: "2026-12-03", stripePaidAt: "2026-12-03T05:20:56Z" }),
      pay({ id: "p150", amount: 150, netCollected: 150, dueDate: "2026-12-02", paidDate: "2026-12-01", stripePaidAt: "2026-12-01T15:00:00Z" }),
      pay({ id: "fee", type: "fee", reason: "Key", amount: 40, netCollected: 40, dueDate: "2026-12-02", paidDate: "2026-12-02" }),
      pay({ id: "toll", type: "toll", reason: "Toll", status: "pending", amount: 10, netCollected: 0, balanceDue: 10, dueDate: "2026-12-02", paidDate: null }),
    ];
    const cal = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals: [rental], payments, dailyPlans: new Map() });
    const wed = cal.days.find((d) => d.date === "2026-12-02")!;
    expect(wed.projected).toBe(450);
    expect(wed.collected).toBe(390);
    expect(wed.remaining).toBe(60);
    const rent = wed.scheduled.find((s) => s.label === "Rent")!;
    expect(rent.status).not.toBe("paid");
    expect(rent.applied.map((a) => a.amount).sort((a, b) => a - b)).toEqual([150, 200]);
    expect(wed.scheduled.find((s) => s.label === "Fee")!.status).toBe("paid");
    expect(wed.scheduled.find((s) => s.label === "Toll")!.applied).toEqual([]);
    expect(cal.totals.collected).toBe(cal.totals.cashReceived);
    expect(cal.totals.projected).toBe(cal.totals.collected + cal.totals.remaining);
    expect(cal.totals.remaining).toBe(60);
    expect(cal.days.find((d) => d.date === "2026-12-01")!.collected).toBe(0);
    expect(cal.days.find((d) => d.date === "2026-12-03")!.collected).toBe(0);
  });
});

const ridCap = "cccccccc-0000-4000-8000-0000000000c3";

describe("day box name order and cap", () => {
  test("overdue and failed come first, then due, then paid, larger amount first in a group", () => {
    const rows = dayCalendarRows({
      scheduled: [
        { key: "paid-skip", rentalId: "r-paid", date: "2026-12-23", kind: "rent", label: "Rent", amount: 350, status: "paid", autopay: false, paymentId: "p-paid", applied: [] },
        { key: "due-small", rentalId: "r-due-s", date: "2026-12-23", kind: "rent", label: "Rent", amount: 325, status: "due", autopay: false, paymentId: "p-due-s", applied: [] },
        { key: "due-big", rentalId: "r-due-b", date: "2026-12-23", kind: "rent", label: "Rent", amount: 450, status: "due", autopay: false, paymentId: "p-due-b", applied: [] },
        { key: "overdue-small", rentalId: "r-od-s", date: "2026-12-23", kind: "fee", label: "Fee", amount: 50, status: "overdue", autopay: false, paymentId: "p-od-s", applied: [] },
        { key: "failed-due", rentalId: "r-fail", date: "2026-12-23", kind: "rent", label: "Rent", amount: 400, status: "due", autopay: false, paymentId: "p-fail", applied: [], chargeFailed: true },
        { key: "overdue-big", rentalId: "r-od-b", date: "2026-12-23", kind: "rent", label: "Rent", amount: 403.02, status: "overdue", autopay: false, paymentId: "p-od-b", applied: [] },
      ],
      received: [
        { key: "paid:a", paymentId: "a", rentalId: "r-a", driverId: "d-a", date: "2026-12-23", kind: "rent", label: "Rent", amount: 350, dueDate: "2026-12-23", paidDay: "2026-12-23", paidAt: null, daysFromDue: 0 },
        { key: "paid:b", paymentId: "b", rentalId: "r-b", driverId: "d-b", date: "2026-12-23", kind: "rent", label: "Rent", amount: 425, dueDate: "2026-12-23", paidDay: "2026-12-23", paidAt: null, daysFromDue: 0 },
      ],
    });
    expect(rows.map((row) => row.key)).toEqual([
      "overdue-big",
      "failed-due",
      "overdue-small",
      "due-big",
      "due-small",
      "paid:b",
      "paid:a",
    ]);
    expect(rows.some((row) => row.key === "paid-skip")).toBe(false);
  });

  test("week cap is 3 and month cap is 2, with +N More for the rest", () => {
    const rows = ["a", "b", "c", "d", "e"];
    expect(WEEK_DAY_ROW_CAP).toBe(3);
    expect(MONTH_DAY_ROW_CAP).toBe(2);
    expect(capDayCalendarRows(rows, WEEK_DAY_ROW_CAP)).toEqual({ shown: ["a", "b", "c"], hidden: 2 });
    expect(capDayCalendarRows(rows, MONTH_DAY_ROW_CAP)).toEqual({ shown: ["a", "b"], hidden: 3 });
    expect(capDayCalendarRows(["a", "b", "c"], WEEK_DAY_ROW_CAP)).toEqual({ shown: ["a", "b", "c"], hidden: 0 });
    expect(morePaymentsLabel(2)).toBe("+2 More");
    expect(morePaymentsLabel(11)).toBe("+11 More");
  });

  test("capping names does not change day totals", () => {
    const rental: LedgerRental = {
      id: ridCap, status: "active", startDate: "2026-11-01", endDate: null, weeklyRate: 350,
      nextPaymentDue: "2026-12-23", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0,
    };
    const payments: LedgerPayment[] = [
      { rentalId: ridCap, driverId: "drv-cap", notes: null, lateFees: 0, refundedAmount: 0, stripeInvoiceId: null, stripePaymentIntentId: null, id: "cap-paid", type: "rent", reason: null, status: "paid", amount: 350, balanceDue: 0, netCollected: 350, dueDate: "2026-12-23", paidDate: "2026-12-23", createdAt: "2026-12-23T12:00:00Z" },
    ];
    const cal = buildWeekCalendar({ today: "2026-12-26", day: "2026-12-23", rentals: [rental], payments, dailyPlans: new Map() });
    const wed = cal.days.find((d) => d.date === "2026-12-23")!;
    const before = { projected: wed.projected, collected: wed.collected, remaining: wed.remaining, paid: wed.received.length, due: wed.scheduled.filter((item) => item.status !== "paid").length };
    const listed = dayCalendarRows(wed);
    capDayCalendarRows(listed, WEEK_DAY_ROW_CAP);
    expect(wed.projected).toBe(before.projected);
    expect(wed.collected).toBe(before.collected);
    expect(wed.remaining).toBe(before.remaining);
    expect(wed.received.length).toBe(before.paid);
    expect(wed.scheduled.filter((item) => item.status !== "paid").length).toBe(before.due);
    expect(cents(cal.totals.projected - cal.totals.collected)).toBe(cents(cal.totals.remaining));
  });
});
