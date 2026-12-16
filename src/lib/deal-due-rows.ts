// Payments rows as the deal-aware overdue rule reads them (Dec 16, 2026). A rental with an active deal reads its
// due dates from the deal record (the Move Due line), not the row's own date or a legacy tag; a row a deal charge
// carries is that charge, not a second one. Every list that picks "overdue" rows straight from the payments table
// (Today's Ops, Overview Today, the P&L receivables, the portal's Past Due decision) reads them through here, so they
// agree with Payments > Overdue Now, Overview Collections, Bookings and Earnings.
import { activeDeals, dealRowDue, movedDueByPayment, withDealDueDates, type DealRecord } from "@/lib/deal-schedule";
import { ledgerPaymentFromRow } from "@/lib/rental-ledger";

/**
 * The same rows with due_date set to the day the row is really due (deal Move Due date, else a legacy payment-deal tag,
 * else the row's own date), the legacy tags stripped on a rental with an active deal, and any row a deal charge carries
 * left out. Rows must carry id, rental_id, due_date and notes. Pure: nothing is written.
 */
export function rowsWithDealDue<T extends Record<string, unknown>>(rows: readonly T[], deals: readonly DealRecord[] | null | undefined): T[] {
  const live = activeDeals(deals);
  const moved = movedDueByPayment(live);
  const kept = withDealDueDates(rows.map((r) => ledgerPaymentFromRow(r)), live);
  const byId = new Map(kept.filter((p) => p.id).map((p) => [String(p.id), p]));
  const out: T[] = [];
  for (const r of rows) {
    const id = r.id == null || r.id === "" ? "" : String(r.id);
    const k = id ? byId.get(id) : undefined;
    if (id && !k) continue;
    const due = dealRowDue({ id, notes: k ? k.notes : r.notes, due_date: (k ? k.dueDate : (r.due_date as string | null | undefined)) ?? null }, moved);
    out.push(due && due !== String(r.due_date ?? "").slice(0, 10) ? { ...r, due_date: due } : r);
  }
  return out;
}
