import { NOT_BILLED_STATUSES as SHARED_NOT_BILLED, REVENUE_TYPES, WEEK_STARTS_ON, collectedOn, etToday, withoutCoveringLumps } from "@/lib/money-rules";
import { collectedRevenueDollars, revenueCentsOfCollected, type PassThroughIndex } from "@/lib/pass-through";
import { coveredRentIds, ledgerPaymentFromRow } from "@/lib/rental-ledger";
import { supersededChargeIds } from "@/lib/superseded-charges";

/**
 * Overview "Billed vs Collected" series.
 *
 * Same money rules as the Revenue card's payments ledger and the Revenue
 * report (REVENUE_TYPES in money-rules.ts): rent, late_fee, other, toll,
 * damage and fee. Deposits stay out. A fee (a one-day rental paid by Payment
 * Link, a Reservation Fee credited to week 1) is money the renter paid us, so
 * it is revenue; before Nov 17 2026 it was silently dropped here. Collected is multi-method: Stripe, Zelle, Cash
 * App, Venmo, cash, wire. Toll and ticket payments count only our fee. Billed is the
 * amount due in the week, same type filter and the same fee rule, so the chart cannot disagree with
 * the card about what counts as revenue.
 */
export const OVERVIEW_REVENUE_TYPES = REVENUE_TYPES;
export type OverviewRevenueType = (typeof OVERVIEW_REVENUE_TYPES)[number];

export type WeekPoint = {
  label: string;
  /** Sunday that starts the week, as a calendar date (YYYY-MM-DD, Eastern Time). */
  iso: string;
  collected: number;
  billed: number;
  /** True for the in-progress week that contains today. */
  current: boolean;
};

export type CollectedRow = {
  id?: string | null;
  rental_id?: string | null;
  driver_id?: string | null;
  due_date?: string | null;
  balance_due?: number | string | null;
  late_fees?: number | string | null;
  reason?: string | null;
  notes?: string | null;
  paid_date?: string | null;
  net_collected?: number | null;
  type?: string | null;
  /** Paid or Refunded. The read filters on it, so a row without it counts as Paid. */
  status?: string | null;
  amount?: number | null;
  refunded_amount?: number | null;
  stripe_payment_intent_id?: string | null;
};

export type BilledRow = {
  id?: string | null;
  rental_id?: string | null;
  driver_id?: string | null;
  due_date?: string | null;
  paid_date?: string | null;
  amount?: number | null;
  balance_due?: number | string | null;
  late_fees?: number | string | null;
  net_collected?: number | string | null;
  refunded_amount?: number | string | null;
  reason?: string | null;
  notes?: string | null;
  type?: string | null;
  status?: string | null;
};

/**
 * A row in one of these states was never owed: it was voided (replaced by
 * another row, a duplicate, or rolled into a lump payment), waived, cancelled,
 * or a Reservation Fee link that expired unpaid. Counting them as Billed made
 * the Nov 15 2026 week read $2,625 when $1,575 was due (t860u).
 */
export const NOT_BILLED_STATUSES: ReadonlySet<string> = SHARED_NOT_BILLED;

export function countsAsBilled(row: BilledRow): boolean {
  return !NOT_BILLED_STATUSES.has(String(row.status ?? "").trim().toLowerCase());
}

/** Amount billed: the row amount plus late fees, except a late_fee row whose amount already is the fee. */
export function billedDollars(row: BilledRow): number {
  const amount = Number(row.amount ?? 0);
  const base = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (String(row.type ?? "").trim().toLowerCase() === "late_fee") return Math.round(base * 100) / 100;
  const fees = Number(row.late_fees ?? 0);
  const extra = Number.isFinite(fees) ? Math.max(0, fees) : 0;
  return Math.round((base + extra) * 100) / 100;
}

/** Billed as Revenue: toll and ticket bills count only our fee. */
export function billedRevenueDollars(row: BilledRow, passThrough?: PassThroughIndex | null): number {
  const billed = billedDollars(row);
  return collectedRevenueDollars({ id: row.id, type: row.type, notes: row.notes, amount: row.amount ?? billed }, billed, passThrough);
}

/** Open rows a later payment already covered, same coverage the ledger uses. */
export function coveredBilledIds(rows: readonly (BilledRow | CollectedRow)[]): Set<string> {
  const payments = rows.map((row) => ledgerPaymentFromRow(row as Record<string, unknown>));
  return new Set<string>([...coveredRentIds(payments), ...supersededChargeIds(payments)]);
}

export function isOverviewRevenueType(type: string | null | undefined): boolean {
  return type != null && (OVERVIEW_REVENUE_TYPES as readonly string[]).includes(type);
}

const DAY = 864e5;

/**
 * Everything below works in whole calendar days (UTC-midnight day numbers), so
 * a daylight-saving change can never move a week boundary. The old code added
 * 7 * 24h to a local midnight, which after Nov 1 landed on 11 PM Saturday and
 * labeled the Nov 15 week "Nov 14". Date-only values are never run through
 * new Date(), which read them as UTC midnight (Saturday evening in ET).
 */
