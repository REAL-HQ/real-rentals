/**
 * Payments Month calendar, Week Total column: a Projected Net strip per week (Dolmar, Dec 30 2026).
 * The weeks of a month add up to the Earnings Projected Net for that month, All Vehicles, because
 * every amount comes from the same Earnings figures (earnings-metrics.ts buildEarningsStatement,
 * the dated outlook in earnings-outlook.ts, and the P&L's per-day breakdown):
 *
 *   Week Projected Net = Revenue on the week's days (Earnings basis: tolls and tickets count only
 *                        Real Rentals' fee, refunds taken off)
 *                      + Upcoming and Overdue due on the week's days (Earnings outlook rules)
 *                      + reimbursable toll and ticket bills (taken off Projected Expenses)
 *                      - operating vehicle expenses, Stripe fees and company tolls on the week's days
 *                      - the month's fixed costs (booked ones plus the ones ahead) spread by the
 *                        days of the month in the week.
 *
 * A look-ahead month (after the current one) uses lookaheadView: no recorded money, Upcoming from
 * the schedule, and the fixed costs ahead.
 *
 * Overdue and Upcoming sit on the week they were due when that day is inside the month. Anything
 * Earnings counts in the month that has no day inside it (Overdue carried in from an earlier month,
 * an entry with no day) goes on the week of today, or the last week of a past or future month,
 * labeled "Incl. $X Carryover". Rounding from the fixed-cost spread, and any other cent that the
 * weeks do not hold, goes on the last week so the sum equals Earnings. Pure: no database.
 */
import type { EarningsOutlook } from "./earnings-outlook";
import {
  buildEarningsStatement,
  metricsScope,
  overdueMonth,
  scopedOutlook,
} from "./earnings-metrics";
import { lookaheadView } from "./earnings-lookahead";
import { withoutVehiclePurchaseExpenses } from "./earnings-operating";
import type { OwnerPnlView } from "./owner-pnl-range";

export type WeekProjectedNetNote = { kind: "carryover"; amountCents: number; label: string };

export type WeekProjectedNet = {
  /** Sunday-start week index within the month grid, the same index as MonthWeekTotal.week. */
  week: number;
  from: string;
  through: string;
  projectedNetCents: number;
  notes: WeekProjectedNetNote[];
};

export type MonthWeekProjectedNet = {
  month: string;
  weeks: WeekProjectedNet[];
  /** Earnings Projected Net for the month, All Vehicles. */
  earningsProjectedNetCents: number;
};

type DayPoint = {
  from: string;
  revenueCents: number | null;
  expenseCents: number | null;
  fixedCents?: number;
  feesCents?: number | null;
  netCents: number | null;
};

function usdShort(cents: number): string {
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rest = abs % 100;
  const text =
    "$" + dollars.toLocaleString("en-US") + (rest ? "." + String(rest).padStart(2, "0") : "");
  return cents < 0 ? "-" + text : text;
}

function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

function weekdayOf(date: string): number {
  return new Date(date + "T12:00:00Z").getUTCDay();
}

/** Refunds on a day point: the same derivation the weekly chart uses (earnings-week-chart.ts). */
function dayRefunds(point: DayPoint): number {
  if (
    point.revenueCents === null ||
    point.expenseCents === null ||
    point.netCents === null ||
    point.feesCents == null
  )
    return 0;
  return (
    point.revenueCents -
    point.expenseCents -
    (point.fixedCents ?? 0) -
    point.feesCents -
    point.netCents
  );
}

