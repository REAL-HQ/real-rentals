// One rule for "this due row was already paid on another row" (t893u, t894u, Nov 30 2026).
//
// Why: a Stripe Payment Link for a toll, fee or other one-off charge was recorded
// as a new paid row while the charge row staff posted before billing stayed open
// (Damon's $135.23 FDOT toll: Paid Nov 30 2026 on one row, still Due on another).
// The Payments list, Outstanding, Overdue Now, Due This Week, Collected This Week's
// expected amount and Bookings all counted the stale row. Every one of them now
// drops the rows this module names, so a paid charge is shown and counted once.
//
// Rent is not handled here: rent rows already settle by week (coveredRentIds in
// rental-ledger.ts and settleAllocatedRent in one-off-payment.server.ts).
// Reservation Fees and deposits have their own flows.
//
// Client-safe and pure: no database, no Stripe.
import { paymentCategory } from "@/lib/payment-category";
import { SETTLED_STATUSES } from "@/lib/money-rules";

/** A payments row in either shape: raw snake_case (Supabase) or the ledger's camelCase. */
export type SupersedeRow = {
  id?: unknown;
  type?: unknown;
  reason?: unknown;
  notes?: unknown;
  status?: unknown;
  amount?: unknown;
  rental_id?: unknown;
  rentalId?: unknown;
  driver_id?: unknown;
  driverId?: unknown;
  due_date?: unknown;
  dueDate?: unknown;
  created_at?: unknown;
  createdAt?: unknown;
};

/**
 * Statuses of a row that paid the charge. A fully refunded payment does not
 * close a charge: staff decide that (Void or Waive) on the charge itself.
 */
export const SUPERSEDING_STATUSES: ReadonlySet<string> = new Set(["paid", "partially_refunded"]);
/** Categories a separate paid row can supersede (rent settles by week elsewhere). */
const ONE_OFF: ReadonlySet<string> = new Set(["toll", "fee", "late_fee", "damage", "other"]);

const s = (v: unknown) => (v == null ? "" : String(v).trim());
const status = (r: SupersedeRow) => s(r.status).toLowerCase();
const cents = (v: unknown) => {
  const x = Number(v);
  return v == null || v === "" || !Number.isFinite(x) ? null : Math.round(x * 100);
};
const day = (v: unknown) => (/^(\d{4}-\d{2}-\d{2})/.exec(s(v)) ?? [])[1] ?? null;
const rentalOf = (r: SupersedeRow) => s(r.rental_id ?? r.rentalId) || null;
const driverOf = (r: SupersedeRow) => s(r.driver_id ?? r.driverId) || null;
const dueOf = (r: SupersedeRow) => day(r.due_date ?? r.dueDate);
const createdOf = (r: SupersedeRow) => s(r.created_at ?? r.createdAt);

/** Stripe Payment Link ids written in a row's notes or reason (plink_...). */
export function paymentLinkIdsOf(r: SupersedeRow): string[] {
  const text = `${s(r.notes)} ${s(r.reason)}`;
  return [...new Set(text.match(/plink_[A-Za-z0-9]+/g) ?? [])];
}

/**
 * The link a paid row was collected through: the "payment link plink_..." the
 * Stripe recorder writes, else the first link id on the row.
 */
export function collectedViaLinkOf(r: SupersedeRow): string | null {
  const m = /payment link (plink_[A-Za-z0-9]+)/i.exec(s(r.notes));
  return m?.[1] ?? paymentLinkIdsOf(r)[0] ?? null;
}

/** An open one-off charge: not settled, not in Collections, not rent, a Reservation Fee or a deposit. */
export function isOpenOneOffCharge(r: SupersedeRow): boolean {
  const st = status(r);
  if (!st || SETTLED_STATUSES.has(st) || SUPERSEDING_STATUSES.has(st) || st === "refunded" || st === "collections") return false;
  return ONE_OFF.has(paymentCategory(r));
}

function sameKind(a: SupersedeRow, b: SupersedeRow): boolean {
  const ka = paymentCategory(a), kb = paymentCategory(b);
  const fee = (k: string) => (k === "late_fee" ? "fee" : k);
  return fee(ka) === fee(kb);
}

function sameParty(open: SupersedeRow, paid: SupersedeRow): boolean {
  const ro = rentalOf(open), rp = rentalOf(paid);
  if (ro && rp) return ro === rp;
  const dO = driverOf(open), dP = driverOf(paid);
  return !!dO && dO === dP && (!ro || !rp);
}

/** Reference numbers (6+ digits: toll notices, invoice numbers) named on a row. */
export function referenceNumbersOf(r: SupersedeRow): string[] {
  const text = `${s(r.reason)} ${s(r.notes)}`.replace(/plink_[A-Za-z0-9]+|(?:pi|ch|py|cs_live|cs_test|in|sub|cus)_[A-Za-z0-9]+/g, " ");
  return [...new Set(text.match(/\d{6,}/g) ?? [])];
}

/**
 * Why `paid` settles `open`, or null. Same rental (or same driver when one side
 * has no rental), same kind, same amount to the cent, and either the Payment
 * Link the money came through is the one named on the open row, or both rows
 * carry the same due date and the payment was written after the charge was
 * posted (so an older, separately paid charge of the same amount never hides a
 * newer one). When both rows name reference numbers (a toll notice, an
 * invoice) and none match, they are different charges.
 */
