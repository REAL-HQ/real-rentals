import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { useOwnerPnlView } from "../OwnerPnlPanel";
import {
  CHART_NOTE,
  EARNINGS_BUCKETS,
  EXPENSES_HELP,
  OUTLOOK_SERIES,
  REFUNDS_HELP,
  buildEarningsHub,
  earningsYearOptions,
  earningsYearWindow,
  formatEarnings,
  formatEarningsDate,
  type EarningsHub,
} from "@/lib/earnings-hub";
import { profitTone } from "@/lib/accounting-kpis";
import { SearchableSelect } from "./SearchableSelect";
import { outlookForYear } from "@/lib/earnings-outlook";
import { useEarningsOutlook } from "@/lib/use-earnings-outlook";
import { EarningsChart } from "./EarningsChart";
import { HelpTip } from "./HelpTip";

type Outlook = ReturnType<typeof outlookForYear>;

export type EarningsKpis = {
  revenueCents: number | null;
  expensesCents: number | null;
  profitCents: number | null;
  refundsCents: number | null;
};

/**
 * Turo-style Earnings hub header (Dolmar t980u, Dec 4 2026). Owner only and
 * read only. One year headline, one monthly stacked chart, a color key, and
 * the KPI row. Vehicle and Year here drive this header. Gross, Expenses, and
 * Net follow the page period. Projected Revenue and Overdue follow this year
 * and vehicle, the same Upcoming and Overdue series as the chart.
 */