export function buildMonthWeekProjectedNet(input: {
  /** YYYY-MM of the displayed month. */
  month: string;
  /** Eastern Time today. */
  today: string;
  /** The Earnings P&L read for the displayed month (any month), or for the current month when the displayed month is ahead. */
  view: OwnerPnlView;
  outlook: Pick<EarningsOutlook, "entries"> | null | undefined;
  tollsCents?: number | null;
  tollsByDay?: Record<string, number> | null;
}): MonthWeekProjectedNet | null {
  const { month, today } = input;
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const currentMonth = today.slice(0, 7);
  const ahead = month > currentMonth;
  const base = withoutVehiclePurchaseExpenses(input.view);
  const view = ahead ? lookaheadView(base) : base;
  const scope = metricsScope({
    year: Number(month.slice(0, 4)),
    month: Number(month.slice(5, 7)),
    week: null,
    today,
    vehicleId: "",
  });
  const statement = buildEarningsStatement({
    view,
    tollsCents: ahead ? 0 : (input.tollsCents ?? 0),
    outlook: input.outlook,
    scope,
  });
  const period = statement.period;
  if (!period) return null;

  // Week rows of the month grid.
  const n = daysInMonth(month);
  const lead = weekdayOf(month + "-01");
  const weeks: (WeekProjectedNet & { days: number; cents: number })[] = [];
  for (let d = 1; d <= n; d++) {
    const date = month + "-" + String(d).padStart(2, "0");
    const w = Math.floor((lead + d - 1) / 7);
    if (!weeks[w])
      weeks[w] = {
        week: w,
        from: date,
        through: date,
        days: 0,
        cents: 0,
        projectedNetCents: 0,
        notes: [],
      };
    weeks[w]!.through = date;
    weeks[w]!.days += 1;
  }
  const weekOfDay = (day: string) => Math.floor((lead + Number(day.slice(8, 10)) - 1) / 7);
  const inMonth = (day: string | undefined): day is string =>
    !!day &&
    day.slice(0, 7) === month &&
    Number(day.slice(8, 10)) >= 1 &&
    Number(day.slice(8, 10)) <= n;

  if (!ahead) {
    const points = (view.breakdown?.days ?? []) as DayPoint[];
    if (!points.length) return null;
    for (const p of points) {
      if (!inMonth(p.from)) continue;
      const w = weeks[weekOfDay(p.from)]!;
      w.cents += (p.revenueCents ?? 0) - dayRefunds(p) - (p.expenseCents ?? 0) - (p.feesCents ?? 0);
    }
    for (const [day, cents] of Object.entries(input.tollsByDay ?? {})) {
      if (inMonth(day) && cents) weeks[weekOfDay(day)]!.cents -= cents;
    }
  }

  // Fixed costs: booked in the month plus the ones ahead, spread by the days of the month in each week.
  const fixedAll = period.fixedCents + period.remainingFixedCents;
  let allocated = 0;
  weeks.forEach((w, i) => {
    const share =
      i === weeks.length - 1 ? fixedAll - allocated : Math.round((fixedAll * w.days) / n);
    allocated += share;
    w.cents -= share;
  });

  // Upcoming, Overdue and reimbursable bills, by the day they were due.
  let carry = 0;
  const scoped = scopedOutlook(input.outlook, scope);
  const receivables = scoped !== null;
  if (receivables) {
    for (const e of input.outlook?.entries ?? []) {
      const day = e.day ?? e.month + "-01";
      if (e.upcomingCents && e.month === month) {
        if (inMonth(e.day)) weeks[weekOfDay(e.day)]!.cents += e.upcomingCents;
        else carry += e.upcomingCents;
      }
      if (e.overdueCents && !e.closed && overdueMonth(e.month, today) === month) {
        if (e.month === month && inMonth(day)) weeks[weekOfDay(day)]!.cents += e.overdueCents;
        else carry += e.overdueCents;
      }
      if (e.reimbursableCents && !e.closed) {
        const counts = ahead
          ? e.month === month
          : e.month <= month && (!scope.fromMonth || e.month >= scope.fromMonth);
        if (!counts) continue;
        if (inMonth(day) && e.month === month) weeks[weekOfDay(day)]!.cents += e.reimbursableCents;
        else carry += e.reimbursableCents;
      }
    }
  }

  if (carry !== 0) {
    const target =
      today.slice(0, 7) === month ? weeks[weekOfDay(today)]! : weeks[weeks.length - 1]!;
    target.cents += carry;
    target.notes.push({
      kind: "carryover",
      amountCents: carry,
      label: "Incl. " + usdShort(carry) + " Carryover",
    });
  }

  // Tie to Earnings: any remaining cents (rounding) go on the last week.
  const sum = weeks.reduce((s, w) => s + w.cents, 0);
  const residual = period.projectedNetCents - sum;
  if (residual !== 0) weeks[weeks.length - 1]!.cents += residual;

  return {
    month,
    weeks: weeks.map((w) => ({
      week: w.week,
      from: w.from,
      through: w.through,
      projectedNetCents: w.cents,
      notes: w.notes,
    })),
    earningsProjectedNetCents: period.projectedNetCents,
  };
}
