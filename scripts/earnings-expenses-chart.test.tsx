// Earnings > Overview: Expenses on the chart, Projected Revenue in the overlay, filled cards (Dolmar, Dec 8 2026).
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
  EXPENSES_SERIES,
  PROJECTED_REVENUE_HELP,
  chartScale,
  chartScaleSigned,
  formatAxis,
  monthlyExpenseCents,
  projectedRevenueCents,
} from "../src/lib/earnings-hub";
import { STATUS_CARD, STATUS_COLORS, STATUS_TEXT } from "../src/lib/status-colors";
import { EARNINGS_MONTH_SERIES } from "../src/components/chart-hover";
import { MonthTip } from "../src/components/admin/accounting/EarningsChart";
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
    expect(EARNINGS_BUCKETS.find((b) => b.id === "reimbursements")).toMatchObject({ label: "Incidentals", color: STATUS_COLORS.red });
    expect(EARNINGS_MONTH_SERIES).toContain("expenses");
  });

  test("Projected Revenue is Collected + Upcoming + Overdue", () => {
    expect(projectedRevenueCents({ collectedCents: 500_000, upcomingCents: 120_000, overdueCents: 35_000 })).toBe(655_000);
    expect(projectedRevenueCents({ collectedCents: 0, upcomingCents: 0, overdueCents: 0 })).toBe(0);
    expect(PROJECTED_REVENUE_HELP).toBe("Collected + Upcoming + Overdue for the month");
  });

  test("the overlay shows the Projected Revenue total and Expenses as a positive red amount in its own section", () => {
    const row = { label: "Nov", month: "2026-11", total: 500_000, rent: 450_000, reservation: 30_000, reimbursements: 20_000, other: 0, upcoming: 120_000, overdue: 35_000, expenses: 210_000, expensesNeg: -210_000 };
    const html = renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} year={2026} />);
    const text = (id: string) => html.slice(html.indexOf(`data-testid="${id}"`)).split("</div></div>")[0]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text("earnings-hub-tip-projected")).toContain("Projected Revenue $6,550 Collected + Upcoming + Overdue for the month");
    const expenses = html.slice(html.indexOf('data-testid="earnings-hub-tip-expenses"'));
    expect(expenses).toContain("Expenses");
    expect(expenses).toContain(`style="color:${STATUS_COLORS.red}">$2,100<`);
    expect(expenses).not.toContain("-$");
    // Its own section, after the revenue rows and the Projected Revenue total.
    expect(html.indexOf("Not Included")).toBeLessThan(html.indexOf("earnings-hub-tip-projected"));
    expect(html.indexOf("earnings-hub-tip-projected")).toBeLessThan(html.indexOf("earnings-hub-tip-expenses"));
    expect(html).toContain("Incidentals");
  });

  test("a month with only expenses still opens the overlay", () => {
    const row = { label: "Jan", month: "2026-01", total: 0, rent: 0, reservation: 0, reimbursements: 0, other: 0, upcoming: 0, overdue: 0, expenses: 4_000, expensesNeg: -4_000 };
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: row }]} year={2026} />)).toContain("$40");
    expect(renderToStaticMarkup(<MonthTip active payload={[{ payload: { ...row, expenses: 0, expensesNeg: 0 } }]} year={2026} />)).toBe("");
  });

  test("the axis handles negatives: one step both sides, $0 always a tick", () => {
    expect(chartScaleSigned(666_023, 0)).toEqual({ minCents: 0, ...chartScale(666_023) });
    const scale = chartScaleSigned(800_000, 210_000);
    expect(scale).toEqual({ minCents: -400_000, maxCents: 800_000, ticks: [-400_000, -200_000, 0, 200_000, 400_000, 600_000, 800_000] });
    const deep = chartScaleSigned(0, 90_000);
    expect(deep.ticks).toContain(0);
    expect(deep.minCents).toBeLessThanOrEqual(-90_000);
    expect(scale.ticks.filter((t) => t >= 0)).toEqual(chartScale(800_000).ticks);
    expect(formatAxis(-250_000)).toBe("-$2.5k");
    expect(formatAxis(-50_000)).toBe("-$500");
  });

  test("the bars: Expenses is drawn negative in the same column, legend carries Expenses with help", () => {
    const chart = readFileSync(new URL("../src/components/admin/accounting/EarningsChart.tsx", import.meta.url), "utf8");
    expect(chart).toContain('stackOffset="sign"');
    expect(chart).toContain('dataKey="expensesNeg"');
    expect(chart).toContain("ReferenceLine y={0}");
    const header = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    expect(header).toContain("<LegendItem label={EXPENSES_SERIES.label} help={EXPENSES_SERIES.help}");
    expect(header).toContain("monthlyExpenseCents");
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
      hub={null} loading={false} problem={null} incomplete={false} year={2026} month={null} day={TODAY} thisYear={2026} years={[2026]}
      vehicleId="" vehicles={[]} onYear={() => {}} onMonth={() => {}} onVehicle={() => {}} outlook={null} outlookFailed={false}
      kpis={KPIS} kpisLoading={false} reserve={{ since: "2026-11-01", row: null }} onHistory={() => {}}
    />,
  );
  const card = (id: string) => {
    const rest = html.slice(html.indexOf(`data-testid="${id}"`) - 400);
    const open = rest.slice(rest.lastIndexOf("<div", 400));
    return open.slice(0, open.indexOf("</button>") + 200);
  };

  test("the fills come from the palette and pass WCAG AA with their text", () => {
    expect(STATUS_CARD.red).toEqual({ bg: STATUS_TEXT.red, fg: "#FFFFFF" });
    expect(STATUS_CARD.green).toEqual({ bg: STATUS_TEXT.green, fg: "#FFFFFF" });
    expect(STATUS_CARD.yellow).toEqual({ bg: STATUS_COLORS.yellow, fg: "#111114" });
    for (const fill of Object.values(STATUS_CARD)) expect(contrast(fill.bg, fill.fg)).toBeGreaterThanOrEqual(4.5);
  });

  test("Expenses is red, Net Profit green, Upcoming Revenue yellow, with the label, (?) and number in the readable color", () => {
    for (const [id, fill] of [["earnings-kpi-expenses", STATUS_CARD.red], ["earnings-kpi-profit", STATUS_CARD.green], ["earnings-kpi-projected", STATUS_CARD.yellow]] as const) {
      const markup = card(id);
      expect(markup).toContain(`background:${fill.bg}`);
      expect(markup).toContain('data-filled="true"');
      // The (?) button takes the card's text color for its glyph and ring, and is still a button.
      expect(markup).toMatch(new RegExp(`<button[^>]*style="color:${fill.fg};border-color:${fill.fg}"`));
      expect(markup).toContain(`tabular-nums" style="color:${fill.fg}"`);
    }
  });

  test("Gross Revenue, Reserves and Overdue are not filled", () => {
    for (const id of ["earnings-kpi-revenue", "earnings-kpi-reserves", "earnings-hub-overdue"]) {
      const markup = card(id);
      expect(markup).not.toContain('data-filled="true"');
      expect(markup).toContain("bg-[#FAFAFB]");
    }
  });
});
