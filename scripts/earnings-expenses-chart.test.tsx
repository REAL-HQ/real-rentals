// Earnings > Overview: Expenses beside revenue on the chart, the statement-style overlay (Projected Revenue,
// Expenses, Projected Net, Actual Net), filled cards in the chart's own hues (Dolmar, Dec 8 2026).
// Run: bun test scripts/earnings-expenses-chart.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildOwnerPnlView, resolvePnlRange } from "../src/lib/owner-pnl-range";
import { monthWindow, type OwnerPnlDirectory as PnlDir } from "../src/lib/owner-pnl";
import type { OwnerFeeTxn } from "../src/lib/owner-pnl-fees";
import { ownerKpis, withLedgerTolls } from "../src/lib/accounting-kpis";
import { buildFixedCosts, type FixedCostItem, type FixedCostVehicle } from "../src/lib/fixed-costs";
import { assembleLedger } from "../src/lib/accounting-expense-ledger";
import {
  EARNINGS_BUCKETS,
  ACTUAL_NET_SERIES,
  EXPENSES_SERIES,
  COLLECTED_BAR_SEGMENTS,
  MONTH_BAR_SEGMENTS,
  PROJECTED_NET_HELP,
  PROJECTED_REVENUE_HELP,
  actualNetCents,
  chartBarBottomCents,
  chartBarTopCents,
  chartCollectedCents,
  chartScale,
  earningsChartRows,
  formatAxis,
  formatNegative,
  monthlyExpenseCents,
  projectedNetCents,
  projectedRevenueCents,
} from "../src/lib/earnings-hub";
import { STATUS_CARD, STATUS_COLORS, STATUS_ON_FILL } from "../src/lib/status-colors";
import { EARNINGS_MONTH_SERIES } from "../src/components/chart-hover";
import { EarningsChart, MonthTip, seriesSwatchStyle } from "../src/components/admin/accounting/EarningsChart";
import { ZERO_PARTS, earningsMetrics } from "../src/lib/earnings-metrics";
import { EarningsHubView, type EarningsKpis } from "../src/components/admin/accounting/EarningsHubHeader";

