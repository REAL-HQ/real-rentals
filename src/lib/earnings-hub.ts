import { STATUS_COLORS } from "@/lib/status-colors";
import { ZERO_PARTS, earningsMetrics, type EarningsMetrics } from "@/lib/earnings-metrics";

/**
 * Earnings hub header money math (Dolmar t980u, Dec 4 2026). The one place
 * that turns Owner P&L income lines into the year headline, the monthly
 * stacked chart and the legend totals. Later steps (owner portal, history)
 * reuse it so every earnings number agrees.
 *
 * Only "counted" lines are earnings. Those are the lines whose sum is the
 * Owner P&L revenue: verified Stripe charges plus recorded non-Stripe
 * payments, deposits never included. No Vehicle, Held Funds and Unmatched
 * lines are left out, the same as the Revenue card. Amounts are whole cents.
 */

export type EarningsBucket = "rent" | "reservation" | "reimbursements" | "other";

/** Company costs only: the red chart series. Incidentals (renter payments) is the blue series. */
export const EXPENSES_HELP = "Costs to run the fleet, like maintenance and repairs.";

/** Toll, damage, and fee payments billed back to renters. The blue chart series. Only our fee on a pass-through toll or ticket counts. */
export const INCIDENTALS_HELP = "Tolls, damage and fees billed back to renters.";

export const EARNINGS_BUCKETS: readonly { id: EarningsBucket; label: string; color: string; help: string }[] = [
  // Shared palette: Rent green, Reservations gray, Incidentals blue, Other light gray.
  { id: "rent", label: "Rent", color: STATUS_COLORS.green, help: "Rent collected this period." },
  { id: "reservation", label: "Reservations", color: STATUS_COLORS.gray, help: "Reservation Fees collected this period." },
  { id: "reimbursements", label: "Incidentals", color: STATUS_COLORS.blue, help: INCIDENTALS_HELP },
  { id: "other", label: "Other", color: STATUS_COLORS.grayLight, help: "Late fees and other renter charges." },
];

/**
 * Transaction History CSV By Rental (plan step 3). One row per renter and
 * vehicle (the rental), counted lines only, split into the same buckets as the
 * hub chart so the two always agree. Amounts in dollars with cents.
 */
export function historyByRentalRows(lines: readonly {
  date: string;
  amountCents: number;
  category: string;
  status: string;
  vehicleId: string | null;
  vehicleLabel?: string | null;
  driverId?: string | null;
  renterName?: string | null;
  refundedCents?: number | null;
}[]): (string | number)[][] {
  type Row = { renter: string; vehicle: string; first: string; last: string; count: number; b: Record<EarningsBucket, number>; refunds: number };
  const map = new Map<string, Row>();
  for (const l of lines) {
    if (l.status !== "counted" || !Number.isSafeInteger(l.amountCents)) continue;
    const key = `${l.driverId ?? l.renterName ?? ""}|${l.vehicleId ?? ""}`;
    const r = map.get(key) ?? map.set(key, {
      renter: l.renterName || "No Renter",
      vehicle: l.vehicleLabel || "No Vehicle",
      first: l.date,
      last: l.date,
      count: 0,
      b: { rent: 0, reservation: 0, reimbursements: 0, other: 0 },
      refunds: 0,
    }).get(key)!;
    r.count += 1;
    if (l.date < r.first) r.first = l.date;
    if (l.date > r.last) r.last = l.date;
    r.b[earningsBucket(l.category)] += l.amountCents;
    r.refunds += Math.max(0, l.refundedCents ?? 0);
  }
  const d = (c: number) => (c / 100).toFixed(2);
  const head = ["Renter", "Vehicle", "First Payment", "Last Payment", "Payments", ...EARNINGS_BUCKETS.map((b) => b.label), "Refunds", "Total"];
  const rows = [...map.values()].sort((a, b) => b.last.localeCompare(a.last) || a.renter.localeCompare(b.renter));
  const out: (string | number)[][] = [head];
  const sum = { b: { rent: 0, reservation: 0, reimbursements: 0, other: 0 } as Record<EarningsBucket, number>, refunds: 0, count: 0 };
  for (const r of rows) {
    const gross = EARNINGS_BUCKETS.reduce((s, b) => s + r.b[b.id], 0);
    out.push([r.renter, r.vehicle, formatEarningsDate(r.first), formatEarningsDate(r.last), r.count, ...EARNINGS_BUCKETS.map((b) => d(r.b[b.id])), d(r.refunds), d(gross - r.refunds)]);
    for (const b of EARNINGS_BUCKETS) sum.b[b.id] += r.b[b.id];
    sum.refunds += r.refunds;
    sum.count += r.count;
  }
  const grossAll = EARNINGS_BUCKETS.reduce((s, b) => s + sum.b[b.id], 0);
  out.push(["Total", "", "", "", sum.count, ...EARNINGS_BUCKETS.map((b) => d(sum.b[b.id])), d(sum.refunds), d(grossAll - sum.refunds)]);
  return out;
}

