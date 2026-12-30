// Payments Month calendar Week Total (src/lib/week-calendar.ts monthWeekTotals).
// Week Total Collected is cash actually received on that week's days (paid date), the same
// basis as the header Collected, so the weeks sum exactly to the month Collected.
// "N Days" counts the days whose day cell shows collected money.
// Run: bun test scripts/month-week-totals.test.ts
import { describe, expect, test } from "bun:test";
import { ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import { buildRangeCalendar, monthWeekTotals, revenueRange } from "../src/lib/week-calendar";

const cents = (v: number) => Math.round(v * 100);
const leadOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

function month(today: string, day: string) {
  const { from, through } = revenueRange("month", day);
  return buildRangeCalendar({ today, from, through, rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
}

describe("Month Week Totals", () => {
  for (const [today, day] of [["2026-12-30", "2026-12-15"], ["2026-12-30", "2026-11-15"], ["2026-11-20", "2026-11-15"], ["2026-12-30", "2026-10-15"], ["2026-12-30", "2027-01-15"]] as const) {
    test(day.slice(0, 7) + " (today " + today + "): week Collected sums to the month Collected", () => {
      const cal = month(today, day);
      const weeks = monthWeekTotals(cal.days, leadOf(cal.days[0].date));
      expect(weeks.length).toBeGreaterThan(0);
      const sum = weeks.reduce((t, w) => t + w.collected, 0);
      expect(cents(sum)).toBe(cents(cal.totals.collected));
      // Every day lands in exactly one week row, and rows only hold days inside the month.
      expect(weeks.reduce((t, w) => t + w.daysInMonth, 0)).toBe(cal.days.length);
      for (const w of weeks) {
        expect(w.from >= cal.from && w.through <= cal.through).toBe(true);
        const inWeek = cal.days.filter((d) => d.date >= w.from && d.date <= w.through);
        expect(cents(w.collected)).toBe(cents(inWeek.reduce((t, d) => t + (d.cashReceived ?? 0), 0)));
        expect(w.collectedDays).toBe(inWeek.filter((d) => d.collected > 0.004).length);
      }
    });
  }

  test("each day's cash received adds up to the header Collected", () => {
    const cal = month("2026-12-30", "2026-12-15");
    expect(cents(cal.days.reduce((t, d) => t + (d.cashReceived ?? 0), 0))).toBe(cents(cal.totals.collected));
  });

  test("week rows follow the Sunday-start grid, including the leading days before the 1st", () => {
    const cal = month("2026-12-30", "2026-12-15");
    // December 2026 starts on a Tuesday.
    expect(leadOf("2026-12-01")).toBe(2);
    const weeks = monthWeekTotals(cal.days, 2);
    expect(weeks[0].from).toBe("2026-12-01");
    expect(weeks[0].through).toBe("2026-12-05");
    expect(weeks[0].daysInMonth).toBe(5);
    expect(weeks[1].from).toBe("2026-12-06");
    expect(weeks[weeks.length - 1].through).toBe("2026-12-31");
  });

  test("overdue and upcoming split the unpaid money on each week's days", () => {
    const cal = month("2026-12-30", "2026-12-15");
    const weeks = monthWeekTotals(cal.days, 2);
    const unpaid = (d: (typeof cal.days)[number], overdue: boolean) =>
      d.scheduled.filter((s) => s.status !== "paid" && (s.status === "overdue") === overdue)
        .reduce((t, s) => t + Math.max(0, s.amount - s.applied.reduce((a, x) => a + x.amount, 0)), 0);
    for (const w of weeks) {
      const inWeek = cal.days.filter((d) => d.date >= w.from && d.date <= w.through);
      expect(cents(w.overdue)).toBe(cents(inWeek.reduce((t, d) => t + unpaid(d, true), 0)));
      expect(cents(w.upcoming)).toBe(cents(inWeek.reduce((t, d) => t + unpaid(d, false), 0)));
    }
    expect(cents(weeks.reduce((t, w) => t + w.overdue + w.upcoming, 0))).toBe(cents(cal.totals.remaining));
  });
});
