import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ledgerToday, weekStartOf } from "@/lib/rental-ledger";
import { buildEarningsOutlook, type EarningsOutlook } from "@/lib/earnings-outlook";

// Upcoming and Overdue for the Earnings hub (plan step 2). Owner tier, like the
// hub. Reads the same rows as the Payments snapshot (ledger-rows.server.ts) so
// Overdue matches Payments > Overdue Now. Read-only.
export const getEarningsOutlook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(() => ({}))
  .handler(async ({ context }): Promise<EarningsOutlook> => {
    const { requireTier } = await import("@/lib/roles.server");
    await requireTier(context.userId, "owner");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
    const today = ledgerToday();
    const { rentalRows, payments, plans, deals } = await loadLedgerRows(supabaseAdmin, { paidFrom: weekStartOf(today), paidThrough: today });
    // Paused weekly subscriptions (Stripe pause_collection), so a paused week is not projected.
    const { loadRentPauses } = await import("@/lib/rent-pause.server");
    const rentPauses = await loadRentPauses(rentalRows, today);
    // Reserved rentals and scheduled one-off charges: expected, not on an active schedule yet.
    const { loadExpectedRows } = await import("@/lib/expected-charges.server");
    const { reservedRows, reservedPayments, scheduledCharges, tollCharges } = await loadExpectedRows(supabaseAdmin);
    return buildEarningsOutlook({ today, rentalRows, payments, dailyPlans: plans, rentPauses, reservedRows, reservedPayments, scheduledCharges, tollCharges, deals });
  });