const TODAY = "2026-12-08";
const NOW = new Date("2026-12-08T15:00:00Z");
const V = (id: string): FixedCostVehicle => ({ id, year: 2015, make: "Toyota", model: "Camry", license_plate: `P${id}`, vin: `VIN0000000000${id}`, status: "available", archived_at: null });
const item: FixedCostItem = { id: "i1", kind: "gps", scope: "default", vehicle_id: null, rental_id: null, label: null, provider: null, amount: 20, frequency: "monthly", next_due_on: null, active: true, notes: null };
const report = buildFixedCosts({ today: TODAY, vehicles: [V("v1"), V("v2")], rentals: [], items: [item] });
const basis = { since: "2026-11-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
const pay = (id: string, vehicleId: string, amount: string, paidDate: string) => ({ id, vehicleId, driverId: "d1", rentalId: null, type: "rent", status: "paid", paymentMethod: "zelle", amount, paidDate, paymentIntentId: null, invoiceId: null, subscriptionId: null });
const exp = (id: string, vehicleId: string, category: string, amount: string, incurredOn: string) => ({ id, vehicleId, category, amount, incurredOn, maintenanceRecordId: null });
const directory: PnlDir = {
  payments: [pay("p1", "v1", "3000.00", "2026-11-05"), pay("p2", "v2", "3000.00", "2026-12-02")] as PnlDir["payments"],
  rentals: [], maintenance: [], refunds: [], people: [], purchases: [],
  expenses: [
    exp("e1", "v1", "repair", "120.50", "2026-10-14"),
    exp("e2", "v1", "insurance", "88.25", "2026-11-03"),
    exp("e3", "v2", "tires", "310.00", "2026-11-30"),
    exp("e4", "v2", "registration", "45.10", "2026-12-01"),
    exp("e5", "v1", "fuel", "19.99", "2026-12-08"),
    // After today: outside the period, so neither the card nor a month counts it.
    exp("e6", "v1", "repair", "999.00", "2026-12-20"),
  ],
  vehicles: [{ id: "v1", year: 2019, make: "Toyota", model: "Camry", licensePlate: "AAA111" }, { id: "v2", year: 2020, make: "Honda", model: "Civic", licensePlate: "BBB222" }],
};
const fee = (cents: number, created: number): OwnerFeeTxn => ({ id: `fee-${created}`, type: "charge", amount: 10_000, fee: cents, net: 10_000 - cents, currency: "usd", created });
const feeTxns = [fee(175, monthWindow("2026-11")!.gte + 3600), fee(233, monthWindow("2026-12")!.gte + 7200), fee(61, monthWindow("2026-10")!.gte + 50)];
const TOLLS = { "2026-11": 650, "2026-12": 425 };
const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

function view(preset: "ytd" | "custom", extra: { from?: string; through?: string; vehicleId?: string } = {}) {
  const range = resolvePnlRange({ preset, now: NOW, ...(extra.from ? { from: extra.from, through: extra.through } : {}) } as never)!;
  return buildOwnerPnlView({ directory, charges: [], feeTxns, range: { preset, ...range }, filter: extra.vehicleId ? { vehicleId: extra.vehicleId } : {}, today: TODAY, revenueKnown: true, allTimeRevenueKnown: true, fixed: basis })!;
}

describe("monthly Expenses come from the Expenses card's own source", () => {
  const year = view("ytd");
  const months = monthlyExpenseCents({ year: 2026, expenseMonths: year.expenseMonths, tollsByMonth: TOLLS });

  test("the months of the year add up to the Expenses card for the year", () => {
    const card = withLedgerTolls(ownerKpis(year), TOLLS["2026-11"] + TOLLS["2026-12"]);
    expect(card.expensesCents).not.toBeNull();
    expect(months).toHaveLength(12);
    expect(sum(months)).toBe(card.expensesCents!);
    // Every part is in there: operating, Fixed Costs, Stripe fees and tolls.
    expect(card.fixedCents).toBeGreaterThan(0);
    expect(card.feesCents).toBe(175 + 233 + 61);
    expect(months[9]).toBe(12_050 + 61);
  });

  test("each month equals the Expenses card when that month is the period", () => {
    const nov = withLedgerTolls(ownerKpis(view("custom", { from: "2026-11-01", through: "2026-11-30" })), TOLLS["2026-11"]);
    expect(months[10]).toBe(nov.expensesCents!);
    // December is still running: the card runs from the 1st through today, and so does the bar.
    const dec = withLedgerTolls(ownerKpis(view("custom", { from: "2026-12-01", through: TODAY })), TOLLS["2026-12"]);
    expect(months[11]).toBe(dec.expensesCents!);
    expect(months[11]).toBeLessThan(99_900);
  });

  test("one car: the months still add up to that car's card", () => {
    const car = view("ytd", { vehicleId: "v1" });
    const carMonths = monthlyExpenseCents({ year: 2026, expenseMonths: car.expenseMonths, tollsByMonth: { "2026-11": 650 } });
    expect(sum(carMonths)).toBe(withLedgerTolls(ownerKpis(car), 650).expensesCents!);
  });

  test("a missing toll read counts as $0, the same as the card; an unknown month stays unknown", () => {
    expect(sum(monthlyExpenseCents({ year: 2026, expenseMonths: year.expenseMonths, tollsByMonth: null }))).toBe(withLedgerTolls(ownerKpis(year), null).expensesCents!);
    expect(monthlyExpenseCents({ year: 2026, expenseMonths: [{ month: "2026-03", expensesCents: null }] })[2]).toBeNull();
    expect(monthlyExpenseCents({ year: 2026, expenseMonths: null })).toEqual(new Array(12).fill(0));
  });

  test("the ledger's toll months add up to its toll total", () => {
    const toll = (id: string, amount: number, due: string) => ({ id, vehicle_id: "v1", charge_type: "toll", amount, agency: "SunPass", agency_due_date: due, created_at: `${due}T12:00:00Z`, status: "billed", reference_number: id, notes: null });
    const ledger = assembleLedger({ expenses: [], tolls: [toll("t1", 6.5, "2026-11-12"), toll("t2", 4.25, "2026-12-03"), toll("t3", 1.75, "2026-12-04")] as never, feeTxns: [], feeWindow: null });
    expect(ledger.tollsCents).toBe(1_250);
    expect(ledger.tollsByMonth).toEqual({ "2026-11": 650, "2026-12": 600 });
    expect(Object.values(ledger.tollsByMonth!).reduce((a, b) => a + b, 0)).toBe(ledger.tollsCents!);
  });
});

describe("the chart and its overlay", () => {
  test("Expenses is the palette red and Incidentals is unchanged", () => {
    expect(EXPENSES_SERIES).toMatchObject({ id: "expenses", label: "Expenses", color: STATUS_COLORS.red });
    expect(EARNINGS_BUCKETS.find((b) => b.id === "reimbursements")).toMatchObject({ label: "Incidentals", color: STATUS_COLORS.blue });
    expect(EARNINGS_MONTH_SERIES).toContain("expenses");
  });

  test("Projected Revenue is Collected + Upcoming + Overdue", () => {
    expect(projectedRevenueCents({ collectedCents: 500_000, upcomingCents: 120_000, overdueCents: 35_000 })).toBe(655_000);
    expect(projectedRevenueCents({ collectedCents: 0, upcomingCents: 0, overdueCents: 0 })).toBe(0);
    expect(PROJECTED_REVENUE_HELP).toBe("Collected + Upcoming + Overdue for the month");
  });

  test("Projected Net = Collected + Upcoming + Overdue - Expenses, and Actual Net = Collected - Expenses, per month", () => {
    const months = [
      { collectedCents: 500_000, upcomingCents: 120_000, overdueCents: 35_000, expensesCents: 210_000 },
      { collectedCents: 249_423, upcomingCents: 815_000, overdueCents: 10_000, expensesCents: 81_372 },
      { collectedCents: 0, upcomingCents: 0, overdueCents: 0, expensesCents: 4_000 },
      { collectedCents: 0, upcomingCents: 0, overdueCents: 0, expensesCents: 0 },
    ];
    for (const m of months) {
      expect(projectedNetCents(m)).toBe(m.collectedCents + m.upcomingCents + m.overdueCents - m.expensesCents);
      expect(projectedNetCents(m)).toBe(projectedRevenueCents(m) - m.expensesCents);
      expect(actualNetCents(m)).toBe(m.collectedCents - m.expensesCents);
    }
    expect(projectedNetCents(months[0]!)).toBe(445_000);
    expect(actualNetCents(months[0]!)).toBe(290_000);
    expect(projectedNetCents(months[2]!)).toBe(-4_000);
    expect(PROJECTED_NET_HELP).toBe("Projected Revenue \u2212 Expenses for the month");
    expect(formatNegative(81_400)).toBe("\u2212$814");
    expect(formatNegative(0)).toBe("$0");
  });

  const text = (html: string, id: string) => {
    const from = html.indexOf(`data-testid="${id}"`);
    const open = html.lastIndexOf("<div", from);
    // The element and everything in it, as plain text.
    let depth = 0;
    let at = open;
    for (const m of html.slice(open).matchAll(/<\/?div\b/g)) {
      depth += m[0] === "<div" ? 1 : -1;
      at = open + m.index! + m[0].length + (m[0] === "</div" ? 1 : 0);
      if (depth === 0) break;
    }
    return html.slice(open, at).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  };

  test("the overlay reads as one sum (Dec 9 2026): Collected and its lines, Expenses as a red negative, then the big Actual Net", () => {
    const row = { label: "Nov", month: "2026-11", total: 500_000, rent: 450_000, reservation: 30_000, reimbursements: 20_000, other: 0, upcoming: 120_000, overdue: 35_000, expenses: 210_000 };
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    expect(html).toContain("NOV 2026");
    expect(text(html, "earnings-hub-tip-collected")).toBe("Collected $5,000");
    // Expenses: one red line, shown as a negative, right after the Collected block.
    expect(text(html, "earnings-hub-tip-expenses")).toBe("Expenses \u2212$2,100");
    expect(html.slice(html.indexOf('data-testid="earnings-hub-tip-expenses"'))).toContain(`style="color:${STATUS_COLORS.red}">\u2212$2,100<`);
    // Actual Net: Collected minus Expenses, the biggest number in the overlay.
    expect(text(html, "earnings-hub-tip-actual-net")).toBe("Actual Net $2,900");
    expect(html).toMatch(/class="mt-2 border-t border-white\/25 pt-2" data-testid="earnings-hub-tip-actual-net"/);
    const sizes = [...html.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)].map((m) => Number(m[1]));
    expect(Math.max(...sizes)).toBe(22);
    expect(sizes.filter((size) => size === 22)).toHaveLength(1);
    expect(html.slice(html.indexOf('data-testid="earnings-hub-tip-actual-net"'))).toContain("text-[22px] font-bold");
    // Upcoming and Overdue: one small muted section after Actual Net.
    expect(text(html, "earnings-hub-tip-upcoming")).toBe("Upcoming $1,200");
    expect(text(html, "earnings-hub-tip-overdue")).toBe("Overdue $350");
    // Order, top to bottom.
    const order = ["earnings-hub-tip-collected", "Rent", "Incidentals", "earnings-hub-tip-expenses", "earnings-hub-tip-actual-net", "earnings-hub-tip-outlook"].map((mark) => html.indexOf(mark));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(html).toContain("Projected Net");
    expect(html).not.toContain("Not Included");
  });

  test("Upcoming and Overdue show only when not $0, each on its own", () => {
    const base = { label: "Nov", month: "2026-11", total: 666_023, rent: 622_523, reservation: 30_000, reimbursements: 13_500, other: 0, expenses: 348_519 };
    const past = renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...base, upcoming: 0, overdue: 0 } }]} currentMonth="2026-12" />);
    expect(past).not.toContain("earnings-hub-tip-outlook");
    expect(past).not.toContain("Upcoming");
    expect(past).not.toContain("Overdue");
    // Nov 2026 as shown live: $6,660 collected, \u2212$3,485, Actual Net $3,175.
    expect(text(past, "earnings-hub-tip-collected")).toBe("Collected $6,660");
    expect(text(past, "earnings-hub-tip-expenses")).toBe("Expenses \u2212$3,485");
    expect(text(past, "earnings-hub-tip-actual-net")).toBe("Actual Net $3,175");
    const onlyOverdue = renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...base, month: "2026-12", label: "Dec", upcoming: 0, overdue: 95_000 } }]} currentMonth="2026-12" />);
    expect(text(onlyOverdue, "earnings-hub-tip-outlook")).toBe("Overdue $950");
    expect(onlyOverdue).not.toContain("earnings-hub-tip-upcoming");
    const both = renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...base, month: "2026-12", label: "Dec", upcoming: 775_000, overdue: 95_000 } }]} currentMonth="2026-12" />);
    expect(text(both, "earnings-hub-tip-outlook")).toBe("Upcoming $7,750 Overdue $950");
    expect(both).toContain(`style="background:${STATUS_COLORS.yellow}"`);
    expect(both).toContain('data-swatch="upcoming"');
    expect(both).not.toContain(`style="background:${STATUS_COLORS.orange}"`);
    expect(both).not.toContain('data-swatch="overdue"');
  });

  test("the overlay swatches are only the three bar colors, and $0 collected lines stay hidden", () => {
    const mixed = { label: "Nov", month: "2026-11", total: 500_000, rent: 450_000, reservation: 30_000, reimbursements: 20_000, other: 0, upcoming: 120_000, overdue: 35_000, expenses: 210_000 };
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: mixed }]} currentMonth="2026-12" />);
    const swatches = [...html.matchAll(/data-swatch="([^"]+)"/g)].map((m) => m[1]);
    expect(swatches).toEqual(["expenses", "actualNetBar", "upcoming"]);
    expect(html).toContain(`style="background:${STATUS_COLORS.green}" data-swatch="actualNetBar"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.red}" data-swatch="expenses"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.yellow}" data-swatch="upcoming"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.blue}"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.gray}"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.orange}"`);
    expect(html).not.toContain("rounded-full");
    expect(text(html, "earnings-hub-tip-rent")).toBe("Rent $4,500");
    expect(text(html, "earnings-hub-tip-reservation")).toBe("Reservations $300");
    expect(text(html, "earnings-hub-tip-reimbursements")).toBe("Incidentals $200");
    expect(450_000 + 30_000 + 20_000).toBe(500_000);
    expect(html).not.toContain("Other");
    const rentOnly = { label: "Dec", month: "2026-12", total: 249_423, rent: 249_423, reservation: 0, reimbursements: 0, other: 0, upcoming: 815_000, overdue: 10_000, expenses: 81_372 };
    const only = renderToStaticMarkup(<MonthTip active payload={[{ payload: rentOnly }]} currentMonth="2026-12" />);
    expect(text(only, "earnings-hub-tip-collected")).toBe("Collected $2,494");
    expect(text(only, "earnings-hub-tip-rent")).toBe("Rent $2,494");
    expect(only).not.toContain("Reservations");
    expect(only).not.toContain("Incidentals");
    expect(only).not.toContain("$0");
    expect(text(only, "earnings-hub-tip-overdue")).toBe("Overdue $100");
    expect(only).not.toContain('data-swatch="overdue"');
  });

  test("Actual Net closes the sum: plain in a past month, tagged so far in the month still running", () => {
    const row = { label: "Dec", month: "2026-12", total: 249_423, rent: 249_423, reservation: 0, reimbursements: 0, other: 0, upcoming: 815_000, overdue: 10_000, expenses: 81_372 };
    const running = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    expect(text(running, "earnings-hub-tip-actual-net")).toBe("Actual Net (So Far) $1,681");
    expect(running).toContain('data-testid="earnings-hub-tip-so-far">Actual Net (So Far)<');
    const past = renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...row, label: "Nov", month: "2026-11" } }]} currentMonth="2026-12" />);
    expect(text(past, "earnings-hub-tip-actual-net")).toBe("Actual Net $1,681");
    expect(past).not.toContain("so far");
  });

  test("a negative Actual Net shows in red", () => {
    const row = { label: "Jan", month: "2026-01", total: 10_000, rent: 10_000, reservation: 0, reimbursements: 0, other: 0, upcoming: 0, overdue: 0, expenses: 34_000 };
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    const actual = html.slice(html.indexOf('data-testid="earnings-hub-tip-actual-net"'));
    expect(actual).toContain(`style="color:${STATUS_COLORS.red}">\u2212$240<`);
    expect(html).toContain("Projected Net");
  });

  test.each([
    { month: "2026-12", label: "Dec", collectedCents: 249_423, expensesCents: 197_686, actualNetCents: 51_737, caption: "Actual Net (So Far) $517" },
    { month: "2026-10", label: "Oct", collectedCents: 245_000, expensesCents: 56_440, actualNetCents: 188_560, caption: "Actual Net $1,886" },
  ])("$month All Vehicles retains its Actual Net value", (fixture) => {
    const metrics = earningsMetrics({ ...ZERO_PARTS, collectedCents: fixture.collectedCents, companyCents: fixture.expensesCents });
    expect(metrics.actualNetCents).toBe(fixture.actualNetCents);
    const rows = earningsChartRows({
      hub: { months: [{ month: fixture.month, label: fixture.label, totalCents: fixture.collectedCents, buckets: { rent: fixture.collectedCents, reservation: 0, reimbursements: 0, other: 0 } }] },
      outlook: { upcomingByMonth: [0], overdueByMonth: [0] },
      metricsByMonth: [metrics],
    });
    const row = rows[0];
    if (!row) throw new Error("Expected the fixture month");
    expect(row.tipActualNet).toBe(fixture.actualNetCents);
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} currentMonth="2026-12" />);
    expect(text(html, "earnings-hub-tip-actual-net")).toBe(fixture.caption);
    if (fixture.month === "2026-10") expect(html).not.toContain("So Far");
  });

  test("a month with only expenses still opens the overlay", () => {
    const row = { label: "Jan", month: "2026-01", total: 0, rent: 0, reservation: 0, reimbursements: 0, other: 0, upcoming: 0, overdue: 0, expenses: 4_000 };
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} year={2026} />)).toContain("$40");
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...row, expenses: 0 } }]} year={2026} />)).toBe("");
  });

  test("the axis starts at $0: Actual Net and Expenses stack upward, with a $0 baseline", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(chart).toContain("domain={[0, scale.maxCents]}");
    expect(chart).toContain("axisMin: 0,");
    expect(chart).toContain("chartScale(");
    expect(chart).toContain("ReferenceLine");
    expect(chart).toContain("MONTH_BAR_SEGMENTS");
    expect(chart).not.toContain("stackOffset");
    expect(chart).not.toContain("expensesNeg");
    expect(chart).toContain("topValue: chartBarTopCents(row),");
    expect(formatAxis(250_000)).toBe("$2.5k");
    expect(formatAxis(0)).toBe("$0");
  });

  test("Incidentals stays solid palette blue in the buckets; the overlay uses only bar-color swatches", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    const header = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(EARNINGS_BUCKETS.find((b) => b.id === "reimbursements")!.color).toBe(STATUS_COLORS.blue);
    // The bar: every segment is its own solid color, no pattern.
    for (const gone of ["<pattern", "INCIDENTALS_STRIPE", "stripeId", "repeating-linear-gradient"]) expect(chart).not.toContain(gone);
    expect(chart).toContain("fill={segment.color}");
    expect(chart).toContain("fillOpacity={CHART_BAR_OPACITY}");
    // Swatches: solid for every series.
    expect(seriesSwatchStyle("reimbursements", STATUS_COLORS.blue)).toEqual({ background: STATUS_COLORS.blue });
    expect(seriesSwatchStyle("rent", STATUS_COLORS.green)).toEqual({ background: STATUS_COLORS.green });
    expect(header).toContain("style={{ background: ACTUAL_NET_SERIES.color }}");
    expect(header).toContain("style={{ background: EXPENSES_SERIES.color }}");
    // Rendered overlay: Incidentals is plain text, Expenses keep the red bar swatch.
    const row = { label: "Nov", month: "2026-11", total: 500_000, rent: 450_000, reservation: 30_000, reimbursements: 20_000, other: 0, upcoming: 0, overdue: 0, expenses: 210_000 };
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} />);
    expect(html).toContain("Incidentals");
    expect(html).not.toContain(`data-swatch="reimbursements"`);
    expect(html).not.toContain(`data-swatch="rent"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.blue}"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.red}" data-swatch="expenses"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.green}" data-swatch="actualNetBar"`);
    // Rendered chart: Actual Net is green, Expenses red. Collected buckets stay in the tooltip.
    const svg = renderToStaticMarkup(
      <EarningsChart fixedSize={{ width: 600, height: 300 }} outlook={null} expensesByMonth={[210_000]} hub={{ months: [{ month: "2026-11", label: "Nov", totalCents: 500_000, buckets: { rent: 450_000, reservation: 30_000, reimbursements: 20_000, other: 0 } }] } as never} />,
    );
    expect(svg).not.toContain("<pattern");
    expect(svg).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(svg).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(svg).not.toContain('name="Rent"');
  });

  test("one upward bar per month: Actual Net, Expenses, Upcoming and Overdue share one stack; legend carries Expenses with help", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(chart.match(/<Bar /g)!.length).toBe(1);
    expect(chart).toContain("{MONTH_BAR_SEGMENTS.map((segment) => (");
    expect(chart).toContain("stackId={MONTH_STACK}");
    expect(chart).not.toContain("stackOffset");
    expect(chart).toContain('dataKey={segment.id}');
    expect(chart).not.toContain('stackId="spent"');
    expect(chart).not.toContain('stackId="earned"');
    expect(COLLECTED_BAR_SEGMENTS.map((segment) => segment.id)).toEqual(["rent", "reservation", "reimbursements", "other"]);
    expect(MONTH_BAR_SEGMENTS.map((segment) => segment.id)).toEqual(["actualNetBar", "expensesBar", "upcoming", "overdue"]);
    expect(MONTH_BAR_SEGMENTS.find((segment) => segment.id === "expensesBar")!.color).toBe(STATUS_COLORS.red);
    const palette = Object.values(STATUS_COLORS) as string[];
    for (const segment of MONTH_BAR_SEGMENTS) expect(palette).toContain(segment.color);
    expect(chart.match(/onClick=\{\(bar\) => selectBar\(bar, pick\)\}/g)!.length).toBe(1);
    // The tooltip is anchored beside the one bar, with no animation.
    expect(chart).toContain("maxBarSize: MAX_BAR_SIZE,");
    expect(chart).toContain("isAnimationActive={false}");
    expect(chart).toContain('wrapperStyle={{ transition: "none", animation: "none"');
    expect(EXPENSES_SERIES.help).not.toMatch(/below the \$0 line/);
    expect(EXPENSES_SERIES.help).not.toMatch(/its own bar|beside/);
    const header = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(header).toContain("<LegendItem label={EXPENSES_SERIES.label} help={EXPENSES_SERIES.help}");
    expect(header).toContain("monthlyExpenseCents");
  });

  test("drawn: one bar per month, Expenses stack above Actual Net, axis never goes below $0", () => {
    const cents = (dollars: number) => Math.round(dollars * 100);
    // Nov and Dec 2026 are the live figures of Dec 8 2026 (All Vehicles); Oct is a sample month. Each: collected, Expenses, Upcoming, Overdue.
    const real: Record<string, [number, number, number, number]> = {
      "2026-10": [cents(2450), cents(564.4), 0, 0],
      "2026-11": [cents(6660.23), cents(3485.19), 0, 0],
      "2026-12": [cents(2494.23), cents(1976.86), cents(8150), cents(700)],
    };
    const keys = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
    const months = keys.map((month, i) => {
      const collected = real[month]?.[0] ?? (i < 9 ? 1000 * (i + 1) : 0);
      return { month, label: month, totalCents: collected, buckets: { rent: collected - Math.floor(collected / 4), reservation: Math.floor(collected / 4), reimbursements: 0, other: 0 } };
    });
    const metricsByMonth = keys.map((month, i) => earningsMetrics({ ...ZERO_PARTS, collectedCents: months[i]!.totalCents, companyCents: real[month]?.[1] ?? 300 * (i + 1), upcomingCents: real[month]?.[2] ?? 0, overdueCents: real[month]?.[3] ?? 0 }));
    const outlook = { upcomingByMonth: keys.map((month) => real[month]?.[2] ?? 0), overdueByMonth: keys.map((month) => real[month]?.[3] ?? 0) };
    const rows = earningsChartRows({ hub: { months }, outlook, expensesByMonth: keys.map(() => 1), metricsByMonth });
    // The red segment is the shared metrics' Expenses for the month, never a second read.
    expect(rows.map((row) => row.expenses)).toEqual(metricsByMonth.map((m) => m.expensesCents));
    expect(rows.find((row) => row.key === "2026-12")!.expenses).toBe(197_686);
    expect(chartCollectedCents(rows.find((row) => row.key === "2026-12")!)).toBe(249_423);
    const decRow = rows.find((row) => row.key === "2026-12")!;
    expect(decRow.actualNetBar).toBe(Math.max(0, 249_423 - 197_686));
    expect(decRow.expensesBar).toBe(197_686);
    expect(decRow.actualNetBar + decRow.expensesBar).toBe(249_423);
    expect(chartBarTopCents(decRow)).toBe(249_423 + 815_000 + 70_000);
    expect(chartBarBottomCents(decRow)).toBe(0);
    const top = Math.max(...rows.map(chartBarTopCents));
    const scale = chartScale(top);
    expect(scale.ticks[0]).toBe(0);
    expect(scale.maxCents).toBeGreaterThanOrEqual(top);

    const html = renderToStaticMarkup(<EarningsChart hub={{ months } as never} outlook={outlook} expensesByMonth={keys.map(() => 1)} metricsByMonth={metricsByMonth} fixedSize={{ width: 1000, height: 300 }} />);
    expect(html).toContain('data-stack="up"');
    expect(html).toContain('data-axis-min="0"');
    expect(html).not.toContain("-$");
    const reds = [...html.matchAll(/<(?:path|rect)\b[^>]*fill="#FF3B30"[^>]*>/g)];
    expect(reds.length).toBeGreaterThan(0);
    expect(html).toContain(`fill="${STATUS_COLORS.green}"`);
    expect(html).toContain(`fill="${STATUS_COLORS.red}"`);
    expect(chartCollectedCents(decRow)).toBe(decRow.total);
  });
});

