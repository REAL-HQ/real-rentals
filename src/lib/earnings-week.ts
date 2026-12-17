/**
 * Earnings > Overview, Week mode (Dolmar, Dec 16 2026: "can I view this weekly also"). Pure helpers
 * for the Sunday through Saturday Eastern weeks the Revenue tab's week calendar uses
 * (week-calendar.ts revenueRange), so a week here is the same seven days there.
 *
 *   - the week window the page reads (the full week, and the part through today),
 *   - the Week dropdown's choices and the headline / date-line wording,
 *   - the weekly chart's bars (twelve weeks), and a week's slice of the shared outlook.
 *
 * The money rules are not repeated here: earnings-metrics.ts holds them, and a week is one more scope
 * for it (MetricsScope.week).
 */
import { MONTH_LABELS, type EarningsHub, type EarningsHubLine, type EarningsHubMonth } from "@/lib/earnings-hub";
import { earningsBucket } from "@/lib/earnings-hub";
import { revenueRange } from "@/lib/week-calendar";
import { addDaysISO } from "@/lib/rent-standing";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day, YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** The Sunday that starts the week holding `day`. */
export function weekStartOf(day: string): string {
  return revenueRange("week", day).from;
}

/** The Saturday that ends the week starting `start`. */
export function weekEndOf(start: string): string {
  return revenueRange("week", start).through;
}

/** The weeks shown in the chart. */
export const CHART_WEEKS = 12;

export type EarningsWeekWindow = {
  /** Sunday. */
  from: string;
  /** Saturday, even when it has not happened yet. */
  end: string;
  /** What the money reads cover: Saturday, or today for the week now running. */
  through: string;
  /** True for the week that holds today. */
  current: boolean;
};

/** A week by its Sunday. Null for a week that has not started: there is nothing to read yet. */
export function earningsWeekWindow(start: string, today: string): EarningsWeekWindow | null {
  if (!isDay(start) || !isDay(today)) return null;
  const from = weekStartOf(start);
  if (from > today) return null;
  const end = weekEndOf(from);
  return { from, end, through: end < today ? end : today, current: today <= end };
}

const short = (ymd: string) => `${MONTH_LABELS[Number(ymd.slice(5, 7)) - 1] ?? ""} ${Number(ymd.slice(8, 10))}`;

/** "Dec 13 – Dec 19": the dropdown's wording and the headline's. */
export function earningsWeekLabel(start: string): string {
  return `${short(start)} \u2013 ${short(weekEndOf(start))}`;
}

/** The headline's period: "This Week" for the week now running, else "Dec 13 – Dec 19" (with the year when it is not this year's). */
export function earningsWeekTitle(start: string, today: string): string {
  const window = earningsWeekWindow(start, today);
  if (window?.current) return "This Week";
  const year = weekEndOf(start).slice(0, 4);
  return year === today.slice(0, 4) && start.slice(0, 4) === year ? earningsWeekLabel(start) : `${earningsWeekLabel(start)}, ${year}`;
}

/** The date line under the cards: "Dec 13 – Dec 19, 2026". */
export function earningsWeekDates(start: string): string {
  return `${earningsWeekLabel(start)}, ${weekEndOf(start).slice(0, 4)}`;
}

/** The week dropdown, newest first: this week and every earlier week back to the first week of `firstYear`. */
export function earningsWeekOptions(today: string, firstYear?: number | null): { value: string; label: string }[] {
  const current = weekStartOf(today);
  const first = weekStartOf(`${Math.min(firstYear ?? Number(today.slice(0, 4)), Number(today.slice(0, 4)))}-01-01`);
  const out: { value: string; label: string }[] = [];
  for (let start = current, guard = 0; start >= first && guard < 400; start = addDaysISO(start, -7), guard++) out.push({ value: start, label: earningsWeekLabel(start) });
  return out;
}

/**
 * The year a week is filed under (Dolmar, Dec 17 2026: Week view gets the Year dropdown too): the year of its
 * last day through today, so Saturday for a finished week and today for the week now running (the same day
 * the page scope takes its month and year from). A week that crosses New Year ("Dec 27 – Jan 2") is filed
 * under the new year once it has run into it, so every week sits in exactly one year and none is lost.
 */
export function earningsWeekYear(start: string, today: string): number {
  const from = weekStartOf(start);
  const end = weekEndOf(from);
  const last = isDay(today) && today >= from && today < end ? today : end;
  return Number(last.slice(0, 4));
}

