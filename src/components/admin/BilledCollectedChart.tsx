import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
} from "recharts";
import { fmtDate } from "@/lib/date-format";
import { STATUS_COLORS } from "@/lib/status-colors";
import { axisDollars, billedCollectedScale, seriesLabel, type WeekPoint } from "@/lib/overview-weekly-revenue";

function usd(n: number) {
  return n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
const shortDate = (iso: string) => fmtDate(iso);

/** Bar fill, also used for the Billed legend dot. Dark enough to read on white. */
export const BILLED_FILL = STATUS_COLORS.grayLight;

/**
 * Billed bars and the Collected line share ONE y-axis (yAxisId "usd") that
 * starts at $0, with round ticks, so every bar is as tall as its dollars
 * (t861u). The tooltip names each row from its dataKey.
 */
export function BilledCollectedChart({ weekly }: { weekly: WeekPoint[] }) {
  const scale = billedCollectedScale(weekly);
  return (
    <div className="h-[240px] -mx-2">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={weekly} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#EDEDF0" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: "#9A9AA3", fontSize: 10 }}
            tickLine={false}
            axisLine={{ stroke: "#EDEDF0" }}
            interval={0}
          />
          <YAxis
            yAxisId="usd"
            domain={[0, scale.max]}
            ticks={scale.ticks}
            allowDataOverflow={false}
            tick={{ fill: "#9A9AA3", fontSize: 10 }}
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={(v) => axisDollars(Number(v))}
          />
          <Tooltip
            contentStyle={{
              background: "#fff",
              border: "1px solid #EDEDF0",
              borderRadius: 8,
              fontSize: 12,
            }}
            labelFormatter={(label: any, items: any) => {
              const w = items?.[0]?.payload as WeekPoint | undefined;
              return w ? `Week Of ${shortDate(w.iso)}${w.current ? " (Through Today)" : ""}` : String(label);
            }}
            itemStyle={{ color: "#111114" }}
            formatter={(v: any, _name: any, item: any) => [usd(Number(v)), seriesLabel(item?.dataKey ?? _name)]}
          />
          <Legend
            wrapperStyle={{ fontSize: 11 }}
            iconType="circle"
            formatter={(value: any) => <span style={{ color: "#55555E" }}>{value}</span>}
          />
          <Bar
            yAxisId="usd"
            dataKey="billed"
            name="Billed"
            fill={BILLED_FILL}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
          />
          <Line
            yAxisId="usd"
            type="linear"
            dataKey="collected"
            name="Collected"
            stroke={STATUS_COLORS.green}
            strokeWidth={2.5}
            dot={{ r: 2.5, fill: STATUS_COLORS.green, strokeWidth: 0 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
