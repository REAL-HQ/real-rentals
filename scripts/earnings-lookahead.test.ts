import { describe, expect, test } from "bun:test";
import { earningsLookaheadEnd, earningsPageYearOptions } from "../src/lib/earnings-hub";
import { earningsPageReadWindow, earningsPageScope, earningsWeekYearChoices, earningsYearChoices, isAheadScope } from "../src/lib/earnings-page-scope";
import { buildEarningsOutlook, buildEarningsOutlookAhead } from "../src/lib/earnings-outlook";
import { buildEarningsStatement, metricsScope } from "../src/lib/earnings-metrics";
import { aheadCarRow, aheadKpiFigures, lookaheadView } from "../src/lib/earnings-lookahead";
import type { OwnerPnlView } from "../src/lib/owner-pnl-range";

// Invented sample data only.
const TODAY = "2026-12-30";
const rental = (id: string, vehicle: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: "d-" + id, application_id: null, vehicle_id: vehicle,
  start_date: "2026-10-01", end_date: null, weekly_rate: 400, next_payment_due: "2027-01-06", ...extra,
});

describe("look-ahead period", () => {
  test("ends Dec 31 of the year holding today + 12 months", () => {
    expect(earningsLookaheadEnd("2026-12-30")).toBe("2027-12-31");
    expect(earningsLookaheadEnd("2027-01-05")).toBe("2028-12-31");
    expect(earningsLookaheadEnd("bad")).toBeNull();
  });
  test("Year list adds the look-ahead years, newest first", () => {
    expect(earningsPageYearOptions(TODAY)).toEqual([2027, 2026, 2025]);
    expect(earningsYearChoices([2025, 2026], null, TODAY)).toEqual([2027, 2026, 2025]);
    expect(earningsWeekYearChoices([2027, 2026, 2025], TODAY)).toEqual([2026, 2025]);
  });
  test("em/ey for a look-ahead month round-trips; a year past the look-ahead falls back", () => {
    expect(earningsPageScope({ em: "1", ey: "2027" }, TODAY)).toEqual({ year: 2027, month: 1, vehicleId: "" });
    expect(earningsPageScope({ em: "all", ey: "2027" }, TODAY)).toEqual({ year: 2027, month: null, vehicleId: "" });
    expect(earningsPageScope({ em: "1", ey: "2029" }, TODAY).year).toBe(2026);
  });
  test("a period that has not started is ahead and reads the current month", () => {
    expect(isAheadScope({ year: 2027, month: 1 }, TODAY)).toBe(true);
    expect(isAheadScope({ year: 2027, month: null }, TODAY)).toBe(true);
    expect(isAheadScope({ year: 2026, month: 12 }, TODAY)).toBe(false);
    expect(isAheadScope({ year: null, month: null }, TODAY)).toBe(false);
    expect(earningsPageReadWindow({ year: 2027, month: 1 }, TODAY)).toEqual({ preset: "custom", from: "2026-12-01", through: TODAY });
    expect(earningsPageReadWindow({ year: 2026, month: 11 }, TODAY)).toEqual({ preset: "custom", from: "2026-11-01", through: "2026-11-30" });
  });
});

describe("outlook look-ahead", () => {
  const input = { today: TODAY, rentalRows: [rental("r1", "car-a"), rental("r2", "car-b", { weekly_rate: 350, end_date: "2027-02-10" })], payments: [] };
  test("everything through the default end is unchanged", () => {
    const base = buildEarningsOutlook(input);
    const ahead = buildEarningsOutlookAhead(input, "2027-12-31");
    expect(ahead.entries.slice(0, base.entries.length)).toEqual(base.entries);
    expect(ahead.upcomingCents).toBe(base.upcomingCents);
    expect(ahead.overdueCents).toBe(base.overdueCents);
    expect(ahead.upcomingThrough).toBe(base.upcomingThrough);
    expect(ahead.aheadThrough).toBe("2027-12-31");
  });
  test("later weeks are projected at the weekly rate and stop at a known end date", () => {
    const ahead = buildEarningsOutlookAhead(input, "2027-12-31");
    const later = ahead.entries.filter((e) => (e.day ?? "") > ahead.upcomingThrough);
    expect(later.every((e) => e.overdueCents === 0)).toBe(true);
    const r2 = later.filter((e) => e.vehicleId === "car-b");
    expect(r2.every((e) => e.upcomingCents === 35000 && (e.day ?? "") <= "2027-02-10")).toBe(true);
    const r1Months = new Set(later.filter((e) => e.vehicleId === "car-a").map((e) => e.month));
    expect(r1Months.size).toBe(12);
  });
  test("no look-ahead end leaves the outlook as it was", () => {
    expect(buildEarningsOutlookAhead(input, null)).toEqual(buildEarningsOutlook(input));
  });
});

