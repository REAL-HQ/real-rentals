import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { ArrowRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { useOwnerPnlView } from "../OwnerPnlPanel";
import {
  CHART_NOTE,
  EARNINGS_BUCKETS,
  OUTLOOK_SERIES,
  REFUNDS_HELP,
  buildEarningsHub,
  chartScale,
  earningsYearOptions,
  earningsYearWindow,
  formatAxis,
  formatEarnings,
  formatEarningsDate,
  type EarningsBucket,
  type EarningsHub,
} from "@/lib/earnings-hub";
import { SearchableSelect } from "./SearchableSelect";
import { outlookForYear } from "@/lib/earnings-outlook";
import { useEarningsOutlook } from "@/lib/use-earnings-outlook";

type Outlook = ReturnType<typeof outlookForYear>;

/**
 * Turo-style Earnings hub header (Dolmar t980u, Dec 4 2026). Owner only and
 * read only. The year headline, a monthly stacked chart by category, a legend
 * with totals and ? help, and a Transaction History link. Vehicle and Year
 * here drive this header only; the cards and reports below keep the page
 * filters. Numbers come from the Owner P&L income lines through
 * lib/earnings-hub.ts, so the headline matches the Revenue card for the same
 * year and vehicle.
 */
export function EarningsHubHeader({
  day,
  vehicles,
  onHistory,
  onPayments,
}: {
  /** Eastern Time today, YYYY-MM-DD. */
  day: string;
  vehicles: VehicleComboboxVehicle[];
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

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-5 sm:p-7 print:hidden" data-testid="earnings-hub" aria-label="Earnings">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[38px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#111114] sm:text-[46px]" data-testid="earnings-hub-total">
              {hub ? formatEarnings(hub.earnedCents) : read.loading ? "\u00A0" : "$0"}
            </span>
            <span className="text-[18px] font-semibold text-[#55555E] sm:text-[20px]">Earned In {year}</span>
          </div>
          <p className="mt-2 text-[13px] text-[#55555E]" data-testid="earnings-hub-sub">
            {read.loading && !hub ? "Loading"
              : read.problem ? <span className="text-[#D03020]">{read.problem}</span>
              : read.response?.status === "unavailable" ? <span className="text-[#D03020]">{read.response.reason}</span>
              : read.response?.status === "disabled" ? "P&L Is Off"
              : [
                "All Adjustments Included",
                hub?.firstDate ? `Recorded Payments From ${formatEarningsDate(hub.firstDate)}` : "No Payments Yet",
                incomplete ? "Some Records Incomplete" : null,
              ].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto" data-testid="earnings-hub-filters">
          <div className="min-w-0 flex-1 sm:w-[26rem] sm:flex-none">
            <VehicleCombobox
              vehicles={vehicles}
              value={vehicleId || null}
              onChange={(id) => setVehicleId(id ?? "")}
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
              onChange={(v) => setYear(Number(v) || thisYear)}
            />
          </div>
        </div>
      </div>

      <div className="mt-5" data-testid="earnings-hub-chart">
        <EarningsChart hub={hub} year={year} outlook={outlook} />
      </div>

      <TooltipProvider delayDuration={150}>
        <div className="mt-2 flex flex-wrap justify-center gap-x-10 gap-y-1 border-t border-[#EDEDF0]" data-testid="earnings-hub-legend">
          {EARNINGS_BUCKETS.filter((b) => b.id !== "other" || (hub?.totals.other ?? 0) !== 0).map((b) => (
            <LegendItem key={b.id} label={b.label} help={b.help} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: b.color }} />} value={hub ? formatEarnings(hub.totals[b.id]) : "\u2013"} />
          ))}
          {OUTLOOK_SERIES.map((o) => {
            const cents = outlook ? (o.id === "upcoming" ? outlook.upcomingCents : outlook.overdueCents) : null;
            if (o.id === "upcoming" && cents === 0) return null;
            return (
              <LegendItem
                key={o.id}
                label={o.label}
                help={o.help}
                swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: o.color }} />}
                value={cents == null ? (outlookRead.failed ? "Unavailable" : "\u2013") : formatEarnings(cents)}
                onOpen={onPayments && cents && o.id === "overdue" ? () => onPayments("overdue") : undefined}
                testId={`earnings-hub-${o.id}`}
              />
            );
          })}
          {hub && hub.refundsCents > 0 ? (
            <LegendItem label="Refunds" help={REFUNDS_HELP} swatch={<span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border border-[#B4B4BC] bg-white" />} value={`-${formatEarnings(hub.refundsCents)}`} />
          ) : null}
        </div>
      </TooltipProvider>

      <p className="mt-1 text-center text-[11.5px] text-[#8A8A93]" data-testid="earnings-hub-note">{CHART_NOTE}</p>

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

function LegendItem({ label, help, swatch, value, onOpen, testId }: { label: string; help: string; swatch: ReactNode; value: string; onOpen?: () => void; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-3 py-3.5 text-center sm:min-w-[140px]" data-testid={testId}>
      <div className="flex items-center justify-center gap-1.5 text-[12px] font-medium text-[#55555E] sm:text-[12.5px]">
        {swatch}
        <span className="whitespace-nowrap">{label}</span>
        <Tooltip open={open} onOpenChange={setOpen}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`What Is ${label}`}
              onClick={() => setOpen((v) => !v)}
              className="grid h-[15px] w-[15px] place-items-center rounded-full border border-[#B4B4BC] text-[10px] font-bold leading-none text-[#9A9AA3]"
            >
              ?
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-[260px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
            <div className="font-semibold">{label}</div>
            <div className="mt-1 text-[#55555E]">{help}</div>
          </TooltipContent>
        </Tooltip>
      </div>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="mt-1 text-center text-[20px] font-semibold tabular-nums text-[#111114] underline decoration-[#D6D6DB] underline-offset-4 hover:decoration-[#111114]" aria-label={`Open ${label} On Payments`}>{value}</button>
      ) : (
        <div className="mt-1 text-center text-[20px] font-semibold tabular-nums text-[#111114]">{value}</div>
      )}
    </div>
  );
}

