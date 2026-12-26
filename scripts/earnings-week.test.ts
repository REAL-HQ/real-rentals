/**
 * Earnings > Overview, Week mode (Dolmar, Dec 16 2026). The week is Sunday through Saturday ET, the Revenue
 * tab's week; its cards follow the month rules by the day (earnings-metrics.ts).
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook, type OutlookEntry } from "../src/lib/earnings-outlook";
import { earningsMetrics, metricsScope, remainingFixedCents, scopedClosedOverdueCents, scopedOutlook } from "../src/lib/earnings-metrics";
import { buildWeeklyHub, chartWeekOf, chartWeekSpan, chartWeekStarts, clampWeek, earningsWeekDates, earningsWeekLabel, earningsWeekOptions, earningsWeekTitle, earningsWeekWindow, sumByWeek, weekEndOf, weekStartOf } from "../src/lib/earnings-week";
import { weekChartFigures, weekPointRefundsCents } from "../src/lib/earnings-week-chart";
import { breakdownGrain, earningsLeaveSearch, earningsPageDates, earningsPageScope, earningsPageSearch, earningsPageWindow, withPageBar, withPageMode, withPageMonth, withPageWeek } from "../src/lib/earnings-page-scope";
import { revenueRange } from "../src/lib/week-calendar";

const TODAY = "2026-12-16"; // a Wednesday
const WEEK = "2026-12-13";

describe("week windows", () => {
  test("Sunday through Saturday, the week calendar's week", () => {
    expect(weekStartOf("2026-12-16")).toBe("2026-12-13");
    expect(weekStartOf("2026-12-13")).toBe("2026-12-13");
    expect(weekStartOf("2026-12-19")).toBe("2026-12-13");
    expect(weekEndOf(WEEK)).toBe("2026-12-19");
    for (const day of ["2026-12-13", "2026-12-16", "2026-12-19", "2027-01-01", "2026-03-08"]) {
      expect({ from: weekStartOf(day), through: weekEndOf(weekStartOf(day)) }).toEqual(revenueRange("week", day));
    }
  });

  test("the week now running reads through today; a finished week reads all seven days", () => {
    expect(earningsWeekWindow(WEEK, TODAY)).toEqual({ from: "2026-12-13", end: "2026-12-19", through: "2026-12-16", current: true });
    expect(earningsWeekWindow("2026-12-06", TODAY)).toEqual({ from: "2026-12-06", end: "2026-12-12", through: "2026-12-12", current: false });
    expect(earningsWeekWindow("2026-12-20", TODAY)).toBeNull();
    expect(earningsWeekWindow("nope", TODAY)).toBeNull();
  });

  test("labels use a dash, never 'to'", () => {
    expect(earningsWeekLabel(WEEK)).toBe("Dec 13 \u2013 Dec 19");
    expect(earningsWeekLabel("2026-12-27")).toBe("Dec 27 \u2013 Jan 2");
    expect(earningsWeekTitle(WEEK, TODAY)).toBe("This Week");
    expect(earningsWeekTitle("2026-12-06", TODAY)).toBe("Dec 6 \u2013 Dec 12");
    expect(earningsWeekTitle("2025-12-28", TODAY)).toBe("Dec 28 \u2013 Jan 3, 2026");
    expect(earningsWeekDates(WEEK)).toBe("Dec 13 \u2013 Dec 19, 2026");
    expect(earningsWeekLabel(WEEK)).not.toContain(" to ");
  });

  test("the dropdown lists this week first and every earlier week back to Jan of the first year", () => {
    const options = earningsWeekOptions(TODAY, 2026);
    expect(options[0]).toEqual({ value: WEEK, label: "Dec 13 \u2013 Dec 19" });
    expect(options[1]?.value).toBe("2026-12-06");
    expect(options.at(-1)?.value).toBe("2025-12-28");
    expect(options.every((o) => weekStartOf(o.value) === o.value)).toBe(true);
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
  });

  test("a later week is brought back to this week", () => {
    expect(clampWeek("2026-12-27", TODAY)).toBe(WEEK);
    expect(clampWeek("2026-12-09", TODAY)).toBe("2026-12-06");
  });

  test("the chart shows twelve weeks ending this week, or reaching back to an older selected week", () => {
    const starts = chartWeekStarts(null, TODAY);
    expect(starts).toHaveLength(12);
    expect(starts.at(-1)).toBe(WEEK);
    expect(starts[0]).toBe("2026-09-27");
    expect(chartWeekStarts("2026-12-06", TODAY)).toEqual(starts);
    const older = chartWeekStarts("2026-08-02", TODAY);
    expect(older).toHaveLength(12);
    expect(older).toContain("2026-08-02");
    expect(older.at(-1)! <= WEEK).toBe(true);
    expect(chartWeekSpan(starts, TODAY)).toEqual({ from: "2026-09-27", through: TODAY });
    expect(chartWeekOf("2026-12-16", starts)).toBe(WEEK);
    expect(chartWeekOf("2026-01-02", starts)).toBeNull();
  });

  test("tolls by day add up per chart week", () => {
    const starts = chartWeekStarts(null, TODAY);
    const sums = sumByWeek({ "2026-12-14": 250, "2026-12-15": 250, "2026-12-08": 500, "2025-01-01": 999 }, starts);
    expect(sums.at(-1)).toBe(500);
    expect(sums.at(-2)).toBe(500);
    expect(sums.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  test("weekly hub buckets counted lines by Sunday and matches the headline", () => {
    const starts = chartWeekStarts(null, TODAY);
    const hub = buildWeeklyHub({
      starts, today: TODAY, refundsCents: 500,
      lines: [
        { date: "2026-12-14", amountCents: 45000, category: "rent", status: "counted", vehicleId: "a" },
        { date: "2026-12-15", amountCents: 5000, category: "reservation", status: "counted", vehicleId: "a" },
        { date: "2026-12-08", amountCents: 30000, category: "rent", status: "counted", vehicleId: "b" },
        { date: "2026-12-15", amountCents: 9999, category: "rent", status: "review", vehicleId: "a" },
      ],
    });
    const last = hub.months.at(-1)!;
    expect(last.month).toBe(WEEK);
    expect(last.label).toBe("Dec 13");
    expect(last.totalCents).toBe(50000);
    expect(hub.months.at(-2)!.totalCents).toBe(30000);
    expect(hub.grossCents).toBe(80000);
    expect(hub.earnedCents).toBe(79500);
  });
});

describe("page scope in the URL", () => {
  const base = { em: undefined, ey: undefined, ew: undefined, car: undefined };
  test("ew picks the week; Month and Year are not written with it", () => {
    const scope = earningsPageScope({ ...base, ew: "2026-12-16" }, TODAY);
    expect(scope.week).toBe(WEEK);
    expect(earningsPageSearch(scope, TODAY)).toMatchObject({ ew: WEEK, em: undefined, ey: undefined });
    expect(earningsPageSearch(earningsPageScope({}, TODAY), TODAY).ew).toBeUndefined();
    expect(earningsPageScope({ ew: "2026-12-27" }, TODAY).week).toBe(WEEK);
    expect(earningsPageScope({ ew: "garbage" }, TODAY).week).toBeUndefined();
  });

  test("the default scope stays Month mode", () => {
    expect(earningsPageScope({}, TODAY)).toEqual({ year: 2026, month: 12, vehicleId: "" });
  });

  test("the window is the week through today", () => {
    expect(earningsPageWindow({ year: 2026, month: 12, week: WEEK }, TODAY)).toEqual({ preset: "custom", from: WEEK, through: TODAY });
    expect(earningsPageWindow({ year: 2026, month: 12, week: "2026-12-06" }, TODAY)).toEqual({ preset: "custom", from: "2026-12-06", through: "2026-12-12" });
    expect(earningsPageDates({ year: 2026, month: 12, week: WEEK }, TODAY)).toBe("Dec 13 \u2013 Dec 19, 2026");
  });

  test("leaving to another tab keeps the week, and coming back restores it", () => {
    const scope = earningsPageScope({ ew: WEEK }, TODAY);
    const leave = earningsLeaveSearch(scope, TODAY);
    expect(leave).toEqual({ em: undefined, ey: undefined, ew: WEEK, period: "custom", from: WEEK, through: TODAY });
    expect(earningsPageScope({ ew: leave.ew, period: leave.period, from: leave.from, through: leave.through }, TODAY).week).toBe(WEEK);
  });

  test("a different period picked on another tab wins over a stale ew", () => {
    const back = earningsPageScope({ ew: WEEK, period: "custom", from: "2026-11-01", through: "2026-11-30" }, TODAY);
    expect(back.week).toBeUndefined();
    expect(back).toMatchObject({ year: 2026, month: 11 });
  });

  test("mode switch, month pick and bar clicks", () => {
    const month = earningsPageScope({}, TODAY);
    const week = withPageMode(month, "week", TODAY);
    expect(week.week).toBe(WEEK);
    expect(withPageMode(week, "month", TODAY).week).toBeUndefined();
    expect(withPageMonth(week, 11, TODAY)).toEqual({ year: 2026, month: 11, vehicleId: "" });
    expect(withPageBar(week, "2026-12-06", TODAY).week).toBe("2026-12-06");
    expect(withPageBar(week, "2026-12-13", TODAY).week).toBe(WEEK);
    expect(withPageBar(week, "2026-11", TODAY)).toEqual({ year: 2026, month: 11, vehicleId: "" });
    expect(withPageWeek(month, "2026-12-30", TODAY).week).toBe(WEEK);
  });

  test("a week only breaks down by day", () => {
    const scope = earningsPageScope({ ew: WEEK }, TODAY);
    expect(breakdownGrain("month", scope)).toBe("day");
    expect(breakdownGrain("week", scope)).toBe("day");
  });
});

const entry = (e: Partial<OutlookEntry> & Pick<OutlookEntry, "month">): OutlookEntry => ({ vehicleId: "car-a", upcomingCents: 0, overdueCents: 0, ...e });

describe("Upcoming, Overdue and fixed costs in a week", () => {
  const entries: OutlookEntry[] = [
    entry({ month: "2026-12", day: "2026-12-16", upcomingCents: 10000 }), // Adam, due today
    entry({ month: "2026-12", day: "2026-12-16", upcomingCents: 88262, vehicleId: "car-b" }), // a deal, due today
    entry({ month: "2026-12", day: "2026-12-17", upcomingCents: 35000, vehicleId: "car-c" }),
    entry({ month: "2026-12", day: "2026-12-19", upcomingCents: 20000, vehicleId: "car-c" }), // a late fee at its deal amount
    entry({ month: "2026-12", day: "2026-12-23", upcomingCents: 45000 }), // next week
    entry({ month: "2026-12", day: "2026-12-15", overdueCents: 5000, vehicleId: "car-d" }), // inside this week
    entry({ month: "2026-12", day: "2026-12-04", overdueCents: 7000, vehicleId: "car-d" }), // an earlier week
    entry({ month: "2026-12", day: "2026-12-04", overdueCents: 9000, vehicleId: "car-z", closed: true }),
  ];
  const outlook = { entries };
  const scope = (week: string) => metricsScope({ year: 2026, month: 12, week, today: TODAY });

  test("Upcoming is what is due on the week's days, deals and late fees included", () => {
    const week = scopedOutlook(outlook, scope(WEEK))!;
    expect(week.upcomingCents).toBe(10000 + 88262 + 35000 + 20000);
  });

  test("Overdue is owed now: the week now running holds it, earlier weeks carried in, like a month", () => {
    const week = scopedOutlook(outlook, scope(WEEK))!;
    expect(week.overdueCents).toBe(5000 + 7000); // closed rental balances stay out of the projections
    expect(scopedClosedOverdueCents(outlook, scope(WEEK))).toBe(9000);
  });

  test("a finished week keeps no Upcoming or Overdue, so Projected equals Actual", () => {
    const past = scopedOutlook(outlook, scope("2026-12-06"))!;
    expect(past.upcomingCents).toBe(0);
    expect(past.overdueCents).toBe(0);
    expect(scopedClosedOverdueCents(outlook, scope("2026-12-06"))).toBe(0);
    const m = earningsMetrics({ collectedCents: 100000, refundsCents: 0, vehicleExpenseCents: 20000, fixedCents: 0, companyCents: 0, feesCents: 0, upcomingCents: past.upcomingCents, overdueCents: past.overdueCents, remainingFixedCents: 0, reimbursableCents: 0, });
    expect(m.projectedNetCents).toBe(m.actualNetCents);
  });

  test("the car filter narrows both", () => {
    const week = scopedOutlook(outlook, { ...scope(WEEK), vehicleId: "car-c" })!;
    expect(week.upcomingCents).toBe(55000);
    expect(week.overdueCents).toBe(0);
  });

  test("Projected Net = actual net + upcoming + overdue - expenses", () => {
    const week = scopedOutlook(outlook, scope(WEEK))!;
    const m = earningsMetrics({ collectedCents: 120000, refundsCents: 0, vehicleExpenseCents: 10000, fixedCents: 0, companyCents: 5000, feesCents: 0, upcomingCents: week.upcomingCents, overdueCents: week.overdueCents, remainingFixedCents: 0, reimbursableCents: 0 });
    expect(m.actualNetCents).toBe(105000);
    expect(m.projectedNetCents).toBe(105000 + week.upcomingCents + week.overdueCents);
  });

  test("a fixed cost is booked on the 1st: ahead only when a 1st after today is inside the week", () => {
    const monthly = 12000;
    expect(remainingFixedCents(monthly, scope(WEEK))).toBe(0); // Dec 13 - Dec 19 holds no 1st
    expect(remainingFixedCents(monthly, scope("2026-12-27"))).toBe(monthly); // Dec 27 - Jan 2 holds Jan 1, still ahead of Dec 16
    const crossing = metricsScope({ year: 2026, month: 12, week: "2026-12-27", today: "2026-12-29" });
    expect(remainingFixedCents(monthly, crossing)).toBe(monthly); // Jan 1 is still ahead
    const after = metricsScope({ year: 2027, month: 1, week: "2026-12-27", today: "2027-01-02" });
    expect(remainingFixedCents(monthly, after)).toBe(0); // booked and in Expenses by then
    expect(remainingFixedCents(monthly, scope("2026-12-06"))).toBe(0);
  });
});

describe("outlook entries carry their due day", () => {
  const rentalRow = { id: "r1", status: "active", driver_id: "d1", application_id: null, vehicle_id: "car-a", start_date: "2026-10-01", end_date: null, weekly_rate: 450, next_payment_due: "2026-12-18", autopay_active: false, stripe_subscription_id: null, autopay_next_charge_on: null, balance_due_cents: null };
  const outlook = buildEarningsOutlook({ today: TODAY, rentalRows: [rentalRow], payments: [] });

  test("every entry has a day inside its month, and months still add up", () => {
    expect(outlook.entries.length).toBeGreaterThan(0);
    for (const e of outlook.entries) if (e.day) expect(e.day.slice(0, 7)).toBe(e.month);
    expect(outlook.entries.reduce((s, e) => s + e.upcomingCents, 0)).toBe(outlook.upcomingCents);
  });

  test("the week's Upcoming is the sum of its days, and weeks add up to the month's", () => {
    const month = scopedOutlook(outlook, metricsScope({ year: 2026, month: 12, today: TODAY }))!;
    const weeks = ["2026-12-13", "2026-12-20", "2026-12-27"].map((w) => scopedOutlook(outlook, metricsScope({ year: 2026, month: 12, week: w, today: TODAY }))!.upcomingCents);
    // The Dec 27 week also holds Jan 1 to Jan 2: those are January's.
    const inDecember = outlook.entries.filter((e) => e.month === "2026-12").reduce((s, e) => s + e.upcomingCents, 0);
    expect(month.upcomingCents).toBe(inDecember);
    expect(weeks[0]! + weeks[1]!).toBeLessThanOrEqual(inDecember);
    expect(weeks[0]).toBeGreaterThan(0);
  });
});

describe("weekly chart figures use the cards' formulas", () => {
  const point = (from: string, through: string, extra: Record<string, unknown> = {}) => ({ month: from, label: from, from, through, revenueCents: 100000, expenseCents: 20000, fixedCents: 0, feesCents: 3000, netCents: 77000, ...extra });
  const starts = chartWeekStarts(null, TODAY);
  const view = {
    chartWeeks: starts.map((s) => point(s, s === WEEK ? TODAY : weekEndOf(s))) as never,
    fixed: null,
    cars: [],
  };
  const figures = weekChartFigures({ starts, today: TODAY, view, tollsByDay: { "2026-12-14": 250 }, outlook: { entries: [entry({ month: "2026-12", day: "2026-12-17", upcomingCents: 35000 })] }, filters: { vehicleId: "", driverId: "", source: "", category: "" } })!;

  test("a week with no refunds has Revenue, Expenses and Actual Net that add up", () => {
    expect(weekPointRefundsCents(point(WEEK, TODAY))).toBe(0);
    const m = figures.metricsByWeek.at(-1)!;
    expect(m.revenueCents).toBe(100000);
    expect(m.expensesCents).toBe(20000 + 3000 + 250); // operating + Stripe fees + the week's tolls
    expect(m.actualNetCents).toBe(100000 - 23250);
    expect(figures.expensesByWeek.at(-1)).toBe(23250);
  });

  test("the current week holds its Upcoming; Projected Net = actual + upcoming", () => {
    const m = figures.metricsByWeek.at(-1)!;
    expect(m.upcomingCents).toBe(35000);
    expect(m.projectedNetCents).toBe(m.actualNetCents + 35000);
    const earlier = figures.metricsByWeek.at(-2)!;
    expect(earlier.upcomingCents).toBe(0);
    expect(earlier.projectedNetCents).toBe(earlier.actualNetCents);
  });

  test("refunds are what the P&L net leaves over", () => {
    expect(weekPointRefundsCents(point(WEEK, TODAY, { netCents: 76000 }))).toBe(1000);
  });
});
