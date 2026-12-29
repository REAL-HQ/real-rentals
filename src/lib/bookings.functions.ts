import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireStaff } from "@/lib/roles.server";
import { tierAllows } from "@/lib/roles";
import { selectBookingAgreements, paymentBelongsToBooking, type AgreementLinkRow, type BookingRef, type SiblingRental } from "@/lib/booking-links";
import {
  BOOKING_LIST_PAGE_SIZE,
  BOOKING_SORTS,
  bookingPhase,
  bookingSearchTargets,
  bookingUnavailable,
  isBookingPhaseFilter,
  isRepoRental,
  statusesForBookingList,
  isPastPhase,
  vehicleLabelOf,
  type BookingCounts,
  type BookingListResult,
  type BookingRow,
  type BookingPhase,
} from "@/lib/bookings-list";

// Bookings: reading the rentals that exist.
//
// EVERYTHING HERE IS A READ. There is no insert, update, upsert or delete in
// this file and there must never be one: a rental starts only through
// activate_rental_tx and ends only through end_rental_tx (guard_rental_lifecycle
// and guard_vehicle_rented_status refuse any other path), so a Bookings screen
// that wrote would be the split-write bug those triggers exist to prevent.
// Ending a rental stays endRental in rentals.functions.ts.
//
// Two boundaries this file is responsible for:
//
//   MONEY. A Coordinator is staff and may see the operational record — who has
//   which car, for how long, with which inspection and which agreement. Rent,
//   deposits, balances and charges are Manager-and-above, and they are ABSENT
//   from what the server sends rather than hidden in the browser. `canSeeMoney`
//   says which answer the caller got.
//
//   IDENTITY. rentals.driver_id is an auth user id; payments.driver_id is an
//   applications row id. The person is resolved through rentals.application_id
//   only, and the auth id is returned under a different name so the two can
//   never be confused by a caller either.

import { loadVehicleThumbnailPaths } from "@/lib/vehicle-thumbs.server";
import { vinLast6 } from "@/lib/vehicle-label";
import { tableMissing } from "@/lib/fleet-api.server";
import { VEHICLE_SWAPS_TABLE } from "@/lib/vehicle-swap";
import {
  isCancelledRentalStatus,
  presentRentalSpan,
  swapEndsByRentalId,
  type RentalSpan,
  type SwapRecord,
} from "@/lib/swap-ended-rental";
import { endedLengthCandidates, orderByLength, owesAmount, pageOf } from "@/lib/rental-length-order";

const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;

/**
 * Two literal column lists, not one built by concatenation: the typed client
 * parses a select string at the type level and cannot read a template literal.
 * The operational list is what a Coordinator may learn about a rental — no
 * rates, no balances, no deposit.
 */
/**
 * What happened, and what it cost, as two separate questions.
 *
 * A Coordinator may see that the car was in an accident — they may be the one
 * arranging the tow. The estimate, the actual bill, the deductible, the
 * insurance payout and the driver's share are Manager+, so they are not
 * SELECTed at all for a Coordinator rather than selected and then dropped.
 */
const INCIDENT_OPERATIONAL =
  "id,incident_type,occurred_at,reported_at,severity,status,at_fault,drivable,claim_number,description";
const INCIDENT_WITH_MONEY =
  "id,incident_type,occurred_at,reported_at,severity,status,at_fault,drivable,claim_number,description,estimated_cost,actual_cost,driver_responsible_amount";
/** Service done on this rental's car. The work is operational; the bill is not. */
const SERVICE_OPERATIONAL =
  "id,item,category,status,priority,due_date,performed_on,odometer,vendor_name_raw";
const SERVICE_WITH_MONEY =
  "id,item,category,status,priority,due_date,performed_on,odometer,vendor_name_raw,total_cost";

const RENTAL_OPERATIONAL =
  "id,status,start_date,end_date,created_at,vehicle_id,driver_id,application_id,pickup_reading_id,return_reading_id,close_reason,repossessed_on";
const RENTAL_WITH_MONEY =
  "id,status,start_date,end_date,created_at,vehicle_id,driver_id,application_id,pickup_reading_id,return_reading_id,close_reason,repossessed_on,weekly_rate,deposit_amount,deposit_held,deposit_status,deposit_refund_amount,payment_status,next_payment_due,autopay_active";

const listInput = (d: unknown) =>
  z
    .object({
      q: z.string().max(100).optional().default(""),
      phase: z.string().max(20).optional().default("all"),
      scope: z.enum(["past", "all", "completed", "cancelled"]).optional().default("all"),
      vehicleId: z.string().uuid().optional(),
      sort: z.string().max(20).optional().default("recent"),
      length: z.enum(["default", "longest", "shortest"]).optional().default("default"),
      owes: z.boolean().optional().default(false),
      page: z.number().int().min(1).max(100000).optional().default(1),
      pageSize: z.number().int().min(1).max(100).optional().default(BOOKING_LIST_PAGE_SIZE),
    })
    .parse(d);

/** Columns the search box may match. Never taken from the request. */
const APPLICATION_SEARCH_COLUMNS = ["full_name", "email", "phone"] as const;
const VEHICLE_SEARCH_COLUMNS = [
  "unit_number",
  "license_plate",
  "vin",
  "make",
  "model",
] as const;

/**
 * PostgREST `or` of case-insensitive contains-filters.
 *
 * `.or()` is one filter expression, and a comma inside it starts another
 * condition. The term is therefore not interpolated at the call: it has
 * already been reduced by bookingSearchTargets, and it is reduced again here,
 * then placed only as the value of an ilike on an allowlisted column. For any
 * term that function returns, the expression is the same string a direct
 * interpolation would have built.
 */
const SWAP_COLUMNS =
  "id,swap_number,rental_id,application_id,from_vehicle_id,completed_at,reason_code,reason";

type UnpaidQuery = {
  from: (table: string) => {
    select: (cols: string) => {
      in: (col: string, ids: string[]) => PromiseLike<{ data: Array<Record<string, unknown>> | null }>;
    };
  };
};

