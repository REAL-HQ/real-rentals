/**
 * Owners and managers (collections viewers). Read-only projected vs collected
 * rent for the current ET week and month.
 */
import { etToday } from "./revenue-forecast";
import {
  buildProjectedRevenueSummary,
  type CollectedRentRow,
  type PeriodRental,
  type ProjectedRevenueSummary,
} from "./projected-revenue";
import { tierAllows, type StaffTier } from "./roles";
import type { DailyRentPlan } from "./rent-standing";
import type { LedgerPayment } from "./rental-ledger";
import type { DealRecord } from "./deal-schedule";

export type ProjectedRevenueResponse =
  | { status: "forbidden"; summary: null }
  | { status: "unavailable"; reason: string; summary: null }
  | { status: "ready"; summary: ProjectedRevenueSummary };

type QueryResult = { data: Array<Record<string, unknown>> | null; error: { message: string } | null };
type Query = PromiseLike<QueryResult> & {
  eq: (column: string, value: string) => Query;
  in: (column: string, values: string[]) => Query;
  gte: (column: string, value: string) => Query;
  lte: (column: string, value: string) => Query;
  order: (column: string, options: { ascending: boolean }) => Query;
  limit: (count: number) => Query;
  gt: (column: string, value: string) => Query;
};
export type ProjectedRevenueClient = {
  from: (table: string) => { select: (columns: string) => Query };
};

const RENTAL_COLUMNS = "id,vehicle_id,status,weekly_rate,next_payment_due,end_date,start_date";
const PAYMENT_COLUMNS = "id,type,status,net_collected,paid_date,amount,refunded_amount";
const LEDGER_COLUMNS = "id,rental_id,type,reason,notes,status,amount,balance_due,late_fees,net_collected,refunded_amount,due_date,paid_date,stripe_paid_at,created_at";

export async function runProjectedRevenueSummary(input: {
  userId: string | null;
  tier: StaffTier | null;
  today?: string;
  load: () => Promise<
    | { ok: true; rentals: PeriodRental[]; collected: CollectedRentRow[]; plans?: Map<string, DailyRentPlan>; rentRows?: LedgerPayment[] | null; deals?: DealRecord[] | null }
    | { ok: false; reason: string }
  >;
}): Promise<ProjectedRevenueResponse> {
  if (!input.userId || !tierAllows(input.tier, "manager")) {
    return { status: "forbidden", summary: null };
  }
  const loaded = await input.load();
  if (!loaded.ok) return { status: "unavailable", reason: loaded.reason, summary: null };
  const summary = buildProjectedRevenueSummary({
    today: input.today ?? etToday(),
    rentals: loaded.rentals,
    collected: loaded.collected,
    plans: loaded.plans ?? null,
    rentRows: loaded.rentRows ?? null,
    deals: loaded.deals ?? null,
  });
  if (!summary) return { status: "unavailable", reason: "Could not build the week or month window", summary: null };
  return { status: "ready", summary };
}

export async function loadProjectedRevenue(
  supabase: ProjectedRevenueClient,
  today: string,
): Promise<{ ok: true; rentals: PeriodRental[]; collected: CollectedRentRow[]; plans: Map<string, DailyRentPlan>; rentRows: LedgerPayment[] | null; deals: DealRecord[] } | { ok: false; reason: string }> {
  const { weekRange, monthRange } = await import("./projected-revenue");
  const week = weekRange(today);
  const month = monthRange(today);
  if (!week || !month) return { ok: false, reason: "Invalid today date" };

  const rentals: PeriodRental[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page++) {
    let query = supabase
      .from("rentals")
      .select(RENTAL_COLUMNS)
      .eq("status", "active")
      .order("id", { ascending: true })
      .limit(500);
    if (cursor) query = query.gt("id", cursor);
    const response = await query;
    if (response.error || !response.data) return { ok: false, reason: "Could not read active rentals" };
    for (const row of response.data) {
      if (typeof row.id !== "string") return { ok: false, reason: "Rental row missing id" };
      cursor = row.id;
      const mapped = mapRental(row);
      if (!mapped) return { ok: false, reason: "Rental row incomplete" };
      rentals.push(mapped);
    }
    if (response.data.length < 500) break;
    if (page === 49) return { ok: false, reason: "Active rental page cap reached" };
  }

  // Month window covers the week; one paid-rent read is enough.
  let payQuery = supabase
    .from("payments")
    .select(PAYMENT_COLUMNS)
    .in("type", ["rent", "reservation"])
    .in("status", ["paid", "refunded"])
    .gte("paid_date", month.from)
    .lte("paid_date", month.through)
    .order("id", { ascending: true })
    .limit(2000);
  const payments = await payQuery;
  if (payments.error || !payments.data) return { ok: false, reason: "Could not read collected rent" };
  if (payments.data.length >= 2000) return { ok: false, reason: "Collected rent page cap reached" };

  const collected: CollectedRentRow[] = [];
  for (const row of payments.data) {
    collected.push({
      paidDate: text(row.paid_date),
      netCollected: money(row.net_collected),
      type: text(row.type),
      status: text(row.status),
      amount: money(row.amount),
      refundedAmount: money(row.refunded_amount),
    });
  }
  const { loadDailyRentPlans } = await import("./daily-rent-plans.server");
  const plans = await loadDailyRentPlans(supabase);
  // The active rentals' payments rows, so Projected follows the ledger (deals, skipped weeks).
  // A failed read falls back to the plain weekly schedule rather than hiding the card.
  let rentRows: LedgerPayment[] | null = null;
  if (rentals.length) {
    const { ledgerPaymentFromRow } = await import("./rental-ledger");
    const res = await supabase.from("payments").select(LEDGER_COLUMNS).in("rental_id", rentals.map((r) => r.id)).limit(5000);
    if (!res.error && res.data && res.data.length < 5000) rentRows = res.data.map((row) => ledgerPaymentFromRow(row));
  }
  const { rentalDeals } = await import("./deal-records.server");
  const deals = rentals.length ? await rentalDeals(supabase, rentals.map((r) => r.id)) : [];
  return { ok: true, rentals, collected, plans, rentRows, deals };
}

function mapRental(row: Record<string, unknown>): PeriodRental | null {
  if (typeof row.id !== "string" || typeof row.vehicle_id !== "string" || typeof row.status !== "string") return null;
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    status: row.status,
    weeklyRate: money(row.weekly_rate),
    nextPaymentDue: text(row.next_payment_due),
    endDate: text(row.end_date),
    startDate: text(row.start_date),
  };
}

function money(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