export const REFUNDS_HELP = "Money returned to renters.";

/**
 * Plan step 2: money not collected yet. Shown in the chart and legend, never in
 * the headline. Overdue was Missed in the plan (Dolmar t983u: say Overdue).
 */
export type OutlookSeries = "upcoming" | "overdue";
export const OUTLOOK_SERIES: readonly { id: OutlookSeries; label: string; color: string; help: string }[] = [
  // Shared palette: Upcoming yellow; Overdue is the app's only orange.
  { id: "upcoming", label: "Upcoming", color: STATUS_COLORS.yellow, help: "Rent scheduled but not collected yet." },
  { id: "overdue", label: "Overdue", color: STATUS_COLORS.orange, help: "Rent past due on current rentals." },
];

/**
 * Company expenses on the chart: the red segment stacked on top of Actual Net.
 * Always plotted as a positive amount above $0.
 */
export const EXPENSES_SERIES = {
  id: "expenses",
  label: "Expenses",
  color: STATUS_COLORS.red,
  help: EXPENSES_HELP,
} as const;

/** Collected minus Expenses: what the month has actually netted. Tagged "so far" while the month is still running. */
export const ACTUAL_NET_LABEL = "Actual Net";
/** Chart legend help for the green Actual Net segment. One short sentence, no figures. */
export const ACTUAL_NET_HELP = "Collected minus Expenses for this period.";

/** Green Actual Net at the bottom of each month or week bar. */
export const ACTUAL_NET_SERIES = {
  id: "actualNetBar",
  label: ACTUAL_NET_LABEL,
  color: STATUS_COLORS.green,
  help: ACTUAL_NET_HELP,
} as const;

/** Collected buckets stay on the row for the tooltip breakdown. They are not chart segments. */
export const COLLECTED_BAR_SEGMENTS: readonly { id: EarningsBucket; label: string; color: string }[] = (["rent", "reservation", "reimbursements", "other"] as const).map((id) => {
  const bucket = EARNINGS_BUCKETS.find((b) => b.id === id)!;
  return { id, label: bucket.label, color: bucket.color };
});

export type ChartBarSegmentId = "actualNetBar" | "expensesBar" | OutlookSeries;

/**
 * Every chart series and its color. One bar per month or week, stacked upward
 * from $0: Actual Net, Expenses, Upcoming, then Overdue when it is not $0.
 */
export const MONTH_BAR_SEGMENTS: readonly { id: ChartBarSegmentId; label: string; color: string }[] = [
  { id: ACTUAL_NET_SERIES.id, label: ACTUAL_NET_SERIES.label, color: ACTUAL_NET_SERIES.color },
  { id: "expensesBar", label: EXPENSES_SERIES.label, color: EXPENSES_SERIES.color },
  ...OUTLOOK_SERIES.map((o) => ({ id: o.id, label: o.label, color: o.color })),
];

export type EarningsChartOutlook = {
  upcomingByMonth: readonly number[];
  overdueByMonth: readonly number[];
} | null;

