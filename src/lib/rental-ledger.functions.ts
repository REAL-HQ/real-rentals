import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  LEDGER_PAYMENT_COLUMNS,
  LEDGER_RENTAL_COLUMNS,
  OVERDUE_ROW_STATUSES,
  buildLedgerSnapshot,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  ledgerToday,
  weekStartOf,
  type LedgerPayment,
  type LedgerSnapshot,
} from "@/lib/rental-ledger";

// The fleet money snapshot Payments and Overview both read (one react-query key,
// LEDGER_SNAPSHOT_KEY in ledger-refresh.ts). Manager and above, like payments.
//
// Rows read: every payments row on an active rental; open overdue-status rows on
// any rental (Overdue Now / Collections); every row paid since Sunday ET (money in
// this week); and the daily rent plans. Read-only.
const PAGE = 5000;

export const getLedgerSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }): Promise<LedgerSnapshot> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const today = ledgerToday();

    const { data: rentals, error } = await supabaseAdmin.from("rentals").select(LEDGER_RENTAL_COLUMNS).eq("status", "active").limit(PAGE);
    if (error) throw new Error(error.message);
    const rentalRows = (rentals ?? []) as unknown as Record<string, unknown>[];
    const rentalIds = rentalRows.map((r) => String(r.id));

    const [onActive, overdueOpen, paidThisWeek, plans] = await Promise.all([
      rentalIds.length
        ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", rentalIds).limit(PAGE)
        : Promise.resolve({ data: [], error: null }),
      supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("status", [...OVERDUE_ROW_STATUSES]).limit(PAGE),
      supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("status", ["paid", "refunded"]).gte("paid_date", weekStartOf(today)).lte("paid_date", today).limit(PAGE),
      loadDailyRentPlans(supabaseAdmin),
    ]);
    for (const res of [onActive, overdueOpen, paidThisWeek]) {
      if (res.error) throw new Error(res.error.message);
      if ((res.data ?? []).length >= PAGE) throw new Error("Too many payment rows to total. Narrow the range.");
    }
    // Overdue rows on other rentals need those rentals' paid rent rows to tell a covered week.
    const otherRentals = [...new Set(((overdueOpen.data ?? []) as unknown as Record<string, unknown>[]).map((p) => String(p.rental_id ?? "")).filter((id) => id && !rentalIds.includes(id)))];
    const paidOnOthers = otherRentals.length
      ? await supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", otherRentals).eq("status", "paid").limit(PAGE)
      : { data: [], error: null };
    if (paidOnOthers.error) throw new Error(paidOnOthers.error.message);

    const byId = new Map<string, LedgerPayment>();
    for (const res of [onActive, overdueOpen, paidThisWeek, paidOnOthers]) {
      for (const row of (res.data ?? []) as unknown as Record<string, unknown>[]) {
        const p = ledgerPaymentFromRow(row);
        if (p.id) byId.set(p.id, p);
      }
    }
    return buildLedgerSnapshot({ today, rentals: rentalRows.map(ledgerRentalFromRow), payments: [...byId.values()], dailyPlans: plans });
  });
