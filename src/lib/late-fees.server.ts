// Late fees on overdue rent.
//
// The policy lives in app_settings so an operator can change it without a
// deploy, and it ships disabled — charging people money is not something to
// turn on by accident.
//
// Fees are assessed per day and recorded against payments.late_fee_applied_through,
// so re-running the sweep (or running it twice in a day) never charges the
// same day twice.

import { parseDeal } from "@/lib/late-fee-deal-amount";
import { activeDailyPlan, isRentRowCovered, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";

export type LateFeePolicy = {
  enabled: boolean;
  /** Days after the due date before anything is charged. */
  grace_days: number;
  /** One-off fee the first time a payment goes late. */
  flat_fee: number;
  /** Additional fee per day late, after the grace period. */
  daily_fee: number;
  /** Ceiling on total late fees for a single payment. 0 means no cap. */
  max_fee: number;
  /** Only rent is charged late fees (not tolls, damage or other charges). */
  rent_only: boolean;
};

export const DEFAULT_LATE_FEE_POLICY: LateFeePolicy = {
  enabled: false,
  grace_days: 3,
  flat_fee: 25,
  daily_fee: 0,
  max_fee: 100,
  rent_only: false,
};

export function normalizePolicy(raw: unknown): LateFeePolicy {
  const v = (raw ?? {}) as Record<string, unknown>;
  const num = (x: unknown, fallback: number) => {
    const n = Number(x);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    enabled: v.enabled === true,
    grace_days: Math.floor(num(v.grace_days, DEFAULT_LATE_FEE_POLICY.grace_days)),
    flat_fee: num(v.flat_fee, DEFAULT_LATE_FEE_POLICY.flat_fee),
    daily_fee: num(v.daily_fee, DEFAULT_LATE_FEE_POLICY.daily_fee),
    max_fee: num(v.max_fee, DEFAULT_LATE_FEE_POLICY.max_fee),
    rent_only: v.rent_only === true,
  };
}

/** Whole days from `from` to `to`, floored at zero. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

export type FeeComputation = {
  /** Fee to add on this run. Zero means nothing to do. */
  addition: number;
  /** New value for late_fee_applied_through. */
  appliedThrough: string;
  reason: string;
};

/**
 * Work out what to add to a payment's late fees today.
 *
 * `alreadyCharged` is what the payment has accrued so far, and
 * `appliedThrough` is the last date assessed — both are what make this
 * idempotent across repeated runs.
 */
export function computeLateFee(args: {
  policy: LateFeePolicy;
  dueDate: string;
  today: string;
  alreadyCharged: number;
  appliedThrough: string | null;
  /** Late days that carry no fee (staff waivers, approved payment deals). */
  excludedDays?: number;
  /** Dollars staff forgave on this payment's week (late_fee_forgiveness), taken off after the cap. */
  forgivenAmount?: number;
  /** A deal that limits this week to N chargeable days (rent_late_fee_caps). Null or absent = no deal cap. */
  capDays?: number | null;
}): FeeComputation {
  const { policy, dueDate, today, alreadyCharged, appliedThrough } = args;
  const none = { addition: 0, appliedThrough: appliedThrough ?? dueDate, reason: "" };

  if (!policy.enabled) return { ...none, reason: "policy disabled" };

  const daysLate = daysBetween(dueDate, today);
  if (daysLate <= policy.grace_days) return { ...none, reason: "within grace period" };

  // Already assessed through today (or later) — nothing to add.
  if (appliedThrough && daysBetween(appliedThrough, today) <= 0) {
    return { ...none, reason: "already assessed today" };
  }

  let chargeableDays = Math.max(0, daysLate - policy.grace_days - Math.max(0, Math.floor(args.excludedDays ?? 0)));
  // A deal cap ("fees stop after N days") limits the chargeable days; the policy ceiling below still applies.
  if (args.capDays != null && Number.isFinite(args.capDays)) chargeableDays = Math.min(chargeableDays, Math.max(0, Math.floor(args.capDays)));

  // Compute what the total *should* be today and charge the difference,
  // rather than incrementing. Two things fall out of that: a missed run
  // catches up instead of silently losing a day, and a repeat run in the
  // same day adds nothing because the target has not moved.
  //
  // The base must be the policy, never the amount already charged — that
  // amount already contains the daily component, so using it as the base
  // would compound the daily fee every run.
  let target = chargeableDays > 0 ? policy.flat_fee + policy.daily_fee * chargeableDays : 0;

  if (policy.max_fee > 0) target = Math.min(target, policy.max_fee);
  // Forgiven fees stay forgiven: the target drops by what staff forgave, so
  // the next run never adds a forgiven fee back.
  target = Math.max(0, round2(target - Math.max(0, Number(args.forgivenAmount ?? 0) || 0)));

  const addition = Math.max(0, round2(target - alreadyCharged));
  if (addition === 0) {
    return { ...none, appliedThrough: today, reason: "at cap or nothing further due" };
  }

  return {
    addition,
    appliedThrough: today,
    reason: `${daysLate} days late (${chargeableDays} chargeable)`,
  };
}

