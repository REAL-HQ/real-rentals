/**
 * One set of money rules for every page that shows a dollar figure (t865u, t866u).
 *
 * Before Nov 30 2026 each screen carried its own copy: the Overview chart used
 * Sunday weeks while Payments > Collected This Week, the Overview projected
 * card and the ledger read started Monday, so $550 paid on Sunday Nov 29 2026
 * showed on the Overview chart and as $0 on Payments. Every week, status and
 * revenue-type rule now comes from here.
 *
 * Client-safe: no imports.
 */

export const BUSINESS_TZ = "America/New_York";

/** Weeks run Sunday through Saturday, Eastern Time, everywhere money is grouped by week. */
export const WEEK_STARTS_ON = 0 as const; // 0 = Sunday
export const WEEK_LABEL = "Sunday Through Saturday, Eastern Time";

/** Money received: a paid row, or a refunded row (net_collected already takes the refund off). */
export const COLLECTED_STATUSES: ReadonlySet<string> = new Set(["paid", "refunded"]);

/** Never owed: replaced, duplicated, rolled into a lump payment, waived, cancelled, or an expired Reservation Fee link. */
export const NOT_BILLED_STATUSES: ReadonlySet<string> = new Set(["void", "voided", "waived", "cancelled", "canceled", "expired", "entered_in_error"]);

/** Nothing left to collect on the row. */
export const SETTLED_STATUSES: ReadonlySet<string> = new Set([...COLLECTED_STATUSES, ...NOT_BILLED_STATUSES]);

/** Statuses a row still owes in (Outstanding). Upcoming is not due yet; Collections is tracked on its own. */
export const OWED_STATUSES: ReadonlySet<string> = new Set(["pending", "current", "late", "overdue", "past_due", "failed", "unpaid"]);

/** Revenue types. Deposits are held money, never revenue. */
export const REVENUE_TYPES = ["rent", "late_fee", "other", "toll", "damage", "fee", "reservation"] as const;
export type RevenueType = (typeof REVENUE_TYPES)[number];

export const statusOf = (row: { status?: unknown }): string => String(row.status ?? "").trim().toLowerCase();