/** One month or week on the chart. Every plotted segment is zero or positive. A flat record, as the chart needs. */
export type EarningsChartRow = {
  key: string; label: string; month: string;
  /** Collected in the month: the four collected segments added up. */
  total: number;
  rent: number; reservation: number; reimbursements: number; other: number;
  /** The month's Expenses (the shared metrics' expensesCents): positive for the tooltip. */
  expenses: number;
  /** Green bar: Math.max(0, collected - expenses). */
  actualNetBar: number;
  /** Red bar: Math.max(0, expenses), stacked on Actual Net. */
  expensesBar: number;
  upcoming: number; overdue: number;
  tipRevenue: number; tipExpenses: number; tipActualNet: number; tipProjectedRevenue: number; tipProjectedExpenses: number; tipProjectedNet: number;
};

/** The chart's rows. With the month's statement metrics the red segment is metrics.expensesCents; without them, the month's expense read. */
export function earningsChartRows(input: {
  hub: Pick<EarningsHub, "months"> | null;
  outlook: EarningsChartOutlook;
  expensesByMonth?: readonly (number | null)[] | null | undefined;
  metricsByMonth?: readonly (EarningsMetrics | null)[] | null | undefined;
}): EarningsChartRow[] {
  return (input.hub?.months ?? []).map((m, i) => {
    const upcoming = input.outlook?.upcomingByMonth[i] ?? 0;
    const overdue = input.outlook?.overdueByMonth[i] ?? 0;
    const read = Math.max(0, input.expensesByMonth?.[i] ?? 0);
    // No statement for this month: the same formulas over what the chart itself holds.
    const metrics = input.metricsByMonth?.[i] ?? earningsMetrics({ ...ZERO_PARTS, collectedCents: m.totalCents, companyCents: read, upcomingCents: upcoming, overdueCents: overdue });
    const collected = metrics.revenueCents;
    const expensesBar = expensesBarCents(metrics.expensesCents);
    return {
      tipRevenue: collected,
      tipExpenses: metrics.expensesCents,
      tipActualNet: metrics.actualNetCents,
      tipProjectedRevenue: metrics.projectedRevenueCents,
      tipProjectedExpenses: metrics.projectedExpensesCents,
      tipProjectedNet: metrics.projectedNetCents,
      key: m.month,
      label: m.label,
      month: m.month,
      total: m.totalCents,
      rent: m.buckets.rent,
      reservation: m.buckets.reservation,
      reimbursements: m.buckets.reimbursements,
      other: m.buckets.other,
      upcoming: Math.max(0, upcoming),
      overdue: Math.max(0, overdue),
      expenses: expensesBar,
      actualNetBar: actualNetBarCents(collected, expensesBar),
      expensesBar,
    };
  });
}

/**
 * Which bars the Earnings chart draws (Dolmar, Jan 1 2027: "dont show bars for the entire year unless
 * 'all months' is selected. by default, only show the current and past months, not future. so when feb is
 * selected, show Jan also"; and "dont put it in the middle...put it in the first column where that month belongs").
 *
 * Every slot stays on the axis, so each bar keeps its own month's (or week's) column and every label stays.
 * Month view: a selected month ("YYYY-MM") draws bars for January of that year through the selected month;
 * the later months of that year stay as empty slots with no bar. The default is the current month, so no
 * future month draws a bar. All Months (null) draws every month, as before.
 * Week view: the selected week (its Sunday, "YYYY-MM-DD") draws bars for the chart's weeks up to that week;
 * later weeks stay as empty slots.
 * All Years draws months of several years with no month selected, so it is unchanged.
 * An emptied slot has every figure at 0, so it draws no bar, no hover band and no tooltip.
 */
export function earningsChartVisibleRows<T extends { key: string }>(rows: readonly T[], selected: string | null | undefined): T[] {
  if (!selected) return [...rows];
  const month = /^\d{4}-\d{2}$/.test(selected);
  const week = /^\d{4}-\d{2}-\d{2}$/.test(selected);
  if (!month && !week) return [...rows];
  const year = selected.slice(0, 4);
  const hidden = (key: string) =>
    month
      ? key.length === 7 && key.slice(0, 4) === year && key > selected
      : key.length === 10 && key > selected;
  return rows.map((row) => {
    if (!hidden(row.key)) return row;
    const empty: Record<string, unknown> = { ...(row as Record<string, unknown>) };
    for (const [field, value] of Object.entries(empty)) if (typeof value === "number") empty[field] = 0;
    return empty as T;
  });
}