export function supersedeReason(open: SupersedeRow, paid: SupersedeRow): "payment_link" | "same_due_date" | null {
  if (!isOpenOneOffCharge(open) || !SUPERSEDING_STATUSES.has(status(paid))) return null;
  if (s(open.id) && s(open.id) === s(paid.id)) return null;
  if (!sameParty(open, paid) || !sameKind(open, paid)) return null;
  const a = cents(open.amount), b = cents(paid.amount);
  if (a == null || b == null || a <= 0 || a !== b) return null;
  const link = collectedViaLinkOf(paid);
  if (link && paymentLinkIdsOf(open).includes(link)) return "payment_link";
  const refsO = referenceNumbersOf(open), refsP = referenceNumbersOf(paid);
  if (refsO.length && refsP.length && !refsO.some((x) => refsP.includes(x))) return null;
  const dO = dueOf(open), dP = dueOf(paid);
  const co = createdOf(open), cp = createdOf(paid);
  if (dO && dO === dP && (!co || !cp || cp >= co)) return "same_due_date";
  return null;
}

export type SupersededPair = { openId: string; paidId: string; by: "payment_link" | "same_due_date" };

/**
 * Pairs of (open row, paid row) where the paid row settles the open one. Each
 * paid row settles at most one open row, Payment Link matches first, then the
 * oldest open row, so two real charges of the same amount never both close on
 * one payment.
 */
export function supersededChargePairs(rows: readonly SupersedeRow[]): SupersededPair[] {
  const open = rows.filter((r) => s(r.id) && isOpenOneOffCharge(r));
  if (!open.length) return [];
  const paid = rows.filter((r) => s(r.id) && SUPERSEDING_STATUSES.has(status(r)) && ONE_OFF.has(paymentCategory(r)));
  if (!paid.length) return [];
  const candidates: (SupersededPair & { rank: number; openCreated: string })[] = [];
  for (const o of open) {
    for (const p of paid) {
      const by = supersedeReason(o, p);
      if (by) candidates.push({ openId: s(o.id), paidId: s(p.id), by, rank: by === "payment_link" ? 0 : 1, openCreated: createdOf(o) });
    }
  }
  candidates.sort((x, y) => x.rank - y.rank || x.openCreated.localeCompare(y.openCreated) || x.openId.localeCompare(y.openId) || x.paidId.localeCompare(y.paidId));
  const usedOpen = new Set<string>(), usedPaid = new Set<string>();
  const out: SupersededPair[] = [];
  for (const c of candidates) {
    if (usedOpen.has(c.openId) || usedPaid.has(c.paidId)) continue;
    usedOpen.add(c.openId);
    usedPaid.add(c.paidId);
    out.push({ openId: c.openId, paidId: c.paidId, by: c.by });
  }
  return out;
}

/** Ids of open due rows a separate paid row already settled. */
export function supersededChargeIds(rows: readonly SupersedeRow[]): Set<string> {
  return new Set(supersededChargePairs(rows).map((p) => p.openId));
}

/** The rows with every superseded due row removed: what every list, card and balance reads. */
export function withoutSupersededCharges<T extends SupersedeRow>(rows: readonly T[]): T[] {
  const ids = supersededChargeIds(rows);
  return ids.size ? rows.filter((r) => !ids.has(s(r.id))) : [...rows];
}

/** An incoming payment for a one-off charge (Stripe Payment Link, Checkout or a manual record). */
export type IncomingChargePayment = {
  rentalId: string | null;
  driverId?: string | null;
  /** The payments.type the money would be recorded as (toll, fee, late_fee, damage, other). */
  type: string;
  amountCents: number;
  paymentLinkId?: string | null;
  /** Free text that may name the charge: Stripe description, metadata reason, notice number. */
  text?: readonly (string | null | undefined)[];
};

export type ChargeToSettle = { row: SupersedeRow; by: "payment_link" | "reference" };

/**
 * The one open charge row an incoming payment pays, or null. Same rental (or
 * driver when there is no rental), same kind, same amount to the cent, and
 * either the Payment Link it came through is the one written on the row, or
 * a reference number it carries (a toll notice, an invoice number) is on the
 * row. Two or more candidates on the same rule is ambiguous: null, so the
 * caller records a new row and staff decide (nothing is ever settled on a
 * guess). Rent is not handled here (settleAllocatedRent settles rent weeks).
 */
export function pickOpenChargeToSettle(rows: readonly SupersedeRow[], incoming: IncomingChargePayment): ChargeToSettle | null {
  if (!(incoming.amountCents > 0)) return null;
  const probe: SupersedeRow = { type: incoming.type, reason: (incoming.text ?? []).filter(Boolean).join(" "), rental_id: incoming.rentalId, driver_id: incoming.driverId ?? null };
  if (!ONE_OFF.has(paymentCategory(probe))) return null;
  const candidates = rows.filter((r) =>
    s(r.id) && isOpenOneOffCharge(r) && sameParty(r, probe) && sameKind(r, probe) && cents(r.amount) === incoming.amountCents);
  if (!candidates.length) return null;
  const link = s(incoming.paymentLinkId) || null;
  if (link) {
    const byLink = candidates.filter((r) => paymentLinkIdsOf(r).includes(link));
    if (byLink.length === 1) return { row: byLink[0]!, by: "payment_link" };
    if (byLink.length > 1) return null;
  }
  const refs = referenceNumbersOf(probe);
  if (refs.length) {
    const byRef = candidates.filter((r) => referenceNumbersOf(r).some((x) => refs.includes(x)));
    if (byRef.length === 1) return { row: byRef[0]!, by: "reference" };
  }
  return null;
}