export function EarningsHubHeader({
  day,
  vehicles,
  kpis,
  kpisLoading,
  onHistory,
  onPayments,
}: {
  /** Eastern Time today, YYYY-MM-DD. */
  day: string;
  vehicles: VehicleComboboxVehicle[];
  /** Page-period P&L totals. Null while that read has not arrived. */
  kpis: EarningsKpis | null;
  kpisLoading?: boolean;
  onHistory: (year: number, vehicleId: string) => void;
  /** Opens Payments on the Overdue filter (plan step 2). */
  onPayments?: (filter: "overdue") => void;
}) {
  const thisYear = Number(day.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [vehicleId, setVehicleId] = useState("");
  const span = earningsYearWindow(year, day);
  const read = useOwnerPnlView({
    preset: "custom",
    from: span?.from ?? "",
    through: span?.through ?? "",
    vehicleId,
    driverId: "",
    source: "",
    category: "",
    day,
    collectLines: true,
  }, !!span);
  const hub = useMemo<EarningsHub | null>(() => {
    if (!read.view) return null;
    return buildEarningsHub({
      year,
      lines: read.view.revenueLines ?? [],
      refundsCents: read.view.current.refundsCents,
      vehicleId: vehicleId || null,
    });
  }, [read.view, year, vehicleId]);
  // Plan step 2: Upcoming and Overdue from the shared rental ledger (same rule as Payments).
  const outlookRead = useEarningsOutlook(!!span, day);
  const outlook = useMemo<Outlook | null>(
    () => (outlookRead.data ? outlookForYear(outlookRead.data, year, vehicleId || null) : null),
    [outlookRead.data, year, vehicleId],
  );
  const incomplete = !!read.view && (!read.view.current.revenueComplete || !read.view.current.refundsComplete);
  const years = useMemo(() => earningsYearOptions(day), [day]);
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
      thisYear={thisYear}
      years={years}
      vehicleId={vehicleId}
      vehicles={vehicles}
      onYear={setYear}
      onVehicle={setVehicleId}
      outlook={outlook}
      outlookFailed={outlookRead.failed}
      kpis={kpis}
      kpisLoading={!!kpisLoading}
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
  thisYear,
  years,
  vehicleId,
  vehicles,
  onYear,
  onVehicle,
  outlook,
  outlookFailed,
  kpis,
  kpisLoading,
  onHistory,
  onPayments,
}: {
  hub: EarningsHub | null;
  loading: boolean;
  problem: string | null;
  incomplete: boolean;
  year: number;
  thisYear: number;
  years: number[];
  vehicleId: string;
  vehicles: VehicleComboboxVehicle[];
  onYear: (year: number) => void;
  onVehicle: (id: string) => void;
  outlook: Outlook | null;
  outlookFailed: boolean;
  kpis: EarningsKpis | null;
  kpisLoading: boolean;
  onHistory: (year: number, vehicleId: string) => void;
  onPayments?: (filter: "overdue") => void;
}) {
  const subtitle = loading ? "Loading"
    : problem ? problem
    : [
      "All Adjustments Included",
      hub?.firstDate ? `Recorded Payments From ${formatEarningsDate(hub.firstDate)}` : "No Payments Yet",
      incomplete ? "Some Records Incomplete" : null,
    ].filter(Boolean).join(" · ");

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-5 sm:p-7 print:hidden" data-testid="earnings-hub" aria-label="Earnings">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[38px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#111114] sm:text-[46px]" data-testid="earnings-hub-total">
              {hub ? formatEarnings(hub.earnedCents) : loading ? "\u00A0" : "$0"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[18px] font-semibold text-[#55555E] sm:text-[20px]">
              Earned In {year}
              <HelpTip label={`Earned In ${year}`} help={`${CHART_NOTE} Refunds are already taken off this total.`} />
            </span>
          </div>
          <p className={`mt-2 text-[13px] ${problem ? "text-[#D03020]" : "text-[#55555E]"}`} data-testid="earnings-hub-sub">{subtitle}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto" data-testid="earnings-hub-filters">
          <div className="min-w-0 flex-1 sm:w-[26rem] sm:flex-none">
            <VehicleCombobox
              vehicles={vehicles}
              value={vehicleId || null}
              onChange={(id) => onVehicle(id ?? "")}
              placeholder="All Vehicles"
              noneLabel="All Vehicles"
              aria-label="Earnings Vehicle"
              triggerClassName="rounded-lg border-[#D6D6DB] bg-white text-[#111114] hover:bg-white"
            />
          </div>
          <div className="w-28">
            <SearchableSelect
              label="Year"
              allLabel={String(thisYear)}
              searchable={false}
              allowAll={false}
              testId="earnings-hub-year"
              options={years.map((y) => ({ value: String(y), label: String(y) }))}
              value={String(year)}
              onChange={(v) => onYear(Number(v) || thisYear)}
            />
          </div>
        </div>
      </div>

      <div className="mt-6" data-testid="earnings-hub-chart">
        <EarningsChart hub={hub} year={year} outlook={outlook} />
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
        {hub && hub.refundsCents > 0 ? (
          <LegendItem label="Refunds" help={REFUNDS_HELP} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border border-[#B4B4BC] bg-white" />} />
        ) : null}
      </div>

      <KpiRow kpis={kpis} loading={kpisLoading} outlook={outlook} outlookFailed={outlookFailed} onPayments={onPayments} />

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={() => onHistory(year, vehicleId)}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#D03020] hover:underline"
          data-testid="earnings-hub-history"
        >
          Transaction History <ArrowRight className="h-3.5 w-3.5" />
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

function KpiRow({
  kpis,
  loading,
  outlook,
  outlookFailed,
  onPayments,
}: {
  kpis: EarningsKpis | null;
  loading: boolean;
  outlook: Outlook | null;
  outlookFailed: boolean;
  onPayments?: (filter: "overdue") => void;
}) {
  const money = (cents: number | null | undefined, failed = false) => {
    if (failed) return "Unavailable";
    if (cents == null) return "-";
    return formatEarnings(cents, true);
  };
  const projected = outlook ? outlook.upcomingCents : null;
  const overdue = outlook ? outlook.overdueCents : null;
  const upcomingHelp = OUTLOOK_SERIES.find((o) => o.id === "upcoming")!.help;
  const overdueHelp = OUTLOOK_SERIES.find((o) => o.id === "overdue")!.help;
  const netTone = kpis ? profitTone(kpis.profitCents) : "muted";
  const toneClass = netTone === "good" ? "text-[#16A34A]" : netTone === "bad" ? "text-[#D03020]" : "text-[#111114]";
  return (
    <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="earnings-kpis">
      <KpiCard
        id="revenue"
        label="Gross Revenue"
        help="Collected in the period chosen under Filters, before refunds. Verified Stripe charges plus recorded payments. Held funds are excluded."
        value={loading ? null : money(kpis?.revenueCents ?? null, !loading && !kpis)}
        loading={loading}
        detail={!loading && kpis && kpis.refundsCents ? `Refunds ${formatEarnings(kpis.refundsCents, true)}` : undefined}
      />
      <KpiCard id="expenses" label="Expenses" help={EXPENSES_HELP} value={loading ? null : money(kpis?.expensesCents ?? null, !loading && !kpis)} loading={loading} />
      <KpiCard id="profit" label="Net Profit" help="Gross revenue minus refunds and company expenses for the period chosen under Filters." value={loading ? null : money(kpis?.profitCents ?? null, !loading && !kpis)} loading={loading} valueClass={toneClass} />
      <KpiCard id="projected" label="Projected Revenue" help={upcomingHelp} value={money(projected, outlookFailed && projected == null)} loading={false} />
      <KpiCard
        id="overdue"
        label="Overdue"
        help={overdueHelp}
        value={money(overdue, outlookFailed && overdue == null)}
        loading={false}
        valueClass={overdue && overdue > 0 ? "text-[#EA580C]" : "text-[#111114]"}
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
  detail,
  valueClass = "text-[#111114]",
  onOpen,
  testId,
}: {
  id: string;
  label: string;
  help: string;
  value: string | null;
  loading: boolean;
  detail?: string;
  valueClass?: string;
  onOpen?: () => void;
  testId?: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-[#EDEDF0] bg-[#FAFAFB] px-4 py-3.5" data-testid={testId ?? `earnings-kpi-${id}`}>
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#55555E]">
        <span>{label}</span>
        <HelpTip label={label} help={help} />
      </div>
      {loading ? (
        <div className="mt-2 h-7 w-24 animate-pulse rounded-md bg-[#EDEDF0]" aria-busy="true" />
      ) : onOpen ? (
        <button type="button" onClick={onOpen} className={`mt-1.5 text-left text-[22px] font-semibold tabular-nums underline decoration-[#D6D6DB] underline-offset-4 hover:decoration-[#111114] ${valueClass}`} aria-label={`Open ${label} On Payments`}>{value}</button>
      ) : (
        <div className={`mt-1.5 text-[22px] font-semibold tabular-nums ${valueClass}`}>{value}</div>
      )}
      {detail ? <div className="mt-0.5 text-[12px] text-[#55555E]">{detail}</div> : null}
    </div>
  );
}
