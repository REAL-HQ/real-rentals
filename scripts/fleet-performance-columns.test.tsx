// Earnings > Performance: Weekly Rate, Weeks Rented, Days Idle (Dolmar, Dec 8 2026). Run: bun test scripts/fleet-performance-columns.test.tsx
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildFleetPerformance, daysIdleOf, formatWeeksRented, performanceWindow, sortPerformance, weeksRentedOf, PERFORMANCE_SORTS } from "../src/lib/fleet-performance";
import { PERFORMANCE_COLS, weeklyRateNote } from "../src/components/admin/accounting/FleetPerformancePanel";

const today = "2026-12-04"; // Last 30 Days = Nov 5 to Dec 4.
const rentals = [
  // a: one rental the whole period at $350.
  { id: "r1", vehicle_id: "a", status: "active", start_date: "2026-10-01", end_date: null, weekly_rate: 350 },
  // b: two rentals, 10 days at $300 then 5 days at $360.
  { id: "r2", vehicle_id: "b", status: "closed", start_date: "2026-11-05", end_date: "2026-11-14", weekly_rate: 300 },
  { id: "r3", vehicle_id: "b", status: "active", start_date: "2026-11-30", end_date: null, weekly_rate: "360.00" },
  // c: never rented; only a reservation and a cancellation.
  { id: "r4", vehicle_id: "c", status: "reserved", start_date: "2026-12-01", end_date: "2026-12-20", weekly_rate: 400 },
  { id: "r5", vehicle_id: "c", status: "cancelled", start_date: "2026-11-10", end_date: "2026-11-20", weekly_rate: 400 },
  // d: 10 rented days, a partial week, with no rate saved on the rental.
  { id: "r6", vehicle_id: "d", status: "closed", start_date: "2026-11-10", end_date: "2026-11-19", weekly_rate: null },
  // e: rented before the period only.
  { id: "r7", vehicle_id: "e", status: "closed", start_date: "2026-09-01", end_date: "2026-09-30", weekly_rate: 275 },
];
const listed = { a: 375, b: 375, c: 400, d: 325, e: null, f: undefined };
const perf = buildFleetPerformance({ today, period: "last_30", vehicleIds: ["a", "b", "c", "d", "e", "f"], rentals, payments: [], listedWeeklyRates: listed });
const row = (id: string) => perf.rows.find((r) => r.vehicleId === id)!;

describe("Weeks Rented", () => {
  test("Days Rented / 7 to one decimal, shown as wks", () => {
    expect(weeksRentedOf(53)).toBe(7.6);
    expect(formatWeeksRented(53)).toBe("7.6 wks");
    expect(formatWeeksRented(7)).toBe("1.0 wks");
    expect(formatWeeksRented(0)).toBe("0.0 wks");
    expect(formatWeeksRented(10)).toBe("1.4 wks"); // a partial week
  });
  test("per car, beside Days Rented, which stays", () => {
    expect(row("a")).toMatchObject({ daysRented: 30, weeksRented: 4.3 });
    expect(row("b")).toMatchObject({ daysRented: 15, weeksRented: 2.1 });
    expect(row("d")).toMatchObject({ daysRented: 10, weeksRented: 1.4 });
    expect(row("c")).toMatchObject({ daysRented: 0, weeksRented: 0 });
  });
  test("sorts by the days under it", () => {
    expect(sortPerformance(perf.rows, "weeksRented").map((r) => r.vehicleId).slice(0, 3)).toEqual(["a", "b", "d"]);
    // 50 and 51 days are both 7.1 / 7.3 wks apart by days, never tied on the rounded figure.
    const close = [{ ...row("a"), vehicleId: "x", daysRented: 50, weeksRented: weeksRentedOf(50) }, { ...row("a"), vehicleId: "y", daysRented: 49, weeksRented: weeksRentedOf(49) }];
    expect(close[0]!.weeksRented).toBe(7.1);
    expect(sortPerformance(close, "weeksRented")[0]!.vehicleId).toBe("x");
  });
});