// WCAG relative luminance contrast.
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("filled summary cards", () => {
  const KPIS: EarningsKpis = { revenueCents: 1_160_446, expensesCents: 300_000, profitCents: 800_000, refundsCents: 0, reserveCents: 0 };
  const html = renderToStaticMarkup(
    <EarningsHubView
      hub={null} loading={false} problem={null} incomplete={false} year={2026} month={null} day={TODAY}
      onBar={() => {}} outlook={null} outlookFailed={false}
      kpis={KPIS} kpisLoading={false} reserve={{ since: "2026-11-01", row: null }} onHistory={() => {}}
    />,
  );
  const card = (id: string) => {
    const rest = html.slice(html.indexOf(`data-testid="${id}"`) - 400);
    const open = rest.slice(rest.lastIndexOf("<div", 400));
    return open.slice(0, open.indexOf("</button>") + 200);
  };

  test("the fills are exactly the chart's hues and pass WCAG AA with their text", () => {
    expect(STATUS_CARD.red).toEqual({ bg: STATUS_COLORS.red, fg: STATUS_ON_FILL });
    expect(STATUS_CARD.green).toEqual({ bg: STATUS_COLORS.green, fg: STATUS_ON_FILL });
    expect(STATUS_CARD.yellow).toEqual({ bg: STATUS_COLORS.yellow, fg: STATUS_ON_FILL });
    expect([STATUS_CARD.red.bg, STATUS_CARD.green.bg, STATUS_CARD.yellow.bg]).toEqual(["#FF3B30", "#4CD964", "#FFCC33"]);
    // The same constants the bars, the legend dots and the overlay dots use.
    expect(STATUS_CARD.red.bg).toBe(EXPENSES_SERIES.color);
    expect(STATUS_CARD.green.bg).toBe(EARNINGS_BUCKETS.find((b) => b.id === "rent")!.color);
    for (const fill of Object.values(STATUS_CARD)) expect(contrast(fill.bg, fill.fg)).toBeGreaterThanOrEqual(4.5);
    // White on the red base is under 4.5:1, which is why red carries dark text too.
    expect(contrast(STATUS_CARD.red.bg, "#FFFFFF")).toBeLessThan(4.5);
  });

  test("no hard-coded palette hex in the Earnings Overview components", () => {
    const palette = /#(4CD964|FFCC33|FFE566|FF9500|FF3B30|1F7F36|946800|C93400|D70015)\b/i;
    for (const file of ["EarningsChart.tsx", "EarningsHubHeader.tsx", "EarningsScopeFilters.tsx", "AccountingPanel.tsx", "AccountingToolbar.tsx", "ByVehicleControls.tsx"]) {
      expect(readFileSync(new URL(`../src/components/admin/accounting/${file}`, import.meta.url), "utf8"), file).not.toMatch(palette);
    }
    expect(readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8")).not.toMatch(palette);
  });

  test("Actual Net (So Far) is the one filled card, with the label, (?) and number in the readable color", () => {
    for (const [id, fill] of [["earnings-kpi-profit", STATUS_CARD.green]] as const) {
      const markup = card(id);
      expect(markup).toContain(`background:${fill.bg}`);
      expect(markup).toContain('data-filled="true"');
      // The (?) button takes the card's text color for its glyph and ring, and is still a button.
      expect(markup).toMatch(new RegExp(`<button[^>]*style="color:${fill.fg};border-color:${fill.fg}"`));
      expect(markup).toContain(`tabular-nums" style="color:${fill.fg};font-size:clamp(18px, 2cqi, 24px)"`);
    }
  });

  test("Revenue, Expenses, Upcoming Revenue and Projected Net are white, not filled", () => {
    for (const id of ["earnings-kpi-revenue", "earnings-kpi-expenses", "earnings-kpi-projected", "earnings-kpi-projected-net"]) {
      // The card's own opening tag: the last "<div" before its data-testid, through that tag's ">".
      const idx = html.indexOf(`data-testid="${id}"`);
      expect(idx).toBeGreaterThan(-1);
      const open = html.slice(html.lastIndexOf("<div", idx), html.indexOf(">", idx) + 1);
      expect(open).toContain(`data-testid="${id}"`);
      // Each white card opens with its 4px colored top bar.
      expect(html.slice(html.indexOf(">", idx) + 1).startsWith('<span aria-hidden="true" data-kpi-bar="true"')).toBe(true);
      expect(open).not.toContain('data-filled="true"');
      expect(open).toContain("bg-white");
    }
    expect(html.match(/data-filled="true"/g)).toHaveLength(1);
    // Four top bars in all (Dec 9 2026, no Overdue card): the filled Actual Net card has none.
    expect(html.match(/data-kpi-bar="true"/g)).toHaveLength(4);
    const filledIdx = html.indexOf('data-filled="true"');
    expect(html.slice(html.indexOf(">", filledIdx) + 1).startsWith("<span aria-hidden")).toBe(false);
    expect(html).not.toContain("earnings-kpi-reserves");
  });
});
