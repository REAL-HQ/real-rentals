// Custom Payment Links that settle a renter's open balance (rent, late fees,
// fees). Pure helpers: metadata packing (Stripe's 500-char value limit),
// oldest-open-balance allocation, and negotiated-amount splits. Database and
// Stripe I/O live in custom-payment-link.server.ts.

import { paymentOwed } from "@/lib/rental-owes";

export const META_VALUE_MAX = 500;
export const CUSTOM_LINK_REASON = "custom_balance";

/** Open statuses a custom link or fallback payment may settle. Collections stay on that tab. */
export const SETTLE_OPEN_STATUSES = ["upcoming", "current", "overdue", "past_due", "late", "failed", "unpaid", "pending"] as const;

/** Row types a balance payment applies to, oldest due first. Tolls are pass-through and stay out unless selected. */
export const BALANCE_ROW_TYPES = ["rent", "late_fee", "fee", "damage", "other"] as const;

export const PASS_THROUGH_ROW_TYPES = ["toll"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVOICE = /^in_[A-Za-z0-9]+$/;
const SETTLED = new Set(["paid", "void", "voided", "refunded", "cancelled", "canceled", "waived", "entered_in_error"]);

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export type BalanceRow = {
  id: string;
  type?: string | null;
  status?: string | null;
  amount?: unknown;
  balance_due?: unknown;
  late_fees?: unknown;
  due_date?: string | null;
  stripe_invoice_id?: string | null;
  stripe_payment_intent_id?: string | null;
  rental_id?: string | null;
  notes?: string | null;
  reason?: string | null;
};

export type RowAllocation = {
  rowId: string;
  type: string;
  dueDate: string | null;
  owedBefore: number;
  rentOwedBefore: number;
  applied: number;
  paidInFull: boolean;
  rentApplied: number;
  lateFeeApplied: number;
  invoiceId: string | null;
};

export type BalanceAllocation = {
  allocations: RowAllocation[];
  leftover: number;
  applied: number;
};

function metaOf(o: unknown): Record<string, unknown> {
  return o && typeof o === "object" && (o as any).metadata && typeof (o as any).metadata === "object" ? (o as any).metadata : {};
}

/** Pack ids into Stripe metadata values of at most 500 characters. */
export function packMetadataIds(ids: readonly string[], prefix: string): Record<string, string> {
  const clean = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  const out: Record<string, string> = {};
  let chunk: string[] = [];
  let n = 1;
  const key = () => (n === 1 ? prefix : `${prefix}_${n}`);
  const flush = () => {
    if (!chunk.length) return;
    out[key()] = chunk.join(",");
    chunk = [];
    n += 1;
  };
  for (const id of clean) {
    const next = chunk.length ? `${chunk.join(",")},${id}` : id;
    if (next.length > META_VALUE_MAX) flush();
    chunk.push(id);
  }
  flush();
  return out;
}

/** Read packed ids from one or more Stripe objects (session, intent, link). */
export function unpackMetadataIds(prefix: string, ...objs: unknown[]): string[] {
  const out: string[] = [];
  const take = (raw: unknown) => {
    const s = text(raw);
    if (!s) return;
    for (const part of s.split(/[\s,;]+/)) {
      const id = part.trim();
      if (id && !out.includes(id)) out.push(id);
    }
  };
  for (const o of objs) {
    const m = metaOf(o);
    take(m[prefix]);
    for (let i = 2; i <= 20; i++) take(m[`${prefix}_${i}`]);
  }
  return out;
}

export function paymentRowIdsOf(...objs: unknown[]): string[] {
  return unpackMetadataIds("payment_row_ids", ...objs).filter((id) => UUID.test(id)).map((id) => id.toLowerCase());
}

export function stripeInvoiceIdsOf(...objs: unknown[]): string[] {
  const fromMeta = unpackMetadataIds("stripe_invoice_id", ...objs).concat(unpackMetadataIds("stripe_invoice_ids", ...objs));
  return [...new Set(fromMeta.filter((id) => INVOICE.test(id)))];
}

export function rowTypeOf(row: BalanceRow): string {
  return String(row.type ?? "rent").trim().toLowerCase() || "rent";
}

export function isPassThroughRow(row: BalanceRow): boolean {
  return (PASS_THROUGH_ROW_TYPES as readonly string[]).includes(rowTypeOf(row));
}

export function isBalanceRow(row: BalanceRow): boolean {
  return (BALANCE_ROW_TYPES as readonly string[]).includes(rowTypeOf(row));
}

export function isOpenSettleStatus(status: unknown): boolean {
  return (SETTLE_OPEN_STATUSES as readonly string[]).includes(String(status ?? "").trim().toLowerCase());
}

export function owedOn(row: BalanceRow): number {
  return r2(paymentOwed(row));
}

/** Rent still owed on an open rent row: balance less late fees, never more than amount. */
export function rentOwedOn(row: BalanceRow): number {
  if (rowTypeOf(row) !== "rent") return 0;
  const amount = num(row.amount);
  const late = num(row.late_fees);
  const balance = row.balance_due == null || row.balance_due === "" ? amount + late : num(row.balance_due);
  return r2(Math.max(0, Math.min(amount, balance - late)));
}

export function lateFeeOwedOn(row: BalanceRow): number {
  if (SETTLED.has(String(row.status ?? "").toLowerCase())) return 0;
  if (rowTypeOf(row) === "late_fee") return owedOn(row);
  if (rowTypeOf(row) !== "rent") return 0;
  const late = Math.max(0, num(row.late_fees));
  const owed = owedOn(row);
  const rent = rentOwedOn(row);
  return r2(Math.max(0, Math.min(late, owed - rent)));
}

const TYPE_RANK: Record<string, number> = { rent: 0, late_fee: 1, fee: 2, damage: 3, other: 4, toll: 5 };

export function sortOldestOpen(rows: readonly BalanceRow[]): BalanceRow[] {
  return [...rows].sort((a, b) => {
    const da = String(a.due_date ?? "").slice(0, 10);
    const db = String(b.due_date ?? "").slice(0, 10);
    if (da !== db) return da.localeCompare(db);
    const ra = TYPE_RANK[rowTypeOf(a)] ?? 9;
    const rb = TYPE_RANK[rowTypeOf(b)] ?? 9;
    if (ra !== rb) return ra - rb;
    return String(a.id).localeCompare(String(b.id));
  });
}

/**
 * Spread `amount` over open rows, oldest due first. A rent row takes rent
 * first, then late fees sitting on that row. Tolls are included only when
 * `includeTolls` is true (explicit selection or a toll-tagged payment).
 */
export function allocateOldestOpen(args: {
  amount: number;
  rows: readonly BalanceRow[];
  selectedIds?: readonly string[] | null;
  includeTolls?: boolean;
}): BalanceAllocation {
  const selected = args.selectedIds?.length ? new Set(args.selectedIds.map((id) => id.toLowerCase())) : null;
  const pool = sortOldestOpen(args.rows.filter((row) => {
    if (!row.id || SETTLED.has(String(row.status ?? "").toLowerCase())) return false;
    if (selected && !selected.has(String(row.id).toLowerCase())) return false;
    if (!selected && !isOpenSettleStatus(row.status)) return false;
    if (isPassThroughRow(row)) return !!args.includeTolls || !!selected;
    if (!isBalanceRow(row) && !selected) return false;
    return owedOn(row) > 0.004;
  }));
  let left = r2(Math.max(0, args.amount));
  const allocations: RowAllocation[] = [];
  for (const row of pool) {
    if (left <= 0.004) break;
    const owed = owedOn(row);
    if (owed <= 0.004) continue;
    const applied = r2(Math.min(left, owed));
    left = r2(left - applied);
    const rentCap = rentOwedOn(row);
    const rentApplied = rowTypeOf(row) === "rent" ? r2(Math.min(applied, rentCap)) : 0;
    const lateFeeApplied = rowTypeOf(row) === "rent" ? r2(Math.max(0, applied - rentApplied)) : rowTypeOf(row) === "late_fee" ? applied : 0;
    allocations.push({
      rowId: row.id,
      type: rowTypeOf(row),
      dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
      owedBefore: owed,
      rentOwedBefore: rentCap,
      applied,
      paidInFull: applied + 0.005 >= owed,
      rentApplied,
      lateFeeApplied,
      invoiceId: text(row.stripe_invoice_id) || null,
    });
  }
  return { allocations, leftover: left, applied: r2(Math.max(0, args.amount) - left) };
}

/**
 * Invoice ids to mark paid out of band. A subscription invoice bills the week's
 * rent, so it is covered once that rent is paid in full, even if late fees on
 * the same row are still owed. Other rows cover their invoice only when paid
 * in full. Extra ids from metadata are included so a replay still closes them.
 */
export function invoicesCoveredBy(allocations: readonly RowAllocation[], extra: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const a of allocations) {
    if (!a.invoiceId) continue;
    const covered = a.type === "rent" ? a.rentApplied + 0.005 >= a.rentOwedBefore && a.rentOwedBefore > 0.004 : a.paidInFull;
    if (covered && !out.includes(a.invoiceId)) out.push(a.invoiceId);
  }
  for (const id of extra) if (INVOICE.test(id) && !out.includes(id)) out.push(id);
  return out;
}

export function selectedTotal(rows: readonly BalanceRow[]): number {
  return r2(rows.reduce((s, r) => s + owedOn(r), 0));
}

export function invoiceIdsOn(rows: readonly BalanceRow[]): string[] {
  return [...new Set(rows.map((r) => text(r.stripe_invoice_id)).filter((id) => INVOICE.test(id)))];
}

/** Reasons that should settle open rent / late-fee / fee rows instead of writing a standalone fee. */
export function settlesOpenBalance(reason: string | null | undefined, rowType: string): boolean {
  const key = String(reason ?? "").trim().toLowerCase();
  if (key === "toll" || key === "ticket" || key === "citation") return false;
  if (key === "deposit" || key === "reservation_fee") return false;
  if (!key) return rowType === "rent" || rowType === "fee" || rowType === "late_fee";
  if (["rent", "late_fee", "fee", "deal", "custom", "custom_balance", "balance", "special", "weekly_rent", "daily_rent", "daily_50", "pickup_balance"].includes(key)) return true;
  return rowType === "rent" || rowType === "late_fee";
}
