// Manual Payments — shared rules (browser-safe, pure).
// The database RPCs in 20261220180000_manual_payment_collections.sql are the
// authority once applied; this module drives the live UI and its tests.

import { etToday } from "@/lib/money-rules";

export const MANUAL_PAYMENTS_LIVE = true;
export const PENDING_HOURS = 48;
export const RECEIPT_BUCKET = "payment-receipts";

export type Method = "cash_app" | "venmo" | "zelle" | "cash" | "bank_transfer" | "check" | "money_order" | "other";
export type Role = "owner" | "manager" | "coordinator" | "driver";
export type CollStatus = "pending" | "verified" | "rejected" | "reversed" | "expired";

export const METHOD_LABEL: Record<Method, string> = {
  cash_app: "Cash App", venmo: "Venmo", zelle: "Zelle", cash: "Cash",
  bank_transfer: "Bank Transfer", check: "Check", money_order: "Money Order", other: "Other",
};
export const STATUS_LABEL: Record<CollStatus, string> = {
  pending: "Pending Verification", verified: "Verified", rejected: "Rejected", reversed: "Reversed", expired: "Expired — Review Needed",
};

export type Charge = { id: string; amount: number; balance: number; status: string; stripeInProgress?: boolean };
export type AuditEntry = { at: string; actor: string; action: string; reason?: string };
export type Collection = {
  id: string; chargeId: string; method: Method; amount: number; receivedOn: string;
  reference?: string; hasReceipt: boolean; receiptPath?: string; cashRecipient?: string; notes?: string;
  status: CollStatus; recordedBy: string; recordedById?: string; recordedAt: string; expiresAt: string;
  decidedBy?: string; selfException?: string; reason?: string; audit: AuditEntry[];
};

export type PaymentMoney = {
  status: string;
  balance_due: number | null;
  amount: number;
  paid_date?: string | null;
  payment_method?: string | null;
};

