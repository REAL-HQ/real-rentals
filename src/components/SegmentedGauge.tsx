import { cn } from "@/lib/utils";

/** Rounded rectangles in the semicircle. 13 keeps a gap without looking sparse. */
export const GAUGE_SEGMENTS = 13;

const THRESHOLDS = { good: 70, warn: 40 } as const;

export type GaugeTone = "good" | "warn" | "bad";

/** How many segments are filled. 0 stays empty; any positive value shows at least one. */
export function filledSegmentCount(value: number | null | undefined, segments = GAUGE_SEGMENTS): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return segments;
  return Math.max(1, Math.round((Math.min(100, value) / 100) * segments));
}

/**
 * Green at 70 and above, amber from 40, red below that.
 * A missing value stays green so an empty gauge is not a failure.
 */
export function gaugeTone(value: number | null | undefined, thresholds: { good: number; warn: number } = THRESHOLDS): GaugeTone {
  if (value == null || !Number.isFinite(value)) return "good";
  if (value >= thresholds.good) return "good";
  if (value >= thresholds.warn) return "warn";
  return "bad";
}

const FILL: Record<GaugeTone, string> = {
  good: "var(--success)",
  warn: "var(--warning)",
  bad: "var(--destructive)",
};
const TRACK: Record<GaugeTone, string> = {
  good: "var(--success-soft)",
  warn: "var(--warning-soft)",
  bad: "var(--danger-soft)",
};

const SIZE = {
  sm: { box: "w-[112px]", number: "text-[22px]", label: "text-[11px]" },
  md: { box: "w-[172px]", number: "text-[32px]", label: "text-[12px]" },
  lg: { box: "w-[228px]", number: "text-[42px]", label: "text-[13px]" },
} as const;

export type GaugeSize = keyof typeof SIZE;

const CX = 100;
const CY = 104;
const MID_R = 78;
const THICK = 14;
const LEN = 22;

function segmentGeometry(index: number, count: number) {
  const theta = Math.PI - (index + 0.5) * (Math.PI / count);
  return {
    x: CX + MID_R * Math.cos(theta),
    y: CY - MID_R * Math.sin(theta),
    deg: ((Math.PI / 2 - theta) * 180) / Math.PI,
  };
}

/**
 * Semicircle of rounded-rectangle segments. The percentage sits in the arc
 * and the label sits under it. Flat token colors only.
 */
export function SegmentedGauge({
  value,
  label,
  size = "md",
  tone,
  className,
}: {
  /** 0–100. Null renders an empty gauge and an em dash. */
  value: number | null | undefined;
  /** Title Case label under the arc. */
  label: string;
  size?: GaugeSize;
  /** Overrides the 70 / 40 threshold colors. */
  tone?: GaugeTone;
  className?: string;
}) {
  const known = value != null && Number.isFinite(value);
  const shown = known ? Math.round(Math.min(100, Math.max(0, value))) : null;
  const resolved = tone ?? gaugeTone(value);
  const filled = filledSegmentCount(shown);
  const look = SIZE[size];
  const text = shown == null ? "Unavailable" : `${shown}% ${label}`;

  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown ?? undefined}
      aria-valuetext={text}
      data-testid="segmented-gauge"
      data-gauge-tone={resolved}
      data-gauge-value={shown ?? ""}
      className={cn("inline-flex flex-col items-center", className)}
    >
      <div className={cn("relative", look.box)}>
        <svg viewBox="0 0 200 118" className="block h-auto w-full" aria-hidden="true">
          {Array.from({ length: GAUGE_SEGMENTS }, (_, index) => {
            const seg = segmentGeometry(index, GAUGE_SEGMENTS);
            const on = index < filled;
            return (
              <g key={index} transform={`translate(${seg.x} ${seg.y}) rotate(${seg.deg})`}>
                <rect
                  x={-THICK / 2}
                  y={-LEN / 2}
                  width={THICK}
                  height={LEN}
                  rx={3.2}
                  fill={on ? FILL[resolved] : TRACK[resolved]}
                />
              </g>
            );
          })}
        </svg>
        <div
          aria-hidden="true"
          className={cn(
            "absolute inset-x-0 top-[58%] text-center font-semibold tabular-nums leading-none tracking-tight text-foreground",
            look.number,
          )}
        >
          {shown == null ? "—" : `${shown}%`}
        </div>
      </div>
      <div aria-hidden="true" className={cn("mt-0.5 text-center font-medium leading-tight text-muted-foreground", look.label)}>
        {label}
      </div>
    </div>
  );
}
