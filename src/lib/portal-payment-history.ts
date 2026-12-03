/**
 * Driver payment history. The reader uses the signed-in user's client, so RLS
 * stays in force. A payments row is a charge. A payment is that charge collected
 * through a verified source. Balance due is the open balance, in cents.
 *
 * PORTAL_PAYMENT_HISTORY_ENABLED is the only payment-history switch. The card
 * and the server function import it from here.
 */
import { decimalSourceCents } from "@/lib/unified-finance-live-mapping";
import { fmtDate } from "@/lib/date-format";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { isHiddenFromAll } from "@/lib/payments-quick-tabs";
import { coveredRentDisplay, standingFromPayment } from "@/lib/payments-covered-label";

export const PORTAL_PAYMENT_HISTORY_ENABLED: boolean = true as boolean;

export const HISTORY_READ_CAP = 999;
export const HISTORY_CHUNK = 50;

export const PORTAL_PAYMENT_TIME_ZONE = "America/New_York";

/** YYYY-MM-DD in Eastern Time. */
export function easternCalendarDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PORTAL_PAYMENT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** A date column stays that calendar day. A timestamp becomes its Eastern day. */
export function asEasternCalendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return easternCalendarDate(new Date(parsed));
}

export function formatHistoryDate(value: string | null | undefined): string {
  const calendarDate = asEasternCalendarDate(value);
  return calendarDate ? fmtDate(calendarDate) || "Not Recorded" : "Not Recorded";
}

const CLOSED_CHARGE_STATUSES = ["paid", "refunded", "void", "waived"] as const;

/** Sources a collected payment may name. ACH stays its own label. */
const VERIFIED_SOURCE_LABEL: Record<string, string> = {
  stripe: "Card",
  card: "Card",
  ach: "ACH",
  cash: "Cash",
  cash_app: "Cash App",
  cashapp: "Cash App",
  venmo: "Venmo",
  zelle: "Zelle",
  bank_transfer: "Bank Transfer",
  bank: "Bank Transfer",
  check: "Check",
  money_order: "Money Order",
  other: "Other",
};

export type HistoryRow = {
  id: string;
  rental_id?: string | null;
  type: string | null;
  status: string | null;
  amount: number | string | null;
  balance_due: number | string | null;
  late_fees?: number | string | null;
  net_collected: number | string | null;
  refunded_amount: number | string | null;
  due_date: string | null;
  paid_date: string | null;
  created_at: string | null;
  payment_method: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_invoice_id?: string | null;
  /** Stripe's own receipt page (charge.receipt_url), when the webhook stored one. */
  stripe_receipt_url?: string | null;
  /** "reservation_fee" labels the $50 Reservation Fee. */
  reason?: string | null;
};

export type HistoryCharge = {
  id: string;
  typeLabel: string;
  statusLabel: string;
  /** Null when the stored amount is not a valid dollar value. */
  amountCents: number | null;
  balanceDueCents: number | null;
  dueDate: string | null;
  paidDate: string | null;
};

export type HistoryPayment = {
  id: string;
  typeLabel: string;
  statusLabel: string;
  amountCents: number | null;
  collectedCents: number | null;
  refundedCents: number | null;
  sourceLabel: string;
  dueDate: string | null;
  paidDate: string | null;
  /** Stripe receipt link (https, stripe.com only). Null: the Invoice PDF is the fallback. */
  receiptUrl: string | null;
};

export type PortalPaymentHistory = {
  driverName: string | null;
  charges: HistoryCharge[];
  payments: HistoryPayment[];
  /** Cents when every open balance was valid. Null when unknown or not checked. */
  balanceDueCents: number | null;
  balanceState: "known" | "unknown" | "not_checked";
  truncated: boolean;
};

const STATUS_LABEL: Record<string, string> = {
  upcoming: "Upcoming",
  pending: "Processing",
  current: "Due",
  paid: "Paid",
  overdue: "Overdue",
  past_due: "Past Due",
  failed: "Failed",
  unpaid: "Unpaid",
  collections: "In Collections",
  refunded: "Refunded",
  waived: "Waived",
  void: "Void",
  late: "Late",
};

/**
 * Integer cents. A leading minus is a credit: the unsigned value still goes
 * through decimalSourceCents, then the sign is put back. Invalid text stays null.
 */
function cents(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (!text) return null;
  const negative = text.startsWith("-");
  const parsed = decimalSourceCents(negative ? text.slice(1) : text);
  if (parsed == null) return null;
  return negative ? -parsed : parsed;
}