/**
 * Balance per rental from the shared ledger (rental-ledger.ts bookingBalance): the
 * full ledger while a rental is active (the same Owes as Bookings > Active), its
 * open rows after it ended. Void, waived, refunded, Collections rows, Reservation
 * Fee holds and rent a later payment covered are not owed.
 */
async function unpaidBalances(sb: UnpaidQuery, ids: string[]): Promise<Map<string, number>> {
  const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday } = await import("@/lib/rental-ledger");
  const today = ledgerToday();
  const byRental = new Map<string, ReturnType<typeof ledgerPaymentFromRow>[]>();
  const rentals: Array<Record<string, unknown>> = [];
  for (let i = 0; i < ids.length; i += 150) {
    const slice = ids.slice(i, i + 150);
    if (!slice.length) continue;
    const [{ data }, { data: rentalRows }] = await Promise.all([
      sb.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", slice),
      sb.from("rentals").select(LEDGER_RENTAL_COLUMNS).in("id", slice),
    ]);
    rentals.push(...((rentalRows ?? []) as Array<Record<string, unknown>>));
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const p = ledgerPaymentFromRow(row);
      if (!p.rentalId) continue;
      (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)!).push(p);
    }
  }
  let plans = new Map<string, import("@/lib/rent-standing").DailyRentPlan>();
  let deals: import("@/lib/deal-schedule").DealRecord[] = [];
  try {
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    deals = await loadActiveDeals(supabaseAdmin, { rentalIds: ids });
  } catch {
    // No deal record readable: the schedule as before.
  }
  try {
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    plans = await loadDailyRentPlans(supabaseAdmin);
  } catch {
    // No plans: every rental reads as weekly.
  }
  const balance = new Map<string, number>();
  const statuses = new Map<string, string>();
  const { derivePaymentStatus } = await import("@/lib/driver-payment-status");
  for (const r of rentals) {
    const rental = ledgerRentalFromRow(r);
    const rows = byRental.get(rental.id) ?? [];
    balance.set(rental.id, bookingBalance({ today, rental, payments: rows, dailyPlan: plans.get(rental.id) ?? null, deals }));
    statuses.set(rental.id, derivePaymentStatus(
      [{ id: rental.id, status: rental.status ?? null, deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null }],
      rows.map((p) => ({ id: p.id ?? null, rental_id: p.rentalId ?? null, type: p.type == null ? null : String(p.type), amount: p.amount ?? null, balance_due: p.balanceDue ?? null, net_collected: p.netCollected ?? null, refunded_amount: p.refundedAmount ?? null, status: p.status ?? null, due_date: p.dueDate ?? null, reason: p.reason == null ? null : String(p.reason), notes: p.notes == null ? null : String(p.notes), paid_date: p.paidDate ?? null })),
      new Date(`${today}T16:00:00Z`),
      plans,
    ));
  }
  balanceStatuses.set(balance, statuses);
  return balance;
}

const balanceStatuses = new WeakMap<Map<string, number>, Map<string, string>>();

/** Next daily due date and rate when a daily rent plan is in force for this rental, else null. */
async function dailyDueOf(
  rental: Record<string, unknown>,
  payments: ReadonlyArray<{ type: string | null; status: string | null; amount: number; balanceDue: number | null; lateFees: number | null; dueDate: string | null; paidDate: string | null }>,
): Promise<{ nextDue: string | null; rate: number } | null> {
  const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { activeDailyPlan, rentStanding } = await import("@/lib/rent-standing");
  const { ledgerToday } = await import("@/lib/rental-ledger");
  const plan = (await loadDailyRentPlans(supabaseAdmin)).get(String(rental.id)) ?? null;
  const today = ledgerToday();
  const active = activeDailyPlan(plan, today);
  if (!active) return null;
  const standing = rentStanding({
    today,
    nextPaymentDue: (rental.next_payment_due as string | null) ?? null,
    weeklyRate: rental.weekly_rate == null ? null : Number(rental.weekly_rate),
    payments: payments.map((p) => ({ type: p.type ?? "rent", reason: null, notes: null, status: p.status, amount: p.amount, balanceDue: p.balanceDue, lateFees: p.lateFees, dueDate: p.dueDate, paidDate: p.paidDate })),
    dailyPlan: plan,
  });
  return { nextDue: standing.nextDue, rate: active.dailyRate };
}

function spanOf(r: Record<string, unknown>): RentalSpan {
  return {
    id: String(r.id),
    status: (r.status as string | null) ?? null,
    vehicleId: (r.vehicle_id as string | null) ?? null,
    applicationId: (r.application_id as string | null) ?? null,
    startDate: (r.start_date as string | null) ?? null,
    endDate: (r.end_date as string | null) ?? null,
  };
}

function swapOf(r: Record<string, unknown>): SwapRecord | null {
  const completedAt = r.completed_at ? String(r.completed_at) : "";
  if (!completedAt || !r.id || !r.rental_id || !r.application_id || !r.from_vehicle_id) return null;
  return {
    id: String(r.id),
    swapNumber: r.swap_number == null ? null : Number(r.swap_number),
    rentalId: String(r.rental_id),
    applicationId: String(r.application_id),
    fromVehicleId: String(r.from_vehicle_id),
    completedAt,
    reasonCode: String(r.reason_code ?? ""),
    reason: String(r.reason ?? ""),
  };
}

/** Completed swaps. A missing table, or any read error, is an empty list so the Past tab still loads. */
async function loadCompletedSwaps(sb: any, applicationId?: string): Promise<SwapRecord[]> {
  let q = sb.from(VEHICLE_SWAPS_TABLE).select(SWAP_COLUMNS).eq("status", "completed").limit(2000);
  if (applicationId) q = q.eq("application_id", applicationId);
  const { data, error } = await q;
  if (error) {
    if (!tableMissing(error, VEHICLE_SWAPS_TABLE)) {
      console.error("[bookings] vehicle swaps could not be read", error.message);
    }
    return [];
  }
  return ((data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
    const swap = swapOf(row);
    return swap ? [swap] : [];
  });
}