/** Green Actual Net segment: never negative. A loss month draws $0 here. */
export function actualNetBarCents(collectedCents: number, expensesCents: number): number {
  return Math.max(0, collectedCents - Math.max(0, expensesCents));
}

/** Red Expenses segment: the cost itself, always upward from the green segment or from $0. */
export function expensesBarCents(expensesCents: number): number {
  return Math.max(0, expensesCents);
}

/** Collected stacked height: Rent + Reservations + Incidentals + Other. Used by the tooltip, not the bar. */
export function chartCollectedCents(row: Pick<EarningsChartRow, EarningsBucket>): number {
  return COLLECTED_BAR_SEGMENTS.reduce((sum, segment) => sum + Math.max(0, row[segment.id]), 0);
}

/** Upcoming + Overdue stacked height, on top of Actual Net and Expenses in the same bar. */
export function chartOutlookCents(row: Pick<EarningsChartRow, OutlookSeries>): number {
  return OUTLOOK_SERIES.reduce((sum, series) => sum + Math.max(0, row[series.id]), 0);
}

/**
 * The top of a month's single bar: Actual Net + Expenses + Upcoming + Overdue.
 * Every segment is zero or positive, so the axis never goes below $0.
 */
export function chartBarTopCents(row: Pick<EarningsChartRow, ChartBarSegmentId>): number {
  return Math.max(0, row.actualNetBar) + Math.max(0, row.expensesBar) + chartOutlookCents(row);
}

/** The bottom of a month's single bar: always $0. */
export function chartBarBottomCents(_row?: Pick<EarningsChartRow, "expenses" | "expensesBar" | "actualNetBar">): number {
  return 0;
}

/** The topmost non-zero stacked segment, so only that piece gets rounded top corners. */
export function chartTopSegment(row: Pick<EarningsChartRow, ChartBarSegmentId>): ChartBarSegmentId | null {
  for (let i = MONTH_BAR_SEGMENTS.length - 1; i >= 0; i--) {
    const id = MONTH_BAR_SEGMENTS[i]!.id;
    if (Math.max(0, row[id]) > 0) return id;
  }
  return null;
}

/** The month's full expected amount. */
export const PROJECTED_REVENUE_LABEL = "Projected Revenue";
export const PROJECTED_REVENUE_HELP = "Collected + Upcoming + Overdue for the month";

/** The hover overlay's bottom line: what the month is expected to net. */
export const PROJECTED_NET_LABEL = "Projected Net";
export const PROJECTED_NET_HELP = "Projected Revenue \u2212 Expenses for the month";
/** A month not started yet: its fixed costs are counted too. */
export const PROJECTED_NET_HELP_AHEAD = "Projected Revenue \u2212 Projected Expenses for the month";
/** Expenses plus the fixed costs of a month not started yet. Shown only when the two differ. */
export const PROJECTED_EXPENSES_LABEL = "Projected Expenses";

/**
 * The three month figures below are earnings-metrics.ts's formulas (the one definition), called with
 * a month's amounts. They hold no arithmetic of their own.
 */
const monthFigures = (input: { collectedCents: number; upcomingCents?: number; overdueCents?: number; expensesCents?: number }) => {
  const part = (value: number | undefined) => (value !== undefined && Number.isSafeInteger(value) ? value : 0);
  return earningsMetrics({ ...ZERO_PARTS, collectedCents: part(input.collectedCents), companyCents: part(input.expensesCents), upcomingCents: part(input.upcomingCents), overdueCents: part(input.overdueCents) });
};

/** Projected Net for one month with no fixed costs ahead: Collected + Upcoming + Overdue - Expenses, whole cents. */
export function projectedNetCents(input: { collectedCents: number; upcomingCents: number; overdueCents: number; expensesCents: number }): number {
  return monthFigures(input).projectedNetCents;
}

