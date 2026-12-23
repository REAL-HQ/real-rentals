// Expenses ledger rows that are not vehicle_expenses.
//
// Read-time only. Nothing here writes, and nothing here changes Owner P&L.
// Owner statements keep using vehicle_expenses plus the Stripe fee total.
// This module only decides which extra rows the admin Earnings > Expenses
// list shows, and how a toll bill is dated.
//
// Toll and ticket date: agency_due_date when that column is a calendar day,
// otherwise the Eastern Time calendar date of created_at. occurred_at is when
// the car drove through the toll, not when the bill is owed, so it is not the
// ledger date. A charge created at 2026-12-01 03:30 UTC is still November 30
// in Eastern Time (UTC-5), and stays in November unless agency_due_date says
// otherwise.
//
// Amount is toll_charges.amount only. admin_fee is what the renter is charged
// on top and is revenue, never an expense. The toll_processing_fee charge type
// is that same renter fee as its own row and is left out.
//
// Pass-through (Dolmar t1155u, Dec 15 2026): the part of a bill the renter has paid back is not
// a cost. Net moves by our fee alone, so a repaid bill stays on the list tagged
// "Repaid" but does not count toward any expense total, and a part-paid bill counts only what is still unpaid (reimbursedExpenseCents in pass-through.ts).
//
// Stripe fees are one row per balance transaction that changes the fee cost
// (a payout and a zero fee are skipped). Grouping by day would hide the Stripe
// id the row shows. The cents use the same rule as stripeFeeCostCents, and the
// sum of the rows is that figure for the selected period window.

import { etYmd, spanWindow } from "./owner-pnl";
import { reimbursementExpenses, type ReimbursementExpensePart, type ReimbursementMoneyRow } from "./renter-reimbursements";
import { resolvePnlRange } from "./owner-pnl-range";
import { stripeFeeCostCents, type OwnerFeeTxn } from "./owner-pnl-fees";
import { TOLLS_TICKETS_LEDGER_ENABLED } from "./tolls-tickets-flag";
import type { ExpenseSort } from "./accounting-expense-query";
import { collectedNet } from "./money-rules";
import { expenseCategoryLabel } from "./expense-category-label";
import { isVehicleCapitalExpense } from "./vehicle-purchase-expense";
import { PASS_THROUGH_VOID, reimbursedExpenseCents, splitPassThrough } from "./pass-through";

export const TOLL_DEDUPE_DAYS = 14;
/** Shown on every toll and ticket row. The ledger does not record paying the agency. */
export const AGENCY_PAYMENT_NOTE = "Agency Payment Not Tracked";

/**
 * Tolls And Tickets is the source page. While that screen is compiled off,
 * the link opens Charges, which is the live toll and violation list.
 */
export const TOLL_SOURCE_HREF = TOLLS_TICKETS_LEDGER_ENABLED ? "/admin?tab=tolls_tickets" : "/admin?tab=accounting&view=payments&sub=charges";

export const LEDGER_SOURCES = ["manual", "toll", "ticket", "stripe", "reimbursement"] as const;
export type LedgerSource = (typeof LEDGER_SOURCES)[number];

export const LEDGER_SOURCE_LABEL: Record<LedgerSource, string> = {
  manual: "Manual",
  toll: "Toll Charge",
  ticket: "Ticket",
  stripe: "Stripe",
  reimbursement: "Reimbursement",
};

export const LEDGER_SOURCE_OPTIONS = LEDGER_SOURCES.map((value) => ({ value, label: LEDGER_SOURCE_LABEL[value] }));

/** Categories the P&L expense list does not have. They filter the ledger only. */
export const LEDGER_EXTRA_CATEGORIES = [
  { value: "ticket", label: "Ticket" },
  { value: "fees", label: "Fees" },
] as const;