function dayNumber(ymd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY;
}

function ymdFromDay(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

/** Today's calendar date in Eastern Time. */
export function todayInET(now: Date): string {
  return etToday(now);
}

/** First day of the business week (money-rules.ts WEEK_STARTS_ON, Sunday) on or before the day number. 1970-01-01 was a Thursday. */
function sundayOf(day: number): number {
  const dow = (((day + 4) % 7) + 7) % 7;
  return day - ((dow - WEEK_STARTS_ON + 7) % 7);
}

/** Payments store a date; a timestamp is read as its Eastern Time date. */
function toEtDay(v: string): number | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return dayNumber(v);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : dayNumber(todayInET(d));
}

export function buildWeeklyBilledCollected(input: {
  now: Date;
  collected: CollectedRow[];
  billed: BilledRow[];
  /** Formats a week's Sunday (a local Date at that calendar day) for the axis. */
  label: (d: Date) => string;
  weeks?: number;
  passThrough?: PassThroughIndex | null;
}): WeekPoint[] {
  const weeks = input.weeks ?? 12;
  const today = dayNumber(todayInET(input.now))!;
  const thisWeek = sundayOf(today);
  const start = thisWeek - (weeks - 1) * 7;
  const series: WeekPoint[] = [];
  for (let i = 0; i < weeks; i++) {
    const day = start + i * 7;
    const ymd = ymdFromDay(day);
    const [y, m, dd] = ymd.split("-").map(Number);
    const current = day === thisWeek;
    series.push({
      label: current ? "This Week" : input.label(new Date(y, m - 1, dd)),
      iso: ymd,
      collected: 0,
      billed: 0,
      current,
    });
  }
  for (const p of withoutCoveringLumps(input.collected)) {
    if (!p.paid_date || !isOverviewRevenueType(p.type ?? "rent")) continue;
    // Rows without an explicit type historically counted as rent on this chart.
    // The shared collected rule (money-rules.ts collectedOn), like Payments and the week calendar.
    const got = collectedOn({ ...p, status: p.status ?? "paid" });
    const day = got ? dayNumber(got.day) : null;
    if (!got || day == null || day > today) continue;
    const amountCents = Math.round(Number(p.amount ?? got.net) * 100);
    const collectedCents = Math.round(got.net * 100);
    const revenue = revenueCentsOfCollected(
      { id: p.id ?? null, type: p.type ?? null, notes: [p.notes, p.reason].map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" ") || null },
      Number.isFinite(amountCents) ? amountCents : collectedCents,
      collectedCents,
      input.passThrough,
    ) / 100;
    const idx = Math.floor((sundayOf(day) - start) / 7);
    if (idx >= 0 && idx < weeks) series[idx].collected += revenue;
  }
  const covered = coveredBilledIds([...input.billed, ...input.collected]);
  for (const p of input.billed) {
    if (!p.due_date || !isOverviewRevenueType(p.type) || !countsAsBilled(p)) continue;
    if (p.id && covered.has(String(p.id))) continue;
    // The in-progress week counts what has come due through today, so the
    // chart advances day by day instead of showing Saturday's bills on Monday.
    const day = toEtDay(p.due_date);
    if (day == null || day > today) continue;
    const idx = Math.floor((sundayOf(day) - start) / 7);
    if (idx >= 0 && idx < weeks) series[idx].billed += billedRevenueDollars(p, input.passThrough);
  }
  return series;
}

/**
 * One shared y-axis for the Billed bars and the Collected line, starting at $0
 * with round steps. Recharts' default picked steps like $700 and the old label
 * rounded $1,400 to "$1k" and $2,100 to "$2k", so a bar's height did not match
 * the dollars on the axis (t861u).
 */
export function billedCollectedScale(weekly: Pick<WeekPoint, "billed" | "collected">[]): { max: number; ticks: number[] } {
  const top = Math.max(0, ...weekly.flatMap((w) => [Number(w.billed) || 0, Number(w.collected) || 0]));
  if (top <= 0) return { max: 100, ticks: [0, 50, 100] };
  const steps = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
  const step = steps.find((s) => Math.ceil(top / s) <= 6) ?? Math.ceil(top / 6);
  const max = Math.ceil(top / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  return { max, ticks };
}

/** Axis label that never rounds away the step: $500, $1k, $1.5k, $2.5k. */
export function axisDollars(v: number): string {
  if (Math.abs(v) < 1000) return `$${Math.round(v)}`;
  const k = Math.round((v / 1000) * 10) / 10;
  return `$${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

/** Tooltip row name for a series, from its dataKey or its display name. */
export function seriesLabel(nameOrKey: unknown): "Billed" | "Collected" {
  return String(nameOrKey).toLowerCase() === "billed" ? "Billed" : "Collected";
}
