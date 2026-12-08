/**
 * Earnings reconciliation, shared by the fixture test (scripts/earnings-reconciliation.test.ts)
 * and the read-only live report (scripts/earnings-reconciliation-live.ts). For one scope it works
 * out every surface of Earnings > Overview the way the page does and compares them to the cent:
 *
 *   headline  the big number: the period's Revenue
 *   cards     the KPI cards: the period's figures, from the P&L's period totals (the page read)
 *   overlay   the chart's hover: the months of the period added up, from the separate year read
 *   table     By Vehicle Totals: the car rows + Archived Vehicles + Company Costs added up
 *
 * The three sums are built from different reads and different groupings of the same records, so
 * agreement is a real check, not the same number printed three times.
 */
import { earningsChartMonths } from "../src/lib/earnings-hub";
import {
  aheadForMonth, buildEarningsStatement, fleetMonthlyFixedCents, metricsScope, monthMetrics, outlookByChartMonth, scopedOutlook,
  type EarningsMetrics, type EarningsStatement, type MetricsScope,
} from "../src/lib/earnings-metrics";
import type { EarningsOutlook } from "../src/lib/earnings-outlook";
import type { OwnerPnlView } from "../src/lib/owner-pnl-range";

export const SHARED_METRICS = [
  ["Revenue", "revenueCents"],
  ["Expenses", "expensesCents"],
  ["Actual Net", "actualNetCents"],
  ["Projected Revenue", "projectedRevenueCents"],
  ["Projected Expenses", "projectedExpensesCents"],
  ["Projected Net", "projectedNetCents"],
] as const;
export type SharedKey = (typeof SHARED_METRICS)[number][1];

export type ReconcileInput = {
  name: string;
  /** The bar's selection. */
  year: number | null;
  month: number | null;
  vehicleId?: string | null;
  today: string;
  /** The page read: the period through today (or the whole finished period). */
  pageView: OwnerPnlView;
  /** The chart's read: the whole year through today, or every year for All Years. */
  chartView: OwnerPnlView;
  /** Years on the chart, oldest first. */
  chartYears: readonly number[];
  /** Toll and ticket cents for the page period, read for the whole fleet. */
  pageTollsCents: number | null;
  /** The same bills by month for the chart's read. */
  chartTollsByMonth: Readonly<Record<string, number>> | null;
  outlook: Pick<EarningsOutlook, "entries"> | null;
};

export type ReconcileLine = { metric: string; headline: number | null; cards: number | null; overlay: number | null; table: number; pass: boolean };
export type ReconcileResult = {
  name: string;
  scope: MetricsScope;
  statement: EarningsStatement;
  overlay: EarningsMetrics | null;
  lines: ReconcileLine[];
  reserve: { card: number | null; table: number | null; pass: boolean };
  pass: boolean;
};

const ZERO: Record<SharedKey, number> = { revenueCents: 0, expensesCents: 0, actualNetCents: 0, projectedRevenueCents: 0, projectedExpensesCents: 0, projectedNetCents: 0 };

/** The chart overlay for a scope: each of its months through monthMetrics, added up. Null when a month did not load. */
export function overlayForScope(input: ReconcileInput, scope: MetricsScope): EarningsMetrics | null {
  const chartScope = metricsScope({ year: input.year, month: null, today: input.today, vehicleId: input.vehicleId });
  const months = earningsChartMonths(input.chartYears);
  const owed = outlookByChartMonth(scopedOutlook(input.outlook, chartScope), months);
  const rows = new Map((input.chartView.expenseMonths ?? []).map((row) => [row.month, row]));
  const monthly = fleetMonthlyFixedCents(input.chartView, chartScope);
  const sum = { ...ZERO } as Record<string, number>;
  const keys = ["revenueCents", "vehicleExpenseCents", "fixedCents", "companyCents", "expensesCents", "actualNetCents", "upcomingCents", "overdueCents", "projectedRevenueCents", "remainingFixedCents", "projectedExpensesCents", "projectedNetCents"] as const;
  for (const key of keys) sum[key] = 0;
  for (const [index, month] of months.entries()) {
    if (scope.fromMonth && month < scope.fromMonth) continue;
    if (month > scope.endMonth) continue;
    const metrics = monthMetrics({
      row: rows.get(month) ?? null,
      tollsCents: input.chartTollsByMonth?.[month] ?? 0,
      upcomingCents: owed?.upcomingByMonth[index] ?? 0,
      overdueCents: owed?.overdueByMonth[index] ?? 0,
      aheadCents: aheadForMonth(monthly, month, input.today),
      scope: chartScope,
    });
    if (!metrics) return null;
    for (const key of keys) sum[key] = (sum[key] ?? 0) + metrics[key];
  }
  return sum as unknown as EarningsMetrics;
}