/**
 * Late fees a renter already paid on their own (a paid late-fee add-on invoice row, marker
 * late_fee_addon:<invoice>), per "rental_id|due_date". The webhook takes a paid add-on off the
 * rent row's late_fees (#917), so the sweep must count it as already charged: otherwise the
 * next run sees fewer fees than the policy target and bills the paid days again
 * (Arielle Thomas C6WCE3BE-0007, Jan 2 2027).
 */
export function settledAddonLateFees(rows: readonly any[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows ?? []) {
    if (!r || String(r.type ?? "") !== "late_fee" || String(r.status ?? "") !== "paid") continue;
    if (!String(r.notes ?? "").includes("late_fee_addon:")) continue;
    const amt = Number(r.amount ?? 0);
    if (!r.rental_id || !r.due_date || !(amt > 0)) continue;
    const k = `${r.rental_id}|${String(r.due_date).slice(0, 10)}`;
    out.set(k, round2((out.get(k) ?? 0) + amt));
  }
  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type LateFeeRun = {
  examined: number;
  charged: number;
  totalAdded: number;
  skipped: number;
  errors: number;
  policyEnabled: boolean;
  /** Payments skipped because the renter is in an approved payment deal. */
  pausedDeal?: number;
  /** Per payment, what was (or with dryRun would be) added. */
  details?: { payment_id: string; rental_id: string | null; due_date: string; addition: number; reason: string }[];
  /** Stripe invoices brought in step with the ledger (late fees on, credits off). */
  stripeSynced?: number;
  stripeErrors?: number;
};

const ET = "America/New_York";
/** Today's date in Eastern time (fees are by the Eastern calendar day). */
export function easternToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ET }).format(now);
}
const etDay = (iso: unknown): string | null => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? easternToday(new Date(t)) : null;
};
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Deal caps by rental and due date (rent_late_fee_caps: "fees stop after N days").
 * Absent until its migration is applied (drizzle/migrations/0032_late_fee_caps.sql): then no week has a cap.
 */
export async function loadFeeCaps(admin: any, rentalIds: string[]): Promise<Map<string, { dueDate: string; maxDays: number }[]>> {
  const out = new Map<string, { dueDate: string; maxDays: number }[]>();
  if (!rentalIds.length) return out;
  const res = await admin.from("rent_late_fee_caps").select("rental_id,due_date,max_days").in("rental_id", rentalIds);
  if (res?.error) return out;
  for (const c of (res?.data ?? []) as any[]) {
    const max = Number(c.max_days);
    if (!Number.isFinite(max) || max < 0) continue;
    (out.get(c.rental_id) ?? out.set(c.rental_id, []).get(c.rental_id)!).push({ dueDate: String(c.due_date).slice(0, 10), maxDays: Math.floor(max) });
  }
  return out;
}

export type DealWindow = { from: string; through: string };
/**
 * Approved payment deals (D33-D36): while a deal is open no new late fees
 * accrue. Two sources: payment_text_pauses (FLEET's pause endpoint) and the
 * deal pauses recorded before that existed, as rent_reminder_log rows with
 * outcome "skipped:paused_deal" whose detail reads "Paused through YYYY-MM-DD".
 */
