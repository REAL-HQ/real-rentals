// The three Accounting cards (Revenue, Expenses, Profit). ONE calculation for
// the whole page (t870u): the cards read the same Owner P&L result the Overview
// report renders, for the same period and filters. Nothing here re-adds rows.
import type { OwnerPnlView } from "./owner-pnl-range";

export type AccountingKpis = {
  basis: "owner_pnl" | "vehicle_pl";
  /** Gross revenue (verified Stripe charges plus recorded payments), cents. */
  revenueCents: number | null;
  refundsCents: number | null;
  /** Operating expenses from the ledger (and maintenance on vehicle_pl), cents. */
  operatingCents: number | null;
  /** Fixed Costs charged in this period, maintenance reserve included. 0 when off. */
  fixedCents: number;
  reserveCents: number;
  /** Stripe processing fees charged in this net. 0 when a filter keeps them out. */
  feesCents: number | null;
  /** operating + fixed + fees. */
  expensesCents: number | null;
  /** revenue - refunds - expenses. The P&L net, never recomputed differently. */
  profitCents: number | null;
};

/** Owner basis: straight from OwnerPnlView.current (the P&L's own net). */
export function ownerKpis(view: Pick<OwnerPnlView, "current" | "fixed">): AccountingKpis {
  const c = view.current;
  const fixed = view.fixed?.current ?? null;
  const fixedCents = fixed?.totalCents ?? 0;
  const feesCents = c.feesCents;
  const expensesCents = c.expenseCents !== null && feesCents !== null ? c.expenseCents + fixedCents + feesCents : null;
  return {
    basis: "owner_pnl",
    revenueCents: c.revenueCents,
    refundsCents: c.refundsCents,
    operatingCents: c.expenseCents,
    fixedCents,
    reserveCents: fixed?.reserveCents ?? 0,
    feesCents,
    expensesCents,
    profitCents: c.netCents,
  };
}

/** Manager basis: the vehicle P&L totals (dollars), as Expenses showed before. */
export function managerKpis(totals: { revenue: number; expenses: number; maintenance: number; net: number }): AccountingKpis {
  const cents = (n: number) => Math.round(n * 100);
  return {
    basis: "vehicle_pl",
    revenueCents: cents(totals.revenue),
    refundsCents: 0,
    operatingCents: cents(totals.expenses + totals.maintenance),
    fixedCents: 0,
    reserveCents: 0,
    feesCents: 0,
    expensesCents: cents(totals.expenses + totals.maintenance),
    profitCents: cents(totals.net),
  };
}

/** Revenue - Refunds - Expenses = Profit, whenever every part is known. */
export function kpisReconcile(k: AccountingKpis): boolean {
  if (k.revenueCents === null || k.refundsCents === null || k.expensesCents === null || k.profitCents === null) return true;
  return k.revenueCents - k.refundsCents - k.expensesCents === k.profitCents;
}

export type KpiTone = "good" | "bad" | "muted";
export function profitTone(cents: number | null): KpiTone {
  if (cents === null) return "muted";
  return cents >= 0 ? "good" : "bad";
}
