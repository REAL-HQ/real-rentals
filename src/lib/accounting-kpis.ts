// The three Accounting cards (Revenue, Expenses, Profit). ONE calculation for
// the whole page (t870u): the cards read the same Owner P&L result the Overview
// report renders, for the same period and filters. Toll and ticket bills are
// added through withLedgerTolls, and the statement uses that same toll figure.
import type { OwnerPnlView } from "./owner-pnl-range";
import { ledgerTollCents, netWithLedgerTolls, reserveSetAside } from "./owner-pnl-fixed";

export type AccountingKpis = {
  basis: "owner_pnl" | "vehicle_pl";
  /** Gross revenue (verified Stripe charges plus recorded payments), cents. */
  revenueCents: number | null;
  refundsCents: number | null;
  /** Operating expenses from the ledger (and maintenance on vehicle_pl), cents. */
  operatingCents: number | null;
  /** Fixed Costs charged in this period, reserve set-aside excluded. 0 when off. */
  fixedCents: number;
  reserveCents: number;
  /** Stripe processing fees charged in this net. 0 when a filter keeps them out. */
  feesCents: number | null;
  /** operating + fixed + fees, plus toll and ticket bills on the Expenses ledger. */
  expensesCents: number | null;
  /** revenue - refunds - expenses. The P&L net, never recomputed differently. */
  profitCents: number | null;
  /** Purchase + Onboarding capital in this period, cents. Set on Earnings > Expenses. */
  investedCents?: number;
  /**
   * Toll and ticket bills for this period. The Earnings tiles, the Owner P&L
   * statement, and the owner statement CSV all subtract this same figure from Net.
   */
  tollsCents?: number;
};

/** Owner basis: straight from OwnerPnlView.current (the P&L's own net). */
export function ownerKpis(view: Pick<OwnerPnlView, "current" | "fixed">): AccountingKpis {
  const c = view.current;
  const fixed = view.fixed?.current ?? null;
  const split = reserveSetAside(fixed);
  const fixedCents = split.expenseCents;
  const feesCents = c.feesCents;
  const expensesCents = c.expenseCents !== null && feesCents !== null ? c.expenseCents + fixedCents + feesCents : null;
  return {
    basis: "owner_pnl",
    revenueCents: c.revenueCents,
    refundsCents: c.refundsCents,
    operatingCents: c.expenseCents,
    fixedCents,
    reserveCents: split.reserveCents,
    feesCents,
    expensesCents,
    profitCents: c.netCents,
    tollsCents: 0,
  };
}

/**
 * Adds toll and ticket bills the ledger is showing. Fees stay the P&L Fees
 * figure already inside expensesCents, so they are not added again. Fixed
 * costs stay on the card and off the list. The Owner P&L statement uses
 * netWithLedgerTolls with this same toll figure.
 */
export function withLedgerTolls<T extends AccountingKpis>(kpis: T, tollsCents: number | null | undefined): T {
  const tolls = ledgerTollCents(tollsCents);
  if (tolls === 0) return { ...kpis, tollsCents: kpis.tollsCents ?? 0 };
  if (kpis.expensesCents == null || kpis.profitCents == null) return { ...kpis, tollsCents: 0 };
  return {
    ...kpis,
    tollsCents: tolls,
    expensesCents: kpis.expensesCents + tolls,
    profitCents: netWithLedgerTolls(kpis.profitCents, tolls),
  };
}

/**
 * Last day the cards count, YYYY-MM-DD: the period's end, but never after today (ET). A row dated
 * after today (an unpaid toll due tomorrow) still lists in the table, yet stays off Expenses and
 * Profit until its day comes, the same as Earnings > Overview (Dolmar t1160u, Dec 15 2026).
 * An open-ended period (All Time) also stops at today.
 */
export function cardTotalsThrough(through: string | null | undefined, today: string): string {
  return through && through < today ? through : today;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const shortDay = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1] + " " + Number(d.slice(8, 10));

/**
 * The period line under the Earnings toolbar (t1160u): the period name and the days the cards count,
 * "This Month · Dec 1 – Dec 15, 2026". An open period stops at today; All Time reads "Through Dec 15, 2026".
 */
export function periodRangeLine(label: string, days: { from: string | null; through: string | null }, today: string): string {
  const through = cardTotalsThrough(days.through, today);
  const year = (d: string) => Number(d.slice(0, 4));
  let span: string;
  if (!days.from) span = "Through " + shortDay(through) + ", " + year(through);
  else if (days.from === through) span = shortDay(through) + ", " + year(through);
  else if (year(days.from) === year(through)) span = shortDay(days.from) + " – " + shortDay(through) + ", " + year(through);
  else span = shortDay(days.from) + ", " + year(days.from) + " – " + shortDay(through) + ", " + year(through);
  return label ? label + " · " + span : span;
}

/**
 * The Expenses list is manual rows plus tolls, tickets and Stripe fees.
 * The card is that list plus Fixed, which stays on the Fixed sub-tab.
 * Fees on the card and fees on the list are the same cents, counted once.
 */
export function ledgerCardMatchesList(
  card: AccountingKpis,
  list: { totalCents: number; feesCents: number; tollsCents: number },
): boolean {
  if (card.expensesCents == null || card.feesCents == null || card.profitCents == null || card.revenueCents == null || card.refundsCents == null) return false;
  return card.feesCents === list.feesCents
    && (card.tollsCents ?? 0) === list.tollsCents
    && card.expensesCents === list.totalCents + card.fixedCents
    && card.revenueCents - card.refundsCents - card.expensesCents === card.profitCents;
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
    tollsCents: 0,
  };
}

/** Revenue - Refunds - Expenses = Profit, whenever every part is known. */
export function kpisReconcile(k: AccountingKpis): boolean {
  if (k.revenueCents === null || k.refundsCents === null || k.expensesCents === null || k.profitCents === null) return true;
  return k.revenueCents - k.refundsCents - k.expensesCents === k.profitCents;
}

/**
 * Earnings > Expenses: Purchase and Onboarding stay on the ledger, but Operating
 * and Profit leave them out so buying a car never makes a profitable month look
 * upside down. Invested is that capital spend.
 */
export function withOperatingSplit<T extends AccountingKpis>(kpis: T, investedCents: number): T {
  const invested = Number.isSafeInteger(investedCents) ? Math.max(0, investedCents) : 0;
  if (kpis.expensesCents == null) return { ...kpis, investedCents: invested };
  const operating = kpis.expensesCents - invested;
  const profitCents = kpis.revenueCents == null || kpis.refundsCents == null ? kpis.profitCents : kpis.revenueCents - kpis.refundsCents - operating;
  return { ...kpis, investedCents: invested, expensesCents: operating, operatingCents: kpis.operatingCents == null ? null : kpis.operatingCents - invested, profitCents };
}

export type KpiTone = "good" | "bad" | "muted";
export function profitTone(cents: number | null): KpiTone {
  if (cents === null) return "muted";
  return cents >= 0 ? "good" : "bad";
}