export async function dealWindows(admin: any, rentalIds: string[]): Promise<Map<string, DealWindow[]>> {
  const out = new Map<string, DealWindow[]>();
  if (!rentalIds.length) return out;
  const push = (id: string, w: DealWindow) => { if (w.from && w.through && w.from <= w.through) (out.get(id) ?? out.set(id, []).get(id)!).push(w); };
  const pauses = await admin.from("payment_text_pauses").select("rental_id,starts_at,created_at,pause_until,cancelled_at").in("rental_id", rentalIds);
  if (!pauses.error) for (const p of (pauses.data ?? []) as any[]) {
    if (p.cancelled_at) continue;
    push(p.rental_id, { from: etDay(p.starts_at ?? p.created_at)!, through: etDay(p.pause_until)! });
  }
  const logs = await admin.from("rent_reminder_log").select("rental_id,outcome,detail,created_at").in("rental_id", rentalIds).eq("outcome", "skipped:paused_deal");
  if (!logs.error) for (const l of (logs.data ?? []) as any[]) {
    const m = /Paused through (\d{4}-\d{2}-\d{2})/i.exec(String(l.detail ?? ""));
    if (m) push(l.rental_id, { from: etDay(l.created_at)!, through: m[1] });
  }
  return out;
}

/** Late days (due+1 .. today) inside a waiver or a deal window. */
export function excludedLateDays(args: { dueDate: string; today: string; waivers: { due_date: string; waived_through: string | null }[]; deals: DealWindow[] }): { days: number; wholeWeekWaived: boolean } {
  const { dueDate, today } = args;
  const mine = args.waivers.filter((w) => String(w.due_date).slice(0, 10) === dueDate);
  if (mine.some((w) => w.waived_through == null)) return { days: daysBetween(dueDate, today), wholeWeekWaived: true };
  let days = 0;
  for (let d = addDays(dueDate, 1); d <= today; d = addDays(d, 1)) {
    const waived = mine.some((w) => w.waived_through && d <= String(w.waived_through).slice(0, 10));
    const deal = args.deals.some((w) => d >= w.from && d <= w.through);
    if (waived || deal) days++;
  }
  return { days, wholeWeekWaived: false };
}