describe("look-ahead figures", () => {
  const fixedMonthly = { gpsCents: 1395, commercialCents: 4158, renterCents: 20000 };
  const view = {
    preset: "custom", from: "2026-12-01", through: TODAY,
    current: { revenueCents: 500000, refundsCents: 0, expenseCents: 30000, feesCents: 1200, netCents: 400000, revenueComplete: true, refundsComplete: true, expenses: [], sources: [], vehicles: [], unmatched: [] },
    fixed: { since: "2026-01-01", current: { commercialCents: 4158, renterCents: 20000, gpsCents: 1395, spareCents: 0, reserveCents: 0, totalCents: 25553 }, previous: null, allTime: { commercialCents: 0, renterCents: 0, gpsCents: 0, spareCents: 0, reserveCents: 0, totalCents: 0 }, excludedCents: 0, excludedCount: 0, months: [], spareMonthly: 0 },
    cars: [{ id: "car-a", label: "Sample", revenueCents: 500000, expenseCents: 30000, feesCents: 1200, netCents: 443247, allTimeRevenueCents: 0, allTimeNetCents: 0, refundsCents: 0, fixedCents: 25553, fixedParts: { gpsCents: 1395, commercialCents: 4158, renterCents: 20000, reserveCents: 0 }, fixedMonthly, daysRented: 30, daysIdle: 0, utilizationPct: 100, paybackPct: null, inFleet: true, vehicleStatus: "rented", createdAt: "2026-01-01",
      bookings: [{ rentalId: "r1", renter: { name: "Sample Renter", applicationId: null, tenure: null, previousCount: 0 }, revenueCents: 500000, daysRented: 30, bookedDays: 30, weeklyRate: 400, weeklyRateSource: "rental", weeklyRateCount: 1, waiverWeekly: 35, firstRentedDayInRange: "2026-12-01", periodSwap: null, current: true }] }],
    trend: [], trendCapped: false, receivables: {}, unattributed: [], renters: [], options: { cars: [], renters: [], sources: [], categories: [] }, companyFeesCents: 1200, priorCompanyFeesCents: null, notes: [], allTime: {}, compareFrom: null, compareThrough: null, feesInNet: true, previous: null, change: null,
  } as unknown as OwnerPnlView;
  const outlook = buildEarningsOutlookAhead({ today: TODAY, rentalRows: [rental("r1", "car-a")], payments: [] }, "2027-12-31");
  test("Jan 2027: no revenue or actual net, upcoming from the schedule, a month of fixed costs ahead", () => {
    const av = lookaheadView(view);
    expect(av.cars[0]!.weeklyRate).toBe(400);
    expect(av.cars[0]!.periodRenter?.name).toBe("Sample Renter");
    const st = buildEarningsStatement({ view: av, tollsCents: 0, outlook, scope: metricsScope({ year: 2027, month: 1, today: TODAY }) });
    const p = st.period!;
    expect(p.revenueCents).toBe(0);
    expect(p.actualNetCents).toBe(0);
    expect(p.upcomingCents).toBeGreaterThan(0);
    expect(p.remainingFixedCents).toBe(25553);
    expect(p.projectedNetCents).toBe(p.upcomingCents - 25553);
    expect(aheadKpiFigures(p)).toEqual({ revenueCents: 0, expensesCents: 25553, profitCents: 0, projectedNetCents: p.projectedNetCents });
    const row = aheadCarRow({ ...st.cars[0]!.car, parts: st.cars[0]!.parts, metrics: st.cars[0]!.metrics });
    expect(row.revenueCents).toBe(p.upcomingCents);
    expect(row.fixedCents).toBe(25553);
    expect(row.fixedParts).toEqual({ gpsCents: 1395, commercialCents: 4158, renterCents: 20000, reserveCents: 0 });
  });
  test("2027: twelve months of fixed costs; the months add up to the year", () => {
    const av = lookaheadView(view);
    const year = buildEarningsStatement({ view: av, tollsCents: 0, outlook, scope: metricsScope({ year: 2027, month: null, today: TODAY }) }).period!;
    expect(year.remainingFixedCents).toBe(25553 * 12);
    let months = 0;
    for (let m = 1; m <= 12; m++) months += buildEarningsStatement({ view: av, tollsCents: 0, outlook, scope: metricsScope({ year: 2027, month: m, today: TODAY }) }).period!.projectedNetCents;
    expect(months).toBe(year.projectedNetCents);
  });
  test("Dec 2026 is untouched by the look-ahead entries", () => {
    const plain = buildEarningsOutlook({ today: TODAY, rentalRows: [rental("r1", "car-a")], payments: [] });
    const scope = metricsScope({ year: 2026, month: 12, today: TODAY });
    expect(buildEarningsStatement({ view, tollsCents: 0, outlook, scope })).toEqual(buildEarningsStatement({ view, tollsCents: 0, outlook: plain, scope }));
  });
});
