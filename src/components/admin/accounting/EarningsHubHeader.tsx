import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { STATUS_CARD, STATUS_COLORS, STATUS_ON_FILL, STATUS_TEXT } from "@/lib/status-colors";
import { listExpensePage } from "@/lib/accounting-expenses.functions";
import { ArrowRight } from "lucide-react";
import { useOwnerPnlView } from "../OwnerPnlPanel";
import {
  CHART_NOTE,
  EARNINGS_BUCKETS,
  EXPENSES_HELP,
  EXPENSES_SERIES,
  MONTH_LABELS,
  OUTLOOK_SERIES,
  REFUNDS_HELP,
  buildEarningsHub,
  earningsChartYears,
  earningsYearOptions,
  earningsYearWindow,
  formatEarnings,
  formatEarningsDate,
  headlineEarnedCents,
  monthlyExpenseCents,
  scopeEarningsTiles,
  type EarningsHub,
} from "@/lib/earnings-hub";
import { netAfterReserve } from "@/lib/owner-pnl-fixed";
import { formatDateUs } from "@/lib/fixed-costs";
import { reserveCardDetail, reserveFor, reserveHelp, type ReserveCarBalance } from "@/lib/reserve-balance";
import { outlookForYear, outlookForYears } from "@/lib/earnings-outlook";
import { earningsPageDates, earningsPageWindow } from "@/lib/earnings-page-scope";
import { useEarningsOutlook } from "@/lib/use-earnings-outlook";
import { EarningsChart } from "./EarningsChart";
import { HelpTip } from "./HelpTip";

type Outlook = ReturnType<typeof outlookForYear>;

/** `row` is null when the all-time totals did not finish loading. */
export type ReserveCard = { since: string; row: ReserveCarBalance | null };

export type EarningsKpis = {
  revenueCents: number | null;
  expensesCents: number | null;
  profitCents: number | null;
  refundsCents: number | null;
  reserveCents?: number | null;
};

/**
 * Earnings hub header (Dolmar t980u, Dec 4 2026). Owner only and read only.
 * Year, Month, Vehicle and the Filters (renter, source, category) come from
 * the page's one pinned filter bar, so the headline, the tiles, the chart and
 * the sections below cover one period and one set of filters. The chart still
 * draws every month of the year (or of every year, under All Years), so the
 * read here stays on the whole year. Gross, Expenses and Net come from the
 * page P&L for the selected period.
 */
