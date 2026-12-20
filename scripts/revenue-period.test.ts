// Accounting > Revenue period strip: month and day ranges use the same computation
// as the week (buildRangeCalendar). Dates are America/New_York calendar days.
// Run: bun test scripts/revenue-period.test.ts
import { describe, expect, test } from "bun:test";
import type { LedgerPayment, LedgerRental } from "../src/lib/rental-ledger";
import { etDay } from "../src/lib/money-rules";
import {
  buildRangeCalendar,
  buildWeekCalendar,
  cashReceivedLabel,
  createPeriodRefresh,
  PERIOD_REFRESH_GAP_MS,
  revenueNavLabels,
  revenuePeriodTitle,
  revenueRange,
  revenueSpanOf,
  shiftRevenueAnchor,
  shouldRefreshPeriod,
} from "../src/lib/week-calendar";

const cents = (v: number) => Math.round(v * 100);
const RID = "cccccccc-0000-4000-8000-0000000000c1";

function rental(partial: Partial<LedgerRental> = {}): LedgerRental {
  return {
    id: RID,
    status: "active",
    startDate: "2026-01-01",
    endDate: null,
    weeklyRate: 0,
    nextPaymentDue: null,
    autopayActive: false,
    stripeSubscriptionId: null,
    balanceDueCents: 0,
    ...partial,
  };
}

function pay(partial: Partial<LedgerPayment> & { id: string }): LedgerPayment {
  return {
    rentalId: RID,
    driverId: "drv-period",
    type: "fee",
    reason: "Key",
    notes: null,
    status: "paid",
    amount: 0,
    balanceDue: 0,
    lateFees: 0,
    netCollected: 0,
    refundedAmount: 0,
    dueDate: null,
    paidDate: null,
    createdAt: "2026-12-01T12:00:00Z",
    stripeInvoiceId: null,
    stripePaymentIntentId: null,
    ...partial,
  };
}

function calendar(span: "month" | "week" | "day", anchor: string, today: string, payments: LedgerPayment[], rentals: LedgerRental[] = [rental()]) {
  const { from, through } = revenueRange(span, anchor);
  return buildRangeCalendar({ today, from, through, rentals, payments, dailyPlans: new Map() });
}