function bookingIlikeOr(columns: readonly string[], term: string): string {
  const safe = term.replace(/[,()*%\\"':]/g, "");
  return columns.map((column) => column + ".ilike.*" + safe + "*").join(",");
}

export const listBookings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(listInput)
  .handler(async ({ data, context }): Promise<BookingListResult> => {
    const actor = await requireStaff(context.userId);
    const canSeeMoney = tierAllows(actor.tier, "manager");
    const sb = await admin();
    const phase = isBookingPhaseFilter(data.phase) ? data.phase : "all";
    const scope =
      data.scope === "past" || data.scope === "completed" || data.scope === "cancelled"
        ? data.scope
        : "all";
    const showsEnded = scope !== "all";
    const statusFilter = statusesForBookingList({ scope, phase });
    const sort = (BOOKING_SORTS as readonly string[]).includes(data.sort) ? data.sort : "recent";

    // The search box matches a person or a car, neither of which is on the
    // rentals row — so the candidate ids come from those tables first and the
    // rental query is narrowed by them. Without a search this stays null and
    // nothing is narrowed.
    const q = bookingSearchTargets(data.q);
    let searchRentalIds: string[] | null = null;
    if (q) {
      const [{ data: apps }, { data: vehs }] = await Promise.all([
        sb
          .from("applications")
          .select("id")
          .or(bookingIlikeOr(APPLICATION_SEARCH_COLUMNS, q))
          .limit(500),
        sb
          .from("vehicles")
          .select("id")
          .or(bookingIlikeOr(VEHICLE_SEARCH_COLUMNS, q))
          .limit(500),
      ]);
      const appIds = (apps ?? []).map((a: { id: string }) => a.id);
      const vehIds = (vehs ?? []).map((v: { id: string }) => v.id);
      const ids = new Set<string>();
      if (appIds.length) {
        const { data: r } = await sb
          .from("rentals")
          .select("id")
          .in("application_id", appIds)
          .limit(2000);
        for (const x of r ?? []) ids.add((x as { id: string }).id);
      }
      if (vehIds.length) {
        const { data: r } = await sb
          .from("rentals")
          .select("id")
          .in("vehicle_id", vehIds)
          .limit(2000);
        for (const x of r ?? []) ids.add((x as { id: string }).id);
      }
      searchRentalIds = [...ids];
    }

    /** The same scope for the page and the counts: filters, minus the phase. */
    const scoped = <T>(query: T): T => {
      // Only the filter methods used here; the client's builder type is not
      // exported, so the shape is declared rather than widened to `any`.
      type Filters = {
        eq: (c: string, v: unknown) => Filters;
        in: (c: string, v: unknown[]) => Filters;
      };
      let x = query as unknown as Filters;
      if (data.vehicleId) x = x.eq("vehicle_id", data.vehicleId);
      if (searchRentalIds) x = x.in("id", searchRentalIds);
      return x as unknown as T;
    };

    // A search that matched nobody is an empty answer, not an unfiltered one —
    // and PostgREST will not take an empty `in` list.
    const empty: BookingCounts = { active: 0, completed: 0, cancelled: 0, swap: 0 };
    if (searchRentalIds && !searchRentalIds.length) {
      return {
        rows: [],
        total: 0,
        page: data.page,
        pageSize: data.pageSize,
        counts: empty,
        canSeeMoney,
      };
    }

    // Counts cover the scope, never the page: paging must not change them.
    // Past also needs the car and the driver so a cancelled row can be told
    // apart from one a completed swap ended.
    const { data: statusRows } = await scoped(
      sb.from("rentals").select("id,status,vehicle_id,application_id,start_date,end_date,created_at"),
    ).limit(5000);
    const classifySwaps = showsEnded || phase === "swap";
    const swaps = classifySwaps ? await loadCompletedSwaps(sb) : [];
    const spans = ((statusRows ?? []) as Array<Record<string, unknown>>).map(spanOf);
    const swapById = classifySwaps ? swapEndsByRentalId(spans, swaps) : new Map<string, SwapRecord>();
    const counts: BookingCounts = { ...empty };
    for (const span of spans) {
      const swap = swapById.get(span.id) ?? null;
      const p = classifySwaps ? presentRentalSpan(span, swap).phase : bookingPhase(span.status);
      if (p === "reserved") continue; // Phase A never claims an upcoming booking.
      if (showsEnded && !isPastPhase(p)) continue;
      counts[p] += 1;
    }
    const swapIds = [...swapById.keys()];

    if (phase === "swap" && !swapIds.length) {
      return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, counts, canSeeMoney };
    }

    // Length order covers the whole filtered set, then the page is a slice of
    // that order. Sorting only the current page would hide a long rental that
    // the newest-first query had not fetched yet.
    const lengthOrder = data.length === "longest" || data.length === "shortest" ? data.length : "default";
    let lengthPageIds: string[] | null = null;
    let lengthTotal: number | null = null;
    let owesCount: number | null = null;
    const createdAtOf = new Map(
      ((statusRows ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), String(row.created_at ?? "")]),
    );
    if (data.owes && !canSeeMoney) {
      return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, counts, canSeeMoney, owesCount: null };
    }
    if (canSeeMoney && showsEnded) {
      const matched = endedLengthCandidates(
        spans,
        (span) => presentRentalSpan(span, swapById.get(span.id) ?? null),
        { statusFilter, scope, phase, showsEnded },
      );
      const balances = await unpaidBalances(sb as unknown as UnpaidQuery, matched.map((row) => row.id));
      const owing = matched.filter((row) => owesAmount(balances.get(row.id) ?? 0));
      owesCount = owing.length;
      if (data.owes) {
        const ordered =
          lengthOrder === "default"
            ? [...owing].sort((a, b) => {
                const createdA = createdAtOf.get(a.id) ?? "";
                const createdB = createdAtOf.get(b.id) ?? "";
                if (createdA !== createdB) {
                  return sort === "oldest" ? createdA.localeCompare(createdB) : createdB.localeCompare(createdA);
                }
                return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
              })
            : orderByLength(owing, (row) => row.days, lengthOrder);
        lengthTotal = ordered.length;
        lengthPageIds = pageOf(ordered, data.page, data.pageSize).map((row) => row.id);
        if (!lengthPageIds.length) {
          return {
            rows: [],
            total: lengthTotal,
            page: data.page,
            pageSize: data.pageSize,
            counts,
            canSeeMoney,
            owesCount,
          };
        }
      }
    }
    if (lengthOrder !== "default" && !data.owes) {
      const matched = endedLengthCandidates(
        spans,
        (span) => presentRentalSpan(span, swapById.get(span.id) ?? null),
        { statusFilter, scope, phase, showsEnded },
      );
      const ordered = orderByLength(matched, (row) => row.days, lengthOrder);
      lengthTotal = ordered.length;
      lengthPageIds = pageOf(ordered, data.page, data.pageSize).map((row) => row.id);
      if (!lengthPageIds.length) {
        return { rows: [], total: lengthTotal, page: data.page, pageSize: data.pageSize, counts, canSeeMoney, owesCount };
      }
    }

    let query = scoped(
      sb
        .from("rentals")
        .select(canSeeMoney ? RENTAL_WITH_MONEY : RENTAL_OPERATIONAL, { count: "exact" }),
    );
    const from = (data.page - 1) * data.pageSize;
    if (lengthPageIds) {
      query = query.in("id", lengthPageIds);
    } else {
      if (statusFilter) query = query.in("status", statusFilter as string[]);
      if (phase === "swap") query = query.in("id", swapIds);
      else if (scope === "past" && phase === "cancelled" && swapIds.length) {
        query = query.not("id", "in", `(${swapIds.join(",")})`);
      }
      // Deterministic secondary key keeps pages stable across equal values.
      if (sort === "oldest")
        query = query.order("created_at", { ascending: true, nullsFirst: false });
      else query = query.order("created_at", { ascending: false, nullsFirst: false });
      query = query.order("id", { ascending: true });
      query = query.range(from, from + data.pageSize - 1);
    }
    const { data: rentals, count } = await query;
    const rows = (rentals ?? []) as unknown as Array<Record<string, unknown>>;

    const appIds = [...new Set(rows.map((r) => r.application_id).filter(Boolean))] as string[];
    const vehIds = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))] as string[];
    const [apps, vehicles] = await Promise.all([
      appIds.length
        ? sb.from("applications").select("id,full_name,email").in("id", appIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      vehIds.length
        ? sb
            .from("vehicles")
            .select("id,unit_number,year,make,model,license_plate,vin")
            .in("id", vehIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    ]);
    const thumbs = await loadVehicleThumbnailPaths(sb, vehIds);
    const appById = new Map((apps.data ?? []).map((a) => [String(a.id), a]));
    const vehById = new Map((vehicles.data ?? []).map((v) => [String(v.id), v]));

    // Outstanding balance per rental, Manager+ only, from the shared ledger.
    const balance = canSeeMoney && rows.length
      ? await unpaidBalances(sb as unknown as UnpaidQuery, rows.map((r) => String(r.id)))
      : new Map<string, number>();
    // Daily rent plans in force, so the Rate column says $/Day for a daily renter.
    const dailyRates = new Map<string, number>();
    if (canSeeMoney && rows.length) {
      try {
        const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { activeDailyPlan } = await import("@/lib/rent-standing");
        const { ledgerToday } = await import("@/lib/rental-ledger");
        const plans = await loadDailyRentPlans(supabaseAdmin);
        const today = ledgerToday();
        for (const r of rows) {
          const active = activeDailyPlan(plans.get(String(r.id)) ?? null, today);
          if (active && String(r.status ?? "") === "active") dailyRates.set(String(r.id), active.dailyRate);
        }
      } catch {
        // No plan read: weekly rates stay.
      }
    }

    // Money each of these drivers has paid us to date, Manager+ only.
    let revenue: Awaited<ReturnType<typeof import("@/lib/driver-revenue.server").loadDriverRevenue>> | null = null;
    if (canSeeMoney && appIds.length) {
      const { loadDriverRevenue } = await import("@/lib/driver-revenue.server");
      revenue = await loadDriverRevenue(sb, appIds);
    }

    const out: BookingRow[] = rows.map((r) => {
      const app = r.application_id ? appById.get(String(r.application_id)) : undefined;
      const veh = r.vehicle_id ? vehById.get(String(r.vehicle_id)) : undefined;
      const span = spanOf(r);
      const presented = presentRentalSpan(span, swapById.get(span.id) ?? null);
      const phaseOf = presented.phase;
      const endDate = presented.endDate;
      const row: BookingRow = {
        id: String(r.id),
        source: "rental",
        phase: phaseOf,
        status: (r.status as string | null) ?? null,
        startDate: span.startDate,
        endDate,
        openEnded: !endDate && phaseOf === "active",
        ...(showsEnded && presented.lengthLabel ? { lengthLabel: presented.lengthLabel } : {}),
        driverName: (app?.full_name as string | null) ?? null,
        driverEmail: (app?.email as string | null) ?? null,
        applicationId: (r.application_id as string | null) ?? null,
        driverUserId: (r.driver_id as string | null) ?? null,
        vehicleId: (r.vehicle_id as string | null) ?? null,
        unitNumber: (veh?.unit_number as string | null) ?? null,
        vehicleLabel: vehicleLabelOf(veh as never) ?? null,
        plate: (veh?.license_plate as string | null) ?? null,
        vinLast6: vinLast6(veh?.vin as string | null) || null,
        ...(isRepoRental(r) && phaseOf === "completed" ? { repo: true } : {}),
        thumbnailPath: r.vehicle_id ? thumbs.get(String(r.vehicle_id)) ?? null : null,
      };
      if (canSeeMoney) {
        row.weeklyRate = r.weekly_rate == null ? null : Number(r.weekly_rate);
        if (dailyRates.has(String(r.id))) row.dailyRate = dailyRates.get(String(r.id)) ?? null;
        row.paymentStatus = balanceStatuses.get(balance)?.get(String(r.id)) ?? (r.payment_status as string | null) ?? null;
        row.depositStatus = (r.deposit_status as string | null) ?? null;
        row.balanceDue = balance.get(String(r.id)) ?? 0;
        row.driverRevenue = revenue?.ok && r.application_id ? revenue.totals[String(r.application_id)] ?? 0 : null;
      }
      return row;
    });

    if (lengthPageIds) {
      const rank = new Map(lengthPageIds.map((id, index) => [id, index]));
      out.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    } else if (sort === "driver") {
      // A person or a car is not on the rentals row; the page is already chosen.
      out.sort((a, b) => (a.driverName ?? "~").localeCompare(b.driverName ?? "~"));
    } else if (sort === "vehicle") {
      out.sort((a, b) => (a.unitNumber ?? "~").localeCompare(b.unitNumber ?? "~"));
    }

    return {
      rows: out,
      total: lengthTotal ?? count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      counts,
      canSeeMoney,
      owesCount,
    };
  });