/** Actual Net for one month: Collected - Expenses, whole cents. */
export function actualNetCents(input: { collectedCents: number; expensesCents: number }): number {
  return monthFigures(input).actualNetCents;
}

/** A cost printed as a negative: "\u2212$814". $0 stays "$0". */
export function formatNegative(cents: number): string {
  const amount = Math.abs(cents);
  return amount === 0 ? formatEarnings(0) : `\u2212${formatEarnings(amount)}`;
}

/** Collected + Upcoming + Overdue for one month, whole cents. */
export function projectedRevenueCents(input: { collectedCents: number; upcomingCents: number; overdueCents: number }): number {
  return monthFigures(input).projectedRevenueCents;
}

/**
 * Expenses for each month of a year, Jan through Dec, whole cents. The same
 * parts the Expenses card adds: operating expenses, Fixed Costs (reserve
 * excluded) and Stripe fees from the Owner P&L, plus toll and ticket bills
 * from the Expenses ledger. A month whose P&L part did not load is null. A
 * missing toll read counts as $0, the same as the card.
 */
export function monthlyExpenseCents(input: {
  year: number;
  /** Several years in a row (All Years): Jan through Dec of each. Omit for the one `year`. */
  years?: readonly number[];
  expenseMonths: readonly { month: string; expensesCents: number | null }[] | null | undefined;
  tollsByMonth?: Readonly<Record<string, number>> | null;
}): (number | null)[] {
  const byMonth = new Map((input.expenseMonths ?? []).map((row) => [row.month, row.expensesCents]));
  return earningsChartMonths(input.years?.length ? input.years : [input.year]).map((key) => {
    const tolls = input.tollsByMonth?.[key];
    const tollCents = tolls != null && Number.isSafeInteger(tolls) ? tolls : 0;
    if (!byMonth.has(key)) return tollCents;
    const base = byMonth.get(key);
    return base == null ? null : base + tollCents;
  });
}

/** The note under the legend (plan upgrade 6): why the chart is not a tax total. */
export const CHART_NOTE = "Money collected this period, after refunds.";

export const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Every month of the given years, in order, as YYYY-MM. One year is its 12 months; All Years is each year end to end. */
export function earningsChartMonths(years: readonly number[]): string[] {
  return years.flatMap((year) => MONTH_LABELS.map((_, i) => `${year}-${String(i + 1).padStart(2, "0")}`));
}

/**
 * The years All Years draws: from the first year that has any counted income or expense through
 * the current year. With no data yet it is the current year alone.
 */
export function earningsChartYears(input: { today: string; lineDates: readonly string[]; expenseMonths?: readonly { month: string; expensesCents: number | null }[] | null }): number[] {
  const thisYear = Number(input.today.slice(0, 4));
  if (!Number.isInteger(thisYear)) return [];
  let first = thisYear;
  for (const date of input.lineDates) {
    const year = Number(date.slice(0, 4));
    if (Number.isInteger(year) && year >= 2000 && year < first) first = year;
  }
  for (const row of input.expenseMonths ?? []) {
    const year = Number(row.month.slice(0, 4));
    if (row.expensesCents && Number.isInteger(year) && year >= 2000 && year < first) first = year;
  }
  const out: number[] = [];
  for (let year = first; year <= thisYear; year++) out.push(year);
  return out;
}

/**
 * A stored type "fee" that is actually one-day (or weekly) rent paid by a
 * Payment Link. Identified only by the rent reasons the linker writes
 * (daily_50, daily_rent, weekly_rent, pickup_balance, rent) or the
 * descriptions "Rent for YYYY-MM-DD" and "daily rent". A bare fee, a toll,
 * or a cleaning link stays Incidentals.
 */
const RENT_FEE_REASONS = new Set(["rent", "daily_50", "daily_rent", "weekly_rent", "pickup_balance"]);
export function isOneDayRentFee(row: { type?: unknown; reason?: unknown }): boolean {
  if (String(row.type ?? "").trim().toLowerCase() !== "fee") return false;
  const reason = String(row.reason ?? "").trim().toLowerCase();
  if (RENT_FEE_REASONS.has(reason)) return true;
  if (reason === "daily rent") return true;
  return /^rent for \d{4}-\d{2}-\d{2}$/.test(reason);
}