const CLOSED = new Set(["paid", "refunded", "waived", "void"]);
const r2 = (n: number) => Math.round(n * 100) / 100;
export const normRef = (r?: string) => (r ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") || null;
export const isLiveStatus = (c: Collection, now: Date) => c.status === "pending" && new Date(c.expiresAt) > now;

/** Reserved = live pending allocations (never reduce the real balance). */
export function reserved(chargeId: string, all: Collection[], now: Date, exceptId?: string) {
  return all.filter((c) => c.chargeId === chargeId && c.id !== exceptId && isLiveStatus(c, now)).reduce((s, c) => s + c.amount, 0);
}

export function canRecord(role: Role) { return role === "owner" || role === "manager" || role === "coordinator"; }
export function canDecide(role: Role) { return role === "owner" || role === "manager"; }

export type Input = { method: Method; amount: number; receivedOn: string; reference?: string; hasReceipt: boolean; cashRecipient?: string; notes?: string };

export function validateRecord(i: Input, charge: Charge, all: Collection[], role: Role, now: Date): string | null {
  if (!canRecord(role)) return "Not allowed to record payments";
  if (!(i.amount > 0)) return "Enter an amount above $0";
  if (i.receivedOn > etToday(now)) return "Date received cannot be in the future";
  const ref = normRef(i.reference);
  if (["cash_app", "venmo", "zelle", "bank_transfer", "money_order"].includes(i.method) && !i.hasReceipt && !ref) return "Add a receipt or a transaction reference";
  if (i.method === "check" && !i.hasReceipt) return "Add a check image or deposit confirmation";
  if (i.method === "cash" && (!i.notes?.trim() || !i.cashRecipient?.trim())) return "Cash needs a written note and who received it";
  if (i.method === "other" && (!i.notes?.trim() || (!i.hasReceipt && !ref))) return "Other needs supporting evidence and an explanation";
  if (CLOSED.has(charge.status)) return `This charge is already ${charge.status}`;
  if (charge.stripeInProgress) return "A card payment is in progress for this charge";
  // Expired entries still count: expiry is not proof money never arrived — reconcile the original instead.
  if (ref && all.some((c) => normRef(c.reference) === ref && c.method === i.method && c.status !== "rejected"))
    return "This reference was already recorded";
  if (i.method === "cash" && all.some((c) => c.chargeId === charge.id && c.method === "cash" && c.status === "expired" && c.amount === i.amount && c.receivedOn === i.receivedOn))
    return "A matching expired cash entry exists — reconcile it instead";
  const res = reserved(charge.id, all, now);
  if (i.amount > charge.balance - res + 0.0001) return `Amount is more than the remaining balance ($${charge.balance} open, $${res} already pending)`;
  return null;
}

export function validateVerify(c: Collection, charge: Charge, all: Collection[], role: Role, actor: string, fundsConfirmed: boolean, note: string, selfReason: string, now: Date): string | null {
  if (!canDecide(role)) return "Only a Manager or Admin can verify payments";
  if (c.status !== "pending") return `Payment record is ${STATUS_LABEL[c.status]}`;
  if (new Date(c.expiresAt) <= now) return "This pending payment has expired";
  if (!fundsConfirmed || !note.trim()) return "Confirm the money arrived and say how you checked (a screenshot alone is not proof)";
  if (c.method === "cash" && role !== "owner") return "Cash payments need Admin verification";
  const self = c.recordedById ? c.recordedById === actor : c.recordedBy === actor;
  if (self) {
    if (role !== "owner") return "Another Manager or the Admin must verify a payment you recorded";
  } else if (selfReason.trim()) return "Exception reason is only for verifying your own entry";
  if (CLOSED.has(charge.status)) return `This charge is already ${charge.status}`;
  // Atomic recheck: balance minus OTHER live reservations.
  if (c.amount > charge.balance - reserved(charge.id, all, now, c.id) + 0.0001) return `Amount is more than the remaining balance ($${charge.balance})`;
  return null;
}

export function validateRecordAndVerify(i: Input, charge: Charge, all: Collection[], role: Role, fundsConfirmed: boolean, note: string, now: Date): string | null {
  if (role !== "owner") return "Only the Admin can Record & Verify";
  const rec = validateRecord(i, charge, all, role, now);
  if (rec) return rec;
  if (!fundsConfirmed || !note.trim()) return "Confirm the money arrived and say how you checked (a screenshot alone is not proof)";
  return null;
}

export function validateReason(role: Role, c: Collection, want: CollStatus, reason: string): string | null {
  if (!canDecide(role)) return "Only a Manager or Admin can do this";
  if (!reason.trim()) return "A reason is required";
  if (c.status !== want) return `Payment record is ${STATUS_LABEL[c.status]}`;
  return null;
}

export function validateExtend(role: Role, c: Collection, reason: string, now: Date): string | null {
  if (role !== "owner") return "Only the Admin can extend a deadline";
  if (!reason.trim()) return "A reason is required";
  if (c.status !== "pending" && c.status !== "expired") return "Only pending or expired payments can be extended";
  void now;
  return null;
}

/** Reconcile an expired entry: Manager/Owner, reason required, re-reserves only if still available. */
export function validateReconcile(role: Role, c: Collection, charge: Charge, all: Collection[], reason: string, now: Date): string | null {
  if (!canDecide(role)) return "Only a Manager or Admin can reconcile";
  if (!reason.trim()) return "A reason is required";
  if (c.status !== "expired") return "Only expired payments can be reconciled";
  if (c.amount > charge.balance - reserved(charge.id, all, now, c.id) + 0.0001) return `Amount is more than the remaining balance ($${charge.balance})`;
  return null;
}

export function timeLeft(expiresAt: string, now: Date) {
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (ms <= 0) return "Expired";
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60_000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Expiry sweep: pending past deadline → expired. Releases reservation; no money moves. */
export function sweepExpired(all: Collection[], now: Date): Collection[] {
  return all.map((c) => c.status === "pending" && new Date(c.expiresAt) <= now
    ? { ...c, status: "expired", audit: [...c.audit, { at: now.toISOString(), actor: "system", action: "Expired (48-hour deadline passed)" }] }
    : c);
}

export const addHours = (d: Date, h: number) => new Date(d.getTime() + h * 3600_000).toISOString();

/** Apply a verified collection to a charge. Partial keeps the open status; full pay marks paid. */
export function applyVerifiedToPayment(row: PaymentMoney, amount: number, receivedOn: string, method: string): PaymentMoney {
  const open = row.balance_due == null ? Number(row.amount || 0) : Number(row.balance_due);
  const next = r2(open - amount);
  return {
    ...row,
    balance_due: next,
    paid_date: receivedOn,
    payment_method: method,
    status: next <= 0 ? "paid" : row.status,
  };
}

/** Reverse a verified collection: restore balance and, when the charge is no longer covered, the open status. */
export function applyReversedToPayment(row: PaymentMoney, amount: number, before?: Partial<PaymentMoney> | null): PaymentMoney {
  const open = row.balance_due == null ? 0 : Number(row.balance_due);
  const next = r2(open + amount);
  if (next <= 0) return { ...row, balance_due: next, status: "paid" };
  return {
    ...row,
    balance_due: next,
    status: row.status === "paid" ? String(before?.status || "unpaid") : row.status,
    paid_date: before?.paid_date ?? null,
    payment_method: before?.payment_method ?? row.payment_method,
  };
}

export function receiptObjectPath(paymentId: string, fileName: string, now = Date.now()): string {
  const safe = fileName.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "receipt";
  return `manual/${paymentId}/${now}-${safe}`;
}

export type CollectionRow = {
  id: string;
  payment_id: string;
  method: string;
  amount: number | string;
  received_on: string;
  reference?: string | null;
  receipt_path?: string | null;
  has_receipt?: boolean | null;
  cash_recipient?: string | null;
  notes?: string | null;
  status: string;
  recorded_by?: string | null;
  recorded_by_name?: string | null;
  recorded_at: string;
  decided_by_name?: string | null;
  decision_note?: string | null;
  self_exception?: string | null;
  expires_at: string;
  audit?: unknown;
};

export function collectionFromRow(row: CollectionRow): Collection {
  const audit = Array.isArray(row.audit) ? row.audit as AuditEntry[] : [];
  return {
    id: row.id,
    chargeId: row.payment_id,
    method: row.method as Method,
    amount: Number(row.amount),
    receivedOn: String(row.received_on).slice(0, 10),
    reference: row.reference ?? undefined,
    hasReceipt: Boolean(row.has_receipt || row.receipt_path),
    receiptPath: row.receipt_path ?? undefined,
    cashRecipient: row.cash_recipient ?? undefined,
    notes: row.notes ?? undefined,
    status: row.status as CollStatus,
    recordedBy: row.recorded_by_name || "Team",
    recordedById: row.recorded_by ?? undefined,
    recordedAt: row.recorded_at,
    expiresAt: row.expires_at,
    decidedBy: row.decided_by_name ?? undefined,
    selfException: row.self_exception ?? undefined,
    reason: row.decision_note ?? undefined,
    audit,
  };
}
