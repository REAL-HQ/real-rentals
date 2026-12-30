// Payments Month calendar Week Total (src/lib/week-calendar.ts monthWeekTotals).
// A week total equals the sum of that week's day "+$X Paid" pills (due-date basis), plus
// labeled extras for money that crosses the month boundary: cash received in the month for a
// due outside it ("Incl."), minus money due in the month but received outside it ("Excl.").
// With those extras, the week totals sum exactly to the header Collected.
// Run: bun test scripts/month-week-totals.test.ts
import { describe, expect, test } from "bun:test";
import { ALL_PAYMENTS, ALL_RENTALS, PLANS } from "./fixtures/rental-ledger-five";
import { buildRangeCalendar, monthWeekTotals, revenueRange, type MonthWeekTotal, type WeekDay } from "../src/lib/week-calendar";

const cents = (v: number) => Math.round(v * 100);
const leadOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

function month(today: string, day: string) {
  const { from, through } = revenueRange("month", day);
  return buildRangeCalendar({ today, from, through, rentals: ALL_RENTALS, payments: ALL_PAYMENTS, dailyPlans: PLANS });
}

function extrasNet(w: MonthWeekTotal) {
  return w.extras.reduce((t, e) => t + (e.kind === "incl" ? e.amount : -e.amount), 0);
}

function checkMonth(today: string, day: string) {
  const cal = month(today, day);
  const lead = leadOf(cal.days[0].date);
  const weeks = monthWeekTotals(cal.days, lead);
  expect(weeks.length).toBeGreaterThan(0);
  for (const w of weeks) {
    const inWeek = cal.days.filter((d: WeekDay) => d.date >= w.from && d.date <= w.through);
    const pills = inWeek.reduce((t: number, d: WeekDay) => t + d.collected, 0);
    // The week equals the sum of its day pills plus its labeled extras.
    expect(cents(w.pills)).toBe(cents(pills));
    expect(cents(w.collected)).toBe(cents(pills + extrasNet(w)));
    expect(w.collectedDays).toBe(inWeek.filter((d: WeekDay) => d.collected > 0.004).length);
    for (const e of w.extras) {
      expect(e.label.startsWith(e.kind === "incl" ? "Incl. $" : "Excl. $")).toBe(true);
      expect(e.label).toContain(e.kind === "incl" ? " For " : " Paid ");
    }
  }
  // Every day lands in exactly one week row.
  expect(weeks.reduce((t, w) => t + w.daysInMonth, 0)).toBe(cal.days.length);
  // The weeks sum to the header Collected.
  expect(cents(weeks.reduce((t, w) => t + w.collected, 0))).toBe(cents(cal.totals.collected));
  return { cal, weeks };
}

describe("Month Week Totals", () => {
  for (const [today, day] of [["2026-12-30", "2026-12-15"], ["2026-12-30", "2026-11-15"], ["2026-12-30", "2026-10-15"], ["2026-12-30", "2027-01-15"]] as const) {
    test(day.slice(0, 7) + " (today " + today + "): week = pills + labeled extras, weeks sum to header Collected", () => {
      checkMonth(today, day);
    });
  }

  test("December 2026 live pattern: $100 received Dec 3 for the Nov 30 due is an Incl extra on Dec 1-5", () => {
    // Same shape as live: a payment due Nov 30 and paid Dec 3, plus rent due and paid inside December.
    const rental = { ...ALL_RENTALS[0], id: "r-x", status: "active" };
    const base = ALL_PAYMENTS.find((p) => p.rentalId === ALL_RENTALS[0].id && String(p.status).toLowerCase() === "paid");
    expect(base).toBeTruthy();
    const payments = [
      { ...base!, id: "p-nov", rentalId: "r-x", dueDate: "2026-11-30", paidDate: "2026-12-03", amount: 100, netCollected: 100 },
      { ...base!, id: "p-dec", rentalId: "r-x", dueDate: "2026-12-04", paidDate: "2026-12-04", amount: 350, netCollected: 350 },
    ];
    const cal = buildRangeCalendar({ today: "2026-12-30", from: "2026-12-01", through: "2026-12-31", rentals: [rental], payments });
    const weeks = monthWeekTotals(cal.days, leadOf("2026-12-01"));
    const first = weeks[0];
    expect(cents(first.pills)).toBe(cents(cal.days.filter((d) => d.date <= "2026-12-05").reduce((t, d) => t + d.collected, 0)));
    expect(first.extras.map((e) => e.label)).toEqual(["Incl. $100 For Nov 30"]);
    expect(cents(first.collected)).toBe(cents(first.pills + 100));
    expect(cents(weeks.reduce((t, w) => t + w.collected, 0))).toBe(cents(cal.totals.collected));

    // November, the reverse: due Nov 30, paid Dec 3, so the Nov 29-30 week excludes it.
    const nov = buildRangeCalendar({ today: "2026-12-30", from: "2026-11-01", through: "2026-11-30", rentals: [rental], payments });
    const novWeeks = monthWeekTotals(nov.days, leadOf("2026-11-01"));
    const last = novWeeks[novWeeks.length - 1];
    expect(last.extras.map((e) => e.label)).toEqual(["Excl. $100 Paid Dec 3"]);
    expect(cents(last.collected)).toBe(cents(last.pills - 100));
    expect(cents(novWeeks.reduce((t, w) => t + w.collected, 0))).toBe(cents(nov.totals.collected));
  });

  test("week rows follow the Sunday-start grid, including the leading days before the 1st", () => {
    const cal = month("2026-12-30", "2026-12-15");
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
    const unpaid = (d: WeekDay, overdue: boolean) =>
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
