// Rent a rental owes that has no payments row yet (a daily plan's unbilled day, or a weekly
// date reached with no invoice). The Overdue Now card, Outstanding and Bookings already count it
// (unbilledOwed in rental-ledger.ts). These are the same ledger charges as list rows, so the rows
// on Payments add up to the cards (Dolmar t1050u, Dec 10 2026). Read-only: nothing is written.
import type { ChargeKind, LedgerRentalSummary } from "@/lib/rental-ledger";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";
import { paymentMethodLabel } from "@/lib/stripe-payment-method";

export type UnbilledRentalInfo = { driverId: string | null; vehicleId: string | null };

export type UnbilledRow = {
  /** Stable React key, never a payments id. */
  key: string;
  rentalId: string;
  /** The application id payments rows use as driver_id. */
  driverId: string | null;
  vehicleId: string | null;
  kind: ChargeKind;
  label: string;
  dueDate: string | null;
  amount: number;
  overdue: boolean;
};

/** Same filter as unbilledOwed, so the rows always sum to the figure the cards read. */
export function unbilledRows(
  rentals: readonly Pick<LedgerRentalSummary, "rentalId" | "charges">[],
  info: ReadonlyMap<string, UnbilledRentalInfo>,
  opts: { overdueOnly?: boolean; kinds?: readonly ChargeKind[] } = {},
): UnbilledRow[] {
  const out: UnbilledRow[] = [];
  for (const r of rentals) {
    r.charges.forEach((c, index) => {
      if (c.paymentId) return;
      if (opts.overdueOnly && !c.overdue) return;
      if (opts.kinds && !opts.kinds.includes(c.kind)) return;
      const who = info.get(r.rentalId);
      out.push({
        key: `unbilled:${r.rentalId}:${c.dueDate ?? ""}:${index}`,
        rentalId: r.rentalId,
        driverId: who?.driverId ?? null,
        vehicleId: who?.vehicleId ?? null,
        kind: c.kind,
        label: c.label,
        dueDate: c.dueDate,
        amount: c.amount,
        overdue: c.overdue,
      });
    });
  }
  return out.sort((a, b) => String(b.dueDate ?? "").localeCompare(String(a.dueDate ?? "")));
}

/**
 * The method label an invoice-less row shows: the label of that rental's latest rent row that has a method, so a
 * renter's rows read alike (Schrita's two Dec 16 weeks both read Card). A rental with none reads "—".
 */
export function rentalMethodLabels(rows: readonly { rental_id?: string | null; payment_method?: string | null; type?: string | null; due_date?: string | null }[]): Map<string, string> {
  const m = new Map<string, string>();
  const rent = rows
    .filter((p) => p.rental_id && p.payment_method && String(p.type ?? "rent").toLowerCase() === "rent")
    .sort((a, b) => String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")));
  for (const p of rent) m.set(String(p.rental_id), paymentMethodLabel(p.payment_method ?? null, p as any));
  return m;
}

/**
 * Keys (rentalId:YYYY-MM-DD) of the dates an active deal's Move Due line collects rent on. An invoice-less rent week due
 * on one of these is part of that deal (Schrita: the Dec 16 week rides her $850 deal with the moved Dec 9 row), so its
 * row reads like the deal's other row (method Card, no "No Invoice" note) instead of a missing invoice (Dec 16, 2026).
 */
export function dealDueKeys(deals: readonly DealRecord[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const d of activeDeals(deals)) {
    for (const l of d.lines) {
      if (l.kind === "move_due" && l.dueOn) out.add(d.rentalId + ":" + String(l.dueOn).slice(0, 10));
    }
  }
  return out;
}

/** True when an invoice-less row is rent an active deal collects on its Move Due date (see dealDueKeys). */
export function isDealScheduledRow(row: Pick<UnbilledRow, "rentalId" | "kind" | "dueDate">, keys: ReadonlySet<string>): boolean {
  return row.kind === "rent" && !!row.dueDate && keys.has(row.rentalId + ":" + String(row.dueDate).slice(0, 10));
}