/** Payment category (lib/payment-category.ts) to chart bucket. */
export function earningsBucket(category: string | null | undefined): EarningsBucket {
  switch ((category ?? "").trim().toLowerCase()) {
    case "rent": return "rent";
    case "reservation": return "reservation";
    case "toll":
    case "damage":
    case "fee": return "reimbursements";
    default: return "other";
  }
}

export type EarningsHubLine = {
  date: string;
  amountCents: number;
  category: string;
  status: string;
  vehicleId: string | null;
};

export type EarningsBucketCents = Record<EarningsBucket, number>;

export type EarningsHubMonth = {
  /** YYYY-MM */
  month: string;
  label: string;
  totalCents: number;
  buckets: EarningsBucketCents;
};

export type EarningsHub = {
  year: number;
  months: EarningsHubMonth[];
  totals: EarningsBucketCents;
  /** Counted income for the year, before refunds. Equals Owner P&L revenue. */
  grossCents: number;
  refundsCents: number;
  /** The headline: gross minus refunds. */
  earnedCents: number;
  /** First Eastern Time day with counted income this year, or null. */
  firstDate: string | null;
  lineCount: number;
};

const emptyBuckets = (): EarningsBucketCents => ({ rent: 0, reservation: 0, reimbursements: 0, other: 0 });

/**
 * Bucket counted lines by month and category for one calendar year. A
 * vehicle id narrows to that car (the read is already filtered; this keeps
 * the helper honest if it is not). Lines outside the year are ignored.
 */
export function buildEarningsHub(input: {
  year: number;
  /** Several years in a row (All Years). Omit for the one `year`. */
  years?: readonly number[];
  lines: readonly EarningsHubLine[];
  refundsCents?: number | null;
  vehicleId?: string | null;
}): EarningsHub {
  const { year } = input;
  const years = input.years?.length ? input.years : [year];
  const months: EarningsHubMonth[] = earningsChartMonths(years).map((month) => ({
    month,
    label: MONTH_LABELS[Number(month.slice(5, 7)) - 1] ?? "",
    totalCents: 0,
    buckets: emptyBuckets(),
  }));
  const indexByMonth = new Map(months.map((month, index) => [month.month, index]));
  const totals = emptyBuckets();
  let grossCents = 0;
  let firstDate: string | null = null;
  let lineCount = 0;
  for (const line of input.lines) {
    if (line.status !== "counted") continue;
    if (input.vehicleId && line.vehicleId !== input.vehicleId) continue;
    if (!Number.isSafeInteger(line.amountCents)) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(line.date ?? "");
    if (!m) continue;
    const index = indexByMonth.get(line.date.slice(0, 7));
    const month = index === undefined ? undefined : months[index];
    if (!month) continue;
    const bucket = earningsBucket(line.category);
    month.buckets[bucket] += line.amountCents;
    month.totalCents += line.amountCents;
    totals[bucket] += line.amountCents;
    grossCents += line.amountCents;
    lineCount += 1;
    if (!firstDate || line.date < firstDate) firstDate = line.date;
  }
  const refundsCents = Math.max(0, Math.round(input.refundsCents ?? 0));
  return { year, months, totals, grossCents, refundsCents, earnedCents: grossCents - refundsCents, firstDate, lineCount };
}