export function isCollectedStatus(status: unknown): boolean {
  return COLLECTED_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

export function isNotBilledStatus(status: unknown): boolean {
  return NOT_BILLED_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

export function isRevenueType(type: unknown): boolean {
  return type != null && (REVENUE_TYPES as readonly string[]).includes(String(type).trim().toLowerCase());
}

/** Non-cash credits are never collected money (Adam Waez, Dec 15 2026). */
export function isNonCashCredit(row: { type?: unknown; reason?: unknown }): boolean {
  const type = String(row.type ?? "").trim().toLowerCase();
  const reason = String(row.reason ?? "").trim().toLowerCase();
  return type === "credit" || reason === "credit" || reason === "renter_credit" || reason === "non_cash_credit";
}

const PI_IN_NOTES = /(?:PaymentIntent|payment_intent)\s+(pi_[A-Za-z0-9]+)/i;

function intentOf(row: { stripe_payment_intent_id?: unknown; stripePaymentIntentId?: unknown; notes?: unknown }): string | null {
  const direct = String(row.stripe_payment_intent_id ?? row.stripePaymentIntentId ?? "").trim();
  if (/^pi_[A-Za-z0-9]+$/.test(direct)) return direct;
  const m = PI_IN_NOTES.exec(String(row.notes ?? ""));
  return m ? m[1]! : null;
}

/**
 * A covering lump (one paid row for the whole Payment Link) plus the rows it
 * settled would count the same cash twice. Drop the lump when the other paid
 * rows that name the same intent already add up to it (Damon, Dec 19 2026:
 * the $650 link row beside the paid rent and late-fee rows).
 */
export function withoutCoveringLumps<T>(rows: readonly T[]): T[] {
  const paid = rows.filter((r) => isCollectedStatus((r as { status?: unknown }).status));
  const byIntent = new Map<string, T[]>();
  for (const r of paid) {
    const pi = intentOf(r as { stripe_payment_intent_id?: unknown; stripePaymentIntentId?: unknown; notes?: unknown });
    if (!pi) continue;
    (byIntent.get(pi) ?? byIntent.set(pi, []).get(pi)!).push(r);
  }
  const drop = new Set<T>();
  const dollars = (r: T) => collectedNet({ ...(r as object), status: (r as { status?: unknown }).status ?? "paid" });
  for (const group of byIntent.values()) {
    if (group.length < 2) continue;
    for (const lump of group) {
      const others = group.filter((r) => r !== lump);
      const sum = Math.round(others.reduce((s, r) => s + dollars(r), 0) * 100) / 100;
      if (Math.abs(sum - dollars(lump)) <= 0.02 && dollars(lump) > 0.004) drop.add(lump);
    }
  }
  return rows.filter((r) => !drop.has(r) && !isNonCashCredit(r as { type?: unknown; reason?: unknown }));
}

/**
 * Charge gross on one payments row: rent (or other principal) plus late fees
 * sitting on the row. A late_fee row's amount already is the fee, so late_fees
 * is not added again. Matches Overview billedDollars and the generated
 * payments.net_collected expression.
 */
export function paymentChargeGross(row: { type?: unknown; amount?: unknown; late_fees?: unknown; lateFees?: unknown }): number {
  const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
  const amount = Math.max(0, n(row.amount));
  if (String(row.type ?? "").trim().toLowerCase() === "late_fee") return Math.round(amount * 100) / 100;
  const fees = Math.max(0, n(row.late_fees ?? row.lateFees));
  return Math.round((amount + fees) * 100) / 100;
}

/** What a collected row brought in: net_collected when present, else charge gross less refunds. 0 when not collected. */
export function collectedNet(row: { status?: unknown; net_collected?: unknown; netCollected?: unknown; amount?: unknown; refunded_amount?: unknown; refundedAmount?: unknown; late_fees?: unknown; lateFees?: unknown; type?: unknown; reason?: unknown }): number {
  if (isNonCashCredit(row)) return 0;
  if (!isCollectedStatus(row.status)) return 0;
  const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
  const stored = row.net_collected ?? row.netCollected;
  if (stored != null && stored !== "") return Math.max(0, n(stored));
  return Math.max(0, paymentChargeGross(row) - n(row.refunded_amount ?? row.refundedAmount));
}

// ---------------------------------------------------------------------------
// Eastern calendar days and weeks. Whole calendar days only, so a daylight
// saving change can never move a boundary, and a date-only value is never run
// through new Date() (which reads it as UTC midnight, the evening before in ET).

/** Today's calendar date in Eastern Time (YYYY-MM-DD). */
export function etToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Today's Eastern date for an instant, or null when the instant is invalid. The one ET day helper every money module delegates to. */
export function etYmdOf(date: Date): string | null {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? etToday(date) : null;
}

/**
 * Unix seconds at noon UTC on a YYYY-MM-DD calendar day. Noon keeps the same
 * Eastern date; parsing the date as UTC midnight would land on the previous ET evening.
 */
export function calendarDayNoonUtcUnix(day: string | null | undefined): number | null {
  const d = String(day ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const ms = Date.parse(`${d}T12:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** Eastern calendar date of a date-only value or a timestamp; null when unreadable. */
export function etDay(value: string | null | undefined): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? (/^(\d{4}-\d{2}-\d{2})/.exec(v)?.[1] ?? null) : etToday(d);
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/**
 * Shift a YYYY-MM-DD date by whole months, clamping to the last day of the
 * target month (Mar 31 minus 1 month is Feb 28/29, never Mar 3).
 */
export function addCalendarMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d!, last))).toISOString().slice(0, 10);
}

/** ISO timestamp of midnight Eastern on `ymd`. Spend windows must start here, not at UTC midnight. */
export function etDayStartIso(ymd: string): string {
  const probe = new Date(`${ymd}T12:00:00Z`);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TZ, timeZoneName: "longOffset" })
    .formatToParts(probe)
    .find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  const zone = offset.replace("GMT", "") || "-05:00";
  return new Date(Date.parse(`${ymd}T00:00:00${zone}`)).toISOString();
}

/** First day (Sunday) of the business week containing `ymd`. */
export function weekStart(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return addDays(ymd, -((dow - WEEK_STARTS_ON + 7) % 7));
}

/** The business week containing `ymd`: Sunday through Saturday. */
export function businessWeek(ymd: string): { from: string; through: string } {
  const from = weekStart(ymd);
  return { from, through: addDays(from, 6) };
}

// ---------------------------------------------------------------------------
// Eastern calendar months. "This Month" everywhere is the ET calendar month of
// etToday(): on Dec 1 at 00:30 ET (05:30 UTC) it is December, and at 23:30 ET
// on Nov 30 (04:30 UTC Dec 1) it is still November.

/** "YYYY-MM" of a calendar date. */
export function monthKeyOf(ymd: string): string {
  return ymd.slice(0, 7);
}

/** The calendar month containing `ymd`: first through last day. */
export function monthRange(ymd: string): { from: string; through: string } {
  const [y, m] = ymd.split("-").map(Number);
  const from = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const through = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
  return { from, through };
}

/** The calendar month before the one containing `ymd`. */
export function previousMonthRange(ymd: string): { from: string; through: string } {
  return monthRange(addDays(monthRange(ymd).from, -1));
}

/** The calendar quarter containing `ymd`. */
export function quarterRange(ymd: string): { from: string; through: string } {
  const [y, m] = ymd.split("-").map(Number);
  const q = Math.floor((m! - 1) / 3) * 3 + 1;
  const from = `${String(y).padStart(4, "0")}-${String(q).padStart(2, "0")}-01`;
  return { from, through: monthRange(`${String(y).padStart(4, "0")}-${String(q + 2).padStart(2, "0")}-01`).through };
}

/**
 * Collected money on one payments row, in either shape (snake_case rows or the
 * ledger's camelCase): its ET paid day and net amount, or null when the row is
 * not collected (status Paid or Refunded) or has no paid day. Deposits are held
 * money: callers that want revenue drop them by type.
 */
export function collectedOn(row: {
  status?: unknown;
  paid_date?: unknown; paidDate?: unknown;
  net_collected?: unknown; netCollected?: unknown;
  amount?: unknown;
  refunded_amount?: unknown; refundedAmount?: unknown;
  late_fees?: unknown; lateFees?: unknown;
  type?: unknown;
  reason?: unknown;
}): { day: string; net: number } | null {
  if (isNonCashCredit(row)) return null;
  if (!isCollectedStatus(row.status)) return null;
  const day = etDay(String(row.paid_date ?? row.paidDate ?? "") || null);
  if (!day) return null;
  const net = collectedNet({
    status: row.status,
    net_collected: row.net_collected ?? row.netCollected,
    amount: row.amount,
    refunded_amount: row.refunded_amount ?? row.refundedAmount,
    late_fees: row.late_fees ?? row.lateFees,
    type: row.type,
    reason: row.reason,
  });
  return { day, net };
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function calendarDaysBetween(from: string, to: string): number {
  const [ay, am, ad] = from.split("-").map(Number);
  const [by, bm, bd] = to.split("-").map(Number);
  return Math.round((Date.UTC(by!, bm! - 1, bd!) - Date.UTC(ay!, am! - 1, ad!)) / 86400000);
}

const PAID_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const PAID_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function cleanMoneyText(value: unknown): string {
  return String(value ?? "").trim();
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * The instant money arrived, preferring stripe_paid_at, then a timestamp
 * paid_date. A date-only paid_date has a day and no clock.
 */
function paidInstant(row: {
  paid_date?: unknown; paidDate?: unknown;
  stripe_paid_at?: unknown; stripePaidAt?: unknown;
}): { paidAt: string | null; paidDay: string | null } {
  const stamp = cleanMoneyText(row.stripe_paid_at ?? row.stripePaidAt);
  if (stamp) {
    const day = etDay(stamp);
    if (day) return { paidAt: isDateOnly(stamp) ? null : stamp, paidDay: day };
  }
  const paid = cleanMoneyText(row.paid_date ?? row.paidDate);
  if (!paid) return { paidAt: null, paidDay: null };
  if (isDateOnly(paid)) return { paidAt: null, paidDay: paid };
  const day = etDay(paid);
  return day ? { paidAt: paid, paidDay: day } : { paidAt: null, paidDay: null };
}

/**
 * A collected payment applied to its charge, for a projected-versus-collected
 * day strip (Accounting > Revenue > This Week).
 *
 * A row with a due date counts on that due's day, whether it was paid early,
 * on time, or late. A row with no due date counts on the day it was paid.
 * `net` is the applied amount (net collected), so a partial payment credits
 * only what was collected.
 *
 * Cash-basis pages keep using collectedOn, which is always the paid day.
 */
export type PaymentCredit = {
  /** Day this payment counts on the strip: the due date, or the paid day when there is no due. */
  day: string;
  /** Applied amount. Partials credit net collected, not the full charge. */
  net: number;
  /** Eastern calendar day the money actually arrived. */
  paidDay: string;
  /** Timestamp when one was stored. Null for a date-only paid day. */
  paidAt: string | null;
  /**
   * Whole Eastern calendar days from the due to the paid day.
   * Positive is late, negative is early, 0 is the due's own day.
   * Null when the payment is not tied to a due.
   */
  daysFromDue: number | null;
};

export function creditedOn(row: {
  status?: unknown;
  due_date?: unknown; dueDate?: unknown;
  paid_date?: unknown; paidDate?: unknown;
  stripe_paid_at?: unknown; stripePaidAt?: unknown;
  net_collected?: unknown; netCollected?: unknown;
  amount?: unknown;
  refunded_amount?: unknown; refundedAmount?: unknown;
  late_fees?: unknown; lateFees?: unknown;
  type?: unknown;
  reason?: unknown;
}): PaymentCredit | null {
  if (!isCollectedStatus(row.status)) return null;
  const { paidAt, paidDay } = paidInstant(row);
  if (!paidDay) return null;
  const net = collectedNet({
    status: row.status,
    net_collected: row.net_collected ?? row.netCollected,
    amount: row.amount,
    refunded_amount: row.refunded_amount ?? row.refundedAmount,
    late_fees: row.late_fees ?? row.lateFees,
    type: row.type,
    reason: row.reason,
  });
  const due = etDay(cleanMoneyText(row.due_date ?? row.dueDate) || null);
  if (!due) return { day: paidDay, net, paidDay, paidAt, daysFromDue: null };
  return { day: due, net, paidDay, paidAt, daysFromDue: calendarDaysBetween(due, paidDay) };
}

/** "Thu Dec 3" for a calendar date. */
function paidWeekdayDate(ymd: string): string {
  const weekday = PAID_WEEKDAYS[new Date(`${ymd}T12:00:00Z`).getUTCDay()]!;
  const [, m, d] = ymd.split("-").map(Number);
  return `${weekday} ${PAID_MONTHS[m! - 1]} ${d}`;
}

/** Clock in America/New_York, "12:20 AM ET". Empty when the instant is unreadable. */
function formatEtClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour");
  const minute = get("minute");
  const period = get("dayPeriod").replace(/\./g, "").toUpperCase();
  if (!hour || !minute || (period !== "AM" && period !== "PM")) return "";
  return `${hour}:${minute} ${period} ET`;
}

/** "Paid Thu Dec 3, 12:20 AM ET", or "Paid Thu Dec 3" when only a date was stored. */
export function formatPaidOn(credit: Pick<PaymentCredit, "paidDay" | "paidAt">): string {
  const date = paidWeekdayDate(credit.paidDay);
  const clock = credit.paidAt ? formatEtClock(credit.paidAt) : "";
  return clock ? `Paid ${date}, ${clock}` : `Paid ${date}`;
}

/**
 * Late and early notes for a payment applied to a due.
 * "1 Day Late", "2 Days Late", "Paid Early". Null on the due's own day and for unlinked receipts.
 */
export function paymentCreditNote(daysFromDue: number | null): string | null {
  if (daysFromDue == null || daysFromDue === 0) return null;
  if (daysFromDue < 0) return "Paid Early";
  return daysFromDue === 1 ? "1 Day Late" : `${daysFromDue} Days Late`;
}
