import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LEDGER_PAYMENT_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday, type LedgerPayment } from "@/lib/rental-ledger";
import { addDays } from "@/lib/money-rules";
import type { MonthWeekProjectedNet } from "@/lib/week-projected-net";
import { buildRangeCalendar, revenueRange, revenueSpanOf, type RevenueSpan, type WeekCalendar } from "@/lib/week-calendar";

export type WeekRenter = { name: string; applicationId: string | null; vehicleId: string | null };
export type WeekCalendarResponse = {
  calendar: WeekCalendar;
  /** By rental id, for every rental on the week (scheduled or paid). Names only, never phone numbers. */
  rentals: Record<string, WeekRenter>;
  /**
   * By payments.driver_id, for money in with no rental. payments.driver_id is the
   * renter's application id (sometimes a user id), never read as a user id alone
   * (renter-lookup.ts, t902u).
   */
  payers: Record<string, WeekRenter>;
  /** Month span only: Projected Net per week row, adding up to the Earnings Projected Net for the month. */
  weekProjectedNet?: MonthWeekProjectedNet | null;
};

/**
 * Accounting > Revenue period strip (Owner, like the rest of Revenue). Reads the same
 * rows as the fleet ledger snapshot (ledger-rows.server.ts) with money in for the
 * chosen month, week, or day, then itemizes it by day (week-calendar.ts). Read-only.
 * Week stays the default when `span` is omitted.
 */