export async function applyLateFees(today?: string, opts: { admin?: any; now?: Date; dryRun?: boolean; policy?: LateFeePolicy; stripe?: any } = {}): Promise<LateFeeRun> {
  const supabaseAdmin = opts.admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const todayStr = today ?? easternToday(opts.now ?? new Date());

  let policy = opts.policy;
  if (!policy) {
    const { data: setting } = await supabaseAdmin
      .from("app_settings")
      .select("value")
      .eq("key", "late_fee_policy")
      .maybeSingle();
    policy = normalizePolicy(setting?.value);
  }

  const run: LateFeeRun = {
    examined: 0,
    charged: 0,
    totalAdded: 0,
    skipped: 0,
    errors: 0,
    policyEnabled: policy.enabled,
    pausedDeal: 0,
    details: [],
  };
  try {
    const { resumeDueArrangements } = await import("@/lib/rental-pause.server");
    await resumeDueArrangements(supabaseAdmin, opts.stripe ?? null, todayStr);
  } catch { /* pause columns absent until the Phase 2 migration */ }

  if (!policy.enabled) return run;

  const { data: overdue } = await supabaseAdmin
    .from("payments")
    .select("id,driver_id,rental_id,type,amount,balance_due,late_fees,due_date,status,late_fee_applied_through,notes")
    .lt("due_date", todayStr)
    // Not "pending": a charge Stripe is still processing (or has not confirmed) must not be
    // reopened as owed, or a second attempt could start while the first may have collected.
    .in("status", ["failed", "overdue", "past_due", "unpaid", "late", "current"])
    .limit(500);

  const rows = ((overdue ?? []) as any[]).filter((p) => !policy!.rent_only || String(p.type ?? "rent").toLowerCase() === "rent");
  const rentalIds = [...new Set(rows.map((p) => p.rental_id).filter(Boolean))] as string[];
  // Context per rental: waivers, approved deals, and when the car came back.
  const [waiverRes, deals, returnsRes, rentalsRes] = rentalIds.length
    ? await Promise.all([
        supabaseAdmin.from("rent_late_fee_waivers").select("rental_id,due_date,waived_through").in("rental_id", rentalIds),
        dealWindows(supabaseAdmin, rentalIds),
        supabaseAdmin.from("return_checklists").select("rental_id,returned_at").in("rental_id", rentalIds),
        supabaseAdmin.from("rentals").select("id,status,end_date").in("id", rentalIds),
      ])
    : [{ data: [] }, new Map<string, DealWindow[]>(), { data: [] }, { data: [] }];
  // Staff forgiveness (Manage Late Fees). Absent until its migration is applied: then nothing is subtracted.
  const forgivenBy = new Map<string, number>();
  if (rentalIds.length) {
    const fr = await supabaseAdmin.from("late_fee_forgiveness").select("rental_id,due_date,amount,undone_at").in("rental_id", rentalIds);
    for (const f of (fr?.error ? [] : fr?.data ?? []) as any[]) {
      if (f.undone_at || !(Number(f.amount) > 0)) continue;
      const k = `${f.rental_id}|${String(f.due_date).slice(0, 10)}`;
      forgivenBy.set(k, round2((forgivenBy.get(k) ?? 0) + Number(f.amount)));
    }
  }
  // Late fees already paid on their own (add-on invoice) count as charged for their week.
  let addonPaidBy = new Map<string, number>();
  if (rentalIds.length) {
    const ap = await supabaseAdmin.from("payments").select("rental_id,due_date,amount,status,type,notes").in("rental_id", rentalIds).eq("type", "late_fee").eq("status", "paid");
    addonPaidBy = settledAddonLateFees((ap?.error ? [] : ap?.data ?? []) as any[]);
  }
  // Rent already paid toward a week on another row (a Payment Link, a cash payment) settles it,
  // and a daily rent plan replaces the weekly rows due on or after its start: no fee on either.
  let paidRentBy = new Map<string, StandingPayment[]>();
  let dailyPlans = new Map<string, DailyRentPlan>();
  if (rentalIds.length) {
    const { loadDailyRentPlans, loadPaidRentByRental } = await import("@/lib/daily-rent-plans.server");
    paidRentBy = await loadPaidRentByRental(supabaseAdmin, rentalIds);
    dailyPlans = await loadDailyRentPlans(supabaseAdmin);
  }
  const capsBy = rentalIds.length ? await loadFeeCaps(supabaseAdmin, rentalIds) : new Map<string, { dueDate: string; maxDays: number }[]>();
  let pausedRentals = new Set<string>();
  if (rentalIds.length) {
    try {
      const { loadPausedRentalIds } = await import("@/lib/rental-pause.server");
      pausedRentals = await loadPausedRentalIds(supabaseAdmin, rentalIds, todayStr);
    } catch { pausedRentals = new Set(); }
  }
  const waiversBy = new Map<string, any[]>();
  for (const w of (waiverRes.error ? [] : waiverRes.data ?? []) as any[]) (waiversBy.get(w.rental_id) ?? waiversBy.set(w.rental_id, []).get(w.rental_id)!).push(w);
  // Late fees stop once the car is back at the shop (D33).
  const stopBy = new Map<string, string>();
  for (const r of (returnsRes.error ? [] : returnsRes.data ?? []) as any[]) {
    const d = etDay(r.returned_at);
    if (d && (!stopBy.has(r.rental_id) || d < stopBy.get(r.rental_id)!)) stopBy.set(r.rental_id, d);
  }
  for (const r of (rentalsRes.error ? [] : rentalsRes.data ?? []) as any[]) {
    if (String(r.status) !== "active" && !stopBy.has(r.id)) stopBy.set(r.id, String(r.end_date ?? todayStr).slice(0, 10));
  }

  for (const p of rows) {
    run.examined++;
    try {
      const owed = Number(p.balance_due ?? 0) || Number(p.amount ?? 0);
      if (owed <= 0) {
        run.skipped++;
        continue;
      }
      if (p.rental_id) {
        const asRow: StandingPayment = { type: p.type, status: p.status, amount: p.amount, dueDate: p.due_date, balanceDue: p.balance_due, lateFees: p.late_fees };
        if (isRentRowCovered(asRow, paidRentBy.get(p.rental_id) ?? [])) {
          run.skipped++;
          run.details!.push({ payment_id: p.id, rental_id: p.rental_id, due_date: p.due_date, addition: 0, reason: "rent paid on another row" });
          continue;
        }
        const plan = activeDailyPlan(dailyPlans.get(p.rental_id) ?? null, todayStr);
        if (plan && String(p.due_date).slice(0, 10) >= plan.startsOn) {
          run.skipped++;
          run.details!.push({ payment_id: p.id, rental_id: p.rental_id, due_date: p.due_date, addition: 0, reason: "daily rent plan" });
          continue;
        }
      }
      if (parseDeal(p.notes)) {
        // Staff agreed an amount for this week (Manage Late Fees > Deal): the sweep leaves the row alone.
        run.skipped++;
        run.details!.push({ payment_id: p.id, rental_id: p.rental_id ?? null, due_date: p.due_date, addition: 0, reason: "deal amount set" });
        continue;
      }
      const rentalDeals = p.rental_id ? deals.get(p.rental_id) ?? [] : [];
      if (rentalDeals.some((w) => todayStr >= w.from && todayStr <= w.through)) {
        // In an approved deal right now: nothing accrues, nothing is written.
        run.skipped++;
        run.pausedDeal = (run.pausedDeal ?? 0) + 1;
        run.details!.push({ payment_id: p.id, rental_id: p.rental_id ?? null, due_date: p.due_date, addition: 0, reason: "approved payment deal open" });
        continue;
      }
      if (p.rental_id && pausedRentals.has(p.rental_id)) {
        run.skipped++;
        run.details!.push({ payment_id: p.id, rental_id: p.rental_id ?? null, due_date: p.due_date, addition: 0, reason: "arrangement pause" });
        continue;
      }
      const stop = p.rental_id ? stopBy.get(p.rental_id) : undefined;
      const asOf = stop && stop < todayStr ? stop : todayStr;
      const excluded = excludedLateDays({ dueDate: p.due_date, today: asOf, waivers: p.rental_id ? waiversBy.get(p.rental_id) ?? [] : [], deals: rentalDeals });
      if (p.rental_id) {
        const { loadWaiverLines, lateFeeWaiverOn } = await import("@/lib/fee-waiver.server");
        const waiverLines = await loadWaiverLines(supabaseAdmin, p.rental_id);
        const feeWaiver = lateFeeWaiverOn(waiverLines, asOf, String(p.due_date).slice(0, 10), p.id);
        if (feeWaiver && (feeWaiver.waiverMode ?? "full") === "full") {
          run.skipped++;
          run.details!.push({ payment_id: p.id, rental_id: p.rental_id ?? null, due_date: p.due_date, addition: 0, reason: "fee waiver" });
          continue;
        }
      }

      const result = computeLateFee({
        policy,
        dueDate: p.due_date as string,
        today: asOf,
        alreadyCharged: round2(Number(p.late_fees ?? 0) + (p.rental_id ? addonPaidBy.get(`${p.rental_id}|${String(p.due_date).slice(0, 10)}`) ?? 0 : 0)),
        appliedThrough: (p.late_fee_applied_through as string | null) ?? null,
        excludedDays: excluded.days,
        forgivenAmount: p.rental_id ? forgivenBy.get(`${p.rental_id}|${String(p.due_date).slice(0, 10)}`) ?? 0 : 0,
        capDays: p.rental_id ? (capsBy.get(p.rental_id) ?? []).find((c) => c.dueDate === String(p.due_date).slice(0, 10))?.maxDays ?? null : null,
      });
      let addition = result.addition;
      if (p.rental_id && addition > 0) {
        const { loadWaiverLines, lateFeeWaiverOn } = await import("@/lib/fee-waiver.server");
        const { waivedDollars } = await import("@/lib/fee-waiver");
        const partial = lateFeeWaiverOn(await loadWaiverLines(supabaseAdmin, p.rental_id), asOf, String(p.due_date).slice(0, 10), p.id);
        if (partial && (partial.waiverMode ?? "full") !== "full") addition = round2(Math.max(0, addition - waivedDollars(addition, partial)));
      }
      run.details!.push({ payment_id: p.id, rental_id: p.rental_id ?? null, due_date: p.due_date, addition, reason: excluded.wholeWeekWaived ? "week waived" : asOf !== todayStr ? `${result.reason || "nothing due"} (car returned ${asOf})` : result.reason });
      if (opts.dryRun) {
        if (addition > 0) { run.charged++; run.totalAdded = round2(run.totalAdded + addition); } else run.skipped++;
        continue;
      }

      if (addition <= 0) {
        run.skipped++;
        // Still move the marker forward so a capped payment is not re-examined
        // in full every single day.
        if (result.appliedThrough !== p.late_fee_applied_through) {
          await supabaseAdmin
            .from("payments")
            .update({ late_fee_applied_through: result.appliedThrough })
            .eq("id", p.id);
        }
        continue;
      }

      const newFees = round2(Number(p.late_fees ?? 0) + addition);
      const newBalance = round2(Number(p.balance_due ?? p.amount ?? 0) + addition);

      const { data: updated, error } = await supabaseAdmin
        .from("payments")
        .update({
          late_fees: newFees,
          balance_due: newBalance,
          status: "overdue",
          late_fee_applied_through: result.appliedThrough,
        })
        .eq("id", p.id)
        .eq("status", p.status)
        .select("id");
      if (error) throw new Error(error.message);
      if (!updated?.length) {
        run.skipped++;
        continue;
      }

      run.charged++;
      run.totalAdded = round2(run.totalAdded + addition);
    } catch (e) {
      run.errors++;
      console.error("[late-fees] failed for payment", p.id, e);
    }
  }

  // Same sweep, same Eastern day: put the ledger's late fees (and any credits)
  // onto the renter's Stripe invoice so a retry cannot collect rent only.
  // Tests pass a fake client. The cron route passes the live client. A call
  // with no client writes the ledger only and never opens Stripe.
  if (!opts.dryRun && opts.stripe) {
    const synced = await syncLateFeesToStripe(supabaseAdmin, todayStr, opts.stripe);
    run.stripeSynced = synced.synced;
    run.stripeErrors = synced.errors;
  }

  return run;
}

