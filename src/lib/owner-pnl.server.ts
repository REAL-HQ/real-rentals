import { TOLL_LINK_COLUMNS, tollLinkFromRow } from "@/lib/pass-through";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { tierAllows, type StaffTier } from "./roles";
import type { OwnerFeeRead } from "./owner-pnl-fees";
import {
  buildOwnerPnl,
  currentEtMonth,
  etYmd,
  fillChargeIdsFromDirectory,
  monthWindow,
  previousMonth,
  spanWindow,
  type AgreementWaiverLink,
  type OwnerCharge,
  type OwnerPnlDirectory,
  type OwnerPnlReport,
} from "./owner-pnl";
import { FIXED_COSTS_SINCE, type FixedPnlBasis } from "./owner-pnl-fixed";
import { buildOwnerPnlView, resolvePnlRange, stripeReadWindow, type OwnerPnlView, type PnlFilter, type PnlPreset } from "./owner-pnl-range";
import type { OwnerFeeTxn } from "./owner-pnl-fees";

/**
 * Owners only. The flag is checked before the role and before any table or
 * Stripe read. Charges come from the caller (readLivePartnerCharges). Fees
 * come from the caller (readLiveOwnerPnlFees) after both charge reads
 * succeed. A failed fee read stays on the report. This file does not import Stripe.
 */

/** Same bounds the accountant export uses. A full page on the last pass is a cap, not a complete read. */
export const OWNER_DIRECTORY_PAGE = 1000;
export const OWNER_DIRECTORY_MAX_PAGES = 100;
type Result<T> = { data: T[] | null; error: { message: string } | null };

export type OwnerPnlResponse =
  | { status: "disabled"; report: null }
  | { status: "unavailable"; reason: string; report: null }
  | { status: "ready"; report: OwnerPnlReport };

export type OwnerPnlViewResponse =
  | { status: "disabled"; view: null }
  | { status: "unavailable"; reason: string; view: null }
  | { status: "ready"; view: OwnerPnlView };

export async function runOwnerPnl(input: {
  enabled: boolean;
  userId: string | null;
  tier: StaffTier | null;
  month: string;
  now?: Date;
  load: () => Promise<OwnerPnlDirectory | null>;
  readCharges: (window: { gte: number; lt: number }) => Promise<{ ok: true; charges: OwnerCharge[] } | { ok: false; reason: string }>;
  readFees: (window: { gte: number; lt: number }) => Promise<OwnerFeeRead>;
}): Promise<OwnerPnlResponse> {
  if (!input.enabled) return { status: "disabled", report: null };
  if (!input.userId || !tierAllows(input.tier, "owner")) throw new Error("Forbidden");
  const now = input.now ?? new Date();
  const latest = currentEtMonth(now);
  const prior = previousMonth(input.month);
  const current = monthWindow(input.month);
  const previous = prior ? monthWindow(prior) : null;
  if (!latest || !current || !previous) return { status: "unavailable", reason: "The month could not be dated", report: null };
  if (input.month > latest) return { status: "unavailable", reason: "Choose a month through the current month", report: null };
  const directory = await input.load();
  if (!directory) return { status: "unavailable", reason: "P&L records were incomplete", report: null };
  const currentCharges = await input.readCharges({ gte: current.gte, lt: current.lt });
  if (!currentCharges.ok) return { status: "unavailable", reason: currentCharges.reason, report: null };
  const previousCharges = await input.readCharges({ gte: previous.gte, lt: previous.lt });
  if (!previousCharges.ok) return { status: "unavailable", reason: previousCharges.reason, report: null };
  const currentFees = await settleFees(input.readFees, { gte: current.gte, lt: current.lt });
  const previousFees = await settleFees(input.readFees, { gte: previous.gte, lt: previous.lt });
  const report = buildOwnerPnl({
    ...directory,
    month: input.month,
    currentCharges: fillChargeIdsFromDirectory(currentCharges.charges, directory.payments, directory.rentals),
    previousCharges: fillChargeIdsFromDirectory(previousCharges.charges, directory.payments, directory.rentals),
    currentFees,
    previousFees,
  });
  return report ? { status: "ready", report } : { status: "unavailable", reason: "The month could not be dated", report: null };
}

