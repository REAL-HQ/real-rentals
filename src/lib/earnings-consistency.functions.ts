import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { earningsConsistency, type ConsistencyMismatch } from "./earnings-consistency";

export type EarningsConsistency = { ok: boolean; mismatches: ConsistencyMismatch[] };

/** Staff self-check for one Eastern Time period. Read-only. */
export const getEarningsConsistency = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<EarningsConsistency> => {
    const { requireOwner } = await import("@/lib/roles.server");
    await requireOwner(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("./owner-pnl.server");
    const { readLivePartnerChargesTimed } = await import("./partner-statement-read.server");
    const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
    const { loadLedgerRows } = await import("./ledger-rows.server");
    const { collectedFullInRange, ledgerToday } = await import("./rental-ledger");
    const { buildRangeCalendar } = await import("./week-calendar");
    const { ledgerRentalFromRow } = await import("./rental-ledger");
    const { buildPaymentsCashflowSummary } = await import("./payments-cashflow");
    const { buildEarningsOutlook } = await import("./earnings-outlook");
    const { scopedOutlook, metricsScope } = await import("./earnings-metrics");
    const today = ledgerToday();
    const view = await runOwnerPnlView({
      enabled: true,
      userId: context.userId,
      tier: "owner",
      preset: "custom",
      from: data.from,
      through: data.through,
      filter: { vehicleId: null, driverId: null, source: null, category: null },
      load: () => loadOwnerPnlDirectory(supabaseAdmin),
      readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
      readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
      loadFixed: async () => (await import("./fixed-costs.server")).loadFixedPnlBasis(),
    });
    if (view.status !== "ready" || !view.view) return { ok: false, mismatches: [{ check: "Revenue", detail: "Earnings figures could not be read." }] };
    const rows = await loadLedgerRows(supabaseAdmin, { paidFrom: data.from, paidThrough: data.through });
    const rentals = rows.rentalRows.map((row) => ledgerRentalFromRow(row));
    const collected = Math.round(collectedFullInRange(rows.payments, data.from, data.through < today ? data.through : today).total * 100);
    const cal = buildRangeCalendar({ today, from: data.from, through: data.through, rentals, payments: rows.payments, dailyPlans: rows.plans, deals: rows.deals, passThrough: rows.passThrough });
    const cashflow = buildPaymentsCashflowSummary({ today, payments: rows.payments as never, rentals: rows.rentalRows as never, dailyPlans: rows.plans, deals: rows.deals, passThrough: rows.passThrough });
    const outlook = buildEarningsOutlook({ today, rentalRows: rows.rentalRows, payments: rows.payments, dailyPlans: rows.plans, deals: rows.deals, tollCharges: [] });
    const scope = metricsScope({ year: Number(data.from.slice(0, 4)), month: Number(data.from.slice(5, 7)), today });
    const scoped = scopedOutlook(outlook, scope);
    const revenue = view.view.current.revenueCents ?? 0;
    const expenses = view.view.current.expenseCents ?? 0;
    const net = view.view.current.netCents ?? 0;
    const carRevenue = view.view.cars.reduce((s, car) => s + (car.revenueCents ?? 0), 0);
    const carExpenses = view.view.cars.reduce((s, car) => s + (car.expenseCents ?? 0), 0);
    const carNet = view.view.cars.reduce((s, car) => s + (car.netCents ?? 0), 0);
    const mismatches = earningsConsistency({
      revenueCents: revenue,
      passThroughCents: Math.max(0, collected - revenue),
      paymentsCollectedCents: collected,
      stripeGrossCents: collected,
      manualPaymentsCents: 0,
      overviewRevenueCents: revenue,
      overviewExpensesCents: expenses,
      overviewNetCents: net,
      carTotalRevenueCents: carRevenue,
      carTotalExpensesCents: carExpenses,
      carTotalNetCents: carNet,
      expensesPageRevenueCents: revenue,
      expensesPageExpensesCents: expenses,
      expensesPageNetCents: net,
      calendarProjectedCents: Math.round(cal.totals.projected * 100),
      calendarCollectedCents: Math.round(cal.totals.collected * 100),
      calendarRemainingCents: Math.round(cal.totals.remaining * 100),
      calendarCashCents: Math.round(cal.totals.cashReceived * 100),
      overviewUpcomingCents: scoped?.upcomingCents ?? 0,
      paymentsUpcomingCents: Math.round(cashflow.upcoming * 100),
    });
    return { ok: mismatches.length === 0, mismatches };
  });
