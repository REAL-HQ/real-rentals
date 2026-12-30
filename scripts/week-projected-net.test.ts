// Payments Month calendar, Week Total column: Projected Net strip per week.
// The weeks of a month add up to the Earnings Projected Net for that month (All Vehicles),
// for past months, the current month and look-ahead months.
// Run: bun test scripts/week-projected-net.test.ts
import { describe, expect, test } from "bun:test";
import { buildMonthWeekProjectedNet } from "../src/lib/week-projected-net";
import { buildEarningsStatement, metricsScope } from "../src/lib/earnings-metrics";
import { lookaheadView } from "../src/lib/earnings-lookahead";
import { withoutVehiclePurchaseExpenses } from "../src/lib/earnings-operating";
import live from "./fixtures/week-projected-net-live-2026-12-30.json";

const data = live as unknown as {
  today: string;
  outlook: { entries: Record<string, unknown>[] };
  months: Record<
    string,
    { view: never; tollsCents: number; tollsByDay: Record<string, number> | null }
  >;
};

function earningsProjectedNet(month: string): number {
  const today: string = data.today;
  const ahead = month > today.slice(0, 7);
  const base = withoutVehiclePurchaseExpenses(data.months[month].view);
  const view = ahead ? lookaheadView(base) : base;
  const scope = metricsScope({
    year: Number(month.slice(0, 4)),
    month: Number(month.slice(5, 7)),
    week: null,
    today,
    vehicleId: "",
  });
  const st = buildEarningsStatement({
    view,
    tollsCents: ahead ? 0 : data.months[month].tollsCents,
    outlook: data.outlook,
    scope,
  });
  return st.period!.projectedNetCents;
}

function build(month: string, outlook = data.outlook) {
  const m = data.months[month] ?? data.months["2026-12"];
  return buildMonthWeekProjectedNet({
    month,
    today: data.today,
    view: m.view,
    outlook,
    tollsCents: m.tollsCents,
    tollsByDay: m.tollsByDay,
  })!;
}

describe("Week Total Projected Net", () => {
  for (const month of ["2026-10", "2026-11", "2026-12", "2027-01"]) {
    test(month + ": the weeks sum to the Earnings Projected Net", () => {
      const out = build(month);
      expect(out).not.toBeNull();
      const sum = out.weeks.reduce((s, w) => s + w.projectedNetCents, 0);
      const earnings = earningsProjectedNet(month);
      expect(out.earningsProjectedNetCents).toBe(earnings);
      expect(Math.abs(sum - earnings)).toBeLessThanOrEqual(1);
      expect(sum).toBe(earnings);
    });
  }

  test("December 2026 per-week values", () => {
    const out = build("2026-12");
    expect(out.weeks.map((w) => w.projectedNetCents)).toEqual([
      90649, 122131, 159495, 181334, 226632,
    ]);
    expect(out.earningsProjectedNetCents).toBe(780241);
  });

  test("January 2027 look-ahead per-week values", () => {
    const out = build("2027-01");
    expect(out.weeks.map((w) => w.projectedNetCents)).toEqual([
      63551, 279428, 279428, 279428, 279428, -3226,
    ]);
    expect(out.earningsProjectedNetCents).toBe(1178037);
  });

  test("Overdue carried in from an earlier month lands on the week of today, labeled", () => {
    const entries = [
      ...data.outlook.entries,
      {
        month: "2026-11",
        day: "2026-11-20",
        vehicleId: null,
        driverId: null,
        upcomingCents: 0,
        overdueCents: 2500,
      },
    ];
    const out = build("2026-12", { entries });
    const sum = out.weeks.reduce((s, w) => s + w.projectedNetCents, 0);
    expect(sum).toBe(780241 + 2500);
    const current = out.weeks.find((w) => w.from <= "2026-12-30" && w.through >= "2026-12-30")!;
    expect(current.notes.map((n) => n.label)).toEqual(["Incl. $25 Carryover"]);
    expect(current.projectedNetCents).toBe(226632 + 2500);
  });

  test("closed-rental Overdue stays out, as on Earnings", () => {
    const entries = [
      ...data.outlook.entries,
      {
        month: "2026-12",
        day: "2026-12-10",
        vehicleId: null,
        driverId: null,
        upcomingCents: 0,
        overdueCents: 9900,
        closed: true,
      },
    ];
    const out = build("2026-12", { entries });
    expect(out.weeks.reduce((s, w) => s + w.projectedNetCents, 0)).toBe(780241);
  });
});
