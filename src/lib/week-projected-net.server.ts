// Server read for the Payments Month calendar's Week Total Projected Net strips.
// Reuses the Earnings loaders: the Owner P&L view (owner-pnl.server.ts, with Stripe fees and Fixed
// Costs), the toll and ticket totals (accounting-expenses.functions.ts) and the Earnings outlook
// (earnings-outlook.ts, through the look-ahead end). Read-only.
import { ledgerToday, weekStartOf } from "@/lib/rental-ledger";
import { buildMonthWeekProjectedNet, type MonthWeekProjectedNet } from "@/lib/week-projected-net";

function lastDayOf(month: string): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  return d.toISOString().slice(0, 10);
}

export async function loadMonthWeekProjectedNet(
  month: string,
): Promise<MonthWeekProjectedNet | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("@/lib/owner-pnl.server");
  const { readLivePartnerChargesTimed } = await import("@/lib/partner-statement-read.server");
  const { readLiveOwnerPnlFeeLines } = await import("@/lib/owner-pnl-fees-read.server");
  const today = ledgerToday();
  const currentMonth = today.slice(0, 7);
  // A past month reads its own days; the current month and any look-ahead month read the current month,
  // the same read the Earnings look-ahead uses.
  const past = month < currentMonth;
  const res = await runOwnerPnlView({
    enabled: true,
    userId: "week-projected-net",
    tier: "owner",
    preset: past ? "custom" : "this_month",
    ...(past ? { from: month + "-01", through: lastDayOf(month) } : {}),
    filter: { vehicleId: null, driverId: null, source: null, category: null },
    load: () => loadOwnerPnlDirectory(supabaseAdmin),
    readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
    readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
    loadFixed: async () => (await import("@/lib/fixed-costs.server")).loadFixedPnlBasis(),
  });
  if (res.status !== "ready" || !res.view) return null;

  const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
  const { loadRentPauses } = await import("@/lib/rent-pause.server");
  const { loadExpectedRows } = await import("@/lib/expected-charges.server");
  const { buildEarningsOutlookAhead } = await import("@/lib/earnings-outlook");
  const { earningsLookaheadEnd } = await import("@/lib/earnings-hub");
  const { rentalRows, payments, plans, deals } = await loadLedgerRows(supabaseAdmin, {
    paidFrom: weekStartOf(today),
    paidThrough: today,
  });
  const rentPauses = await loadRentPauses(rentalRows, today);
  const { reservedRows, reservedPayments, scheduledCharges, tollCharges } =
    await loadExpectedRows(supabaseAdmin);
  const outlook = buildEarningsOutlookAhead(
    {
      today,
      rentalRows,
      payments,
      dailyPlans: plans,
      rentPauses,
      reservedRows,
      reservedPayments,
      scheduledCharges,
      tollCharges,
      deals,
    },
    earningsLookaheadEnd(today),
  );

  let tollsCents: number | null = 0;
  let tollsByDay: Record<string, number> | null = null;
  if ((!past && month === currentMonth) || past) {
    const { readExpenseTollTotals } = await import("@/lib/accounting-expenses.functions");
    const from = month + "-01";
    const through = past ? lastDayOf(month) : today;
    const tolls = await readExpenseTollTotals(supabaseAdmin as never, { from, through } as never);
    tollsCents = tolls.tollsCents ?? 0;
    tollsByDay = tolls.tollsByDay ?? null;
  }
  return buildMonthWeekProjectedNet({
    month,
    today,
    view: res.view,
    outlook,
    tollsCents,
    tollsByDay,
  });
}
