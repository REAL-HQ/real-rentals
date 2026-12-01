import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildLedgerSnapshot, ledgerRentalFromRow, ledgerToday, weekStartOf, type LedgerSnapshot } from "@/lib/rental-ledger";

// The fleet money snapshot Payments and Overview both read (one react-query key,
// LEDGER_SNAPSHOT_KEY in ledger-refresh.ts). Manager and above, like payments.
//
// Rows read (ledger-rows.server.ts): every payments row on an active rental; open
// overdue-status rows on any rental (Overdue Now / Collections); every row paid
// since Sunday ET (money in this week); and the daily rent plans. Read-only.
export const getLedgerSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }): Promise<LedgerSnapshot> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
    const today = ledgerToday();
    const { rentalRows, payments, plans } = await loadLedgerRows(supabaseAdmin, { paidFrom: weekStartOf(today), paidThrough: today });
    return buildLedgerSnapshot({ today, rentals: rentalRows.map(ledgerRentalFromRow), payments, dailyPlans: plans });
  });