const STACK: readonly EarningsBucket[] = ["rent", "reservation", "reimbursements", "other"];

function EarningsChart({ hub, year, outlook }: { hub: EarningsHub | null; year: number; outlook: Outlook | null }) {
  const data = useMemo(() => (hub?.months ?? []).map((m, i) => ({
    label: m.label,
    month: m.month,
    total: m.totalCents,
    rent: m.buckets.rent,
    reservation: m.buckets.reservation,
    reimbursements: m.buckets.reimbursements,
    other: m.buckets.other,
    upcoming: outlook?.upcomingByMonth[i] ?? 0,
    overdue: outlook?.overdueByMonth[i] ?? 0,
  })), [hub, outlook]);
  const max = Math.max(0, ...data.map((d) => d.total + d.upcoming + d.overdue));
  const scale = chartScale(max);
  if (!hub) return <div className="h-[260px] rounded-lg bg-[#F7F7F8] sm:h-[300px]" aria-busy="true" />;
  return (
    <div className="h-[260px] w-full sm:h-[300px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke="#EDEDF0" />
          <XAxis dataKey="label" interval={0} tickLine={false} axisLine={{ stroke: "#EDEDF0" }} tick={{ fontSize: 11, fill: "#55555E" }} />
          <YAxis
            width={44}
            domain={[0, scale.maxCents]}
            ticks={scale.ticks}
            tickFormatter={formatAxis}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10.5, fill: "#8A8A93" }}
          />
          <ChartTooltip cursor={{ fill: "#F3F3F5" }} content={<MonthTip year={year} />} />
          {STACK.map((id) => {
            const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
            return <Bar key={id} dataKey={id} stackId="earned" fill={bucket.color} name={bucket.label} isAnimationActive={false} maxBarSize={56} />;
          })}
          {OUTLOOK_SERIES.map((o, i) => (
            <Bar key={o.id} dataKey={o.id} stackId="earned" fill={o.color} name={o.label} isAnimationActive={false} radius={i === OUTLOOK_SERIES.length - 1 ? [3, 3, 0, 0] : 0} maxBarSize={56} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function MonthTip({ active, payload, year }: { active?: boolean; payload?: { payload: Record<string, number | string> }[]; year: number }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]!.payload;
  const rows = EARNINGS_BUCKETS.filter((b) => b.id !== "other" || Number(row.other) !== 0);
  return (
    <div className="min-w-[190px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" data-testid="earnings-hub-tip">
      <div className="text-[11px] tracking-[0.08em] text-white/60">{String(row.label).toUpperCase()} {year}</div>
      <div className="mb-2 mt-0.5 text-[20px] font-bold tabular-nums">{formatEarnings(Number(row.total))}</div>
      {rows.map((b) => (
        <div key={b.id} className="flex justify-between gap-4"><span>{b.label}</span><b className="tabular-nums">{formatEarnings(Number(row[b.id]))}</b></div>
      ))}
      {OUTLOOK_SERIES.filter((o) => Number(row[o.id]) > 0).map((o) => (
        <div key={o.id} className="flex justify-between gap-4 text-white/70"><span>{o.label}</span><b className="tabular-nums">{formatEarnings(Number(row[o.id]))}</b></div>
      ))}
    </div>
  );
}