export function reconcileScope(input: ReconcileInput): ReconcileResult {
  const scope = metricsScope({ year: input.year, month: input.month, today: input.today, vehicleId: input.vehicleId });
  const statement = buildEarningsStatement({ view: input.pageView, tollsCents: input.pageTollsCents, outlook: input.outlook, scope });
  const overlay = overlayForScope(input, scope);
  const lines = SHARED_METRICS.map(([metric, key]): ReconcileLine => {
    const cards = statement.period ? statement.period[key] : null;
    const over = overlay ? overlay[key] : null;
    const table = statement.totals[key];
    // The headline prints one figure: Revenue.
    const headline = key === "revenueCents" ? cards : null;
    return { metric, headline, cards, overlay: over, table, pass: cards !== null && over !== null && cards === over && cards === table };
  });
  const reserve = statement.reserve
    ? { card: statement.reserve.cardCents, table: statement.reserve.rowsCents, pass: statement.reserve.cardCents === statement.reserve.rowsCents }
    : { card: null, table: null, pass: true };
  return { name: input.name, scope, statement, overlay, lines, reserve, pass: lines.every((line) => line.pass) && reserve.pass };
}

const usd = (cents: number | null) => (cents === null ? "n/a" : (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The reconciliation as plain text, one block per scope. */
export function formatReconciliation(results: readonly ReconcileResult[]): string {
  const out: string[] = [];
  for (const r of results) {
    const p = r.statement.period;
    out.push(`\n=== ${r.name}: ${r.pass ? "PASS" : "FAIL"}`);
    out.push(`  ${"Metric".padEnd(20)}${"Headline".padStart(12)}${"Cards".padStart(12)}${"Overlay".padStart(12)}${"Table Total".padStart(13)}  Result`);
    for (const line of r.lines) out.push(`  ${line.metric.padEnd(20)}${(line.headline === null ? "" : usd(line.headline)).padStart(12)}${usd(line.cards).padStart(12)}${usd(line.overlay).padStart(12)}${usd(line.table).padStart(13)}  ${line.pass ? "PASS" : "FAIL"}`);
    out.push(`  ${"Reserve".padEnd(20)}${"".padStart(12)}${usd(r.reserve.card).padStart(12)}${"".padStart(12)}${usd(r.reserve.table).padStart(13)}  ${r.reserve.pass ? "PASS" : "FAIL"}`);
    if (p) {
      const archived = r.statement.archived?.metrics.expensesCents ?? 0;
      out.push(`  Expenses split: vehicle ${usd(p.vehicleExpenseCents - archived)} / fixed ${usd(p.fixedCents)} / company ${usd(p.companyCents)} / archived ${usd(archived)}`);
      out.push(`  Company costs: ${r.statement.company?.lines.map((line) => `${line.label} ${usd(line.cents)}`).join(", ") || "none"}; ahead ${usd(r.statement.company?.aheadCents ?? 0)}`);
      out.push(`  Upcoming ${usd(p.upcomingCents)}, Overdue ${usd(p.overdueCents)}, fixed costs of months not started ${usd(p.remainingFixedCents)}`);
      if (r.statement.archived) out.push(`  Archived Vehicles: ${r.statement.archived.cars.map((car) => `${car.label} revenue ${usd(car.metrics.revenueCents)}`).join("; ")}`);
    }
  }
  return out.join("\n");
}