export const getWeekCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    span: z.enum(["month", "week", "day"]).optional(),
    /**
     * Month span: false leaves out weekProjectedNet so the calendar returns as soon as its own rows are in.
     * The calendar then reads it through getWeekProjectedNet in parallel and fills the strips in when it lands.
     */
    projectedNet: z.boolean().optional(),
  }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<WeekCalendarResponse> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadLedgerRows } = await import("@/lib/ledger-rows.server");
    const today = ledgerToday();
    const span: RevenueSpan = revenueSpanOf(data.span);
    const { from, through } = revenueRange(span, data.day ?? today);
    // A future range has no money in yet; reading through today keeps the query valid.
    const paidThrough = through < today ? through : today;
    // Week Projected Net (month span) starts now and runs alongside the calendar's own reads.
    const projectedNetRead = span === "month" && data.projectedNet !== false ? readWeekProjectedNet(from.slice(0, 7)) : null;
    const { loadExpectedRows } = await import("@/lib/expected-charges.server");
    // The ledger rows, the dues in range and the expected rows do not depend on each other: read them at once.
    const [{ rentalRows, payments, plans, deals, passThrough }, dueRows, expected] = await Promise.all([
      loadLedgerRows(supabaseAdmin, { paidFrom: from, paidThrough: paidThrough < from ? from : paidThrough }),
      // Active rentals already include every payments row. This adds a due in the
      // range that was paid outside it (early or late) on a rental that is not active,
      // so the strip can still apply that payment to its due. Read only.
      supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).gte("due_date", from).lt("due_date", addDays(through, 1)).limit(5000),
      loadExpectedRows(supabaseAdmin),
    ]);
    if (dueRows.error) throw new Error(dueRows.error.message);
    if ((dueRows.data ?? []).length >= 5000) throw new Error("Too many payment rows to total. Narrow the range.");
    const byId = new Map<string, LedgerPayment>();
    for (const p of payments) if (p.id) byId.set(p.id, p);
    for (const row of (dueRows.data ?? []) as Record<string, unknown>[]) {
      const p = ledgerPaymentFromRow(row);
      if (p.id && !byId.has(p.id)) byId.set(p.id, p);
    }
    for (const p of expected.reservedPayments) if (p.id && !byId.has(p.id)) byId.set(p.id, p);
    const calendar = buildRangeCalendar({
      today,
      from,
      through,
      rentals: rentalRows.map(ledgerRentalFromRow),
      payments: [...byId.values(), ...payments.filter((p) => !p.id)],
      dailyPlans: plans,
      deals,
      passThrough,
      reservedRows: expected.reservedRows,
      reservedPayments: expected.reservedPayments,
    });

    // Who: renter name (applications.full_name) and vehicle for each rental on the week.
    const rentalIds = new Set<string>();
    for (const d of calendar.days) {
      for (const s of d.scheduled) rentalIds.add(s.rentalId);
      for (const c of d.received) if (c.rentalId) rentalIds.add(c.rentalId);
    }
    const known = new Map(rentalRows.map((r) => [String(r.id), r]));
    const missing = [...rentalIds].filter((id) => !known.has(id));
    if (missing.length) {
      const { data: more, error } = await supabaseAdmin.from("rentals").select("id,application_id,driver_id,vehicle_id").in("id", missing);
      if (error) throw new Error(error.message);
      for (const r of (more ?? []) as Record<string, unknown>[]) known.set(String(r.id), r);
    }
    const appIds = [...new Set([...rentalIds].map((id) => known.get(id)?.application_id).filter(Boolean).map(String))];
    const names = new Map<string, string>();
    if (appIds.length) {
      const { data: apps, error } = await supabaseAdmin.from("applications").select("id,full_name").in("id", appIds);
      if (error) throw new Error(error.message);
      for (const a of (apps ?? []) as { id: string; full_name: string | null }[]) names.set(a.id, (a.full_name ?? "").trim());
    }
    const rentals: Record<string, WeekRenter> = {};
    for (const id of rentalIds) {
      const r = known.get(id);
      const applicationId = r?.application_id ? String(r.application_id) : null;
      rentals[id] = { name: (applicationId && names.get(applicationId)) || "Renter", applicationId, vehicleId: r?.vehicle_id ? String(r.vehicle_id) : null };
    }
    // Money in with no rental on file: name it from payments.driver_id (application id, else user id).
    const payerIds = [...new Set(calendar.days.flatMap((d) => d.received).filter((c) => (!c.rentalId || !rentals[c.rentalId]) && c.driverId).map((c) => c.driverId as string))];
    const payers: Record<string, WeekRenter> = {};
    if (payerIds.length) {
      const [byApp, byUser] = await Promise.all([
        supabaseAdmin.from("applications").select("id,full_name,user_id").in("id", payerIds),
        supabaseAdmin.from("applications").select("id,full_name,user_id").in("user_id", payerIds),
      ]);
      if (byApp.error) throw new Error(byApp.error.message);
      if (byUser.error) throw new Error(byUser.error.message);
      for (const a of (byUser.data ?? []) as { id: string; full_name: string | null; user_id: string | null }[]) {
        if (a.user_id) payers[a.user_id] = { name: (a.full_name ?? "").trim() || "Renter", applicationId: a.id, vehicleId: null };
      }
      for (const a of (byApp.data ?? []) as { id: string; full_name: string | null }[]) {
        payers[a.id] = { name: (a.full_name ?? "").trim() || "Renter", applicationId: a.id, vehicleId: null };
      }
    }
    if (!projectedNetRead) return { calendar, rentals, payers };
    const weekProjectedNet = await projectedNetRead;
    return { calendar, rentals, payers, weekProjectedNet };
  });

/** Week Projected Net for one month, or null when it cannot be read (never throws). */
async function readWeekProjectedNet(month: string): Promise<MonthWeekProjectedNet | null> {
  try {
    const { loadMonthWeekProjectedNet } = await import("@/lib/week-projected-net.server");
    return await loadMonthWeekProjectedNet(month);
  } catch (error) {
    console.error("[week-calendar] week Projected Net could not be read", error);
    return null;
  }
}

/**
 * The Payments Month calendar's Week Total Projected Net strips on their own, so the calendar cells show
 * without waiting for the P&L and outlook reads behind them. Same figures as getWeekCalendar's
 * weekProjectedNet. Read-only.
 */
export const getWeekProjectedNet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<MonthWeekProjectedNet | null> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    return readWeekProjectedNet(data.month);
  });
