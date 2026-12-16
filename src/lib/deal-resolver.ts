// The one shared resolver (DESIGN.md section 2): a rental's schedule, its deals and its payments in, the
// money owed now and the charges expected per date out. Every money view reads one of these three:
//   resolveRentalSchedule   ledger (Owes, Due, Status, Next Due) and the dated items for a range
//   rentalLedger({ deals }) the ledger alone (rental-ledger.ts), same rules
//   scheduledItemsForRental the dated items alone (week-calendar.ts), same rules
// Pure: no database, no Stripe.
import { CHARGE_KINDS, buildLedgerSnapshot, rentalLedger, type ChargeKind, type ExpectedSummary, type LedgerPayment, type LedgerRental, type LedgerSnapshot, type RentalLedger } from "@/lib/rental-ledger";
import { scheduledItemsForRental, type WeekScheduledItem } from "@/lib/week-calendar";
import { activeDeals, type DealItem, type DealRecord, type DealWarning } from "@/lib/deal-schedule";
import type { DailyRentPlan } from "@/lib/rent-standing";

export type RentalSchedule = {
  rentalId: string;
  today: string;
  from: string;
  through: string;
  ledger: RentalLedger;
  /** Charges expected in [from, through], each on its date, with Paid / Due / Overdue. */
  items: WeekScheduledItem[];
  /** Items a deal took to $0 (waived or replaced), for the Before / After preview. */
  removed: DealItem[];
  warnings: DealWarning[];
  /** The active deals applied. */
  deals: DealRecord[];
};

export function resolveRentalSchedule(input: {
  today: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  dailyPlan?: DailyRentPlan | null;
  deals?: readonly DealRecord[] | null;
  from: string;
  through: string;
}): RentalSchedule {
  const { today, rental, from, through } = input;
  const payments = input.payments.filter((p) => !p.rentalId || p.rentalId === rental.id);
  const deals = activeDeals(input.deals, rental.id);
  const ledger = rentalLedger({ today, rental, payments, dailyPlan: input.dailyPlan ?? null, deals });
  const cal = String(rental.status ?? "active").trim().toLowerCase() === "active"
    ? scheduledItemsForRental({ today, from, through, rental, payments, dailyPlan: input.dailyPlan ?? null, deals })
    : { items: [], overlay: null };
  return {
    rentalId: rental.id,
    today,
    from,
    through,
    ledger,
    items: cal.items,
    removed: cal.overlay?.removed.filter((i) => i.date >= from && i.date <= through) ?? [],
    warnings: cal.overlay?.warnings ?? [],
    deals,
  };
}

/** Money still open on the schedule's items (Due plus Overdue), dollars. */
export function openOnItems(items: readonly WeekScheduledItem[]): number {
  return Math.round(items.filter((i) => i.status !== "paid").reduce((t, i) => t + i.amount, 0) * 100) / 100;
}

/**
 * The fleet ledger snapshot (Payments and Overview cards) with deals applied: each rental's ledger reads
 * its active deals, and This Week Expected for a rental with a deal is the calendar's dated items for the
 * week, so the Payments cards, Bookings and the calendar agree. With no active deal this is
 * buildLedgerSnapshot unchanged.
 */
export function snapshotWithDeals(input: Parameters<typeof buildLedgerSnapshot>[0]): LedgerSnapshot {
  const deals = input.deals ?? null;
  if (!activeDeals(deals).length) return buildLedgerSnapshot({ ...input, deals: deals ? [] : undefined });
  return buildLedgerSnapshot({
    ...input,
    deals,
    expectedFor: ({ rental, payments, from, through, dailyPlan }) =>
      expectedFromItems(scheduledItemsForRental({ today: input.today, from, through, rental, payments, dailyPlan, deals }).items),
  });
}

/** Expected by kind from dated calendar items (paid or not), dollars. */
export function expectedFromItems(items: readonly WeekScheduledItem[]): ExpectedSummary {
  const byKind = Object.fromEntries(CHARGE_KINDS.map((k) => [k, 0])) as Record<ChargeKind, number>;
  const cents = (v: number) => Math.round(v * 100) / 100;
  for (const i of items) {
    const kind = (CHARGE_KINDS as readonly string[]).includes(i.kind) ? (i.kind as ChargeKind) : "other";
    byKind[kind] = cents(byKind[kind] + i.amount);
  }
  return { total: cents(CHARGE_KINDS.reduce((t, k) => t + byKind[k], 0)), rent: byKind.rent, byKind };
}