export function EarningsHubHeader({
  day,
  kpis,
  kpisLoading,
  year,
  month,
  vehicleId,
  driverId = "",
  source = "",
  category = "",
  onBar,
  onHistory,
  onPayments,
}: {
  /** The page Filters. They narrow the chart read the same way they narrow the cards. */
  driverId?: string;
  source?: string;
  category?: string;
  /** Eastern Time today, YYYY-MM-DD. */
  day: string;
  /** Page-period P&L totals for the shared window. Null while that read has not arrived. */
  kpis: EarningsKpis | null;
  kpisLoading?: boolean;
  /** A year, or null for All Years. */
  year: number | null;
  /** 1 through 12, or null for All Months. */
  month: number | null;
  vehicleId: string;
  /** A chart bar or month label was clicked: "YYYY-MM". */
  onBar: (monthKey: string) => void;
  onHistory: () => void;
  /** Opens Payments on the Overdue filter (plan step 2). */
  onPayments?: (filter: "overdue") => void;
}) {
  const thisYear = Number(day.slice(0, 4));
  const yearOptions = useMemo(() => earningsYearOptions(day), [day]);
  // All Years reads from the first year on the Year list through today, so every month has its expenses.
  const firstListedYear = yearOptions[yearOptions.length - 1] ?? thisYear;
  const span = year === null ? { from: `${firstListedYear}-01-01`, through: day } : earningsYearWindow(year, day);
  const read = useOwnerPnlView({
    preset: "custom",
    from: span?.from ?? "",
    through: span?.through ?? "",
    vehicleId,
    driverId,
    source,
    category,
    day,
    collectLines: true,
  }, !!span);
  // The years on the chart: the selected year, or under All Years every year from the first one with data.
  const chartYears = useMemo<number[]>(() => {
    if (year !== null) return [year];
    if (!read.view) return [thisYear];
    return earningsChartYears({ today: day, lineDates: (read.view.revenueLines ?? []).filter((line) => line.status === "counted").map((line) => line.date), expenseMonths: read.view.expenseMonths ?? null });
  }, [year, read.view, day, thisYear]);
  const hub = useMemo<EarningsHub | null>(() => {
    if (!read.view) return null;
    return buildEarningsHub({
      year: year ?? thisYear,
      years: chartYears,
      lines: read.view.revenueLines ?? [],
      refundsCents: read.view.current.refundsCents,
      vehicleId: vehicleId || null,
    });
  }, [read.view, year, thisYear, chartYears, vehicleId]);
  // Plan step 2: Upcoming and Overdue from the shared rental ledger (same rule as Payments).
  const outlookRead = useEarningsOutlook(!!span, day);
  const outlook = useMemo<Outlook | null>(
    () => (outlookRead.data ? outlookForYears(outlookRead.data, chartYears, vehicleId || null) : null),
    [outlookRead.data, chartYears, vehicleId],
  );
  // Toll and ticket bills by month for the year, the same ledger read the Expenses card adds for its period.
  const readLedger = useServerFn(listExpensePage);
  const tollScope = JSON.stringify({ from: span?.from ?? null, through: span?.through ?? null, vehicle: vehicleId || "" });
  const [tollRead, setTollRead] = useState<{ key: string; byMonth: Record<string, number> | null } | null>(null);
  useEffect(() => {
    if (!span) return;
    let cancelled = false;
    readLedger({ data: { from: span.from, through: span.through, vehicleId: vehicleId || null, page: 1, pageSize: 1 } })
      .then((page) => { if (!cancelled) setTollRead({ key: tollScope, byMonth: page?.tollsByMonth ?? null }); })
      .catch(() => { if (!cancelled) setTollRead({ key: tollScope, byMonth: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tollScope, readLedger]);
  const expensesByMonth = useMemo(
    () => (read.view ? monthlyExpenseCents({ year: year ?? thisYear, years: chartYears, expenseMonths: read.view.expenseMonths, tollsByMonth: tollRead?.key === tollScope ? tollRead.byMonth : null }) : null),
    [read.view, year, thisYear, chartYears, tollRead, tollScope],
  );
  // All-time Reserve balance: company wide on the read, narrowed to one car when the vehicle filter is on.
  const reserve = read.view?.reserveBalance
    ? { since: read.view.reserveBalance.since, row: reserveFor(read.view.reserveBalance, vehicleId || null) }
    : null;
  const incomplete = !!read.view && (!read.view.current.revenueComplete || !read.view.current.refundsComplete);
  const problem = read.problem
    ?? (read.response?.status === "unavailable" ? read.response.reason : null)
    ?? (read.response?.status === "disabled" ? "P&L Is Off" : null);

  return (
    <EarningsHubView
      hub={hub}
      loading={read.loading && !hub}
      problem={problem}
      incomplete={incomplete}
      year={year}
      month={month}
      day={day}
      onBar={onBar}
      outlook={outlook}
      expensesByMonth={expensesByMonth}
      outlookFailed={outlookRead.failed}
      kpis={kpis}
      kpisLoading={!!kpisLoading}
      reserve={reserve}
      reserveLoading={read.loading && !read.view}
      onHistory={onHistory}
      onPayments={onPayments}
    />
  );
}

export function EarningsHubView({
  hub,
  loading,
  problem,
  incomplete,
  year,
  month,
  day,
  onBar,
  outlook,
  expensesByMonth,
  outlookFailed,
  kpis,
  kpisLoading,
  reserve,
  reserveLoading,
  onHistory,
  onPayments,
}: {
  /** Expenses for each chart month, cents. Same source as the Expenses card. */
  expensesByMonth?: readonly (number | null)[] | null;
  /** All-time Reserve balance. Null when Fixed Costs are not on this read, so the card is left out. */
  reserve?: ReserveCard | null;
  reserveLoading?: boolean;
  hub: EarningsHub | null;
  loading: boolean;
  problem: string | null;
  incomplete: boolean;
  /** A year, or null for All Years. */
  year: number | null;
  month: number | null;
  /** Eastern Time today, YYYY-MM-DD. The period line is measured from this day. */
  day: string;
  /** A chart bar or month label was clicked: "YYYY-MM". */
  onBar: (monthKey: string) => void;
  outlook: Outlook | null;
  outlookFailed: boolean;
  kpis: EarningsKpis | null;
  kpisLoading: boolean;
  onHistory: () => void;
  onPayments?: (filter: "overdue") => void;
}) {
  const subtitle = loading ? "Loading"
    : problem ? problem
    : [
      "All Adjustments Included",
      hub?.firstDate ? `Recorded Payments From ${formatEarningsDate(hub.firstDate)}` : "No Payments Yet",
      incomplete ? "Some Records Incomplete" : null,
    ].filter(Boolean).join(" · ");
  const monthLabel = month != null ? MONTH_LABELS[month - 1] : null;
  const earnedTitle = year === null ? "Earned In All Years" : monthLabel ? `Earned In ${monthLabel} ${year}` : `Earned In ${year}`;
  // A month that has not started yet has nothing to read: its tiles are $0.
  const futureMonth = year !== null && earningsPageWindow({ year, month }, day) === null;
  // The date line under the cards always names the period the bar selects.
  const periodText = earningsPageDates({ year, month }, day);
  const selectedKey = year !== null && month != null ? `${year}-${String(month).padStart(2, "0")}` : null;
  const periodKpis = futureMonth ? { revenueCents: 0, expensesCents: 0, profitCents: 0, refundsCents: 0 } : kpis;
  const periodEarned = !futureMonth && periodKpis && periodKpis.revenueCents != null && periodKpis.refundsCents != null
    ? periodKpis.revenueCents - periodKpis.refundsCents
    : null;
  const earnedCents = headlineEarnedCents({
    month,
    yearEarnedCents: hub?.earnedCents ?? 0,
    monthCollectedCents: month != null ? hub?.months[month - 1]?.totalCents ?? 0 : 0,
    periodEarnedCents: month != null ? periodEarned : null,
  });
  const showEarned = hub != null || (month != null && periodEarned != null) || futureMonth;

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-5 sm:p-7 print:hidden" data-testid="earnings-hub" aria-label="Earnings">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[38px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#111114] sm:text-[46px]" data-testid="earnings-hub-total">
              {showEarned ? formatEarnings(earnedCents) : loading ? "\u00A0" : "$0"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[18px] font-semibold text-[#55555E] sm:text-[20px]">
              {earnedTitle}
              <HelpTip label={earnedTitle} help={`${CHART_NOTE} Refunds are already taken off this total.`} />
            </span>
          </div>
          <p className={`mt-2 text-[13px] ${problem ? "text-[#D03020]" : "text-[#55555E]"}`} data-testid="earnings-hub-sub">{subtitle}</p>
        </div>
      </div>
      <div className="mt-6" data-testid="earnings-hub-chart">
        <EarningsChart
          hub={hub}
          outlook={outlook}
          expensesByMonth={expensesByMonth ?? null}
          selectedMonth={selectedKey}
          currentMonth={day.slice(0, 7)}
          onSelectMonth={onBar}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-center" data-testid="earnings-hub-legend">
        {EARNINGS_BUCKETS.filter((b) => b.id !== "other" || (hub?.totals.other ?? 0) !== 0).map((b) => (
          <LegendItem key={b.id} label={b.label} help={b.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: b.color }} />} />
        ))}
        {OUTLOOK_SERIES.map((o) => {
          const cents = outlook ? (o.id === "upcoming" ? outlook.upcomingCents : outlook.overdueCents) : null;
          if (o.id === "upcoming" && cents === 0) return null;
          if (cents === 0) return null;
          return (
            <LegendItem key={o.id} label={o.label} help={o.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: o.color }} />} />
          );
        })}
        <LegendItem label={EXPENSES_SERIES.label} help={EXPENSES_SERIES.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: EXPENSES_SERIES.color }} />} />
        {hub && hub.refundsCents > 0 ? (
          <LegendItem label="Refunds" help={REFUNDS_HELP} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border bg-white" style={{ borderColor: STATUS_COLORS.grayLight }} />} />
        ) : null}
      </div>

      <KpiRow allYears={year === null} reserve={reserve ?? null} reserveLoading={!!reserveLoading} kpis={periodKpis} loading={futureMonth ? false : kpisLoading} month={month} outlook={outlook} outlookFailed={outlookFailed} onPayments={onPayments} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1" data-testid="earnings-hub-footer">
        {periodText ? <p className="text-[12px] text-[#8A8A93]" data-testid="earnings-hub-period">{periodText}</p> : null}
        <button
          type="button"
          onClick={() => onHistory()}
          className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-[#D03020] hover:underline"
          data-testid="earnings-hub-history"
        >
          View Payments <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}

function LegendItem({ label, help, swatch }: { label: string; help: string; swatch: ReactNode }) {
  return (
    <div className="flex items-center justify-center gap-1.5 text-center text-[12px] font-medium text-[#55555E]">
      {swatch}
      <span className="whitespace-nowrap">{label}</span>
      <HelpTip label={label} help={help} />
    </div>
  );
}

/**
 * Card help text (Dolmar, Dec 8 2026): the cards show the label, the (?) and the main number only.
 * What used to sit under the number is said here, from the same values, so nothing is lost.
 */
const cardMoney = (cents: number) => formatEarnings(cents, true);

export function grossRevenueHelp(periodWord: string, refundsCents: number | null | undefined): string {
  const base = `Collected in the ${periodWord}, before refunds. Verified Stripe charges plus recorded payments. Held funds are excluded.`;
  return refundsCents ? `${base} Refunds for the period: ${cardMoney(refundsCents)}.` : base;
}

export function netProfitHelp(periodWord: string, reserveCents: number | null | undefined, afterReserveCents: number | null): string {
  const base = `Gross revenue minus refunds and company expenses for the ${periodWord}. Renter reimbursements are included in expenses. The reserve set-aside is not included.`;
  if (!reserveCents) return base;
  const after = afterReserveCents != null ? ` Net after reserve: ${cardMoney(afterReserveCents)}.` : "";
  return `${base} Reserve set-aside for the period: ${cardMoney(reserveCents)}.${after}`;
}

/** All-time text, then the spent and paid-from-revenue figures for the same scope (the company, or the selected car). */
export function reservesCardHelp(sinceLabel: string, row: ReserveCarBalance | null): string {
  const base = reserveHelp(sinceLabel);
  return row ? `${base} ${reserveCardDetail(row, cardMoney)}.` : base;
}

function KpiRow({
  allYears = false,
  kpis,
  loading,
  month,
  outlook,
  outlookFailed,
  onPayments,
  reserve,
  reserveLoading,
}: {
  allYears?: boolean;
  reserve: ReserveCard | null;
  reserveLoading: boolean;
  kpis: EarningsKpis | null;
  loading: boolean;
  month: number | null;
  outlook: Outlook | null;
  outlookFailed: boolean;
  onPayments?: (filter: "overdue") => void;
}) {
  const money = (cents: number | null | undefined, failed = false) => {
    if (failed) return "Unavailable";
    if (cents == null) return "-";
    return formatEarnings(cents, true);
  };
  const scoped = scopeEarningsTiles({
    month,
    grossCents: kpis?.revenueCents ?? null,
    expensesCents: kpis?.expensesCents ?? null,
    netCents: kpis?.profitCents ?? null,
    upcomingByMonth: outlook?.upcomingByMonth ?? [],
    overdueByMonth: outlook?.overdueByMonth ?? [],
  });
  const projected = outlook ? scoped.projectedCents : null;
  const overdue = outlook ? scoped.overdueCents : null;
  const periodWord = allYears ? "selected years" : month == null ? "selected year" : "selected month";
  const upcomingHelp = month == null
    ? OUTLOOK_SERIES.find((o) => o.id === "upcoming")!.help
    : "Rent scheduled in this month that is not collected yet. Not in Earned.";
  const overdueHelp = month == null
    ? OUTLOOK_SERIES.find((o) => o.id === "overdue")!.help
    : "Open balance that was due in this month and is still unpaid as of today. Not in Earned.";
  const afterReserve = !loading && kpis?.reserveCents && kpis.profitCents != null ? netAfterReserve(kpis.profitCents, kpis.reserveCents) : null;
  return (
    <div className={`mt-6 grid grid-cols-2 gap-3 ${reserve ? "md:grid-cols-3 2xl:grid-cols-6" : "lg:grid-cols-5"}`} data-testid="earnings-kpis">
      <KpiCard
        id="revenue"
        label="Gross Revenue"
        help={grossRevenueHelp(periodWord, loading ? null : kpis?.refundsCents)}
        value={loading ? null : money(scoped.grossCents, !loading && !kpis)}
        loading={loading}
      />
      <KpiCard id="expenses" label="Expenses" help={EXPENSES_HELP} value={loading ? null : money(scoped.expensesCents, !loading && !kpis)} loading={loading} fill={STATUS_CARD.red} />
      <KpiCard
        id="profit"
        label="Net Profit"
        help={netProfitHelp(periodWord, loading ? null : kpis?.reserveCents, afterReserve)}
        value={loading ? null : money(scoped.netCents, !loading && !kpis)}
        loading={loading}
        fill={STATUS_CARD.green}
      />
      {reserve ? (
        <KpiCard
          id="reserves"
          label="Reserves"
          help={reservesCardHelp(formatDateUs(reserve.since), reserveLoading ? null : reserve.row)}
          value={reserveLoading ? null : reserve.row ? formatEarnings(reserve.row.balanceCents, true) : "-"}
          loading={reserveLoading}
          valueStyle={{ color: reserve.row && reserve.row.balanceCents > 0 ? STATUS_TEXT.green : STATUS_ON_FILL }}
        />
      ) : null}
      <KpiCard id="projected" label="Upcoming Revenue" help={upcomingHelp} value={money(projected, outlookFailed && projected == null)} loading={false} fill={STATUS_CARD.yellow} />
      <KpiCard
        id="overdue"
        label="Overdue"
        help={overdueHelp}
        value={money(overdue, outlookFailed && overdue == null)}
        loading={false}
        valueStyle={{ color: overdue && overdue > 0 ? STATUS_TEXT.orange : STATUS_ON_FILL }}
        onOpen={onPayments && overdue ? () => onPayments("overdue") : undefined}
        testId="earnings-hub-overdue"
      />
    </div>
  );
}

function KpiCard({
  id,
  label,
  help,
  value,
  loading,
  valueStyle,
  fill,
  onOpen,
  testId,
}: {
  /** Whole-card color with its readable text color. The label, the (?) and the number all use `fg`. */
  fill?: { bg: string; fg: string };
  id: string;
  label: string;
  help: string;
  value: string | null;
  loading: boolean;
  valueStyle?: CSSProperties;
  onOpen?: () => void;
  testId?: string;
}) {
  const numberStyle = fill ? { color: fill.fg } : valueStyle;
  return (
    <div
      className={`min-w-0 rounded-xl border px-4 py-3.5 ${fill ? "" : "border-[#EDEDF0] bg-[#FAFAFB]"}`}
      style={fill ? { background: fill.bg, borderColor: fill.bg, color: fill.fg } : undefined}
      data-filled={fill ? "true" : undefined}
      data-testid={testId ?? `earnings-kpi-${id}`}
    >
      <div className={`flex items-center gap-1.5 text-[12px] font-medium ${fill ? "" : "text-[#55555E]"}`}>
        <span>{label}</span>
        <HelpTip label={label} help={help} {...(fill ? { color: fill.fg } : {})} />
      </div>
      {loading ? (
        <div className={`mt-2 h-7 w-24 animate-pulse rounded-md ${fill ? "bg-current opacity-25" : "bg-[#EDEDF0]"}`} aria-busy="true" />
      ) : onOpen ? (
        <button type="button" onClick={onOpen} style={numberStyle} className="mt-1.5 text-left text-[22px] font-semibold tabular-nums underline decoration-[#D6D6DB] underline-offset-4 hover:decoration-[#111114]" aria-label={`Open ${label} On Payments`}>{value}</button>
      ) : (
        <div className="mt-1.5 text-[22px] font-semibold tabular-nums" style={numberStyle}>{value}</div>
      )}
    </div>
  );
}
