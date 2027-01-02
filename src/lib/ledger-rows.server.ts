// The rows every ledger read loads (server only, read-only). Shared by the fleet
// snapshot (Payments and Overview cards) and Accounting > Revenue > This Week, so
// both total the same rows.
//
// Rows read: every payments row on an active rental; open overdue-status rows on
// any rental (Overdue Now / Collections); every row paid in [paidFrom, paidThrough];
// paid rows on the other rentals those overdue rows belong to; and the daily rent plans.
import {
  LEDGER_PAYMENT_COLUMNS,
  LEDGER_RENTAL_COLUMNS,
  OVERDUE_ROW_STATUSES,
  ledgerPaymentFromRow,
  type LedgerPayment,
} from "@/lib/rental-ledger";
import type { DailyRentPlan } from "@/lib/rent-standing";
import type { DealRecord } from "@/lib/deal-schedule";
import { passThroughByPayment, TOLL_LINK_COLUMNS, tollLinkFromRow, type PassThroughIndex } from "@/lib/pass-through";

const PAGE = 5000;

/** deals: active deals on the active rentals (deal-records.server.ts; empty until migration 0033 is applied). */
export type LedgerRows = { rentalRows: Record<string, unknown>[]; payments: LedgerPayment[]; plans: Map<string, DailyRentPlan>; deals: DealRecord[]; passThrough: PassThroughIndex };

export async function loadLedgerRows(supabaseAdmin: any, range: { paidFrom: string; paidThrough: string }): Promise<LedgerRows> {
  const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
  const { loadActiveDeals } = await import("@/lib/deal-records.server");
  // Reads that do not need the active rental ids start with the rentals read, not after it
  // (the same queries as before, fewer round trips: Earnings speed, Dolmar t1527u).
  const [rentalsRes, overdueOpen, paidInRange, openUpcoming, plans, tolls] = await Promise.all([
    supabaseAdmin.from("rentals").select(LEDGER_RENTAL_COLUMNS).eq("status", "active").limit(PAGE),
    supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("status", [...OVERDUE_ROW_STATUSES]).limit(PAGE),
    supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("status", ["paid", "refunded"]).gte("paid_date", range.paidFrom).lte("paid_date", range.paidThrough).limit(PAGE),
    // Open charges due today or later, including a closed rental's toll, so Upcoming matches on every page.
    supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("status", ["pending", "failed", "unpaid", "overdue"]).gte("due_date", range.paidFrom).limit(PAGE),
    loadDailyRentPlans(supabaseAdmin),
    supabaseAdmin.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).limit(PAGE),
  ]);
  const { data: rentals, error } = rentalsRes;
  if (error) throw new Error(error.message);
  if ((rentals ?? []).length >= PAGE) throw new Error("Too many rental rows to total.");
  const rentalRows = (rentals ?? []) as unknown as Record<string, unknown>[];
  const rentalIds = rentalRows.map((r) => String(r.id));
  // Overdue rows on other rentals need those rentals' paid rent rows to tell a covered week.
  const otherRentals = [...new Set([...(overdueOpen.data ?? []), ...(openUpcoming.data ?? [])].map((p: { rental_id?: unknown }) => String(p.rental_id ?? "")).filter((id) => id && !rentalIds.includes(id)))];
  // Closed (and any non-active) rentals that still have overdue rows. The
  // vehicle map needs their vehicle_id; they are not treated as active.
  const [onActive, deals, paidOnOthers, closedRentals] = await Promise.all([
    rentalIds.length
      ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", rentalIds).limit(PAGE)
      : Promise.resolve({ data: [], error: null }),
    rentalIds.length ? loadActiveDeals(supabaseAdmin, { rentalIds }) : Promise.resolve([] as DealRecord[]),
    otherRentals.length
      ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", otherRentals).eq("status", "paid").limit(PAGE)
      : Promise.resolve({ data: [], error: null }),
    otherRentals.length
      ? supabaseAdmin.from("rentals").select(LEDGER_RENTAL_COLUMNS).in("id", otherRentals).limit(PAGE)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const res of [onActive, overdueOpen, paidInRange, openUpcoming]) {
    if (res.error) throw new Error(res.error.message);
    if ((res.data ?? []).length >= PAGE) throw new Error("Too many payment rows to total. Narrow the range.");
  }
  if (paidOnOthers.error) throw new Error(paidOnOthers.error.message);
  if ((paidOnOthers.data ?? []).length >= PAGE) throw new Error("Too many payment rows to total. Narrow the range.");
  if (closedRentals.error) throw new Error(closedRentals.error.message);
  if ((closedRentals.data ?? []).length >= PAGE) throw new Error("Too many rental rows to total.");
  for (const row of (closedRentals.data ?? []) as unknown as Record<string, unknown>[]) rentalRows.push(row);

  const byId = new Map<string, LedgerPayment>();
  for (const res of [onActive, overdueOpen, paidInRange, openUpcoming, paidOnOthers]) {
    for (const row of (res.data ?? []) as unknown as Record<string, unknown>[]) {
      const p = ledgerPaymentFromRow(row);
      if (p.id) byId.set(p.id, p);
    }
  }
  if (tolls.error) throw new Error(tolls.error.message);
  if ((tolls.data ?? []).length >= PAGE) throw new Error("Too many toll rows to total.");
  const payments = [...byId.values()];
  const passThrough = passThroughByPayment(((tolls.data ?? []) as Record<string, unknown>[]).map(tollLinkFromRow), payments.map((p) => ({ id: p.id, notes: p.notes })));
  return { rentalRows, payments, plans, deals, passThrough };
}
