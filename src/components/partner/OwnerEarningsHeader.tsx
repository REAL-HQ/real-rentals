import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, DefaultTooltipContent, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { HoverBand, OWNER_EARNINGS_MONTH_SERIES, payloadMonthHasData } from "@/components/chart-hover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SearchableSelect } from "@/components/admin/accounting/SearchableSelect";
import { chartScale, earningsYearOptions, formatAxis, formatEarnings } from "@/lib/earnings-hub";
import { OWNER_LEGEND, nextPayoutTimeline, ownerEarningsYear, type OwnerLegendId } from "@/lib/owner-earnings";
import type { PartnerFinancials } from "@/lib/partner-portal.functions";
import type { PartnerPortalVehicle } from "@/lib/partner-portal";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import { vinLast6 } from "@/lib/vehicle-label";
import { STATUS_COLORS } from "@/lib/status-colors";

/**
 * Owner portal Earnings header (plan step 5, Dolmar t985u, Dec 4 2026): the
 * admin hub's shape for an owner. Year headline of rent share after our fee,
 * a monthly chart, a legend with ? help, and Next Payout with a Pending, Sent,
 * Paid timeline. Rent only, as today. Real data only: empty states when an
 * owner has no earnings or payouts yet.
 */
export function OwnerEarningsHeader({ fin, vehicles, today }: { fin: PartnerFinancials; vehicles: PartnerPortalVehicle[]; today: string }) {
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [vehicleId, setVehicleId] = useState("");
  const months = vehicleId ? fin.vehicleMonths?.[vehicleId] ?? [] : fin.months;
  const y = useMemo(() => ownerEarningsYear({ year, months, payouts: vehicleId ? [] : fin.payouts }), [year, months, vehicleId, fin.payouts]);
  const next = nextPayoutTimeline(fin.payouts);
  const years = earningsYearOptions(today);
  const legend: Record<OwnerLegendId, number> = { share: y.earnedCents, fee: y.feeCents, expenses: y.expensesCents, paid: y.paidCents };
  const scale = chartScale(Math.max(0, ...y.months.map((m) => m.shareCents)));
  const empty = y.earnedCents === 0 && y.expensesCents === 0;

  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-5 sm:p-7" data-testid="owner-earnings-hub" aria-label="Earnings">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[38px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#111114] sm:text-[46px]" data-testid="owner-earnings-total">{formatEarnings(y.earnedCents)}</span>
            <span className="text-[18px] font-semibold text-[#55555E] sm:text-[20px]">Earned In {year}</span>
          </div>
          <p className="mt-2 text-[13px] text-[#55555E]">Your Rent Share After Fee</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {vehicles.length > 1 ? (
            <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">
              <SearchableSelect
                label="Vehicle"
                allLabel="All Vehicles"
                testId="owner-earnings-vehicle"
                options={vehicles.map((v) => ({
                  value: v.id,
                  label: v.plate || v.label,
                  detail: v.vin ? vinLast6(v.vin) : undefined,
                  search: [v.label, v.plate, v.vin].filter(Boolean).join(" "),
                  icon: <Thumb src={resolvePhotoUrl(v.photoPath ?? null)} />,
                }))}
                value={vehicleId}
                onChange={setVehicleId}
              />
            </div>
          ) : null}
          <div className="w-28">
            <SearchableSelect label="Year" allLabel={String(thisYear)} searchable={false} allowAll={false} testId="owner-earnings-year" options={years.map((v) => ({ value: String(v), label: String(v) }))} value={String(year)} onChange={(v) => setYear(Number(v) || thisYear)} />
          </div>
        </div>
      </div>

      <div className="mt-5 h-[240px] w-full sm:h-[280px]" data-testid="owner-earnings-chart">
        {empty ? (
          <div className="grid h-full place-items-center rounded-lg bg-[#F7F7F8] text-[13px] text-[#55555E]" data-testid="owner-earnings-empty">No Earnings In {year} Yet</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={y.months} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%">
              <CartesianGrid vertical={false} stroke="#EDEDF0" />
              <XAxis dataKey="label" interval={0} tickLine={false} axisLine={{ stroke: "#EDEDF0" }} tick={{ fontSize: 11, fill: "#55555E" }} />
              <YAxis width={44} domain={[0, scale.maxCents]} ticks={scale.ticks} tickFormatter={formatAxis} tickLine={false} axisLine={false} tick={{ fontSize: 10.5, fill: "#8A8A93" }} />
              <ChartTooltip
                cursor={<HoverBand series={OWNER_EARNINGS_MONTH_SERIES} />}
                formatter={(v: number) => formatEarnings(v)}
                labelFormatter={(l: string) => `${l} ${year}`}
                content={(props) => {
                  if (!props.active || !payloadMonthHasData(props.payload, OWNER_EARNINGS_MONTH_SERIES)) return null;
                  return <DefaultTooltipContent {...props} />;
                }}
              />
              <Bar dataKey="shareCents" name="Rent Share" fill={STATUS_COLORS.green} radius={[3, 3, 0, 0]} isAnimationActive={false} maxBarSize={56} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      <TooltipProvider delayDuration={150}>
        <div className="mt-2 flex flex-wrap justify-center gap-x-10 gap-y-1 border-t border-[#EDEDF0]" data-testid="owner-earnings-legend">
          {OWNER_LEGEND.filter((l) => !(vehicleId && l.id === "paid")).map((l) => (
            <Legend key={l.id} label={l.label} help={l.help} color={l.color} value={formatEarnings(legend[l.id])} />
          ))}
        </div>
      </TooltipProvider>

      <div className="mt-4 rounded-lg border border-[#EDEDF0] p-4" data-testid="owner-next-payout">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold text-[#55555E]">Next Payout</span>
          {next ? <span className="text-[20px] font-semibold tabular-nums text-[#111114]">{next.amountText}</span> : null}
        </div>
        {next ? (
          <>
            <p className="mt-1 text-[12.5px] text-[#55555E]">{next.periodText}</p>
            <ol className="mt-3 flex items-center gap-2" aria-label="Payout Status">
              {next.steps.map((s, i) => (
                <li key={s.label} className="flex flex-1 items-center gap-2">
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${s.done ? "text-white" : s.current ? "bg-[#111114] text-white" : "bg-[#EDEDF0] text-[#8A8A93]"}`} style={s.done ? { backgroundColor: STATUS_COLORS.green } : undefined}>{i + 1}</span>
                  <span className={`text-[12.5px] ${s.current ? "font-semibold text-[#111114]" : "text-[#55555E]"}`}>{s.label}</span>
                  {i < next.steps.length - 1 ? <span className="h-px flex-1 bg-[#EDEDF0]" /> : null}
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[11.5px] text-[#8A8A93]">Payouts are sent after each period closes. Banks can take a few business days.</p>
          </>
        ) : (
          <p className="mt-1 text-[12.5px] text-[#55555E]" data-testid="owner-next-payout-empty">No Payout Pending</p>
        )}
      </div>
    </section>
  );
}

function Thumb({ src }: { src: string | null }) {
  return src ? <img src={src} alt="" className="h-6 w-9 shrink-0 rounded object-cover" /> : <span className="h-6 w-9 shrink-0 rounded bg-[#EDEDF0]" />;
}

function Legend({ label, help, color, value }: { label: string; help: string; color: string; value: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-3 py-3.5 text-center sm:min-w-[130px]">
      <div className="flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-[#55555E]">
        <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
        <span className="whitespace-nowrap">{label}</span>
        <Tooltip open={open} onOpenChange={setOpen}>
          <TooltipTrigger asChild>
            <button type="button" aria-label={`What Is ${label}`} onClick={() => setOpen((v) => !v)} className="grid h-[15px] w-[15px] place-items-center rounded-full border border-[#B4B4BC] text-[10px] font-bold leading-none text-[#9A9AA3]">?</button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-[260px] rounded-xl border-[#D6D6DB] px-4 py-3 text-[12.5px] leading-[18px] text-[#111114] shadow-lg">
            <div className="font-semibold">{label}</div>
            <div className="mt-1 text-[#55555E]">{help}</div>
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#111114]">{value}</div>
    </div>
  );
}