async function syncLateFeesToStripe(admin: any, today: string, stripe: any): Promise<{ synced: number; errors: number }> {
  if (!stripe) return { synced: 0, errors: 0 };
  const { syncRentalInvoice } = await import("@/lib/invoice-sync.server");
  const { data: rentals } = await admin
    .from("rentals")
    .select("id, application_id, stripe_customer_id, stripe_subscription_id, status")
    .eq("status", "active")
    .limit(500);
  let synced = 0;
  let errors = 0;
  for (const r of (rentals ?? []) as any[]) {
    if (!r.stripe_customer_id) continue;
    try {
      const pays = await admin.from("payments").select("id, type, status, amount, balance_due, late_fees, due_date").eq("rental_id", r.id);
      const rows = (pays?.data ?? []) as any[];
      let lateFeesOwed = 0;
      let dueDate = today;
      for (const p of rows) {
        const st = String(p.status ?? "").toLowerCase();
        if (["paid", "void", "voided", "waived", "refunded", "cancelled", "canceled"].includes(st)) continue;
        const due = String(p.due_date ?? "").slice(0, 10);
        // Due today is never overdue: no late fee on the invoice until the ET day ends.
        if (due && due >= today) continue;
        if (String(p.type ?? "rent") === "rent") {
          lateFeesOwed = round2(lateFeesOwed + Math.max(0, Number(p.late_fees ?? 0)));
          if (due && due < dueDate) dueDate = due;
        } else if (String(p.type ?? "") === "late_fee") {
          const bal = p.balance_due == null || p.balance_due === "" ? Number(p.amount ?? 0) : Number(p.balance_due);
          lateFeesOwed = round2(lateFeesOwed + Math.max(0, bal));
          if (due && due < dueDate) dueDate = due;
        }
      }
      const { lateFeesWaivedForRental } = await import("@/lib/fee-waiver.server");
      if (await lateFeesWaivedForRental(admin, r.id, today)) lateFeesOwed = 0;
      const result = await syncRentalInvoice(admin, stripe, r, { today, dueDate, lateFeesOwed });
      if (!result.skipped) synced++;
    } catch (e) {
      errors++;
      console.error("[late-fees] stripe sync failed", r.id, e);
    }
  }
  return { synced, errors };
}