describe("Days Idle", () => {
  test("elapsed days in the period minus days rented, never negative", () => {
    expect(perf.days).toBe(30);
    expect(row("a").daysIdle).toBe(0);
    expect(row("b").daysIdle).toBe(15);
    expect(row("c").daysIdle).toBe(30);
    expect(row("d").daysIdle).toBe(20);
    expect(daysIdleOf(30, 45)).toBe(0);
    for (const r of perf.rows) expect(r.daysIdle + r.daysRented).toBe(perf.days);
  });
  test("a period still running counts only the days that have gone by, like Utilization", () => {
    const year = buildFleetPerformance({ today, period: "year", vehicleIds: ["a", "c"], rentals, payments: [] });
    const elapsed = performanceWindow(today, "year").days; // Jan 1 to Dec 4, not 365
    expect(elapsed).toBe(338);
    const a = year.rows.find((r) => r.vehicleId === "a")!;
    expect(a.daysIdle).toBe(elapsed - a.daysRented);
    expect(a.utilizationPct).toBe(Math.round((a.daysRented / elapsed) * 100));
    expect(year.rows.find((r) => r.vehicleId === "c")!.daysIdle).toBe(elapsed);
  });
});

describe("Weekly Rate", () => {
  test("one rental in the period: its own weekly rate", () => {
    expect(row("a")).toMatchObject({ weeklyRate: 350, weeklyRateSource: "rental", weeklyRateCount: 1 });
    expect(weeklyRateNote(row("a"))).toBe("The rental's weekly rate.");
  });
  test("several rentals or rates: the average weighted by days rented", () => {
    // (300 x 10 + 360 x 5) / 15 = 320
    expect(row("b")).toMatchObject({ weeklyRate: 320, weeklyRateSource: "rental", weeklyRateCount: 2 });
    expect(weeklyRateNote(row("b"))).toBe("Average of 2 rental rates, weighted by days rented.");
  });
  test("a car with no rentals in the period shows its listed rate; reservations and cancellations never set it", () => {
    expect(row("c")).toMatchObject({ weeklyRate: 400, weeklyRateSource: "listed", weeklyRateCount: 0, daysRented: 0, avgDailyRate: null });
    expect(weeklyRateNote(row("c"))).toBe("Listed weekly rate. No rented days in this period.");
    expect(row("e")).toMatchObject({ weeklyRate: null, weeklyRateSource: null }); // old rental, no listed rate
    expect(row("f").weeklyRate).toBeNull();
    expect(weeklyRateNote(row("f"))).toBe("No weekly rate is set.");
  });
  test("a rental with no saved rate falls back to the listed rate", () => {
    expect(row("d")).toMatchObject({ weeklyRate: 325, weeklyRateSource: "listed" });
  });
  test("no rates read (owner portal): the figure is blank, nothing is guessed", () => {
    const bare = buildFleetPerformance({ today, period: "last_30", vehicleIds: ["c"], rentals: rentals.map(({ weekly_rate: _w, ...r }) => r), payments: [] });
    expect(bare.rows[0]!.weeklyRate).toBeNull();
  });
  test("sorting", () => {
    expect(sortPerformance(perf.rows, "weeklyRate").map((r) => r.vehicleId).slice(0, 4)).toEqual(["c", "a", "d", "b"]);
    expect(sortPerformance(perf.rows, "daysIdle")[0]!.daysIdle).toBe(30);
  });
});

