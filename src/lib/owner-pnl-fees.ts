/**
 * Stripe processing fees and refund fees for one Eastern Time month.
 * The cash impact matches payout reconciliation: a fee-type balance
 * transaction contributes its net, and every other type contributes the
 * negative of its fee. Payout rows are skipped. The P&L cost is the
 * negative of that impact, so a fee paid is positive and a fee returned
 * on a refund reduces the cost. This module does not call Stripe.
 */

const FEE_TYPES = new Set(["stripe_fee", "stripe_fx_fee", "tax_fee", "application_fee", "application_fee_refund"]);

export type OwnerFeeTxn = {
  id: string;
  type: string;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  created: number;
  /** The charge (or other object) this balance transaction belongs to, when Stripe names it. Lets Accounting > Revenue show a fee per charge. */
  source?: string | null;
};

export type OwnerFeeRead = { ok: true; feesCents: number } | { ok: false };

export function stripeFeeCostCents(
  txns: readonly OwnerFeeTxn[],
  window: { gte: number; lt: number },
): OwnerFeeRead {
  if (!Number.isSafeInteger(window.gte) || !Number.isSafeInteger(window.lt) || window.lt <= window.gte) return { ok: false };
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
  }
  const feesCents = -impact;
  if (!Number.isSafeInteger(feesCents)) return { ok: false };
  return { ok: true, feesCents };
}

/** One balance transaction's P&L cost: the same contribution stripeFeeCostCents adds up, negated. 0 for a payout. */
export function feeTxnCostCents(txn: OwnerFeeTxn): number {
  if (txn.type === "payout") return 0;
  return FEE_TYPES.has(txn.type) ? -txn.net : txn.fee;
}

export type OwnerFeeSplit =
  | {
    ok: true;
    /** Every fee in the window: equals stripeFeeCostCents for the same window. */
    totalCents: number;
    /** Fees on charges that name a car, by vehicle id. */
    byVehicle: Map<string, number>;
    /** Fees with no car: Stripe Billing and Invoicing usage fees, Reservation Fees, refunds, charges with no rental. */
    unattributedCents: number;
  }
  | { ok: false };

/**
 * Stripe fees per car for one window (Dolmar t1426u, Dec 26 2026). A balance transaction whose source is a
 * charge goes to the car that charge paid for (vehicleOfSource: the P&L's own charge decision, so the fee
 * follows the revenue). Everything else stays unattributed, on Company Costs. The parts always add up to
 * the window's total, so the By Vehicle rows and the Expenses card agree to the penny.
 */
export function splitStripeFees(
  txns: readonly OwnerFeeTxn[],
  window: { gte: number; lt: number },
  vehicleOfSource: (source: string) => string | null,
): OwnerFeeSplit {
  const total = stripeFeeCostCents(txns, window);
  if (!total.ok) return { ok: false };
  const byVehicle = new Map<string, number>();
  let attributed = 0;
  for (const txn of txns) {
    if (!Number.isSafeInteger(txn.created) || txn.created < window.gte || txn.created >= window.lt) continue;
    const cost = feeTxnCostCents(txn);
    if (!cost || !txn.source) continue;
    const vehicleId = vehicleOfSource(txn.source);
    if (!vehicleId) continue;
    byVehicle.set(vehicleId, (byVehicle.get(vehicleId) ?? 0) + cost);
    attributed += cost;
  }
  const unattributedCents = total.feesCents - attributed;
  if (!Number.isSafeInteger(unattributedCents)) return { ok: false };
  return { ok: true, totalCents: total.feesCents, byVehicle, unattributedCents };
}