export type BookingDetail = {
  booking: BookingRow;
  driver: {
    applicationId: string | null;
    name: string | null;
    email: string | null;
    phone: string | null;
    applicationStatus: string | null;
    /** The portal login. Deliberately not called driver_id. */
    portalUserId: string | null;
  };
  vehicle: {
    id: string | null;
    unitNumber: string | null;
    label: string | null;
    plate: string | null;
    vin: string | null;
    color: string | null;
    status: string | null;
  } | null;
  mileage: { pickup: number | null; return: number | null };
  inspections: Array<{
    id: string;
    type: string | null;
    status: string | null;
    startedAt: string | null;
    completedAt: string | null;
    odometer: number | null;
    inspector: string | null;
    driverSignedAt: string | null;
    photoCount: number;
  }>;
  agreements: Array<{
    id: string;
    title: string | null;
    status: string | null;
    sentAt: string | null;
    signedAt: string | null;
    voidedAt: string | null;
    archiveStatus: string | null;
    documentId: string | null;
    /** Renter opens of the signing link (t854u); null when not set up. */
    opens?: import("@/lib/agreement-opens").AgreementOpens | null;
  }>;
  /**
   * Incidents already recorded against this rental.
   *
   * What happened is operational — a Coordinator arranging a tow needs to know
   * the car was in an accident. What it COST is not: estimated, actual, the
   * deductible, the insurance payout and the driver's share are Manager+ and
   * are absent from a Coordinator's answer, the same way the rate is.
   */
  incidents: Array<{
    id: string;
    type: string | null;
    occurredAt: string | null;
    reportedAt: string | null;
    severity: string | null;
    status: string | null;
    atFault: string | null;
    drivable: boolean | null;
    claimNumber: string | null;
    description: string | null;
    /** Manager+ only. */
    estimatedCost?: number | null;
    actualCost?: number | null;
    driverResponsible?: number | null;
  }>;
  /**
   * Service on this rental's car, linked to this rental. Operating cost is
   * Manager's to see (AGENTS.md: Managers keep operating costs), so `totalCost`
   * is absent for a Coordinator while the work itself is not.
   */
  maintenance: Array<{
    id: string;
    item: string | null;
    category: string | null;
    status: string | null;
    priority: string | null;
    dueDate: string | null;
    performedOn: string | null;
    odometer: number | null;
    vendorName: string | null;
    /** Manager+ only. */
    totalCost?: number | null;
  }>;
  /** Manager+ only. */
  money?: {
    payments: Array<{
      id: string;
      type: string | null;
      status: string | null;
      amount: number;
      lateFees: number | null;
      balanceDue: number | null;
      dueDate: string | null;
      paidDate: string | null;
      netCollected: number | null;
      notes?: string | null;
    }>;
    /**
     * This rental's daily rent plan (app_settings.daily_rent_plans), active or ended, so the
     * Payments tab settles each daily row by its own day, the way the Payments page does.
     */
    dailyPlan?: import("@/lib/rent-standing").DailyRentPlan | null;
    charges: Array<{
      id: string;
      chargeType: string | null;
      agency: string | null;
      amount: number;
      adminFee: number | null;
      /** "FDOT" (or "agency") when adminFee is the toll agency's own fee, not ours; null when it is ours (pass-through.ts agencyFeeNamed). */
      agencyFee?: string | null;
      status: string | null;
      occurredAt: string | null;
      /** The renter's Pay By date, when the deadlines migration is applied. */
      renterPayBy?: string | null;
      paymentStatus?: string | null;
      paymentNotes?: string | null;
    }>;
    deposit: {
      amount: number | null;
      held: boolean | null;
      status: string | null;
      refunded: number | null;
    };
  };
  counts: {
    inspections: number;
    agreements: number;
    conditionPhotos: number;
    payments: number;
    charges: number;
    incidents: number;
    maintenance: number;
  };
  /** What this record genuinely cannot say yet. */
  unavailable: string[];
  canSeeMoney: boolean;
  /**
   * May this caller run the rental actions (end it, settle its deposit)?
   *
   * The same Manager boundary as the money today, but a separate answer on
   * purpose: the screen asks two different questions, and each action is
   * re-authorised by its own server function regardless of what this says.
   * Nothing here is a permission — it only decides what is worth offering.
   */
  canManage: boolean;
};