describe("period bounds", () => {
  test("December, a 31-day month, starts on the 1st and stops on the 31st", () => {
    const range = revenueRange("month", "2026-12-03");
    expect(range).toEqual({ from: "2026-12-01", through: "2026-12-31" });
    const cal = calendar("month", "2026-12-15", "2026-12-03", []);
    expect(cal.days).toHaveLength(31);
    expect(cal.days[0]!.date).toBe("2026-12-01");
    expect(cal.days[30]!.date).toBe("2026-12-31");
    expect(cal.isCurrentWeek).toBe(true);
    expect(revenuePeriodTitle("month", cal.from)).toBe("December 2026");
  });

  test("February keeps the leap day and a common year stops on the 28th", () => {
    const leap = revenueRange("month", "2024-02-10");
    expect(leap).toEqual({ from: "2024-02-01", through: "2024-02-29" });
    expect(calendar("month", "2024-02-10", "2024-02-10", []).days).toHaveLength(29);
    const common = revenueRange("month", "2026-02-10");
    expect(common).toEqual({ from: "2026-02-01", through: "2026-02-28" });
    expect(calendar("month", "2026-02-10", "2026-02-10", []).days).toHaveLength(28);
    expect(calendar("month", "2026-02-10", "2026-02-10", []).days.some((d) => d.date === "2026-02-29")).toBe(false);
  });

  test("a day is that date only", () => {
    const cal = calendar("day", "2026-12-03", "2026-12-03", []);
    expect(cal.from).toBe("2026-12-03");
    expect(cal.through).toBe("2026-12-03");
    expect(cal.days.map((d) => d.date)).toEqual(["2026-12-03"]);
    expect(cal.days[0]!.isToday).toBe(true);
    expect(revenuePeriodTitle("day", cal.from)).toBe("Thursday, December 3, 2026");
    expect(revenueNavLabels("day")).toEqual({ prev: "Prev Day", current: "Today", next: "Next Day" });
  });

  test("a week range matches buildWeekCalendar", () => {
    const payments = [pay({ id: "fee-1", amount: 40, netCollected: 40, dueDate: "2026-12-02", paidDate: "2026-12-03", stripePaidAt: "2026-12-03T05:20:56Z" })];
    const rentals = [rental()];
    const week = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals, payments, dailyPlans: new Map() });
    const range = calendar("week", "2026-12-03", "2026-12-03", payments, rentals);
    expect(range).toEqual(week);
    expect(range.days).toHaveLength(7);
    expect(range.from).toBe("2026-11-29");
    expect(range.through).toBe("2026-12-05");
    expect(revenuePeriodTitle("week", range.from)).toBe("This Week");
    expect(cashReceivedLabel("week")).toBe("Cash Received This Week");
    expect(cashReceivedLabel("month")).toBe("Cash Received This Period");
  });

  test("month steps clamp to the last day, including a leap day", () => {
    expect(shiftRevenueAnchor("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftRevenueAnchor("month", "2024-01-31", 1)).toBe("2024-02-29");
    expect(shiftRevenueAnchor("month", "2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftRevenueAnchor("month", "2026-12-01", -1)).toBe("2026-11-01");
    expect(shiftRevenueAnchor("month", "2026-12-31", 1)).toBe("2027-01-31");
    expect(shiftRevenueAnchor("day", "2026-12-01", -1)).toBe("2026-11-30");
    expect(shiftRevenueAnchor("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftRevenueAnchor("week", "2026-12-03", 1)).toBe("2026-12-06");
    expect(shiftRevenueAnchor("week", "2026-12-03", -1)).toBe("2026-11-22");
    expect(revenueSpanOf("month")).toBe("month");
    expect(revenueSpanOf("nope")).toBe("week");
  });
});

describe("month boundaries use the same credit rules as the week", () => {
  const rentals = [rental({ weeklyRate: 400, nextPaymentDue: "2026-12-31" })];
  const late = pay({
    id: "late-dec",
    type: "rent",
    reason: null,
    amount: 400,
    netCollected: 400,
    dueDate: "2026-12-31",
    paidDate: "2027-01-01T05:30:00Z",
    stripePaidAt: "2027-01-01T05:30:00Z",
  });
  const early = pay({
    id: "early-jan",
    amount: 25,
    netCollected: 25,
    dueDate: "2027-01-01",
    paidDate: "2026-12-31T15:00:00Z",
    stripePaidAt: "2026-12-31T15:00:00Z",
  });
  const edgeFee = pay({ id: "fee-dec-31", status: "pending", amount: 15, netCollected: 0, balanceDue: 15, dueDate: "2026-12-31", paidDate: null });
  const janFee = pay({ id: "fee-jan-1", status: "pending", amount: 8, netCollected: 0, balanceDue: 8, dueDate: "2027-01-01", paidDate: null });

  test("Dec 31 stays in December and Jan 1 stays in January", () => {
    const december = calendar("month", "2026-12-15", "2027-01-15", [late, early, edgeFee, janFee], rentals);
    const january = calendar("month", "2027-01-15", "2027-01-15", [late, early, edgeFee, janFee], rentals);
    const dec31 = december.days.find((d) => d.date === "2026-12-31")!;
    const jan1 = january.days.find((d) => d.date === "2027-01-01")!;
    expect(december.days.some((d) => d.date === "2027-01-01" || d.date === "2026-11-30")).toBe(false);
    expect(january.days.some((d) => d.date === "2026-12-31")).toBe(false);
    // Weekly rent lands on Dec 31, not on Jan 1. The Jan 1 fee is January's.
    expect(dec31.scheduled.some((s) => s.label === "Rent" && s.amount === 400)).toBe(true);
    expect(jan1.scheduled.some((s) => s.label === "Rent")).toBe(false);
    expect(dec31.scheduled.some((s) => s.paymentId === "fee-dec-31")).toBe(true);
    expect(december.days.some((d) => d.scheduled.some((s) => s.paymentId === "fee-jan-1"))).toBe(false);
    expect(jan1.scheduled.some((s) => s.paymentId === "fee-jan-1")).toBe(true);
    // Paid Jan 1 at 12:30 AM ET for a Dec 31 due: cash and collected both land on January.
    // The Jan 1 due paid Dec 31 lands on December.
    expect(dec31.collected).toBe(25);
    expect(dec31.received[0]).toMatchObject({ paymentId: "early-jan", paidDay: "2026-12-31" });
    expect(january.days.reduce((s, d) => s + d.collected, 0)).toBe(400);
    expect(jan1.collected).toBe(400);
    expect(jan1.received[0]).toMatchObject({ paymentId: "late-dec", paidDay: "2027-01-01", daysFromDue: 1 });
    expect(cents(december.totals.collected)).toBe(cents(25));
    expect(cents(january.totals.collected)).toBe(cents(400));
    expect(cents(december.totals.cashReceived)).toBe(cents(25));
    expect(cents(january.totals.cashReceived)).toBe(cents(400));
    expect(cents(december.days.reduce((s, d) => s + d.projected, 0))).toBe(cents(december.totals.projected));
    expect(cents(december.days.reduce((s, d) => s + d.collected, 0))).toBe(cents(december.totals.collected));
    expect(cents(january.days.reduce((s, d) => s + d.remaining, 0))).toBe(cents(january.totals.remaining));
  });

  test("a leap-day due is in February 2024 and not in March", () => {
    const due = pay({ id: "leap", status: "pending", amount: 9, netCollected: 0, balanceDue: 9, dueDate: "2024-02-29", paidDate: null });
    const feb = calendar("month", "2024-02-15", "2024-02-15", [due], [rental()]);
    const march = calendar("month", "2024-03-01", "2024-02-15", [due], [rental()]);
    expect(feb.days.find((d) => d.date === "2024-02-29")!.projected).toBe(9);
    expect(march.totals.projected).toBe(0);
    expect(feb.days).toHaveLength(29);
    expect(march.days).toHaveLength(31);
  });
});

describe("Eastern Time edges", () => {
  test("midnight ET decides the calendar day, not UTC", () => {
    expect(etDay("2026-12-01T04:30:00Z")).toBe("2026-11-30");
    expect(etDay("2026-12-01T05:30:00Z")).toBe("2026-12-01");
    expect(etDay("2027-01-01T04:30:00Z")).toBe("2026-12-31");
    expect(etDay("2027-01-01T05:30:00Z")).toBe("2027-01-01");
    // Spring forward, Sunday March 8 2026, 2:00 AM ET.
    expect(etDay("2026-03-08T04:30:00Z")).toBe("2026-03-07");
    expect(etDay("2026-03-08T06:30:00Z")).toBe("2026-03-08");
    expect(etDay("2026-03-08T07:30:00Z")).toBe("2026-03-08");
    // Fall back, Sunday November 1 2026, 2:00 AM ET. Midnight is 04:00 UTC
    // (still EDT). 03:30 UTC is Oct 31; 04:30 UTC is 12:30 AM Nov 1, before
    // the clock falls back. 06:30 UTC is 1:30 AM EST, the repeated hour, still Nov 1.
    expect(etDay("2026-11-01T03:30:00Z")).toBe("2026-10-31");
    expect(etDay("2026-11-01T04:30:00Z")).toBe("2026-11-01");
    expect(etDay("2026-11-01T05:30:00Z")).toBe("2026-11-01");
    expect(etDay("2026-11-01T06:30:00Z")).toBe("2026-11-01");
  });

  test("an unlinked receipt uses the Eastern paid day on either side of midnight", () => {
    const before = pay({ id: "before", type: "other", reason: "Counter", amount: 20, netCollected: 20, dueDate: null, paidDate: "2026-12-01T04:30:00Z", stripePaidAt: "2026-12-01T04:30:00Z" });
    const after = pay({ id: "after", type: "other", reason: "Counter", amount: 30, netCollected: 30, dueDate: null, paidDate: "2026-12-01T05:30:00Z", stripePaidAt: "2026-12-01T05:30:00Z" });
    const november = calendar("month", "2026-11-15", "2026-12-03", [before, after]);
    const december = calendar("month", "2026-12-15", "2026-12-03", [before, after]);
    const nov30 = calendar("day", "2026-11-30", "2026-12-03", [before, after]);
    const dec1 = calendar("day", "2026-12-01", "2026-12-03", [before, after]);
    expect(november.totals.collected).toBe(20);
    expect(november.totals.cashReceived).toBe(20);
    expect(november.days.find((d) => d.date === "2026-11-30")!.collected).toBe(20);
    expect(december.totals.collected).toBe(30);
    expect(december.days.find((d) => d.date === "2026-12-01")!.collected).toBe(30);
    expect(nov30.totals.collected).toBe(20);
    expect(nov30.days[0]!.received[0]).toMatchObject({ amount: 20, dueDate: null, paidDay: "2026-11-30", daysFromDue: null });
    expect(dec1.totals.collected).toBe(30);
    expect(dec1.totals.cashReceived).toBe(30);
    expect(dec1.days[0]!.received.some((r) => r.amount === 20)).toBe(false);
  });

  test("a due paid just before midnight ET is on time, and just after is one day late", () => {
    const onTime = pay({
      id: "on-time",
      amount: 12,
      netCollected: 12,
      dueDate: "2026-12-31",
      paidDate: "2027-01-01T04:30:00Z",
      stripePaidAt: "2027-01-01T04:30:00Z",
    });
    const late = pay({
      id: "just-late",
      amount: 18,
      netCollected: 18,
      dueDate: "2026-12-31",
      paidDate: "2027-01-01T05:30:00Z",
      stripePaidAt: "2027-01-01T05:30:00Z",
    });
    const december = calendar("day", "2026-12-31", "2027-01-02", [onTime, late]);
    const january = calendar("day", "2027-01-01", "2027-01-02", [onTime, late]);
    expect(december.totals.collected).toBe(12);
    expect(december.totals.cashReceived).toBe(12);
    expect(january.totals.collected).toBe(18);
    expect(january.totals.cashReceived).toBe(18);
    const applied = december.days[0]!.scheduled.flatMap((s) => s.applied);
    expect(applied.find((a) => a.paymentId === "on-time")).toMatchObject({ paidDay: "2026-12-31", daysFromDue: 0 });
    expect(applied.find((a) => a.paymentId === "just-late")).toMatchObject({ paidDay: "2027-01-01", daysFromDue: 1 });
  });

  test("daylight saving edges still credit the Eastern calendar day", () => {
    const springBefore = pay({ id: "spring-before", type: "other", reason: "Counter", amount: 5, netCollected: 5, dueDate: null, paidDate: "2026-03-08T04:30:00Z", stripePaidAt: "2026-03-08T04:30:00Z" });
    const springAfter = pay({ id: "spring-after", type: "other", reason: "Counter", amount: 7, netCollected: 7, dueDate: null, paidDate: "2026-03-08T07:30:00Z", stripePaidAt: "2026-03-08T07:30:00Z" });
    const fallBefore = pay({ id: "fall-before", type: "other", reason: "Counter", amount: 4, netCollected: 4, dueDate: null, paidDate: "2026-11-01T03:30:00Z", stripePaidAt: "2026-11-01T03:30:00Z" });
    const fallMidnight = pay({ id: "fall-midnight", type: "other", reason: "Counter", amount: 3, netCollected: 3, dueDate: null, paidDate: "2026-11-01T04:30:00Z", stripePaidAt: "2026-11-01T04:30:00Z" });
    const fallAfter = pay({ id: "fall-after", type: "other", reason: "Counter", amount: 6, netCollected: 6, dueDate: null, paidDate: "2026-11-01T06:30:00Z", stripePaidAt: "2026-11-01T06:30:00Z" });
    const march = calendar("month", "2026-03-08", "2026-03-08", [springBefore, springAfter]);
    const november = calendar("month", "2026-11-01", "2026-11-01", [fallBefore, fallMidnight, fallAfter]);
    // 11:30 PM ET the night before is the previous calendar day, still inside March.
    expect(march.days.find((d) => d.date === "2026-03-07")!.collected).toBe(5);
    expect(march.days.find((d) => d.date === "2026-03-08")!.collected).toBe(7);
    expect(march.totals.collected).toBe(12);
    expect(calendar("day", "2026-03-07", "2026-03-08", [springBefore, springAfter]).totals.collected).toBe(5);
    expect(calendar("day", "2026-03-08", "2026-03-08", [springBefore, springAfter]).totals.collected).toBe(7);
    // Oct 31 is outside November. Both the 12:30 AM EDT read and the repeated 1:30 AM EST read stay on Nov 1.
    expect(november.days.some((d) => d.date === "2026-10-31")).toBe(false);
    expect(november.days.find((d) => d.date === "2026-11-01")!.collected).toBe(9);
    expect(calendar("day", "2026-10-31", "2026-11-01", [fallBefore, fallMidnight, fallAfter]).totals.collected).toBe(4);
    expect(november.totals.cashReceived).toBe(9);
  });
});

describe("a tab left open refetches on focus, at most once per 30s", () => {
  test("hidden or inside the gap does not refresh; the gap and a visible tab do", () => {
    expect(PERIOD_REFRESH_GAP_MS).toBe(30_000);
    expect(shouldRefreshPeriod({ now: 30_000, lastAt: 0, visible: false })).toBe(false);
    expect(shouldRefreshPeriod({ now: 29_999, lastAt: 0, visible: true })).toBe(false);
    expect(shouldRefreshPeriod({ now: 30_000, lastAt: 0, visible: true })).toBe(true);
  });

  test("Month, Week, and Day share one clock: focus inside 30s is ignored, then the next focus reads again", () => {
    let clock = 1_000;
    let visible = true;
    const loads: boolean[] = [];
    const refresh = createPeriodRefresh({
      now: () => clock,
      visible: () => visible,
      onLoad: (background) => loads.push(background),
    });
    refresh.start();
    refresh.poke();
    clock += 10_000;
    refresh.poke();
    visible = false;
    clock += 30_000;
    refresh.poke();
    visible = true;
    refresh.poke();
    clock += 30_000;
    refresh.poke();
    // Opening the period reads in the foreground. Later focus reads stay in the background.
    expect(loads).toEqual([false, true, true]);
  });
});
