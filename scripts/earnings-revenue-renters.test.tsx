/**
 * Earnings > Overview, Revenue card: the "N Renters" pill (Dec 31 2026).
 * Distinct renters with counted revenue in the selected period, from the Revenue rows behind the card.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { revenueRenterCount, rentersLabel } from "../src/lib/revenue-renters";
import { EarningsHubView, kpisFromStatement } from "../src/components/admin/accounting/EarningsHubHeader";
import { KPI_CARD_TONES } from "../src/components/admin/KpiCard";
import { buildEarningsHub } from "../src/lib/earnings-hub";
import { earningsMetrics, ZERO_PARTS } from "../src/lib/earnings-metrics";
import { lookaheadView } from "../src/lib/earnings-lookahead";

const line = (driverId: string | null, amountCents: number, status = "counted", vehicleId: string | null = "car-1") => ({ status, driverId, amountCents, vehicleId });

describe("revenueRenterCount", () => {
  test("a renter who paid on two cars (a swap) counts once", () => {
    expect(revenueRenterCount([line("kameron", 40000, "counted", "SIVZ89"), line("kameron", 40000, "counted", "EP79AY"), line("lisette", 35000, "counted", "ED40NC"), line("lisette", 35000, "counted", "EP45AY")])).toBe(2);
  });
  test("past renters who paid in the period count", () => {
    // Adam and Schrita returned their cars; their payments in the period still count.
    expect(revenueRenterCount([line("adam-past", 35000), line("schrita-past", 35250), line("current", 35000)])).toBe(3);
  });
  test("rows with no renter do not count", () => {
    expect(revenueRenterCount([line(null, 5000), line("", 5000), line("none", 5000), line("damon", 35000)])).toBe(1);
  });
  test("rows that are not counted revenue add no renter", () => {
    expect(revenueRenterCount([line("held", 30000, "deposit"), line("nocar", 30000, "unattributed"), line("unmatched", 30000, "unmatched"), line("zero", 0)])).toBe(0);
  });
  test("unknown rows give null", () => {
    expect(revenueRenterCount(undefined)).toBeNull();
    expect(revenueRenterCount(null)).toBeNull();
    expect(revenueRenterCount([])).toBe(0);
  });
  test("label: 1 Renter, otherwise N Renters", () => {
    expect(rentersLabel(1)).toBe("1 Renter");
    expect(rentersLabel(10)).toBe("10 Renters");
  });
  test("kpisFromStatement passes the renter count through", () => {
    const period = earningsMetrics({ ...ZERO_PARTS });
    expect(kpisFromStatement(period, { refundsCents: 0, revenueRenters: 10 }).revenueRenters).toBe(10);
    expect(kpisFromStatement(period, { refundsCents: 0 }).revenueRenters).toBeNull();
  });
  test("a look-ahead month has no Revenue rows, so no renters", () => {
    const view = { revenueLines: [line("damon", 35000)], current: {}, allTime: {}, cars: [], renters: [] } as never;
    expect(revenueRenterCount((lookaheadView(view) as { revenueLines?: never[] }).revenueLines)).toBe(0);
  });
});

describe("the pill on the Revenue card", () => {
  const hub = buildEarningsHub({ year: 2026, lines: [] });
  const html = (kpis: Record<string, unknown>, loading = false) => renderToStaticMarkup(createElement(EarningsHubView, {
    hub, loading: false, problem: null, incomplete: false, year: 2026, month: 12, day: "2026-12-31", onBar: () => {}, outlook: null, outlookFailed: false,
    period: { upcomingCents: 40000, overdueCents: 3500, known: true }, kpis: kpis as never, kpisLoading: loading, reserve: null, onHistory: () => {},
  }));
  const kpis = { revenueCents: 1127455, expensesCents: 365809, profitCents: 761646, refundsCents: 0, projectedNetCents: 805146, actualCars: 10, upcomingCars: 2, projectedCars: 10, revenueRenters: 10 };
  const order = ["revenue", "expenses", "profit", "projected", "projected-net"];
  const card = (out: string, id: string) => {
    const start = out.indexOf('data-testid="earnings-kpi-' + id + '"');
    const next = order[order.indexOf(id) + 1];
    const end = next ? out.indexOf('data-testid="earnings-kpi-' + next + '"') : out.length;
    return out.slice(start, end);
  };

  test("Revenue shows N Renters in the title row and under the number when narrow, like the Cars pill", () => {
    const c = card(html(kpis), "revenue");
    expect(c).toContain('data-testid="earnings-kpi-renters-title"');
    expect(c).toContain('data-testid="earnings-kpi-renters-line"');
    expect(c).toContain(">10 Renters<");
    expect(c).toContain("hidden shrink-0 @[1120px]:block");
    expect(c).toContain("hidden");
    expect(c).not.toContain("earnings-kpi-cars");
    expect(card(html(kpis), "expenses")).not.toContain("earnings-kpi-renters");
  });
  test("the pill uses the Revenue card's own green tint, text and border", () => {
    const c = card(html(kpis), "revenue");
    const pill = c.slice(c.indexOf('data-testid="earnings-kpi-renters-title"'));
    expect(pill).toContain(`background:${KPI_CARD_TONES.green.iconBg}`);
    expect(pill).toContain(`color:${KPI_CARD_TONES.green.title}`);
    expect(pill).toContain(`border-color:${KPI_CARD_TONES.green.border}`);
  });
  test("one renter reads 1 Renter", () => {
    expect(card(html({ ...kpis, revenueRenters: 1 }), "revenue")).toContain(">1 Renter<");
  });
  test("hidden at 0, when unknown, and while loading", () => {
    expect(html({ ...kpis, revenueRenters: 0 })).not.toContain("earnings-kpi-renters");
    expect(html({ ...kpis, revenueRenters: null })).not.toContain("earnings-kpi-renters");
    expect(html(kpis, true)).not.toContain("earnings-kpi-renters");
  });
  test("the Cars pills are unchanged", () => {
    const out = html(kpis);
    expect(card(out, "profit")).toContain(">10 Cars<");
    expect(card(out, "projected")).toContain(">2 Cars<");
  });
});
