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
    const { collectedFullInRange, ledgerToday, ledgerRentalFromRow } = await import("./rental-ledger");
    const { buildRangeCalendar } = await import("./week-calendar");
    const { buildPaymentsCashflowSummary } = await import("./payments-cashflow");
    const { buildEarningsOutlook } = await import("./earnings-outlook");
    const { scopedOutlook, metricsScope } = await import("./earnings-metrics");
    const { loadExpectedRows } = await import("./expected-charges.server");
    const { withoutVehiclePurchaseExpenses } = await import("./earnings-operating");
    const { ownerKpis, withOperatingSplit } = await import("./accounting-kpis");
    const { capitalCentsFromExpenseGroups } = await import("./vehicle-purchase-expense");
    const { paymentSource } = await import("./owner-pnl");
    const { etDayStartIso } = await import("./money-rules");
    const nextDay = (ymd: string) => {
      const date = new Date(`${ymd}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + 1);
      return date.toISOString().slice(0, 10);
    };
    const { passThroughByPayment, revenueCentsOfCollected } = await import("./pass-through");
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
    const directory = await loadOwnerPnlDirectory(supabaseAdmin);
    const gte = Math.floor(Date.parse(etDayStartIso(data.from)) / 1000);
    const lt = Math.floor(Date.parse(etDayStartIso(nextDay(data.through))) / 1000);
    const listed = await readLivePartnerChargesTimed({ gte, lt }, 45_000);
    if (!listed.ok) return { ok: false, mismatches: [{ check: "Revenue", detail: "Stripe charges for this period could not be read." }] };
    const stripeGrossCents = listed.charges
      .filter((charge) => charge.succeeded && String(charge.currency ?? "usd").toLowerCase() === "usd")
      .reduce((sum, charge) => sum + charge.amountCents, 0);
    const manualPaymentsCents = (directory?.payments ?? []).reduce((sum, payment) => {
      if (paymentSource(payment) === "stripe") return sum;
      const day = String(payment.paidDate ?? "").slice(0, 10);
      if (!day || day < data.from || day > data.through) return sum;
      const status = String(payment.status ?? "").toLowerCase();
      if (status !== "paid" && status !== "refunded" && status !== "partially_refunded") return sum;
      return sum + Math.round(Number(payment.netCollected ?? payment.amount ?? 0) * 100);
    }, 0);
    const rows = await loadLedgerRows(supabaseAdmin, { paidFrom: data.from, paidThrough: data.through < today ? data.through : today });
    const rentals = rows.rentalRows.map((row) => ledgerRentalFromRow(row));
    const collected = Math.round(collectedFullInRange(rows.payments, data.from, data.through < today ? data.through : today).total * 100);
    const cal = buildRangeCalendar({ today, from: data.from, through: data.through, rentals, payments: rows.payments, dailyPlans: rows.plans, deals: rows.deals, passThrough: rows.passThrough });
    const cashflow = buildPaymentsCashflowSummary({ today, payments: rows.payments as never, rentals: rows.rentalRows as never, dailyPlans: rows.plans, deals: rows.deals, passThrough: rows.passThrough });
    const expected = await loadExpectedRows(supabaseAdmin);
    const outlook = buildEarningsOutlook({
      today,
      rentalRows: rows.rentalRows,
      payments: rows.payments,
      dailyPlans: rows.plans,
      deals: rows.deals,
      reservedRows: expected.reservedRows,
      reservedPayments: expected.reservedPayments,
      scheduledCharges: expected.scheduledCharges,
      tollCharges: expected.tollCharges,
    });
    const scope = metricsScope({ year: Number(data.from.slice(0, 4)), month: Number(data.from.slice(5, 7)), today });
    const scoped = scopedOutlook(outlook, scope);
    const links = passThroughByPayment(expected.tollCharges, rows.payments);
    const monthThrough = `${data.from.slice(0, 7)}-${String(new Date(Date.UTC(Number(data.from.slice(0, 4)), Number(data.from.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
    let upcomingPassThroughCents = 0;
    for (const payment of rows.payments) {
      const due = String(payment.dueDate ?? "").slice(0, 10);
      const status = String(payment.status ?? "").toLowerCase();
      if (!due || due < today || due > monthThrough) continue;
      if (["paid", "void", "voided", "waived", "refunded", "collections", "cancelled", "canceled"].includes(status)) continue;
      const balance = payment.balanceDue == null || payment.balanceDue === "" ? Number(payment.amount ?? 0) : Number(payment.balanceDue);
      if (!(balance > 0.004)) continue;
      const balanceCents = Math.round(balance * 100);
      const fee = revenueCentsOfCollected({ id: payment.id ?? null, type: payment.type == null ? null : String(payment.type), notes: payment.notes == null ? null : String(payment.notes) }, balanceCents, balanceCents, links);
      upcomingPassThroughCents += Math.max(0, balanceCents - fee);
    }
    const raw = view.view;
    const overview = withoutVehiclePurchaseExpenses(raw);
    const expensesPage = withOperatingSplit(ownerKpis(raw), capitalCentsFromExpenseGroups(raw.current.expenses));
    const overviewExpenses = overview.current.expenseCents ?? 0;
    const overviewNet = overview.current.netCents ?? 0;
    const pageOperating = expensesPage.expensesCents == null ? 0 : expensesPage.expensesCents - expensesPage.fixedCents - (expensesPage.feesCents ?? 0);
    const pageNet = expensesPage.revenueCents == null || expensesPage.refundsCents == null ? 0 : expensesPage.revenueCents - expensesPage.refundsCents - pageOperating;
    const revenue = overview.current.revenueCents ?? 0;
    const carRevenue = overview.cars.reduce((s, car) => s + (car.revenueCents ?? 0), 0);
    const carExpenses = overview.cars.reduce((s, car) => s + (car.expenseCents ?? 0), 0);
    const carNet = overview.cars.reduce((s, car) => s + (car.netCents ?? 0), 0);
    const mismatches = earningsConsistency({
      revenueCents: revenue,
      passThroughCents: Math.max(0, collected - revenue),
      paymentsCollectedCents: collected,
      stripeGrossCents,
      manualPaymentsCents,
      overviewRevenueCents: overview.current.revenueCents ?? 0,
      overviewExpensesCents: overviewExpenses,
      overviewNetCents: overviewNet,
      carTotalRevenueCents: carRevenue,
      carTotalExpensesCents: carExpenses,
      carTotalNetCents: carNet,
      expensesPageRevenueCents: expensesPage.revenueCents ?? 0,
      expensesPageExpensesCents: pageOperating,
      expensesPageNetCents: pageNet,
      calendarProjectedCents: Math.round(cal.totals.projected * 100),
      calendarCollectedCents: Math.round(cal.totals.collected * 100),
      calendarRemainingCents: Math.round(cal.totals.remaining * 100),
      calendarCashCents: Math.round(cal.totals.cashReceived * 100),
      overviewUpcomingCents: scoped?.upcomingCents ?? 0,
      paymentsUpcomingCents: Math.round(cashflow.upcoming * 100),
      upcomingPassThroughCents,
    });
    return { ok: mismatches.length === 0, mismatches };
  });
