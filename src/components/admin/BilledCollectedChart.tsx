import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { HoverBand } from "@/components/chart-hover";
import { fmtDate } from "@/lib/date-format";
import { axisDollars, billedCollectedScale, type WeekPoint } from "@/lib/overview-weekly-revenue";

function usd(n: number) {
  return n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
const shortDate = (iso: string) => fmtDate(iso);

/** Billed bars. A neutral gray, darker than the Earnings Upcoming series, so the two charts do not share a color. */
export const BILLED_FILL = "#8A8A93";
/** Same green the Earnings chart uses for collected rent. */
export const COLLECTED_STROKE = "#16A34A";

const WEEK_SERIES = ["billed", "collected"] as const;

/**
 * Billed bars and the Collected line share ONE y-axis (yAxisId "usd") that
 * starts at $0, with round ticks, so every bar is as tall as its dollars
 * (t861u). The tooltip names Billed and Collected from those keys.
 */
export function BilledCollectedChart({ weekly }: { weekly: WeekPoint[] }) {
  const scale = billedCollectedScale(weekly);
  return (
    <div>
      <div className="h-[260px] w-full sm:h-[300px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={weekly} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="#EDEDF0" />
            <XAxis
              dataKey="label"
              interval={0}
              tickLine={false}
              axisLine={{ stroke: "#EDEDF0" }}
              tick={{ fontSize: 11, fill: "#55555E" }}
            />
            <YAxis
              yAxisId="usd"
              domain={[0, scale.max]}
              ticks={scale.ticks}
              allowDataOverflow={false}
              width={44}
              tickFormatter={(v) => axisDollars(Number(v))}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10.5, fill: "#8A8A93" }}
            />
            <Tooltip cursor={<HoverBand series={WEEK_SERIES} />} content={<WeekTip />} />
            <Bar
              yAxisId="usd"
              dataKey="billed"
              name="Billed"
              fill={BILLED_FILL}
              radius={[3, 3, 0, 0]}
              maxBarSize={56}
              isAnimationActive={false}
            />
            <Line
              yAxisId="usd"
              type="linear"
              dataKey="collected"
              name="Collected"
              stroke={COLLECTED_STROKE}
              strokeWidth={2.5}
              dot={{ r: 2.5, fill: COLLECTED_STROKE, strokeWidth: 0 }}
              activeDot={{ r: 3.5, fill: COLLECTED_STROKE, strokeWidth: 0 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2" data-testid="billed-collected-legend">
        <LegendSwatch color={BILLED_FILL} label="Billed" />
        <LegendSwatch color={COLLECTED_STROKE} label="Collected" />
      </div>
    </div>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5 text-[12px] font-medium text-[#55555E]">
      <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
      <span className="whitespace-nowrap">{label}</span>
    </div>
  );
}

function WeekTip({ active, payload }: { active?: boolean; payload?: { payload?: WeekPoint }[] }) {
  const week = payload?.[0]?.payload;
  if (!active || !week || (week.billed === 0 && week.collected === 0)) return null;
  const title = week.current ? "This Week, Through Today" : `Week Of ${shortDate(week.iso)}`;
  return (
    <div className="min-w-[190px] rounded-xl bg-[#111114] px-3.5 py-3 text-[12.5px] leading-[18px] text-white shadow-lg" data-testid="billed-collected-tip">
      <div className="text-[11px] tracking-[0.08em] text-white/60">{title}</div>
      <div className="mb-2 mt-0.5 text-[20px] font-bold tabular-nums">{usd(week.collected)}</div>
      <div className="flex justify-between gap-4"><span>Billed</span><b className="tabular-nums">{usd(week.billed)}</b></div>
      <div className="flex justify-between gap-4"><span>Collected</span><b className="tabular-nums">{usd(week.collected)}</b></div>
    </div>
  );
}