export async function loadOwnerPnlDirectory(
  supabase: SupabaseClient<Database>,
  signal?: AbortSignal,
): Promise<OwnerPnlDirectory | null> {
  // One ordered page walk per table, all ten at once. A second full walk
  // cannot be a snapshot: each PostgREST page is its own request, so the two
  // walks can already tear, and a mismatch only fails the whole P&L for a
  // write that a refresh reads again. The single walk still rejects a short
  // page, a page over the cap, and an id that is missing or out of order.
  const [expenses, maintenance, rentals, payments, vehicles, applications, refunds, finance, swaps, reimbursementRows, dailyPlans, tollRows] = await Promise.all([
    readPages(async (cursor) => {
      let query = supabase.from("vehicle_expenses").select("id,vehicle_id,category,amount,incurred_on,maintenance_record_id,rental_id,is_recurring").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("maintenance_records").select("id,vehicle_id,category,company_share,total_cost,performed_on,completed_at,created_at").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("rentals").select("id,vehicle_id,stripe_customer_id,stripe_subscription_id,driver_id,application_id,start_date,end_date,status,deposit_held,deposit_amount,deposit_refund_amount,deposit_status,weekly_rate,next_payment_due,autopay_active,autopay_next_charge_on,balance_due_cents").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("payments").select("id,vehicle_id,rental_id,driver_id,type,status,payment_method,amount,balance_due,late_fees,due_date,refunded_amount,refunded_at,paid_date,net_collected,stripe_payment_intent_id,stripe_invoice_id,stripe_charge_id,stripe_subscription_id,reason,notes").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("vehicles").select("id,year,make,model,license_plate,vin,status,created_at,weekly_rate").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("applications").select("id,user_id,full_name").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    readPages(async (cursor) => {
      let query = supabase.from("payment_refunds").select("id,amount,status,created_at,payment_ids").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    (() => {
      let query = supabase.from("vehicle_finance").select("vehicle_id,purchase_price").limit(OWNER_DIRECTORY_PAGE);
      if (signal) query = query.abortSignal(signal);
      return query;
    })(),
    // Completed swaps only. A missing table leaves the list empty so a payment
    // falls through to the rental's current vehicle.
    (async (): Promise<NonNullable<OwnerPnlDirectory["swaps"]>> => {
      try {
        const swapRes = await supabase.from("rental_vehicle_swaps").select("rental_id,from_vehicle_id,to_vehicle_id,completed_at,weekly_rate,status").eq("status", "completed").limit(OWNER_DIRECTORY_PAGE);
        if (swapRes.error || !swapRes.data) return [];
        return swapRes.data.map((row) => ({
          rentalId: row.rental_id,
          fromVehicleId: row.from_vehicle_id,
          toVehicleId: row.to_vehicle_id,
          completedAt: row.completed_at,
          weeklyRate: row.weekly_rate ?? null,
        }));
      } catch {
        return [];
      }
    })(),
    readPages(async (cursor) => {
      let query = supabase.from("renter_reimbursements").select("id,vehicle_id,amount,paid_on").order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
    // Daily rent plans, for the shared covered-rent rule. A read failure leaves this
    // empty, so rent standing falls back to weekly (unchanged fallback).
    import("@/lib/daily-rent-plans.server").then(({ loadDailyRentPlans }) => loadDailyRentPlans(supabase)),
    // Toll and ticket bills billed on a payments row. Revenue counts only our fee on them (lib/pass-through.ts),
    // so a failed read leaves the whole P&L unavailable rather than counting the bills as revenue.
    readPages(async (cursor) => {
      let query = supabase.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).order("id", { ascending: true }).limit(OWNER_DIRECTORY_PAGE);
      if (cursor) query = query.gt("id", cursor);
      if (signal) query = query.abortSignal(signal);
      return query;
    }, signal),
  ]);
  if (!expenses || !maintenance || !rentals || !payments || !refunds || !vehicles || !applications || !reimbursementRows || !tollRows) return null;
  const purchases = finance.error || !finance.data
    ? []
    : finance.data.map((row) => ({ vehicleId: row.vehicle_id, priceCents: purchaseCents(row.purchase_price) }));
  const people = peopleFrom(applications, rentals);
  // Deals on record (empty until migration 0033 is applied), so receivables match Payments.
  // Deals and agreement waivers are independent reads: run them together instead of one after the other.
  const [deals, waivers] = await Promise.all([
    import("@/lib/deal-records.server").then(({ loadActiveDeals }) => loadActiveDeals(supabase)).catch(() => []),
    // Damage Waiver choices on signed agreements, for Weekly Rate's "Incl. $35 Waiver" line. Display only:
    // a failed read leaves the line off and changes no figure.
    loadAgreementWaivers(supabase, signal),
  ]);
  return {
    dailyPlans,
    deals,
    waivers,
    tollLinks: tollRows.map((row) => tollLinkFromRow(row)),
    expenses: expenses.map((row) => ({
      id: row.id, vehicleId: row.vehicle_id, category: row.category, amount: row.amount,
      incurredOn: row.incurred_on, maintenanceRecordId: row.maintenance_record_id,
      rentalId: row.rental_id ?? null, isRecurring: row.is_recurring === true,
    })),
    maintenance: maintenance.map((row) => ({
      id: row.id, vehicleId: row.vehicle_id, category: row.category, companyShare: row.company_share,
      totalCost: row.total_cost, performedOn: row.performed_on, completedAt: row.completed_at, createdAt: row.created_at,
    })),
    rentals: rentals.map((row) => ({
      id: row.id, vehicleId: row.vehicle_id, customerId: row.stripe_customer_id, subscriptionId: row.stripe_subscription_id,
      driverId: row.driver_id, applicationId: row.application_id, startDate: row.start_date, endDate: row.end_date,
      status: row.status, depositHeld: row.deposit_held, depositAmount: row.deposit_amount,
      depositRefundAmount: row.deposit_refund_amount, depositStatus: row.deposit_status,
      weeklyRate: row.weekly_rate, nextPaymentDue: row.next_payment_due, autopayActive: row.autopay_active,
      autopayNextChargeOn: row.autopay_next_charge_on, balanceDueCents: row.balance_due_cents,
    })),
    payments: payments.map((row) => ({
      id: row.id, vehicleId: row.vehicle_id, rentalId: row.rental_id, driverId: row.driver_id, type: row.type, status: row.status,
      paymentMethod: row.payment_method, amount: row.amount, balanceDue: row.balance_due, lateFees: (row as { late_fees?: string | number | null }).late_fees ?? null, dueDate: row.due_date,
      refundedAmount: row.refunded_amount, refundedAt: row.refunded_at, paidDate: row.paid_date,
      paymentIntentId: row.stripe_payment_intent_id, invoiceId: row.stripe_invoice_id, chargeId: row.stripe_charge_id, subscriptionId: row.stripe_subscription_id,
      reason: row.reason, notes: row.notes, netCollected: row.net_collected,
    })),
    vehicles: vehicles.map((row) => ({
      id: row.id, year: row.year, make: row.make, model: row.model, licensePlate: row.license_plate, vin: row.vin, status: row.status ?? null, createdAt: row.created_at ?? null, weeklyRate: row.weekly_rate ?? null,
    })),
    refunds: refunds.map((row) => ({
      id: row.id, amount: row.amount, status: row.status, createdAt: row.created_at, paymentIds: row.payment_ids ?? [],
    })),
    people,
    purchases,
    swaps,
    reimbursements: reimbursementRows.map((row) => ({
      id: row.id,
      vehicleId: row.vehicle_id,
      amount: row.amount,
      paidOn: row.paid_on,
    })),
    applications: applications.map((row) => ({ id: row.id, userId: row.user_id })),
  };
}

async function loadAgreementWaivers(supabase: SupabaseClient<Database>, signal?: AbortSignal): Promise<AgreementWaiverLink[]> {
  try {
    const { waiverFromAgreement } = await import("@/lib/by-vehicle-waiver");
    let query = supabase
      .from("agreements")
      .select("rental_id,application_id,signed_at,damage_waiver:merge_data->>damage_waiver,billing:merge_data->>_billing")
      .eq("status", "signed")
      .is("voided_at", null)
      .limit(OWNER_DIRECTORY_PAGE);
    if (signal) query = query.abortSignal(signal);
    const res = await query;
    if (res.error || !res.data) return [];
    return (res.data as { rental_id: string | null; application_id: string | null; signed_at: string | null; damage_waiver: unknown; billing: unknown }[]).map((row) => waiverFromAgreement(row));
  } catch {
    return [];
  }
}

function purchaseCents(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function peopleFrom(
  applications: { id: string; user_id: string | null; full_name: string | null }[],
  rentals: { driver_id: string; application_id: string | null }[],
): { driverId: string; name: string }[] {
  const byApplication = new Map(applications.map((row) => [row.id, row.full_name?.trim() || ""]));
  const names = new Map<string, string>();
  for (const row of applications) {
    const name = row.full_name?.trim();
    if (row.user_id && name && !names.has(row.user_id)) names.set(row.user_id, name);
  }
  for (const rental of rentals) {
    const named = rental.application_id ? byApplication.get(rental.application_id) : "";
    if (rental.driver_id && named) names.set(rental.driver_id, named);
  }
  // A lead with no account yet (no user_id and no rental driver): key by the
  // application id, so payments that name only the application still show a
  // renter and can be filtered (t902u).
  const accountOf = new Set(rentals.filter((rental) => rental.application_id && rental.driver_id).map((rental) => rental.application_id as string));
  for (const row of applications) {
    const name = row.full_name?.trim();
    if (!row.user_id && name && !accountOf.has(row.id) && !names.has(row.id)) names.set(row.id, name);
  }
  return [...names.entries()].map(([driverId, name]) => ({ driverId, name }));
}

export async function runOwnerPnlView(input: {
  enabled: boolean;
  userId: string | null;
  tier: StaffTier | null;
  preset: PnlPreset;
  from?: string | null;
  through?: string | null;
  filter: PnlFilter;
  now?: Date;
  load: () => Promise<OwnerPnlDirectory | null>;
  readCharges: (window: { gte: number; lt: number }) => Promise<{ ok: true; charges: OwnerCharge[] } | { ok: false; reason: string }>;
  readFeeLines: (window: { gte: number; lt: number }) => Promise<{ ok: true; txns: OwnerFeeTxn[] } | { ok: false }>;
  /** Fixed Costs to charge in net. Omit to leave them out. */
  loadFixed?: () => Promise<FixedPnlBasis | null>;
  /** Accounting > Revenue: also return every income line the P&L decided. */
  collectLines?: boolean;
}): Promise<OwnerPnlViewResponse> {
  if (!input.enabled) return { status: "disabled", view: null };
  if (!input.userId || !tierAllows(input.tier, "owner")) throw new Error("Forbidden");
  const now = input.now ?? new Date();
  const today = etYmd(now);
  const range = resolvePnlRange({ preset: input.preset, now, from: input.from, through: input.through });
  if (!range || !today) return { status: "unavailable", reason: "The range could not be dated", view: null };
  // Selected period, plus the prior period when a comparison is shown.
  // All Time is the only preset whose window is every charge since 2019.
  const stripeWindow = stripeReadWindow(range);
  // The Reserve balance needs every charge since Fixed Costs began. The charge read is widened to
  // cover it; the P&L still treats only the selected window (chargesCover) as known, so its numbers
  // are the same as before.
  const reserveWindow = input.loadFixed ? spanWindow(FIXED_COSTS_SINCE, today) : null;
  const chargeWindow = reserveWindow
    ? { gte: Math.min(stripeWindow.gte, reserveWindow.gte), lt: Math.max(stripeWindow.lt, reserveWindow.lt) }
    : stripeWindow;
  const coversAllTime = stripeWindow.gte <= range.allTime.gte && stripeWindow.lt >= range.allTime.lt;
  const started = Date.now();
  // Car photos start the moment the directory is in, beside the Stripe and Fixed Costs reads, not after them.
  // Cosmetic: a failed read leaves the map empty and the rows keep their plate and VIN.
  const directoryRead = timed("directory", () => input.load());
  const thumbsRead = directoryRead.then((dir) => (dir ? readThumbnails((dir.vehicles ?? []).map((vehicle) => vehicle.id)) : null)).catch(() => null);
  const [directory, listed, fees, fixedResult] = await Promise.all([
    directoryRead,
    timed("charges", () => input.readCharges(chargeWindow)),
    timed("fees", () => input.readFeeLines(stripeWindow)),
    timed("fixed", async (): Promise<{ ok: true; fixed: FixedPnlBasis | null } | { ok: false }> => {
      if (!input.loadFixed) return { ok: true, fixed: null };
      try {
        return { ok: true, fixed: await input.loadFixed() };
      } catch {
        return { ok: false };
      }
    }),
  ]);
  if (!directory) return { status: "unavailable", reason: "P&L records were incomplete", view: null };
  if (!listed.ok) return { status: "unavailable", reason: listed.reason, view: null };
  if (!fixedResult.ok) return { status: "unavailable", reason: "Fixed Costs could not be read", view: null };
  const charges = fillChargeIdsFromDirectory(listed.charges, directory.payments, directory.rentals);
  const buildStarted = Date.now();
  const view = buildOwnerPnlView({
    fixed: fixedResult.fixed,
    directory,
    charges,
    feeTxns: fees.ok ? fees.txns : null,
    range: { preset: input.preset, ...range },
    filter: input.filter,
    today,
    revenueKnown: true,
    allTimeRevenueKnown: listed.ok && coversAllTime,
    reserveRevenueKnown: listed.ok && !!reserveWindow,
    chargesCover: stripeWindow,
    feesCover: fees.ok ? stripeWindow : null,
    collectLines: input.collectLines,
  });
  console.info(`[owner-pnl] build ${Date.now() - buildStarted}ms`);
  if (!view) return { status: "unavailable", reason: "The range could not be dated", view: null };
  const thumbStarted = Date.now();
  try {
    const { isVehicleUuid } = await import("@/lib/vehicle-cell");
    const ids = view.cars.map((car) => car.id).filter(isVehicleUuid);
    const preloaded = await thumbsRead;
    // A car the directory did not list (it should not happen) is read now, so no photo is ever dropped.
    const missing = ids.filter((id) => !preloaded || !preloaded.asked.has(id));
    const late = missing.length ? await readThumbnails(missing) : null;
    for (const car of view.cars) car.thumbnailPath = late?.paths.get(car.id) ?? preloaded?.paths.get(car.id) ?? null;
  } catch {
    // Plate and VIN stay on the row even if photos cannot be read.
  }
  console.info(`[owner-pnl] thumbs ${Date.now() - thumbStarted}ms`);
  console.info(`[owner-pnl] total ${Date.now() - started}ms preset=${input.preset} charges=${charges.length} fees=${fees.ok ? fees.txns.length : 0} allTime=${coversAllTime ? 1 : 0}`);
  return { status: "ready", view };
}

async function readThumbnails(vehicleIds: string[]): Promise<{ asked: Set<string>; paths: Map<string, string> } | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
    const { isVehicleUuid } = await import("@/lib/vehicle-cell");
    const ids = vehicleIds.filter(isVehicleUuid);
    if (!ids.length) return { asked: new Set(), paths: new Map() };
    return { asked: new Set(ids), paths: await loadVehicleThumbnailPaths(supabaseAdmin, ids) };
  } catch {
    return null;
  }
}

async function timed<T>(phase: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    return await run();
  } finally {
    console.info(`[owner-pnl] ${phase} ${Date.now() - started}ms`);
  }
}

async function settleFees(
  read: (window: { gte: number; lt: number }) => Promise<OwnerFeeRead>,
  window: { gte: number; lt: number },
): Promise<OwnerFeeRead> {
  try {
    const result = await read(window);
    if (result?.ok === true && Number.isSafeInteger(result.feesCents)) return { ok: true, feesCents: result.feesCents };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function readPages<T extends { id: string }>(
  load: (cursor: string | null) => PromiseLike<Result<T>>,
  signal?: AbortSignal,
): Promise<T[] | null> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < OWNER_DIRECTORY_MAX_PAGES; page++) {
    signal?.throwIfAborted();
    const response = await load(cursor);
    if (response.error || !Array.isArray(response.data) || response.data.length > OWNER_DIRECTORY_PAGE) return null;
    for (const row of response.data) {
      if (typeof row.id !== "string" || !row.id || (cursor !== null && row.id <= cursor)) return null;
      cursor = row.id;
      rows.push(row);
    }
    if (response.data.length < OWNER_DIRECTORY_PAGE) return rows;
  }
  return null;
}
