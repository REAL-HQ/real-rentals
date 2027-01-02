import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ledgerToday, weekStartOf } from "@/lib/rental-ledger";
import { buildEarningsOutlookAhead, type EarningsOutlook } from "@/lib/earnings-outlook";
import { earningsLookaheadEnd } from "@/lib/earnings-hub";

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
    // Paused weekly subscriptions (Stripe pause_collection), so a paused week is not projected.
    const { loadRentPauses } = await import("@/lib/rent-pause.server");
    // Reserved rentals and scheduled one-off charges: expected, not on an active schedule yet.
    const { loadExpectedRows } = await import("@/lib/expected-charges.server");
    // The ledger rows (then their pauses) and the expected rows are independent: read them at once.
    const [{ rentalRows, payments, plans, deals, rentPauses }, { reservedRows, reservedPayments, scheduledCharges, tollCharges }] = await Promise.all([
      loadLedgerRows(supabaseAdmin, { paidFrom: weekStartOf(today), paidThrough: today })
        .then(async (rows) => ({ ...rows, rentPauses: await loadRentPauses(rows.rentalRows, today) })),
      loadExpectedRows(supabaseAdmin),
    ]);
    // Through the look-ahead end (Dec 31 of the year holding today + 12 months) so the months ahead are projected.
    return buildEarningsOutlookAhead({ today, rentalRows, payments, dailyPlans: plans, rentPauses, reservedRows, reservedPayments, scheduledCharges, tollCharges, deals }, earningsLookaheadEnd(today));
  });