describe("fleet cards", () => {
  test("Weeks Rented and Days Idle add up across the fleet", () => {
    expect(perf.fleet.daysRented).toBe(55);
    expect(perf.fleet.weeksRented).toBe(7.9);
    expect(perf.fleet.daysIdle).toBe(30 * 6 - 55);
    // (350 x 30 + 300 x 10 + 360 x 5) / 45 = 340
    expect(perf.fleet.weeklyRate).toBe(340);
  });
  test("existing figures are unchanged by the new columns", () => {
    const before = buildFleetPerformance({ today, period: "last_30", vehicleIds: ["a", "b"], rentals: rentals.map(({ weekly_rate: _w, ...r }) => r), payments: [] });
    const after = buildFleetPerformance({ today, period: "last_30", vehicleIds: ["a", "b"], rentals, payments: [], listedWeeklyRates: listed });
    for (const k of ["daysRented", "utilizationPct", "rentCollected", "avgDailyRate", "rentDue", "paidOnTime", "onTimePct"] as const) {
      expect(after.rows.map((r) => r[k])).toEqual(before.rows.map((r) => r[k]));
      expect(after.fleet[k]).toBe(before.fleet[k]);
    }
  });
});

describe("Performance table", () => {
  const panel = readFileSync(new URL("../src/components/admin/accounting/FleetPerformancePanel.tsx", import.meta.url), "utf8");
  test("columns in order, each sortable with (?) help", () => {
    expect(PERFORMANCE_COLS.map((c) => c.label)).toEqual(["Utilization", "Days Rented", "Weeks Rented", "Days Idle", "Weekly Rate", "Daily Rate", "On Time"]);
    for (const c of PERFORMANCE_COLS) {
      expect(c.help.length).toBeGreaterThan(20);
      expect(PERFORMANCE_SORTS).toContain(c.id);
      expect(panel).toContain(`${c.id}: { kind: "number"`);
    }
    expect(panel).toContain("<HelpHeader key={c.id} label={c.label} help={c.help} {...sorted.header(c.id)} />");
    expect(panel).toContain("<HelpTip label={label} help={help} />");
    expect(panel).toContain('weeksRented: { kind: "number", firstDir: "desc", get: (r) => r.daysRented }');
  });
  test("help says how Weekly Rate is chosen and that Days Idle uses elapsed days", () => {
    const help = (id: string) => PERFORMANCE_COLS.find((c) => c.id === id)!.help;
    // Dec 9 2026: the Weekly Rate (?) is shared with By Vehicle on Earnings, now one short sentence.
    expect(help("weeklyRate")).toBe("Agreed weekly price for this car.");
    expect(help("daysIdle")).toBe("Days in the period minus days rented.");
    expect(help("weeksRented")).toBe("Days rented divided by 7.");
  });
  test("Weekly Rate is staff only: the owner portal gets no rates and no column", () => {
    expect(PERFORMANCE_COLS.find((c) => c.id === "weeklyRate")!.staffOnly).toBe(true);
    expect(panel).toContain("PERFORMANCE_COLS.filter((c) => !(owner && c.staffOnly))");
    expect(panel).toContain('{owner ? null : <td className="px-3 py-2 text-center tabular-nums whitespace-nowrap min-w-[8.5rem]" data-testid="performance-weekly-rate"');
    const portal = readFileSync(new URL("../src/lib/partner-portal.functions.ts", import.meta.url), "utf8");
    const block = portal.slice(portal.indexOf("export const getMyPartnerPerformance"));
    expect(block).not.toContain("weekly_rate");
    const staff = readFileSync(new URL("../src/lib/fleet-performance.functions.ts", import.meta.url), "utf8");
    expect(staff).toContain("id,vehicle_id,status,start_date,end_date,weekly_rate");
    expect(staff).toContain("listedWeeklyRates");
    expect(staff).toContain("requireManager");
    expect(staff).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
  test("cards: Weeks Rented and Days Idle join the row", () => {
    expect(panel).toContain('{ label: "Weeks Rented", value: formatWeeksRented(d.fleet.daysRented), icon: Timer }');
    expect(panel).toContain('{ label: "Days Idle", value: String(d.fleet.daysIdle), icon: Clock }');
    expect(panel).toContain('tone="neutral"');
    expect(panel).toContain('titleColor="#374151"');
    expect(panel).toContain('iconColor="#6B7280"');
    expect(panel).toContain("grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6");
    expect(panel).toContain("CollectionProgressBar");
    expect(panel).toContain("VehicleRenterCell");
  });
});