export function formatHistoryCents(cents: number | null): string {
  if (cents == null) return "Unknown";
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const whole = Math.trunc(absolute / 100);
  const rest = absolute % 100;
  return `${sign}$${whole}.${String(rest).padStart(2, "0")}`;
}

function statusKey(status: string | null | undefined): string {
  return typeof status === "string" ? status.trim().toLowerCase() : "";
}

export function historyStatusLabel(status: string | null | undefined): string {
  const key = statusKey(status);
  if (!key) return "Not Recorded";
  return STATUS_LABEL[key] ?? key.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Stripe receipt pages only: https on stripe.com. Anything else is dropped. */
export function historyReceiptUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return null;
    if (!/(^|\.)stripe\.com$/i.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function rowTypeLabel(row: Pick<HistoryRow, "type" | "reason">): string {
  if (typeof row.reason === "string" && row.reason.trim().toLowerCase() === "reservation_fee") return "Reservation Fee";
  return historyTypeLabel(row.type);
}

export function historyTypeLabel(type: string | null | undefined): string {
  const key = typeof type === "string" ? type.trim().toLowerCase() : "";
  if (!key) return "Charge";
  if (key === "rent") return "Rent";
  if (key === "deposit") return "Deposit";
  if (key === "late_fee") return "Late Fee";
  return key.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function methodKey(method: string | null | undefined): string {
  return typeof method === "string" ? method.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
}

/** A known collection source. An empty or unknown method is not verified. */
export function verifiedSourceLabel(method: string | null | undefined): string | null {
  const key = methodKey(method);
  if (!key) return null;
  return VERIFIED_SOURCE_LABEL[key] ?? null;
}

/**
 * Card, Stripe, and ACH count only when the row names a Stripe payment intent
 * or invoice. ACH is labeled ACH. Cash and the other non-card sources do not need one.
 */
export function verifiedPaymentSource(row: Pick<HistoryRow, "payment_method" | "stripe_payment_intent_id" | "stripe_invoice_id">): string | null {
  const label = verifiedSourceLabel(row.payment_method);
  if (!label) return null;
  const key = methodKey(row.payment_method);
  if (key === "stripe" || key === "card" || key === "ach") {
    const intent = row.stripe_payment_intent_id?.trim() ?? "";
    const invoice = row.stripe_invoice_id?.trim() ?? "";
    if (!intent && !invoice) return null;
  }
  return label;
}

export function buildPortalPaymentHistory(input: {
  rows: readonly HistoryRow[];
  truncated: boolean;
  driverName?: string | null;
}): PortalPaymentHistory {
  const seen = new Set<string>();
  const charges: HistoryCharge[] = [];
  const payments: HistoryPayment[] = [];
  let balance = 0;
  let balanceUnknown = false;

  // A due row a separate paid row already settled is not shown or counted (superseded-charges.ts).
  const ordered = withoutSupersededCharges(input.rows).sort((a, b) => {
    const left = a.created_at ?? a.due_date ?? "";
    const right = b.created_at ?? b.due_date ?? "";
    return right.localeCompare(left) || a.id.localeCompare(b.id);
  });

  const standingByRental = new Map<string, ReturnType<typeof standingFromPayment>[]>();
  for (const row of ordered) {
    const key = row.rental_id?.trim() ?? "";
    if (!key) continue;
    const list = standingByRental.get(key) ?? [];
    list.push(standingFromPayment(row));
    standingByRental.set(key, list);
  }

  for (const row of ordered) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    // Void rows were replaced or closed by another row (PR 648): not listed to the renter, never owed.
    if (isHiddenFromAll(row)) continue;
    const status = statusKey(row.status);
    const peers = row.rental_id?.trim() ? standingByRental.get(row.rental_id.trim()) ?? [] : [];
    const cover = coveredRentDisplay(standingFromPayment(row), peers);
    const coveredPaid = cover.coveredByPayment && !cover.feesOnly;
    const statusLabel = coveredPaid
      ? (cover.note ? `Paid · ${cover.note}` : "Paid")
      : cover.feesOnly
        ? cover.note ?? historyStatusLabel(row.status)
        : historyStatusLabel(row.status);
    const balanceDueCents = coveredPaid ? 0 : cents(row.balance_due);
    charges.push({
      id: row.id,
      typeLabel: rowTypeLabel(row),
      statusLabel,
      amountCents: cents(row.amount),
      balanceDueCents,
      dueDate: row.due_date,
      paidDate: status === "paid" || status === "refunded" || coveredPaid ? (row.paid_date ?? cover.coveredOn) : null,
    });
    if (coveredPaid) {
      // Already settled by another payment: not owed, even if the stored status is still failed.
    } else if (!(CLOSED_CHARGE_STATUSES as readonly string[]).includes(status)) {
      if (balanceDueCents == null) balanceUnknown = true;
      else balance += balanceDueCents;
    }
    const source = verifiedPaymentSource(row);
    if ((status === "paid" || status === "refunded") && source) {
      const collectedCents = row.net_collected != null && row.net_collected !== "" ? cents(row.net_collected) : cents(row.amount);
      payments.push({
        id: row.id,
        typeLabel: rowTypeLabel(row),
        statusLabel: historyStatusLabel(row.status),
        amountCents: cents(row.amount),
        collectedCents,
        refundedCents: cents(row.refunded_amount ?? 0),
        sourceLabel: source,
        dueDate: row.due_date,
        paidDate: row.paid_date,
        receiptUrl: historyReceiptUrl(row.stripe_receipt_url),
      });
    }
  }

  return {
    driverName: input.driverName?.trim() || null,
    charges,
    payments,
    balanceDueCents: input.truncated || balanceUnknown || input.rows.length === 0 ? null : balance,
    balanceState: input.truncated ? "not_checked" : balanceUnknown || input.rows.length === 0 ? "unknown" : "known",
    truncated: input.truncated,
  };
}

export function receiptText(payment: HistoryPayment): string {
  return [
    "REAL RENTALS",
    "Receipt",
    "",
    `Receipt ${payment.id}`,
    `Type: ${payment.typeLabel}`,
    `Status: ${payment.statusLabel}`,
    `Source: ${payment.sourceLabel}`,
    `Amount: ${formatHistoryCents(payment.amountCents)}`,
    `Collected: ${formatHistoryCents(payment.collectedCents)}`,
    `Refunded: ${formatHistoryCents(payment.refundedCents)}`,
    `Due: ${payment.dueDate ? fmtDate(asEasternCalendarDate(payment.dueDate)) || "Not Recorded" : "Not Recorded"}`,
    `Paid: ${payment.paidDate ? fmtDate(asEasternCalendarDate(payment.paidDate)) || "Not Recorded" : "Not Recorded"}`,
  ].join("\n");
}

/** The signed-in user's client. RLS applies to every query this reader makes. */
export type PaymentHistoryClient = {
  from: (table: string) => any;
};

const PAYMENT_COLUMNS =
  "id,type,status,amount,balance_due,net_collected,refunded_amount,due_date,paid_date,created_at,payment_method,stripe_payment_intent_id,stripe_invoice_id,stripe_receipt_url,reason,rental_id";

function chunks(ids: readonly string[]): string[][] {
  const groups: string[][] = [];
  for (let index = 0; index < ids.length; index += HISTORY_CHUNK) groups.push(ids.slice(index, index + HISTORY_CHUNK));
  return groups;
}

/**
 * Charges for the JWT user. Applications are this user's rows. Payments are
 * those whose driver_id is one of those applications. There is no rental_id read.
 */
export async function readOwnPaymentHistory(client: PaymentHistoryClient, userId: string): Promise<PortalPaymentHistory> {
  const applications = await client
    .from("applications")
    .select("id,full_name")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("id", { ascending: true })
    .limit(HISTORY_READ_CAP + 1);
  if (applications.error) throw new Error("Payment history could not be loaded.");
  const applicationRows = (applications.data ?? []) as { id?: string; full_name?: string | null }[];
  const driverName = applicationRows.find((row) => row.full_name?.trim())?.full_name?.trim() || null;
  const truncatedApplications = applicationRows.length > HISTORY_READ_CAP;
  const applicationIds = (truncatedApplications ? applicationRows.slice(0, HISTORY_READ_CAP) : applicationRows)
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string" && id !== "");

  const rows: HistoryRow[] = [];
  let truncatedPayments = false;
  for (const group of chunks(applicationIds)) {
    const page = await client
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .in("driver_id", group)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(HISTORY_READ_CAP + 1);
    if (page.error) throw new Error("Payment history could not be loaded.");
    const found = (page.data ?? []) as HistoryRow[];
    if (found.length > HISTORY_READ_CAP) truncatedPayments = true;
    rows.push(...(found.length > HISTORY_READ_CAP ? found.slice(0, HISTORY_READ_CAP) : found));
  }

  return buildPortalPaymentHistory({
    rows,
    truncated: truncatedApplications || truncatedPayments,
    driverName,
  });
}