export const getBooking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<BookingDetail | null> => {
    const actor = await requireStaff(context.userId);
    const canSeeMoney = tierAllows(actor.tier, "manager");
    const sb = await admin();

    const { data: r } = await sb
      .from("rentals")
      .select(canSeeMoney ? RENTAL_WITH_MONEY : RENTAL_OPERATIONAL)
      .eq("id", data.rentalId)
      .maybeSingle();
    if (!r) return null;
    const rental = r as unknown as Record<string, unknown>;
    const rentalSpan = spanOf(rental);
    let swapForRental: SwapRecord | null = null;
    if (rentalSpan.applicationId && isCancelledRentalStatus(rentalSpan.status)) {
      const [swaps, peers] = await Promise.all([
        loadCompletedSwaps(sb, rentalSpan.applicationId),
        sb
          .from("rentals")
          .select("id,status,vehicle_id,application_id,start_date,end_date")
          .eq("application_id", rentalSpan.applicationId)
          .limit(200),
      ]);
      const peerSpans = ((peers.data ?? []) as Array<Record<string, unknown>>).map(spanOf);
      if (!peerSpans.some((s) => s.id === rentalSpan.id)) peerSpans.push(rentalSpan);
      swapForRental = swapEndsByRentalId(peerSpans, swaps).get(rentalSpan.id) ?? null;
    }
    const presented = presentRentalSpan(rentalSpan, swapForRental);
    const phaseOf: BookingPhase = presented.phase;

    const readingIds = [rental.pickup_reading_id, rental.return_reading_id].filter(
      Boolean,
    ) as string[];

    const [app, veh, insp, agree, siblingRes, readings, media, inc, svc] = await Promise.all([
      rental.application_id
        ? sb
            .from("applications")
            .select("id,full_name,email,phone,status,user_id")
            .eq("id", String(rental.application_id))
            .maybeSingle()
        : Promise.resolve({ data: null }),
      rental.vehicle_id
        ? sb
            .from("vehicles")
            .select("id,unit_number,year,make,model,license_plate,vin,color,status")
            .eq("id", String(rental.vehicle_id))
            .maybeSingle()
        : Promise.resolve({ data: null }),
      sb
        .from("inspections")
        .select(
          "id,inspection_type,status,started_at,completed_at,odometer,inspector_name,driver_signed_at",
        )
        .eq("rental_id", data.rentalId)
        .order("created_at", { ascending: false }),
      // The agreement is prepared and signed before the rental exists, so its
      // rental_id can be null: read it by rental OR by the same person while
      // unlinked, then keep the ones that fit this booking (booking-links.ts).
      sb
        .from("agreements")
        .select("id,title,status,sent_at,signed_at,voided_at,archive_status,document_id,rental_id,application_id,vehicle_id")
        .or(
          rental.application_id
            ? `rental_id.eq.${data.rentalId},and(rental_id.is.null,application_id.eq.${String(rental.application_id)})`
            : `rental_id.eq.${data.rentalId}`,
        )
        .order("created_at", { ascending: false }),
      rental.application_id
        ? sb.from("rentals").select("id,vehicle_id,status").eq("application_id", String(rental.application_id)).neq("id", data.rentalId)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      // A rental may point at neither reading. PostgREST cannot parse an empty
      // `in()` list, so an unguarded ask here would fail the whole record for
      // exactly the rentals with the least on them.
      readingIds.length
        ? sb.from("odometer_readings").select("id,mileage").in("id", readingIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      sb.from("condition_media").select("id,inspection_id").eq("rental_id", data.rentalId),
      // Two literal column lists rather than one built from a flag: the typed
      // client parses the select string at the type level, so a conditional
      // expression is not something it can read.
      sb
        .from("incidents")
        .select(canSeeMoney ? INCIDENT_WITH_MONEY : INCIDENT_OPERATIONAL)
        .eq("rental_id", data.rentalId)
        .order("occurred_at", { ascending: false, nullsFirst: false }),
      sb
        .from("maintenance_records")
        .select(canSeeMoney ? SERVICE_WITH_MONEY : SERVICE_OPERATIONAL)
        .eq("rental_id", data.rentalId)
        .order("performed_on", { ascending: false, nullsFirst: false }),
    ]);

    const mileageById = new Map(
      ((readings.data ?? []) as Array<Record<string, unknown>>).map((x) => [
        String(x.id),
        Number(x.mileage),
      ]),
    );
    const photosByInspection = new Map<string, number>();
    for (const m of (media.data ?? []) as Array<Record<string, unknown>>) {
      const key = String(m.inspection_id ?? "");
      if (key) photosByInspection.set(key, (photosByInspection.get(key) ?? 0) + 1);
    }

    const inspections = ((insp.data ?? []) as Array<Record<string, unknown>>).map((i) => ({
      id: String(i.id),
      type: (i.inspection_type as string | null) ?? null,
      status: (i.status as string | null) ?? null,
      startedAt: (i.started_at as string | null) ?? null,
      completedAt: (i.completed_at as string | null) ?? null,
      odometer: i.odometer == null ? null : Number(i.odometer),
      inspector: (i.inspector_name as string | null) ?? null,
      driverSignedAt: (i.driver_signed_at as string | null) ?? null,
      photoCount: photosByInspection.get(String(i.id)) ?? 0,
    }));
    const bookingRef: BookingRef = {
      id: data.rentalId,
      applicationId: (rental.application_id as string | null) ?? null,
      vehicleId: (rental.vehicle_id as string | null) ?? null,
    };
    const siblings: SiblingRental[] = ((siblingRes.data ?? []) as Array<Record<string, unknown>>).map((x) => ({
      id: String(x.id),
      vehicleId: (x.vehicle_id as string | null) ?? null,
      status: (x.status as string | null) ?? null,
    }));
    const agreementRows = selectBookingAgreements<Record<string, unknown> & AgreementLinkRow>(
      ((agree.data ?? []) as Array<Record<string, unknown>>).map((a) => ({
        ...a,
        rental_id: (a.rental_id as string | null) ?? null,
        application_id: (a.application_id as string | null) ?? null,
        vehicle_id: (a.vehicle_id as string | null) ?? null,
      })),
      bookingRef,
      siblings,
    );
    const { loadAgreementOpens } = await import("@/lib/agreement-opens.server");
    const { opensFor } = await import("@/lib/agreement-opens");
    const agreementOpens = await loadAgreementOpens(sb, agreementRows.map((a) => String(a.id)));
    const agreements = agreementRows.map((a) => ({
      id: String(a.id),
      title: (a.title as string | null) ?? null,
      status: (a.status as string | null) ?? null,
      sentAt: (a.sent_at as string | null) ?? null,
      signedAt: (a.signed_at as string | null) ?? null,
      voidedAt: (a.voided_at as string | null) ?? null,
      archiveStatus: (a.archive_status as string | null) ?? null,
      documentId: (a.document_id as string | null) ?? null,
      opens: opensFor(agreementOpens, String(a.id)),
    }));

    const incidents = ((inc.data ?? []) as unknown as Array<Record<string, unknown>>).map((i) => {
      const row: BookingDetail["incidents"][number] = {
        id: String(i.id),
        type: (i.incident_type as string | null) ?? null,
        occurredAt: (i.occurred_at as string | null) ?? null,
        reportedAt: (i.reported_at as string | null) ?? null,
        severity: (i.severity as string | null) ?? null,
        status: (i.status as string | null) ?? null,
        atFault: (i.at_fault as string | null) ?? null,
        drivable: (i.drivable as boolean | null) ?? null,
        claimNumber: (i.claim_number as string | null) ?? null,
        description: (i.description as string | null) ?? null,
      };
      if (canSeeMoney) {
        row.estimatedCost = i.estimated_cost == null ? null : Number(i.estimated_cost);
        row.actualCost = i.actual_cost == null ? null : Number(i.actual_cost);
        row.driverResponsible =
          i.driver_responsible_amount == null ? null : Number(i.driver_responsible_amount);
      }
      return row;
    });
    const maintenance = ((svc.data ?? []) as unknown as Array<Record<string, unknown>>).map((m) => {
      const row: BookingDetail["maintenance"][number] = {
        id: String(m.id),
        item: (m.item as string | null) ?? null,
        category: (m.category as string | null) ?? null,
        status: (m.status as string | null) ?? null,
        priority: (m.priority as string | null) ?? null,
        dueDate: (m.due_date as string | null) ?? null,
        performedOn: (m.performed_on as string | null) ?? null,
        odometer: m.odometer == null ? null : Number(m.odometer),
        vendorName: (m.vendor_name_raw as string | null) ?? null,
      };
      if (canSeeMoney) row.totalCost = m.total_cost == null ? null : Number(m.total_cost);
      return row;
    });

    let money: BookingDetail["money"];
    let paymentCount = 0;
    let chargeCount = 0;
    if (canSeeMoney) {
      const [pay, charges] = await Promise.all([
        sb
          .from("payments")
          .select("id,type,reason,notes,status,amount,late_fees,balance_due,due_date,paid_date,net_collected,rental_id,driver_id,created_at")
          // payments.driver_id is the applications id; a fee paid before the
          // reservation existed has no rental_id yet.
          .or(
            rental.application_id
              ? `rental_id.eq.${data.rentalId},and(rental_id.is.null,driver_id.eq.${String(rental.application_id)})`
              : `rental_id.eq.${data.rentalId}`,
          )
          .order("due_date", { ascending: false, nullsFirst: false }),
        (async () => {
          // renter_pay_by comes from 20261126200000_toll_charge_deadlines.sql; read without it where that column is absent.
          const cols = "id,charge_type,agency,amount,admin_fee,notes,payment_id,status,occurred_at";
          const withPayBy = await sb.from("toll_charges").select(cols + ",renter_pay_by").eq("rental_id", data.rentalId).order("occurred_at", { ascending: false, nullsFirst: false });
          if (!withPayBy.error) return withPayBy;
          return await sb.from("toll_charges").select(cols).eq("rental_id", data.rentalId).order("occurred_at", { ascending: false, nullsFirst: false });
        })(),
      ]);
      // A due row a separate paid row already settled is not listed (superseded-charges.ts).
      const { withoutSupersededCharges } = await import("@/lib/superseded-charges");
      const payments = withoutSupersededCharges((pay.data ?? []) as Array<Record<string, unknown>>)
        .filter((p) =>
          paymentBelongsToBooking(
            { rental_id: (p.rental_id as string | null) ?? null, driver_id: (p.driver_id as string | null) ?? null },
            bookingRef,
            siblings,
          ),
        )
        .map((p) => ({
        id: String(p.id),
        type: (p.type as string | null) ?? null,
        status: (p.status as string | null) ?? null,
        amount: Number(p.amount ?? 0),
        lateFees: p.late_fees == null ? null : Number(p.late_fees),
        balanceDue: p.balance_due == null ? null : Number(p.balance_due),
        dueDate: (p.due_date as string | null) ?? null,
        paidDate: (p.paid_date as string | null) ?? null,
        netCollected: p.net_collected == null ? null : Number(p.net_collected),
        // Payment deal tags (payment-deal.ts) move the due date shown on the booking.
        notes: (p.notes as string | null) ?? null,
      }));
      const payNotes = new Map(((pay.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), (p.notes as string | null) ?? null]));
      const payStatus = new Map(((pay.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), (p.status as string | null) ?? null]));
      const { agencyFeeNamed } = await import("@/lib/pass-through");
      const chargeRows = ((charges.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
        id: String(c.id),
        chargeType: (c.charge_type as string | null) ?? null,
        agency: (c.agency as string | null) ?? null,
        amount: Number(c.amount ?? 0),
        adminFee: c.admin_fee == null ? null : Number(c.admin_fee),
        // The agency's fee is named in the toll row's notes or in its payment's notes.
        agencyFee: agencyFeeNamed(c.notes as string | null, c.payment_id ? payNotes.get(String(c.payment_id)) ?? null : null),
        status: (c.status as string | null) ?? null,
        occurredAt: (c.occurred_at as string | null) ?? null,
        renterPayBy: (c.renter_pay_by as string | null | undefined) ?? null,
        paymentStatus: c.payment_id ? payStatus.get(String(c.payment_id)) ?? null : null,
        paymentNotes: c.payment_id ? payNotes.get(String(c.payment_id)) ?? null : null,
      }));
      paymentCount = payments.length;
      chargeCount = chargeRows.length;
      // The same plan read the Payments page and the ledger use; no plan readable = weekly rules.
      let dailyPlan: import("@/lib/rent-standing").DailyRentPlan | null = null;
      try {
        const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        dailyPlan = (await loadDailyRentPlans(supabaseAdmin)).get(String(data.rentalId)) ?? null;
      } catch {
        dailyPlan = null;
      }
      money = {
        payments,
        dailyPlan,
        charges: chargeRows,
        deposit: {
          amount: rental.deposit_amount == null ? null : Number(rental.deposit_amount),
          held: (rental.deposit_held as boolean | null) ?? null,
          status: (rental.deposit_status as string | null) ?? null,
          refunded:
            rental.deposit_refund_amount == null ? null : Number(rental.deposit_refund_amount),
        },
      };
    }

    const appRow = (app.data ?? null) as Record<string, unknown> | null;
    const vehRow = (veh.data ?? null) as Record<string, unknown> | null;
    const pickup = rental.pickup_reading_id
      ? (mileageById.get(String(rental.pickup_reading_id)) ?? null)
      : null;
    const ret = rental.return_reading_id
      ? (mileageById.get(String(rental.return_reading_id)) ?? null)
      : null;

    const booking: BookingRow = {
      id: String(rental.id),
      source: "rental",
      phase: phaseOf,
      status: (rental.status as string | null) ?? null,
      startDate: rentalSpan.startDate,
      endDate: presented.endDate,
      openEnded: !presented.endDate && phaseOf === "active",
      ...(presented.lengthLabel ? { lengthLabel: presented.lengthLabel } : {}),
      driverName: (appRow?.full_name as string | null) ?? null,
      driverEmail: (appRow?.email as string | null) ?? null,
      applicationId: (rental.application_id as string | null) ?? null,
      driverUserId: (rental.driver_id as string | null) ?? null,
      vehicleId: (rental.vehicle_id as string | null) ?? null,
      unitNumber: (vehRow?.unit_number as string | null) ?? null,
      vehicleLabel: vehicleLabelOf(vehRow as never) ?? null,
      plate: (vehRow?.license_plate as string | null) ?? null,
      vinLast6: vinLast6(vehRow?.vin as string | null) || null,
      ...(isRepoRental(rental) && phaseOf === "completed" ? { repo: true } : {}),
      thumbnailPath: rental.vehicle_id ? (await loadVehicleThumbnailPaths(sb, [String(rental.vehicle_id)])).get(String(rental.vehicle_id)) ?? null : null,
    };
    if (canSeeMoney) {
      booking.weeklyRate = rental.weekly_rate == null ? null : Number(rental.weekly_rate);
      booking.paymentStatus = (rental.payment_status as string | null) ?? null;
      booking.depositStatus = (rental.deposit_status as string | null) ?? null;
      booking.autopayActive = rental.autopay_active === true;
      booking.nextPaymentDue = (rental.next_payment_due as string | null) ?? null;
      // A daily plan in force (daily autopay or a $/day deal): the next charge is
      // the first unpaid day from the shared rent standing, at the daily rate.
      try {
        const daily = await dailyDueOf(rental, money?.payments ?? []);
        if (daily) {
          booking.nextPaymentDue = daily.nextDue;
          booking.dailyRate = daily.rate;
        }
      } catch {
        // No plan read: the weekly date stays.
      }
      // Autopay and its next charge from the shared ledger (autopay-status.ts): the same
      // rule as the Bookings row, renter profile, Payments and Overview. Next Charge is
      // when Stripe charges the card, never the Due date.
      booking.nextCharge = null;
      try {
        const { rentalAutopayStatus } = await import("@/lib/autopay-status.server");
        const status = await rentalAutopayStatus(sb, String(rental.id));
        if (status) {
          booking.autopayActive = status.autopay;
          booking.nextCharge = status.nextCharge;
        }
      } catch {
        // No ledger read: Autopay stays from the rental row, with no charge date.
      }
      const { bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday } = await import("@/lib/rental-ledger");
      const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
      const { loadActiveDeals } = await import("@/lib/deal-records.server");
      const today = ledgerToday();
      const plans = await loadDailyRentPlans(sb);
      const deals = await loadActiveDeals(sb).catch(() => []);
      const ledgerPayments = (money?.payments ?? []).map((p) => ledgerPaymentFromRow({
        id: p.id, rental_id: data.rentalId, type: p.type, status: p.status, amount: p.amount, balance_due: p.balanceDue,
        late_fees: p.lateFees, due_date: p.dueDate, paid_date: p.paidDate, net_collected: p.netCollected, notes: p.notes,
      }));
      booking.balanceDue = bookingBalance({
        today,
        rental: ledgerRentalFromRow(rental),
        payments: ledgerPayments,
        dailyPlan: plans.get(String(rental.id)) ?? null,
        deals,
      });
      const { derivePaymentStatus } = await import("@/lib/driver-payment-status");
      booking.paymentStatus = derivePaymentStatus(
        [{ id: String(rental.id), status: (rental.status as string | null) ?? null, deposit_amount: null, deposit_held: null, deposit_status: null, deposit_refund_amount: null }],
        ledgerPayments.map((p) => ({ id: p.id ?? null, rental_id: p.rentalId ?? null, type: p.type == null ? null : String(p.type), amount: p.amount ?? null, balance_due: p.balanceDue ?? null, net_collected: p.netCollected ?? null, refunded_amount: p.refundedAmount ?? null, status: p.status ?? null, due_date: p.dueDate ?? null, reason: p.reason == null ? null : String(p.reason), notes: p.notes == null ? null : String(p.notes), paid_date: p.paidDate ?? null })),
        new Date(`${today}T16:00:00Z`),
        plans,
      );
    }

    return {
      booking,
      driver: {
        applicationId: (rental.application_id as string | null) ?? null,
        name: (appRow?.full_name as string | null) ?? null,
        email: (appRow?.email as string | null) ?? null,
        phone: (appRow?.phone as string | null) ?? null,
        applicationStatus: (appRow?.status as string | null) ?? null,
        portalUserId: (rental.driver_id as string | null) ?? null,
      },
      vehicle: vehRow
        ? {
            id: String(vehRow.id),
            unitNumber: (vehRow.unit_number as string | null) ?? null,
            label: vehicleLabelOf(vehRow as never),
            plate: (vehRow.license_plate as string | null) ?? null,
            vin: (vehRow.vin as string | null) ?? null,
            color: (vehRow.color as string | null) ?? null,
            status: (vehRow.status as string | null) ?? null,
          }
        : null,
      mileage: { pickup, return: ret },
      inspections,
      agreements,
      incidents,
      maintenance,
      money,
      counts: {
        inspections: inspections.length,
        agreements: agreements.length,
        conditionPhotos: (media.data ?? []).length,
        payments: paymentCount,
        charges: chargeCount,
        incidents: incidents.length,
        maintenance: maintenance.length,
      },
      canManage: canSeeMoney,
      unavailable: bookingUnavailable({
        phase: phaseOf,
        applicationId: (rental.application_id as string | null) ?? null,
        startDate: rentalSpan.startDate,
        endDate: presented.endDate,
        pickupMileage: pickup,
        returnMileage: ret,
        inspectionCount: inspections.length,
        agreementCount: agreements.length,
      }),
      canSeeMoney,
    };
  });
