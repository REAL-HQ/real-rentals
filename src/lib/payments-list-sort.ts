/**
 * Payments Due ordering: date, displayed Paid On, created_at, then id.
 * Missing dates stay last in either direction. Activity ordering is retained
 * for consumers that explicitly request activity rather than Due ordering.
 */
import { cycleColumnSort, type ColumnSort } from "./admin-table-sort";

export const PAYMENT_SORT_KEYS = ["driver", "vehicle", "vehicle_renter", "type", "amount", "due", "paid_on", "status", "method", "late_fees", "balance"] as const;
export type PaymentSortKey = typeof PAYMENT_SORT_KEYS[number];
export const DEFAULT_PAYMENT_SORT: ColumnSort<PaymentSortKey> = { key: "due", dir: "desc" };

export function paymentSortFromSearch(value: unknown): ColumnSort<PaymentSortKey> {
  if (typeof value !== "string") return DEFAULT_PAYMENT_SORT;
  for (const key of PAYMENT_SORT_KEYS) {
    for (const dir of ["asc", "desc"] as const) {
      if (value === `${key}:${dir}`) return { key, dir };
    }
  }
  return DEFAULT_PAYMENT_SORT;
}

export function paymentSortSearchValue(sort: ColumnSort<PaymentSortKey>): string {
  return `${sort.key}:${sort.dir}`;
}

export function cyclePaymentColumnSort(current: ColumnSort<PaymentSortKey>, key: PaymentSortKey): ColumnSort<PaymentSortKey> {
  return cycleColumnSort(current, key, key === "due" || key === "paid_on" ? "desc" : "asc") ?? DEFAULT_PAYMENT_SORT;
}

const ET = "America/New_York";
const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})/;

export type PaymentActivitySortDir = "asc" | "desc";

export type PaymentListSortRow = {
  id?: string | null;
  stripe_paid_at?: string | null;
  paid_date?: string | null;
  created_at?: string | null;
  due_date?: string | null;
  status?: string | null;
};

/** Settled-but-not-money-in statuses: their stored paid time is ignored for the activity order. */
const IGNORE_PAID_TIME = new Set(["void", "waived", "refunded"]);

function clean(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

export function dateOnly(value: string | null | undefined): string {
  const match = DATE_ONLY.exec(clean(value));
  return match ? match[1] : "";
}

/** YYYY-MM-DD in America/New_York. A date-only value is kept as written. */
export function etDateISO(value: Date | string = new Date()): string {
  if (typeof value === "string") {
    const day = dateOnly(value);
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(clean(value))) return day;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return day;
    value = parsed;
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ET,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function notAfterToday(day: string, todayEt: string): boolean {
  return Boolean(day && day <= todayEt);
}

/** Lexicographically comparable instant or date-only key. Empty if none or in the future. */
export function paymentActivitySortValue(row: PaymentListSortRow, todayEt: string): string {
  const usePaid = !IGNORE_PAID_TIME.has(clean(row.status).toLowerCase());
  const paidAt = usePaid ? clean(row.stripe_paid_at) : "";
  if (paidAt && notAfterToday(etDateISO(paidAt), todayEt)) {
    const time = Date.parse(paidAt);
    if (!Number.isNaN(time)) return new Date(time).toISOString();
    const day = dateOnly(paidAt);
    if (day) return day;
  }

  const paidDate = usePaid ? dateOnly(row.paid_date) : "";
  if (paidDate && notAfterToday(paidDate, todayEt)) return paidDate;

  const created = clean(row.created_at);
  if (created && notAfterToday(etDateISO(created), todayEt)) {
    const time = Date.parse(created);
    if (!Number.isNaN(time)) return new Date(time).toISOString();
    const day = dateOnly(created);
    if (day) return day;
  }

  const due = dateOnly(row.due_date);
  if (due && notAfterToday(due, todayEt)) return due;

  return "";
}

export function sortPaymentsByActivity<T extends PaymentListSortRow>(
  rows: readonly T[],
  dir: PaymentActivitySortDir,
  todayEt: string,
): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const ka = paymentActivitySortValue(a.row, todayEt);
      const kb = paymentActivitySortValue(b.row, todayEt);
      const aBlank = !ka;
      const bBlank = !kb;
      if (aBlank && bBlank) {
        const dueCmp = dateOnly(a.row.due_date).localeCompare(dateOnly(b.row.due_date));
        if (dueCmp !== 0) return dir === "desc" ? dueCmp : -dueCmp;
        const idCmp = clean(a.row.id).localeCompare(clean(b.row.id));
        if (idCmp !== 0) return dir === "desc" ? -idCmp : idCmp;
        return a.index - b.index;
      }
      if (aBlank) return 1;
      if (bBlank) return -1;
      const cmp = ka.localeCompare(kb);
      if (cmp !== 0) return dir === "desc" ? -cmp : cmp;
      const createdCmp = clean(a.row.created_at).localeCompare(clean(b.row.created_at));
      if (createdCmp !== 0) return dir === "desc" ? -createdCmp : createdCmp;
      const idCmp = clean(a.row.id).localeCompare(clean(b.row.id));
      if (idCmp !== 0) return dir === "desc" ? -idCmp : idCmp;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** Paid On sort key: stripe_paid_at as an instant, else paid_date. Empty when never paid. */
export function paidOnSortValue(row: PaymentListSortRow): string {
  const paidAt = clean(row.stripe_paid_at);
  if (paidAt) {
    const time = Date.parse(paidAt);
    if (!Number.isNaN(time)) return new Date(time).toISOString();
  }
  return dateOnly(row.paid_date);
}

/** Statuses whose stored paid time is not money in: those rows show no Paid On date. */
const NO_PAID_ON = new Set(["void", "waived", "failed", "unpaid", "upcoming", "pending"]);

/**
 * Paid On column: the ET calendar date money came in (YYYY-MM-DD), from stripe_paid_at,
 * else paid_date. Empty for unpaid rows and for void, waived or failed rows.
 */
export function paidOnDate(row: PaymentListSortRow & { status?: string | null }): string {
  if (NO_PAID_ON.has(clean(row.status).toLowerCase())) return "";
  const paidAt = clean(row.stripe_paid_at);
  if (paidAt) {
    const day = etDateISO(paidAt);
    if (day) return day;
  }
  return dateOnly(row.paid_date);
}

/** Due dates are calendar dates; Paid On uses exactly the displayed column's key. */
export function sortPaymentsByDue<T extends PaymentListSortRow>(rows: readonly T[], dir: PaymentActivitySortDir): T[] {
  const compare = (a: string, b: string): number => {
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    const cmp = a.localeCompare(b);
    return dir === "desc" ? -cmp : cmp;
  };
  return rows.map((row, index) => ({ row, index }))
    .sort((a, b) => compare(dateOnly(a.row.due_date), dateOnly(b.row.due_date))
      || compare(paidOnDate(a.row) ? paidOnSortValue(a.row) : "", paidOnDate(b.row) ? paidOnSortValue(b.row) : "")
      || compare(clean(a.row.created_at), clean(b.row.created_at))
      || compare(clean(a.row.id), clean(b.row.id))
      || a.index - b.index)
    .map(({ row }) => row);
}
