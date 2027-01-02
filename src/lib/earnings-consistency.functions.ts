import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { collectedPassThroughCents, earningsConsistency, upcomingComparable, type ConsistencyMismatch } from "./earnings-consistency";

export type EarningsConsistency = { ok: boolean; mismatches: ConsistencyMismatch[] };

const UNREADABLE: EarningsConsistency = { ok: true, mismatches: [] };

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
    try {
      return await readConsistency(data, context.userId);
    } catch (error) {
      console.error("[earnings-consistency] figures could not be read", error);
      return UNREADABLE;
    }
  });

async function readConsistency(data: { from: string; through: string }, userId: string): Promise<EarningsConsistency> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadOwnerPnlDirectory, runOwnerPnlView } = await import("./owner-pnl.server");
  const { readLivePartnerChargesTimed } = await import("./partner-statement-read.server");
  const { readLiveOwnerPnlFeeLines } = await import("./owner-pnl-fees-read.server");
  const { loadLedgerRows } = await import("./ledger-rows.server");
  const { collectedFullInRange, ledgerToday, ledgerRentalFromRow, rentalLedger } = await import("./rental-ledger");
  const { buildRangeCalendar } = await import("./week-calendar");
  const { buildPaymentsCashflowSummary } = await import("./payments-cashflow");
  const { buildEarningsOutlook } = await import("./earnings-outlook");
  const { buildEarningsStatement, metricsScope, scopedOutlook } = await import("./earnings-metrics");
  const { loadExpectedRows } = await import("./expected-charges.server");
  const { withoutVehiclePurchaseExpenses } = await import("./earnings-operating");
  const { ownerKpis, withLedgerTolls, withOperatingSplit, cardTotalsThrough } = await import("./accounting-kpis");
  const { capitalCentsFromExpenseGroups } = await import("./vehicle-purchase-expense");
  const { paymentSource } = await import("./owner-pnl");
  const { etDayStartIso } = await import("./money-rules");
  const { readExpensePage } = await import("./accounting-expenses.functions");
  const { withoutSupersededCharges } = await import("./superseded-charges");
  const nextDay = (ymd: string) => {
    const date = new Date(`${ymd}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  };
  const today = ledgerToday();
  // Pages never ask the P&L for a day after today. A Month view through the 31st is clamped the same way.
  const through = cardTotalsThrough(data.through, today);
  const view = await runOwnerPnlView({
    enabled: true,
    userId,
    tier: "owner",
    preset: "custom",
    from: data.from,
    through,
    filter: { vehicleId: null, driverId: null, source: null, category: null },
    load: () => loadOwnerPnlDirectory(supabaseAdmin),
    readCharges: (window) => readLivePartnerChargesTimed(window, 45_000),
    readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
    loadFixed: async () => (await import("./fixed-costs.server")).loadFixedPnlBasis(),
  });
  if (view.status !== "ready" || !view.view) {
    console.error("[earnings-consistency] Earnings figures could not be read.");
    return UNREADABLE;
  }
  const directory = await loadOwnerPnlDirectory(supabaseAdmin);
  const gte = Math.floor(Date.parse(etDayStartIso(data.from)) / 1000);
  const lt = Math.floor(Date.parse(etDayStartIso(nextDay(through))) / 1000);
  const listed = await readLivePartnerChargesTimed({ gte, lt }, 45_000);
  if (!listed.ok) {
    console.error("[earnings-consistency] Stripe charges for this period could not be read.");
    return UNREADABLE;
  }
  const stripeGrossCents = listed.charges
    .filter((charge) => charge.succeeded && String(charge.currency ?? "usd").toLowerCase() === "usd")
    .reduce((sum, charge) => sum + charge.amountCents, 0);
  const manualPaymentsCents = (directory?.payments ?? []).reduce((sum, payment) => {
    if (paymentSource(payment) === "stripe") return sum;
    const day = String(payment.paidDate ?? "").slice(0, 10);
    if (!day || day < data.from || day > through) return sum;
    const status = String(payment.status ?? "").toLowerCase();
    if (status !== "paid" && status !== "refunded" && status !== "partially_refunded") return sum;
    return sum + Math.round(Number(payment.netCollected ?? payment.amount ?? 0) * 100);
  }, 0);
  const rows = await loadLedgerRows(supabaseAdmin, { paidFrom: data.from, paidThrough: through });
  const expected = await loadExpectedRows(supabaseAdmin);
  const rentals = rows.rentalRows.map((row) => ledgerRentalFromRow(row));
  const collected = Math.round(collectedFullInRange(rows.payments, data.from, through).total * 100);
  const passThroughCents = collectedPassThroughCents(rows.payments, data.from, through, rows.passThrough);
  const calendarPayments = [...rows.payments];
  const calendarPaymentIds = new Set(calendarPayments.map((p) => p.id).filter(Boolean) as string[]);
  for (const p of expected.reservedPayments) if (p.id && !calendarPaymentIds.has(p.id)) calendarPayments.push(p);
  const cal = buildRangeCalendar({ today, from: data.from, through: data.through, rentals, payments: calendarPayments, dailyPlans: rows.plans, deals: rows.deals, passThrough: rows.passThrough, reservedRows: expected.reservedRows, reservedPayments: expected.reservedPayments });
  // Payments cards read snake_case rows. Ledger payments are camelCase, and remapping those drops the amounts.
  const paymentRows = rows.payments.map((payment) => ({
    id: payment.id,
    rental_id: payment.rentalId,
    driver_id: payment.driverId,
    vehicle_id: payment.vehicleId,
    type: payment.type,
    reason: payment.reason,
    notes: payment.notes,
    status: payment.status,
    amount: payment.amount,
    balance_due: payment.balanceDue,
    late_fees: payment.lateFees,
    net_collected: payment.netCollected,
    refunded_amount: payment.refundedAmount,
    due_date: payment.dueDate,
    paid_date: payment.paidDate,
    stripe_paid_at: payment.stripePaidAt,
    stripe_invoice_id: payment.stripeInvoiceId,
    stripe_payment_intent_id: payment.stripePaymentIntentId,
  }));
  const livePayments = withoutSupersededCharges(paymentRows);
  const reservedPaymentRows = expected.reservedPayments.map((payment) => ({
    id: payment.id,
    rental_id: payment.rentalId,
    driver_id: payment.driverId,
    vehicle_id: payment.vehicleId,
    type: payment.type,
    reason: payment.reason,
    notes: payment.notes,
    status: payment.status,
    amount: payment.amount,
    balance_due: payment.balanceDue,
    late_fees: payment.lateFees,
    net_collected: payment.netCollected,
    refunded_amount: payment.refundedAmount,
    due_date: payment.dueDate,
    paid_date: payment.paidDate,
    stripe_paid_at: payment.stripePaidAt,
    stripe_invoice_id: payment.stripeInvoiceId,
    stripe_payment_intent_id: payment.stripePaymentIntentId,
  }));
  const cashflowPayments = withoutSupersededCharges([...livePayments, ...reservedPaymentRows.filter((p) => p.id && !livePayments.some((row) => String((row as { id?: unknown }).id) === String(p.id)))]);
  const cashflow = buildPaymentsCashflowSummary({
    today,
    payments: cashflowPayments as never,
    rentals: [...rows.rentalRows, ...expected.reservedRows] as never,
    reservedRows: expected.reservedRows,
    reservedPayments: expected.reservedPayments,
    dailyPlans: rows.plans,
    deals: rows.deals,
    passThrough: rows.passThrough,
  });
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
  const expensePage = await readExpensePage(supabaseAdmin as never, { from: data.from, through, vehicleId: null, page: 1, pageSize: 1 }, {
    readFeeLines: (window) => readLiveOwnerPnlFeeLines(window, 45_000),
  });
  const tollsCents = expensePage.tollsCents;
  const overviewView = withoutVehiclePurchaseExpenses(view.view);
  const statement = buildEarningsStatement({ view: overviewView, tollsCents, outlook, scope });
  const overview = statement.period;
  if (!overview) {
    console.error("[earnings-consistency] Overview figures could not be read.");
    return UNREADABLE;
  }
  const expensesPage = withOperatingSplit(
    withLedgerTolls(ownerKpis(view.view), tollsCents),
    capitalCentsFromExpenseGroups(view.view.current.expenses),
  );
  const links = rows.passThrough;
  const monthThrough = `${data.from.slice(0, 7)}-${String(new Date(Date.UTC(Number(data.from.slice(0, 4)), Number(data.from.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
  let upcomingPassThroughCents = 0;
  const { revenueCentsOfCollected } = await import("./pass-through");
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
  // Calendar header vs day cells, and calendar late fees vs the ledger. Read-only.
  const { monthWeekTotals } = await import("./week-calendar");
  const cents = (v: number) => Math.round(v * 100);
  const lead = new Date(`${cal.from}T00:00:00Z`).getUTCDay();
  const weekTotalsCollectedCents = cents(monthWeekTotals(cal.days, lead).reduce((sum, w) => sum + w.collected, 0));
  const daysRemainingCents = cents(cal.days.reduce((sum, d) => sum + d.remaining, 0));
  const calendarLateFeeUnpaidCents = cents(cal.days.reduce((sum, d) => sum + d.scheduled
    .filter((item) => item.label === "Late Fee" && item.status !== "paid")
    .reduce((s, item) => s + Math.max(0, item.amount - item.applied.reduce((a, x) => a + x.amount, 0)), 0), 0));
  let ledgerLateFeeUnpaidCents = 0;
  for (const rental of rentals) {
    if (String(rental.status ?? "active").trim().toLowerCase() !== "active") continue;
    const ledger = rentalLedger({ today, rental, payments: rows.payments.filter((p) => p.rentalId === rental.id), dailyPlan: rows.plans.get(rental.id) ?? null, deals: rows.deals } as never);
    for (const c of ledger.charges) {
      if (c.label !== "Late Fee" || !c.dueDate || c.dueDate < data.from || c.dueDate > data.through) continue;
      ledgerLateFeeUnpaidCents += cents(c.amount);
    }
  }
  const mismatches = earningsConsistency({
    revenueCents: overview.revenueCents,
    passThroughCents,
    paymentsCollectedCents: collected,
    stripeGrossCents,
    manualPaymentsCents,
    overviewRevenueCents: overview.revenueCents,
    overviewExpensesCents: overview.expensesCents,
    overviewNetCents: overview.actualNetCents,
    carTotalRevenueCents: statement.totals.revenueCents,
    carTotalExpensesCents: statement.totals.expensesCents,
    carTotalNetCents: statement.totals.actualNetCents,
    expensesPageRevenueCents: expensesPage.revenueCents ?? 0,
    expensesPageExpensesCents: expensesPage.expensesCents ?? 0,
    expensesPageNetCents: expensesPage.profitCents ?? 0,
    calendarProjectedCents: Math.round(cal.totals.projected * 100),
    calendarCollectedCents: Math.round(cal.totals.collected * 100),
    calendarRemainingCents: Math.round(cal.totals.remaining * 100),
    calendarCashCents: Math.round(cal.totals.cashReceived * 100),
    overviewUpcomingCents: scoped?.upcomingCents ?? 0,
    paymentsUpcomingCents: Math.round(cashflow.upcoming * 100),
    upcomingPassThroughCents,
    upcomingComparable: upcomingComparable(data.from, data.through, today),
    calendarWeekTotalsCollectedCents: weekTotalsCollectedCents,
    calendarDaysRemainingCents: daysRemainingCents,
    calendarLateFeeUnpaidCents,
    ledgerLateFeeUnpaidCents,
  });
  return { ok: mismatches.length === 0, mismatches };
}