const TICKET_TYPES = new Set(["ticket", "tickets", "citation", "citations", "red_light", "speeding", "parking", "impound"]);
const VOID_STATUSES = new Set(["void", "voided", "cancelled", "canceled"]);
const DEDUPE_CATEGORIES = new Set(["tolls", "parking"]);
/** Same fee-type balance transactions as owner-pnl-fees.ts. A drift fails the sum check below. */
const FEE_TYPES = new Set(["stripe_fee", "stripe_fx_fee", "tax_fee", "application_fee", "application_fee_refund"]);

export type ManualExpenseInput = {
  id: string;
  vehicle_id: string;
  vendor_id?: string | null;
  rental_id?: string | null;
  category: string;
  description: string;
  amount: unknown;
  incurred_on: string;
  payment_method?: string | null;
  reference?: string | null;
  receipt_path?: string | null;
  receipt_name?: string | null;
  receipt_mime?: string | null;
  is_recurring?: boolean | null;
  notes?: string | null;
  created_at?: string | null;
};

export type TollChargeInput = {
  id: string;
  vehicle_id: string;
  charge_type: string;
  amount: unknown;
  /** What the renter is charged on top. Never added to an expense: it only sizes how much of the bill is repaid. */
  admin_fee?: unknown;
  /** The payments row the renter pays this bill on. Null when none: nothing is repaid. */
  payment_id?: string | null;
  agency?: string | null;
  agency_due_date?: string | null;
  created_at?: string | null;
  status?: string | null;
  reference_number?: string | null;
  notes?: string | null;
};

/** The payments row a toll or ticket bill is billed on. */
export type TollPaymentInput = {
  id: string;
  status?: string | null;
  amount?: unknown;
  net_collected?: unknown;
  refunded_amount?: unknown;
  notes?: string | null;
};

export type DedupeExpense = {
  id: string;
  vehicle_id: string;
  category: string;
  amount: unknown;
  incurred_on: string;
  reference?: string | null;
};

export type LedgerDraft = {
  id: string;
  source: LedgerSource;
  sourceLabel: string;
  category: string;
  categoryLabel: string;
  description: string;
  amount: number;
  incurred_on: string;
  vehicle_id: string | null;
  vendor_id: string | null;
  rental_id: string | null;
  payment_method: string | null;
  reference: string | null;
  receipt_path: string | null;
  receipt_name: string | null;
  receipt_mime: string | null;
  is_recurring: boolean;
  notes: string | null;
  created_at: string;
  editable: boolean;
  href: string | null;
  stripeId: string | null;
  statusNote: string | null;
  agency: string | null;
  /** Toll or ticket expense the renter paid back, cents. The row shows the whole bill; totals count only the rest. */
  repaidCents?: number;
  /** Dated after today (ET): listed with an Upcoming tag, left out of every total until its day (t1160u). */
  upcoming?: boolean;
};

export type LedgerFilters = {
  from?: string | null;
  through?: string | null;
  vehicleId?: string | null;
  category?: string | null;
  vendorId?: string | null;
  status?: "" | "receipt" | "missing" | string | null;
  source?: string | null;
  q?: string | null;
  vehicleHits?: readonly string[];
  vendorHits?: readonly string[];
};

export type AssembledLedger = {
  rows: LedgerDraft[];
  /** Sum of every filtered row, cents. Null when a scan was cut off or Stripe fees did not load. */
  totalCents: number | null;
  /** Toll and ticket rows in `rows`, cents. Null when the toll scan was cut off. */
  tollsCents: number | null;
  /** The same toll and ticket rows by month (YYYY-MM), cents. They add up to tollsCents. Null when it is null. */
  tollsByMonth: Record<string, number> | null;
  /** The same toll and ticket rows by day (YYYY-MM-DD), cents. They add up to tollsCents. Null when it is null. */
  tollsByDay?: Record<string, number> | null;
  /** Stripe rows in `rows`, cents. Null when the fee read failed. */
  feesCents: number | null;
  /** Manual rows in `rows`, cents. Null when the expense scan was cut off. */
  manualCents: number | null;
  feesKnown: boolean;
  skippedTollIds: string[];
  /** Toll and ticket bills the renter has paid back in full. They stay in `rows` tagged Repaid and are left out of every total. */
  repaidTollIds: string[];
  /** Toll and ticket expense the renters paid back, cents. Left out of the totals above (rows keep the full bill). */
  repaidTollsCents: number;
  /** Rows dated after today (ET), cents. Listed and tagged Upcoming, left out of every total above. Null when totalCents is null. */
  upcomingCents: number | null;
  /** Purchase and Onboarding rows in the same total, cents. Null when totalCents is null. */
  investedCents: number | null;
};