/** Eastern Time days the year covers: Jan 1 through Dec 31, or through today for the current year. Null for a future year. */
export function earningsYearWindow(year: number, today: string): { from: string; through: string } | null {
  if (!Number.isInteger(year) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const from = `${year}-01-01`;
  const end = `${year}-12-31`;
  if (from > today) return null;
  return { from, through: end < today ? end : today };
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Last calendar day of a month, YYYY-MM-DD. Month is 1 through 12. */
export function earningsMonthEnd(year: number, month: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/**
 * Days the Earnings hub period covers.
 * All Months (month null): Jan 1 through today for the current year, or through Dec 31 for a past year.
 * A month (1 through 12): the 1st through that month's last day, including a last day that is still ahead of today.
 * Null for a future year, a bad date, or a month outside 1 through 12.
 */
export function earningsPeriodWindow(year: number, month: number | null, today: string): { from: string; through: string } | null {
  if (month == null) return earningsYearWindow(year, today);
  if (!YMD.test(today)) return null;
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const through = earningsMonthEnd(year, month);
  if (!through || !YMD.test(from) || `${year}-01-01` > today) return null;
  return { from, through };
}

/**
 * The same window, capped so Accounting can store it as a custom range.
 * A custom through date after today is refused by resolvePnlRange, so an open
 * month runs from the 1st through today. A finished month is unchanged.
 * Null when the month has not started (its 1st is still after today).
 */
export function earningsAccountingWindow(window: { from: string; through: string } | null, today: string): { from: string; through: string } | null {
  if (!window || !YMD.test(window.from) || !YMD.test(window.through) || !YMD.test(today)) return null;
  if (window.from > window.through) return null;
  if (window.from > today) return null;
  return { from: window.from, through: window.through < today ? window.through : today };
}

/**
 * Read a hub year and month back from a from/through pair.
 * A year window (Jan 1 through Dec 31, or Jan 1 through today) is All Months.
 * A calendar month (the 1st through its last day, or the 1st through today while today is still in that month) is that month.
 * Anything else is null. The caller snaps that to All Months so the hub and the Filters cannot disagree.
 * In January the year-to-date window and the January window are the same days, so the year wins.
 */
export function earningsSelectionFromRange(from: string, through: string, today: string): { year: number; month: number | null } | null {
  if (!YMD.test(from) || !YMD.test(through) || !YMD.test(today) || from > through) return null;
  const year = Number(from.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  const yearWindow = earningsYearWindow(year, today);
  if (yearWindow && from === yearWindow.from && through === yearWindow.through) return { year, month: null };
  if (from === `${year}-01-01` && through === `${year}-12-31`) return { year, month: null };
  if (from.slice(8) !== "01" || through.slice(0, 4) !== String(year)) return null;
  const month = Number(from.slice(5, 7));
  const last = earningsMonthEnd(year, month);
  if (!last || from.slice(0, 7) !== last.slice(0, 7)) return null;
  if (through === last) return { year, month };
  if (through === today && today >= from && today <= last) return { year, month };
  return null;
}

export type EarningsHubScope = { year: number; month: number | null; vehicleId: string };

/**
 * Hub Year, Month and Vehicle for the filters currently on the page.
 * No period in the address (the accounting default) opens All Months of this year.
 * A range that is one month or one year is that period. Any other range snaps to
 * All Months of the year it starts in, and the page rewrites the filters to that
 * window. That is the whole consistency rule: the hub can only show a year or a
 * month, so the Filters period is always one of those after it is applied.
 */
export function adoptEarningsScope(input: {
  today: string;
  implicitDefault: boolean;
  vehicleId: string;
  from: string | null;
  through: string | null;
}): EarningsHubScope {
  const thisYear = Number(input.today.slice(0, 4));
  const vehicleId = input.vehicleId || "";
  if (!Number.isInteger(thisYear)) return { year: 0, month: null, vehicleId };
  if (input.implicitDefault) return { year: thisYear, month: null, vehicleId };
  if (input.from && input.through) {
    const selection = earningsSelectionFromRange(input.from, input.through, input.today);
    if (selection) return { ...selection, vehicleId };
    const startYear = Number(input.from.slice(0, 4));
    const year = Number.isInteger(startYear) && startYear >= 2000 && startYear <= thisYear ? startYear : thisYear;
    return { year, month: null, vehicleId };
  }
  return { year: thisYear, month: null, vehicleId };
}

/** "Jan 1 – Dec 6, 2026". One date when the window is a single day. The year is written once when both days share it. */
export function formatEarningsSpan(from: string, through: string): string {
  if (!YMD.test(from) || !YMD.test(through)) return "";
  const end = formatEarningsDate(through);
  if (from === through) return end;
  if (from.slice(0, 4) === through.slice(0, 4)) {
    const start = formatEarningsDate(from).replace(new RegExp(`, ${from.slice(0, 4)}$`), "");
    return `${start} – ${end}`;
  }
  return `${formatEarningsDate(from)} – ${end}`;
}

/**
 * Every bar is drawn at full color, selected or not (Dolmar, Dec 8 2026: no pastel bars). The
 * selected month is marked only by the gray column behind it and its bold label.
 */
export const CHART_BAR_OPACITY = 1;

/** Years in the Year dropdown, newest first: this year back to the first year with records. */
export function earningsYearOptions(today: string, firstYear = 2025): number[] {
  const current = Number(today.slice(0, 4));
  if (!Number.isInteger(current)) return [];
  const out: number[] = [];
  for (let y = current; y >= Math.min(firstYear, current); y--) out.push(y);
  return out;
}

/**
 * Earnings look-ahead (Dolmar, Dec 30 2026: "how can i look ahead so i can see projected for the month(s) ahead").
 * Upcoming and the fixed costs still ahead run through Dec 31 of the year that holds today + 12 months, so the
 * Year picker lists that year and every month of it is a projection.
 */
export const EARNINGS_LOOKAHEAD_MONTHS = 12;

/** The last day projected: Dec 31 of the year holding today + 12 months ("2027-12-31" on Dec 30 2026). Null for a bad date. */
export function earningsLookaheadEnd(today: string): string | null {
  if (!YMD.test(today)) return null;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return String(year + Math.floor((month - 1 + EARNINGS_LOOKAHEAD_MONTHS) / 12)) + "-12-31";
}

/** The Earnings Overview Year list, newest first: the look-ahead years, then this year back to the first year with records. */
export function earningsPageYearOptions(today: string, firstYear = 2025): number[] {
  const end = earningsLookaheadEnd(today);
  const current = Number(today.slice(0, 4));
  const ahead: number[] = [];
  if (end && Number.isInteger(current)) for (let y = Number(end.slice(0, 4)); y > current; y--) ahead.push(y);
  return [...ahead, ...earningsYearOptions(today, firstYear)];
}

/** A round top for the chart axis, with four even steps: $10k, $2.5k ... */
export function chartScale(maxCents: number): { maxCents: number; ticks: number[] } {
  const dollars = Math.max(0, maxCents) / 100;
  if (dollars <= 0) return { maxCents: 100_000, ticks: [0, 25_000, 50_000, 75_000, 100_000] };
  const rough = dollars / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * pow).find((n) => n >= rough) ?? 10 * pow;
  const top = step * 4;
  return { maxCents: Math.round(top * 100), ticks: [0, 1, 2, 3, 4].map((i) => Math.round(step * i * 100)) };
}

/** $9,604 for the headline and legend, $9,604.46 when cents are asked for. */
export function formatEarnings(cents: number, withCents = false): string {
  const value = cents / 100;
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: withCents ? 2 : 0,
    maximumFractionDigits: withCents ? 2 : 0,
  });
}

/** Axis tick: $0, $2.5k, $10k. */
export function formatAxis(cents: number): string {
  const dollars = cents / 100;
  if (dollars === 0) return "$0";
  if (dollars < 0) return `-${formatAxis(-cents)}`;
  if (dollars >= 1000) return `$${Number((dollars / 1000).toFixed(1)).toString()}k`;
  return `$${Math.round(dollars)}`;
}

/** Dec 24, 2026 */
export function formatEarningsDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${MONTH_LABELS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

/**
 * Accounting search keys for Transaction History: the Revenue ledger for the
 * same year and vehicle. This year is YTD; an earlier year is a custom range.
 */
export function earningsHistorySearch(year: number, today: string, vehicleId?: string | null): Record<string, string | undefined> {
  const window = earningsYearWindow(year, today);
  const current = Number(today.slice(0, 4)) === year;
  return {
    view: "payments",
    sub: undefined,
    report: undefined,
    period: current || !window ? "ytd" : "custom",
    from: current || !window ? undefined : window.from,
    through: current || !window ? undefined : window.through,
    car: vehicleId || undefined,
    page: undefined,
    sort: undefined,
    dir: undefined,
    status: undefined,
  };
}