/**
 * The Week dropdown for one year, newest first: every week filed under that year (earningsWeekYear), never a
 * week after this one. This year starts at this week; an earlier year starts at its last week. A year that
 * has not started has none.
 */
export function earningsWeekOptionsForYear(year: number, today: string): { value: string; label: string }[] {
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || !isDay(today)) return [];
  const out: { value: string; label: string }[] = [];
  // The newest week that can be filed under the year is the one holding Dec 31: every later week ends in the next year.
  let start = clampWeek(String(year) + "-12-31", today);
  for (let guard = 0; guard < 60; start = addDaysISO(start, -7), guard++) {
    const filed = earningsWeekYear(start, today);
    if (filed < year) break;
    if (filed === year) out.push({ value: start, label: earningsWeekLabel(start) });
  }
  return out;
}

/** Any day inside a week, or a week's own Sunday: that week's Sunday, but never a week after today's. */
export function clampWeek(day: string, today: string): string {
  const start = weekStartOf(day);
  const current = weekStartOf(today);
  return start > current ? current : start;
}

/** The Sundays of the chart's twelve weeks, oldest first. They end on the current week, or reach back to hold an older selected week. */
export function chartWeekStarts(selected: string | null, today: string, count = CHART_WEEKS): string[] {
  const current = weekStartOf(today);
  let last = current;
  if (selected) {
    const oldest = addDaysISO(current, -7 * (count - 1));
    if (selected < oldest) last = addDaysISO(selected, 7 * (count - 1));
    if (last > current) last = current;
  }
  return Array.from({ length: count }, (_, i) => addDaysISO(last, -7 * (count - 1 - i)));
}

/** The days the chart's weeks read: the first Sunday through the last week's end, never past today. */
export function chartWeekSpan(starts: readonly string[], today: string): { from: string; through: string } | null {
  const first = starts[0];
  const last = starts[starts.length - 1];
  if (!first || !last || first > today) return null;
  const end = weekEndOf(last);
  return { from: first, through: end < today ? end : today };
}

/** Which chart week a day is in: its Sunday, when that week is on the chart. */
export function chartWeekOf(day: string, starts: readonly string[]): string | null {
  const start = weekStartOf(day);
  return starts.includes(start) ? start : null;
}

/** Dollar amounts keyed by day (tolls and tickets), added up for each chart week. */
export function sumByWeek(byDay: Readonly<Record<string, number>> | null | undefined, starts: readonly string[]): number[] {
  const out = starts.map(() => 0);
  for (const [day, cents] of Object.entries(byDay ?? {})) {
    if (!Number.isSafeInteger(cents)) continue;
    const at = starts.indexOf(weekStartOf(day));
    if (at >= 0) out[at] = (out[at] ?? 0) + cents;
  }
  return out;
}

/**
 * The chart's income buckets for each week: the same counted lines and buckets as the monthly chart
 * (earnings-hub.ts buildEarningsHub), grouped by Sunday. The entries sit in `months` because the chart
 * draws any list of bars; their key is the week's Sunday and their label is "Dec 13".
 */
export function buildWeeklyHub(input: { starts: readonly string[]; lines: readonly EarningsHubLine[]; refundsCents?: number | null; vehicleId?: string | null; today: string }): EarningsHub {
  const empty = () => ({ rent: 0, reservation: 0, reimbursements: 0, other: 0 });
  const weeks: EarningsHubMonth[] = input.starts.map((start) => ({ month: start, label: short(start), totalCents: 0, buckets: empty() }));
  const index = new Map(weeks.map((w, i) => [w.month, i]));
  const totals = empty();
  let grossCents = 0;
  let firstDate: string | null = null;
  let lineCount = 0;
  for (const line of input.lines) {
    if (line.status !== "counted") continue;
    if (input.vehicleId && line.vehicleId !== input.vehicleId) continue;
    if (!Number.isSafeInteger(line.amountCents) || !isDay(line.date)) continue;
    const at = index.get(weekStartOf(line.date));
    const week = at === undefined ? undefined : weeks[at];
    if (!week) continue;
    const bucket = earningsBucket(line.category);
    week.buckets[bucket] += line.amountCents;
    week.totalCents += line.amountCents;
    totals[bucket] += line.amountCents;
    grossCents += line.amountCents;
    lineCount += 1;
    if (!firstDate || line.date < firstDate) firstDate = line.date;
  }
  const refundsCents = Math.max(0, Math.round(input.refundsCents ?? 0));
  return { year: Number(input.today.slice(0, 4)), months: weeks, totals, grossCents, refundsCents, earnedCents: grossCents - refundsCents, firstDate, lineCount };
}