/** Eastern calendar date of an instant. Null when the value is not a time. */
export function easternCalendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return etYmd(date);
}

/**
 * Ledger date for a toll or ticket.
 * agency_due_date when it starts with a calendar day; otherwise the Eastern
 * date of created_at. See the file comment for the midnight example.
 */
export function tollLedgerDate(row: { agency_due_date?: string | null; created_at?: string | null }): string | null {
  const due = (row.agency_due_date ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(due)) return due.slice(0, 10);
  return easternCalendarDate(row.created_at);
}

export function tollLedgerKind(chargeType: string | null | undefined): "toll" | "ticket" | null {
  const kind = String(chargeType ?? "").trim().toLowerCase();
  if (kind === "toll") return "toll";
  if (TICKET_TYPES.has(kind)) return "ticket";
  return null;
}

export function isVoidedTollStatus(status: string | null | undefined): boolean {
  return VOID_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

export function calendarDaysApart(a: string, b: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const utc = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
  return Math.abs(Math.round((utc(a) - utc(b)) / 86_400_000));
}

function centsOf(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function dollarsOf(value: unknown): number | null {
  const cents = centsOf(value);
  return cents === null ? null : cents / 100;
}

function normRef(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * A toll is already on the ledger as a manual expense when either:
 * the same vehicle has a tolls or parking expense for the same amount within
 * 14 calendar days of the toll's ledger date, or a reference link exists
 * (the expense reference equals the toll reference number or the toll id,
 * same vehicle). The reference link does not also require the amount or the
 * date. The manual row is the one that stays.
 */
export function tollMatchesExpense(toll: TollChargeInput, expense: DedupeExpense, tollDate: string): boolean {
  if (!toll.vehicle_id || toll.vehicle_id !== expense.vehicle_id) return false;
  const expenseRef = normRef(expense.reference);
  const tollRef = normRef(toll.reference_number);
  if (expenseRef && (expenseRef === toll.id.trim().toLowerCase() || (tollRef && expenseRef === tollRef))) return true;
  if (!DEDUPE_CATEGORIES.has(String(expense.category ?? "").trim().toLowerCase())) return false;
  const tollCents = centsOf(toll.amount);
  const expenseCents = centsOf(expense.amount);
  if (tollCents === null || expenseCents === null || tollCents !== expenseCents) return false;
  const apart = calendarDaysApart(tollDate, expense.incurred_on);
  return apart !== null && apart <= TOLL_DEDUPE_DAYS;
}

export function truncateStripeId(id: string): string {
  const clean = id.trim();
  if (clean.length <= 16) return clean;
  return `${clean.slice(0, 10)}…${clean.slice(-4)}`;
}

/** The selected period as the same Eastern window Owner P&L uses for fees. All Time is that period, not a second unscoped list. */
export function ledgerFeeWindow(from: string | null | undefined, through: string | null | undefined, now = new Date()): { gte: number; lt: number } | null {
  if (from && through) {
    const window = spanWindow(from, through);
    return window ? { gte: window.gte, lt: window.lt } : null;
  }
  if (from || through) return null;
  const range = resolvePnlRange({ preset: "all_time", now, from: null, through: null });
  return range ? { gte: range.current.gte, lt: range.current.lt } : null;
}

type FeeLine = { id: string; created: number; cents: number };

/**
 * One line per balance transaction that changes the fee cost inside the window.
 * The sum equals stripeFeeCostCents for that window. A bad row fails the whole
 * read, the same way the Fees figure fails, so the list cannot show a partial fee.
 */
export function stripeFeeLines(txns: readonly OwnerFeeTxn[], window: { gte: number; lt: number }): { ok: true; lines: FeeLine[]; cents: number } | { ok: false } {
  if (!Number.isSafeInteger(window.gte) || !Number.isSafeInteger(window.lt) || window.lt <= window.gte) return { ok: false };
  const lines: FeeLine[] = [];
  let impact = 0;
  for (const txn of txns) {
    if (!Number.isSafeInteger(txn.created) || txn.created < window.gte || txn.created >= window.lt) continue;
    if (txn.type === "payout") continue;
    if (txn.currency !== "usd") return { ok: false };
    if (!Number.isSafeInteger(txn.amount) || !Number.isSafeInteger(txn.fee) || !Number.isSafeInteger(txn.net)) return { ok: false };
    if (txn.amount - txn.fee !== txn.net) return { ok: false };
    const contribution = FEE_TYPES.has(txn.type) ? txn.net : -txn.fee;
    const next = impact + contribution;
    if (!Number.isSafeInteger(contribution) || !Number.isSafeInteger(next)) return { ok: false };
    impact = next;
    const cents = -contribution;
    if (cents === 0) continue;
    if (!txn.id) return { ok: false };
    lines.push({ id: txn.id, created: txn.created, cents });
  }
  const check = stripeFeeCostCents(txns, window);
  const cents = -impact;
  if (!check.ok || check.feesCents !== cents) return { ok: false };
  return { ok: true, lines, cents };
}

function inDates(date: string, from?: string | null, through?: string | null): boolean {
  if (from && date < from) return false;
  if (through && date > through) return false;
  return true;
}

function manualDraft(row: ManualExpenseInput): LedgerDraft | null {
  const amount = dollarsOf(row.amount);
  if (!row.id || !row.vehicle_id || !row.incurred_on || amount === null) return null;
  return {
    id: row.id,
    source: "manual",
    sourceLabel: LEDGER_SOURCE_LABEL.manual,
    category: row.category,
    categoryLabel: expenseCategoryLabel(row.category),
    description: row.description ?? "",
    amount,
    incurred_on: row.incurred_on,
    vehicle_id: row.vehicle_id,
    vendor_id: row.vendor_id ?? null,
    rental_id: row.rental_id ?? null,
    payment_method: row.payment_method ?? null,
    reference: row.reference ?? null,
    receipt_path: row.receipt_path ?? null,
    receipt_name: row.receipt_name ?? null,
    receipt_mime: row.receipt_mime ?? null,
    is_recurring: row.is_recurring === true,
    notes: row.notes ?? null,
    created_at: row.created_at ?? row.incurred_on,
    editable: true,
    href: null,
    stripeId: null,
    statusNote: null,
    agency: null,
  };
}

function tollDraft(row: TollChargeInput): LedgerDraft | null {
  const kind = tollLedgerKind(row.charge_type);
  if (!kind || isVoidedTollStatus(row.status)) return null;
  const incurred_on = tollLedgerDate(row);
  const amount = dollarsOf(row.amount);
  if (!row.id || !row.vehicle_id || !incurred_on || amount === null || amount < 0) return null;
  const agency = (row.agency ?? "").trim();
  return {
    id: row.id,
    source: kind,
    sourceLabel: LEDGER_SOURCE_LABEL[kind],
    category: kind === "toll" ? "tolls" : "ticket",
    categoryLabel: kind === "toll" ? "Tolls" : "Ticket",
    description: agency || (kind === "toll" ? "Toll" : "Ticket"),
    amount,
    incurred_on,
    vehicle_id: row.vehicle_id,
    vendor_id: null,
    rental_id: null,
    payment_method: null,
    reference: row.reference_number ?? null,
    receipt_path: null,
    receipt_name: null,
    receipt_mime: null,
    is_recurring: false,
    notes: row.notes ?? null,
    created_at: row.created_at ?? incurred_on,
    editable: false,
    href: TOLL_SOURCE_HREF,
    stripeId: null,
    statusNote: AGENCY_PAYMENT_NOTE,
    agency: agency || null,
  };
}

function reimbursementDraft(part: ReimbursementExpensePart): LedgerDraft {
  return {
    id: part.id,
    source: "reimbursement",
    sourceLabel: LEDGER_SOURCE_LABEL.reimbursement,
    category: "reimbursement",
    categoryLabel: "Reimbursement",
    description: "Renter Reimbursement",
    amount: part.cents / 100,
    incurred_on: part.paidOn,
    vehicle_id: part.vehicleId || null,
    vendor_id: null,
    rental_id: null,
    payment_method: null,
    reference: null,
    receipt_path: null,
    receipt_name: null,
    receipt_mime: null,
    is_recurring: false,
    notes: null,
    created_at: part.paidOn,
    editable: false,
    href: "/admin?tab=accounting&view=expenses&sub=reimbursements",
    stripeId: null,
    statusNote: null,
    agency: null,
  };
}

function feeDraft(line: FeeLine): LedgerDraft | null {
  const incurred_on = etYmd(new Date(line.created * 1000));
  if (!incurred_on) return null;
  return {
    id: line.id,
    source: "stripe",
    sourceLabel: LEDGER_SOURCE_LABEL.stripe,
    category: "fees",
    categoryLabel: "Fees",
    description: line.cents < 0 ? "Stripe Fee Returned" : "Stripe Processing Fee",
    amount: line.cents / 100,
    incurred_on,
    vehicle_id: null,
    vendor_id: null,
    rental_id: null,
    payment_method: "Stripe",
    reference: truncateStripeId(line.id),
    receipt_path: null,
    receipt_name: null,
    receipt_mime: null,
    is_recurring: false,
    notes: null,
    created_at: new Date(line.created * 1000).toISOString(),
    editable: false,
    href: null,
    stripeId: line.id,
    statusNote: null,
    agency: null,
  };
}

function matchesFilters(row: LedgerDraft, filters: LedgerFilters): boolean {
  if (!inDates(row.incurred_on, filters.from, filters.through)) return false;
  if (filters.vehicleId && row.vehicle_id !== filters.vehicleId) return false;
  if (filters.category && row.category !== filters.category) return false;
  if (filters.vendorId && row.vendor_id !== filters.vendorId) return false;
  if (filters.status === "receipt" && !row.receipt_path) return false;
  if (filters.status === "missing" && row.receipt_path) return false;
  if (filters.source && row.source !== filters.source) return false;
  const q = (filters.q ?? "").trim().toLowerCase();
  if (!q) return true;
  const hay = [row.description, row.reference, row.notes, row.receipt_name, row.agency, row.stripeId, row.sourceLabel, row.categoryLabel].filter(Boolean).join(" ").toLowerCase();
  if (hay.includes(q)) return true;
  if (row.vehicle_id && (filters.vehicleHits ?? []).includes(row.vehicle_id)) return true;
  if (row.vendor_id && (filters.vendorHits ?? []).includes(row.vendor_id)) return true;
  return false;
}

function sumCents(rows: readonly LedgerDraft[], source?: LedgerSource | "tolls"): number {
  return rows.reduce((sum, row) => {
    if (source === "tolls" && row.source !== "toll" && row.source !== "ticket") return sum;
    if (source && source !== "tolls" && row.source !== source) return sum;
    if (row.upcoming) return sum;
    return sum + Math.round(row.amount * 100) - (row.repaidCents ?? 0);
  }, 0);
}

function tollsByMonth(rows: readonly LedgerDraft[]): Record<string, number> {
  return tollsBy(rows, 7);
}

/** Toll and ticket rows grouped by the first `length` characters of their ledger date: 7 is the month, 10 is the day. */
function tollsBy(rows: readonly LedgerDraft[], length: 7 | 10): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    if (row.source !== "toll" && row.source !== "ticket") continue;
    const key = String(row.incurred_on ?? "").slice(0, length);
    out[key] = (out[key] ?? 0) + Math.round(row.amount * 100) - (row.repaidCents ?? 0);
  }
  return out;
}

/**
 * Manual expenses, toll and ticket bills, and Stripe fee rows for one period.
 * Filters apply after the union, so a source or category filter cannot hide
 * the manual row that a toll was deduped against and then show the toll anyway.
 */
export function assembleLedger(input: {
  expenses: readonly ManualExpenseInput[];
  tolls: readonly TollChargeInput[];
  reimbursements?: readonly ReimbursementMoneyRow[];
  dedupeExpenses?: readonly DedupeExpense[];
  feeTxns: readonly OwnerFeeTxn[] | null;
  feeWindow: { gte: number; lt: number } | null;
  filters?: LedgerFilters;
  expensesCapped?: boolean;
  tollsCapped?: boolean;
  reimbursementsCapped?: boolean;
  /** The payments rows the toll and ticket bills are billed on. A bill with no row here is not repaid. */
  tollPayments?: readonly TollPaymentInput[];
  /** Today, ET (YYYY-MM-DD). Rows dated after it are tagged upcoming and left out of the totals. */
  today?: string | null;
}): AssembledLedger {
  const filters = input.filters ?? {};
  const pool: DedupeExpense[] = [
    ...(input.dedupeExpenses ?? []),
    ...input.expenses.map((row) => ({
      id: row.id,
      vehicle_id: row.vehicle_id,
      category: row.category,
      amount: row.amount,
      incurred_on: row.incurred_on,
      reference: row.reference,
    })),
  ];
  const skippedTollIds: string[] = [];
  const repaidTollIds: string[] = [];
  let repaidTollsCents = 0;
  const paymentById = new Map((input.tollPayments ?? []).map((payment) => [payment.id, payment]));
  const tolls: LedgerDraft[] = [];
  for (const row of input.tolls) {
    const draft = tollDraft(row);
    if (!draft) continue;
    const date = draft.incurred_on;
    if (pool.some((expense) => tollMatchesExpense(row, expense, date))) {
      skippedTollIds.push(row.id);
      continue;
    }
    // A bill the renter pays us back is never our cost (Dolmar, Dec 15 2026): once paid, and while it is still
    // open on a live payments row. Only a bill with no payments row, or one that was voided, waived or refunded,
    // stays an expense. Earnings Overview, Revenue and Expenses all read this one figure, so no card can differ.
    const paid = row.payment_id ? paymentById.get(row.payment_id) : undefined;
    if (paid) {
      const billCents = Math.round(draft.amount * 100);
      const status = String(paid.status ?? "").trim().toLowerCase();
      const split = splitPassThrough({ chargeType: row.charge_type, amount: row.amount as string | number | null, adminFee: row.admin_fee as string | number | null | undefined, notes: row.notes }, paid.notes);
      const collectedCents = Math.round(collectedNet({ status: paid.status, net_collected: paid.net_collected, amount: paid.amount, refunded_amount: paid.refunded_amount }) * 100);
      const collected = Math.min(billCents, reimbursedExpenseCents(split, collectedCents));
      const owedBack = status !== "paid" && !PASS_THROUGH_VOID.has(status);
      const repaid = owedBack ? billCents : collected;
      if (repaid > 0) {
        repaidTollsCents += repaid;
        draft.repaidCents = repaid;
        if (repaid >= billCents) {
          repaidTollIds.push(row.id);
          draft.statusNote = owedBack ? "Renter Owes" : "Repaid";
        } else draft.statusNote = "Part Repaid";
      }
    }
    tolls.push(draft);
  }

  let feesKnown = false;
  let feeRows: LedgerDraft[] = [];
  if (input.feeTxns && input.feeWindow) {
    const lines = stripeFeeLines(input.feeTxns, input.feeWindow);
    if (lines.ok) {
      feesKnown = true;
      feeRows = lines.lines.map(feeDraft).filter((row): row is LedgerDraft => row !== null);
    }
  }

  const paidBack = reimbursementExpenses(input.reimbursements ?? []);
  const paidRows = paidBack.parts.map(reimbursementDraft);
  const manuals = input.expenses.map(manualDraft).filter((row): row is LedgerDraft => row !== null);
  const today = input.today ?? null;
  const rows = [...manuals, ...tolls, ...feeRows, ...paidRows]
    .filter((row) => matchesFilters(row, filters))
    .map((row) => (today && row.incurred_on > today ? { ...row, upcoming: true } : row));
  const complete = feesKnown && !input.expensesCapped && !input.tollsCapped && !input.reimbursementsCapped && paidBack.complete;
  return {
    rows,
    totalCents: complete ? sumCents(rows) : null,
    tollsCents: input.tollsCapped ? null : sumCents(rows, "tolls"),
    tollsByMonth: input.tollsCapped ? null : tollsByMonth(rows),
    tollsByDay: input.tollsCapped ? null : tollsBy(rows, 10),
    feesCents: feesKnown ? sumCents(rows, "stripe") : null,
    manualCents: input.expensesCapped ? null : sumCents(rows, "manual"),
    feesKnown,
    skippedTollIds,
    repaidTollIds,
    repaidTollsCents,
    upcomingCents: complete ? rows.reduce((sum, row) => (row.upcoming ? sum + Math.round(row.amount * 100) - (row.repaidCents ?? 0) : sum), 0) : null,
    investedCents: complete ? rows.reduce((sum, row) => {
      if (row.upcoming || !isVehicleCapitalExpense(row.category)) return sum;
      return sum + Math.round(row.amount * 100) - (row.repaidCents ?? 0);
    }, 0) : null,
  };
}

function labelOf(map: ReadonlyMap<string, string> | undefined, id: string | null, empty: string): string {
  if (!id) return empty;
  return map?.get(id) ?? "~";
}

/** Stable order for the ledger. Date is newest first unless dir is asc. */
export function sortLedger(
  rows: readonly LedgerDraft[],
  sort: ExpenseSort = "date",
  dir: "asc" | "desc" = "desc",
  labels?: { vehicle?: ReadonlyMap<string, string>; vendor?: ReadonlyMap<string, string> },
): LedgerDraft[] {
  const sign = dir === "asc" ? 1 : -1;
  const text = (row: LedgerDraft) => {
    if (sort === "amount") return "";
    if (sort === "category") return row.categoryLabel || expenseCategoryLabel(row.category);
    if (sort === "source") return row.sourceLabel;
    if (sort === "vehicle") return labelOf(labels?.vehicle, row.vehicle_id, "Company");
    if (sort === "vendor") return labelOf(labels?.vendor, row.vendor_id, "~");
    return row.incurred_on;
  };
  return [...rows].sort((a, b) => {
    if (sort === "amount") {
      const byAmount = (a.amount - b.amount) * sign;
      if (byAmount) return byAmount;
    } else {
      const byText = text(a).localeCompare(text(b)) * (sort === "date" ? sign : dir === "asc" ? 1 : -1);
      if (byText) return byText;
    }
    const byDate = b.incurred_on.localeCompare(a.incurred_on);
    if (byDate) return byDate;
    return a.id.localeCompare(b.id);
  });
}
