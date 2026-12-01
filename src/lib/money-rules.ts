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

/** What a collected row brought in: net_collected when present, else amount less refunds. 0 when not collected. */
export function collectedNet(row: { status?: unknown; net_collected?: unknown; amount?: unknown; refunded_amount?: unknown }): number {
  if (!isCollectedStatus(row.status)) return 0;
  const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
  if (row.net_collected != null && row.net_collected !== "") return Math.max(0, n(row.net_collected));
  return Math.max(0, n(row.amount) - n(row.refunded_amount));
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
}): { day: string; net: number } | null {
  if (!isCollectedStatus(row.status)) return null;
  const day = etDay(String(row.paid_date ?? row.paidDate ?? "") || null);
  if (!day) return null;
  const net = collectedNet({
    status: row.status,
    net_collected: row.net_collected ?? row.netCollected,
    amount: row.amount,
    refunded_amount: row.refunded_amount ?? row.refundedAmount,
  });
  return { day, net };
}
