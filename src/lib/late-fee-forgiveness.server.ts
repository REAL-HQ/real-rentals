// Manage Late Fees: read a rental's late fee ledger, forgive fees, undo.
//
// Nothing here sends a message, calls Stripe or touches a collected charge.
// Forgiving lowers what is owed: it records a credit per late day
// (late_fee_forgiveness) and lowers the open rent row's late_fees and
// balance_due by what had been recorded there, so "Late $X", the balance, FLEET's
// balance read and the reminder texts all drop at once. The daily sweep reads
// the same credits, so a forgiven fee is never added back.
//
// Until the late_fee_forgiveness migration is applied (needs Dolmar's
// approval), forgiveness that is whole days from the oldest open day of a week
// is saved as a staff waiver (rent_late_fee_waivers, "waived through"), the
// mechanism the sweep and texts already honor. Anything finer (a part of a
// day's fee, a later day while an earlier one stays) says it needs the update
// and changes nothing.
import { dealWindows, loadFeeCaps } from "@/lib/late-fees.server";
import { recordedLateFeesByWeek } from "@/lib/late-fee-ledger";
import { formatDealTag, parseDeal, planDealAmount, rowParts, withDealTag, type DealMode, type DealRow } from "@/lib/late-fee-deal-amount";
import {
  buildLedger,
  forgiveReasonLabel,
  ledgerPolicyFrom,
  planAsWaivers,
  planForgiveness,
  r2,
  type ForgiveMode,
  type Ledger,
  type LedgerCap,
  type LedgerDeal,
  type LedgerForgiveness,
  type LedgerPolicy,
  type LedgerWaiver,
  type LedgerWeekInput,
} from "@/lib/late-fee-ledger";

export const FORGIVENESS_TABLE = "late_fee_forgiveness";
/** Rent rows whose late fees can still be lowered. Never paid, processing (pending) or closed rows. */
export const ADJUSTABLE_STATUSES = ["failed", "overdue", "past_due", "unpaid", "late", "current", "collections"];
const SETTLED = ["paid", "succeeded"];

type Admin = any;

export function isMissingTable(err: any, table: string): boolean {
  const code = String(err?.code ?? "");
  const msg = String(err?.message ?? "");
  return code === "42P01" || code === "PGRST205" || (msg.includes(table) && /does not exist|not find|schema cache/i.test(msg));
}

export type LateFeeContext = {
  policy: LedgerPolicy;
  waiversBy: Map<string, LedgerWaiver[]>;
  forgivenessBy: Map<string, LedgerForgiveness[]>;
  dealsBy: Map<string, LedgerDeal[]>;
  /** Deal caps on chargeable days per week (rent_late_fee_caps). Empty until drizzle/migrations/0032_late_fee_caps.sql has run. */
  capsBy: Map<string, LedgerCap[]>;
  /** False until the late_fee_forgiveness migration is applied. */
  forgivenessTable: boolean;
};

const push = <T,>(m: Map<string, T[]>, k: string, v: T) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);

/** Everything the ledger needs besides the weeks, for a set of rentals. Missing tables read as empty. */
export async function loadLateFeeContext(admin: Admin, rentalIds: string[]): Promise<LateFeeContext> {
  const ctx: LateFeeContext = { policy: ledgerPolicyFrom(null), waiversBy: new Map(), forgivenessBy: new Map(), dealsBy: new Map(), capsBy: new Map(), forgivenessTable: true };
  const policyRes = await admin.from("app_settings").select("value").eq("key", "late_fee_policy").maybeSingle();
  if (!policyRes?.error) ctx.policy = ledgerPolicyFrom(policyRes?.data?.value);
  if (!rentalIds.length) {
    const probe = await admin.from(FORGIVENESS_TABLE).select("id").limit(1);
    ctx.forgivenessTable = !(probe?.error && isMissingTable(probe.error, FORGIVENESS_TABLE));
    return ctx;
  }
  const [w, f, deals, caps] = await Promise.all([
    admin.from("rent_late_fee_waivers").select("rental_id,due_date,waived_through,waived_by_email,created_at,reason").in("rental_id", rentalIds),
    admin.from(FORGIVENESS_TABLE).select("id,rental_id,due_date,fee_date,amount,reason,note,forgiven_by_email,created_at,undone_at").in("rental_id", rentalIds),
    dealWindows(admin, rentalIds).catch(() => new Map()),
    loadFeeCaps(admin, rentalIds).catch(() => new Map<string, LedgerCap[]>()),
  ]);
  for (const x of (w?.error ? [] : w?.data ?? []) as any[]) {
    push(ctx.waiversBy, x.rental_id, { dueDate: String(x.due_date).slice(0, 10), waivedThrough: x.waived_through ? String(x.waived_through).slice(0, 10) : null, byEmail: x.waived_by_email ?? null, at: x.created_at ?? null, reason: x.reason ?? null });
  }
  if (f?.error) {
    if (isMissingTable(f.error, FORGIVENESS_TABLE)) ctx.forgivenessTable = false;
  } else {
    for (const x of (f?.data ?? []) as any[]) {
      push(ctx.forgivenessBy, x.rental_id, {
        id: x.id, dueDate: String(x.due_date).slice(0, 10), feeDate: x.fee_date ? String(x.fee_date).slice(0, 10) : null,
        amount: Number(x.amount ?? 0), reason: x.reason ?? null, note: x.note ?? null, byEmail: x.forgiven_by_email ?? null,
        at: x.created_at ?? null, undoneAt: x.undone_at ?? null,
      });
    }
  }
  for (const [id, list] of deals as Map<string, LedgerDeal[]>) ctx.dealsBy.set(id, list);
  for (const [id, list] of caps as Map<string, LedgerCap[]>) ctx.capsBy.set(id, list);
  // Deals on record (deal-late-fees.ts): waived and moved days accrue no fee, caps and forgiveness hold.
  // Empty until migration 0033 is applied.
  try {
    const { loadActiveDeals } = await import("@/lib/deal-records.server");
    const { lateFeeRulesFromDeals, mergeLateFeeRules } = await import("@/lib/deal-late-fees");
    const rules = lateFeeRulesFromDeals(await loadActiveDeals(admin, { rentalIds }));
    for (const [id, extra] of rules) {
      const merged = mergeLateFeeRules(ctx.dealsBy.get(id), ctx.capsBy.get(id), extra);
      ctx.dealsBy.set(id, merged.windows);
      ctx.capsBy.set(id, merged.caps);
    }
  } catch {
    // No deal record readable: the rules above stand.
  }
  return ctx;
}

/** Totals of late fees still owed per (rental, due date) after forgiveness: what the sweep subtracts from its target. */
export function forgivenByWeek(ctx: LateFeeContext, rentalId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of ctx.forgivenessBy.get(rentalId) ?? []) {
    if (f.undoneAt || !(f.amount > 0)) continue;
    out.set(f.dueDate, r2((out.get(f.dueDate) ?? 0) + f.amount));
  }
  return out;
}

export type RentalLedgerRead = {
  rentalId: string;
  driverName: string | null;
  mode: "stripe" | "manual";
  rentOwed: number;
  ledger: Ledger;
  policy: LedgerPolicy;
  storage: "table" | "waivers";
  today: string;
  /** Rent rows by due date, for lowering late_fees / balance_due. */
  rows: { id: string; due_date: string; status: string; late_fees: number; balance_due: number | null; amount: number; notes?: string | null }[];
};

/** One rental's ledger: weeks still owed (as the Active tab works them out) plus recently paid weeks that carried fees. */
export async function readRentalLedger(admin: Admin, rentalId: string, today: string, deps: Record<string, unknown> = {}): Promise<RentalLedgerRead> {
  const { loadBillingStates } = await import("@/lib/rent-reminders.server");
  const { states } = await loadBillingStates(admin, deps as any, today, { rentalIds: [rentalId] });
  const s = states.find((x) => x.rentalId === rentalId) ?? null;
  const ctx = await loadLateFeeContext(admin, [rentalId]);
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 60 * 86400000).toISOString().slice(0, 10);
  const pays = await admin.from("payments").select("id,type,status,amount,late_fees,balance_due,due_date,paid_date,created_at,notes").eq("rental_id", rentalId).gte("due_date", since);
  const rentalRow = await admin.from("rentals").select("weekly_rate").eq("id", rentalId).maybeSingle();
  const weeklyRate = Number(rentalRow?.data?.weekly_rate ?? 0) || 0;
  const payRows: any[] = pays?.error ? [] : pays?.data ?? [];
  const rentRows = payRows.filter((p) => String(p.type ?? "rent") === "rent" && p.due_date);

  const weeks: LedgerWeekInput[] = [];
  const owingDues = new Set<string>();
  if (s?.owing && s.dueDate) owingDues.add(s.dueDate.slice(0, 10));
  for (const o of s?.otherInvoices ?? []) if (o.createdOn) owingDues.add(o.createdOn.slice(0, 10));
  // A rent row still open past its date is owed too, even when Stripe has no failed invoice for it (a renter whose
  // subscription invoice was voided and replaced by a one-off one): the Due cell adds up these same rows.
  for (const p of rentRows) {
    const due = String(p.due_date).slice(0, 10);
    if (due >= today || String(p.status) === "collections" || !ADJUSTABLE_STATUSES.includes(String(p.status))) continue;
    if (Number(p.balance_due ?? p.amount ?? 0) > 0) owingDues.add(due);
  }
  const rowFor = (due: string) => rentRows.find((p) => String(p.due_date).slice(0, 10) === due && ADJUSTABLE_STATUSES.includes(String(p.status)))
    ?? rentRows.find((p) => String(p.due_date).slice(0, 10) === due && !SETTLED.includes(String(p.status)));
  for (const due of owingDues) weeks.push({ dueDate: due, asOf: today, owing: true, paymentId: rowFor(due)?.id ?? null });
  // Recently paid weeks with fees, a waiver or forgiveness on them: shown as history (Paid / Forgiven), never forgivable.
  const credited = new Set<string>([...(ctx.waiversBy.get(rentalId) ?? []).map((w) => w.dueDate), ...(ctx.forgivenessBy.get(rentalId) ?? []).map((f) => f.dueDate)]);
  // A week paid late inside a Waiver deal (deal-late-fees.ts) is history too, the same as one with a staff waiver row,
  // so the card reads the same with or without per-day rent_late_fee_waivers rows for those days.
  const waiverWindows = (ctx.dealsBy.get(rentalId) ?? []).filter((d) => d.waiver);
  for (const p of rentRows) {
    if (!SETTLED.includes(String(p.status))) continue;
    const due = String(p.due_date).slice(0, 10);
    const paidOn = String(p.paid_date ?? "").slice(0, 10);
    if (paidOn > due && waiverWindows.some((w) => w.from <= paidOn && w.through > due)) credited.add(due);
  }
  const recorded = recordedLateFeesByWeek(payRows, weeklyRate);
  for (const [due, amount] of recorded) {
    if (owingDues.has(due) || !(amount > 0)) continue;
    const paid = rentRows.find((p) => String(p.due_date).slice(0, 10) === due && SETTLED.includes(String(p.status)));
    const paidOn = String(paid?.paid_date ?? "").slice(0, 10) || today;
    weeks.push({ dueDate: due, asOf: paidOn < today ? paidOn : today, owing: false, settled: true, paymentId: paid?.id ?? null, recordedPaid: amount });
  }
  for (const p of rentRows) {
    const due = String(p.due_date).slice(0, 10);
    if (owingDues.has(due) || recorded.has(due) || !SETTLED.includes(String(p.status))) continue;
    if (!credited.has(due)) continue;
    const paidOn = String(p.paid_date ?? "").slice(0, 10) || today;
    weeks.push({ dueDate: due, asOf: paidOn < today ? paidOn : today, owing: false, settled: true, paymentId: p.id });
  }
  // Late fees collected on their own (a one-off late_fee payment) since the oldest week still owed.
  const oldest = [...owingDues].sort()[0] ?? null;
  const paidLateFees = oldest
    ? payRows.filter((p) => String(p.type) === "late_fee" && SETTLED.includes(String(p.status)) && String(p.paid_date ?? p.created_at ?? "").slice(0, 10) >= oldest).reduce((t, p) => t + Number(p.amount ?? 0), 0)
    : 0;

  const ledger = buildLedger({
    policy: ctx.policy, weeks, waivers: ctx.waiversBy.get(rentalId) ?? [], deals: ctx.dealsBy.get(rentalId) ?? [], caps: ctx.capsBy.get(rentalId) ?? [],
    forgiveness: ctx.forgivenessBy.get(rentalId) ?? [], paidLateFees,
  });
  return {
    rentalId, driverName: s?.firstName ?? null, mode: s?.mode ?? "manual", rentOwed: s?.rentOwed ?? 0, ledger, policy: ctx.policy,
    storage: ctx.forgivenessTable ? "table" : "waivers", today,
    rows: rentRows.map((p) => ({ id: p.id, due_date: String(p.due_date).slice(0, 10), status: String(p.status), late_fees: Number(p.late_fees ?? 0), balance_due: p.balance_due == null ? null : Number(p.balance_due), amount: Number(p.amount ?? 0), notes: (p.notes as string | null) ?? null })),
  };
}

export type ForgiveInput = { rentalId: string; mode: ForgiveMode; reason: string; note: string | null; expectedOpen?: number | null };
export type ForgiveResult = {
  total: number;
  storage: "table" | "waivers";
  allocations: { dueDate: string; feeDate: string; amount: number }[];
  forgivenessIds: string[];
  waiverIds: string[];
  paymentUpdates: { paymentId: string; lateFeesBefore: number; lateFeesAfter: number; balanceBefore: number | null; balanceAfter: number | null }[];
  warnings: string[];
  openBefore: number;
  openAfter: number;
};

/** Lower an open rent row's recorded late fees (never below 0) and its balance by the same amount. */
function paymentReduction(row: RentalLedgerRead["rows"][number] | undefined, amount: number) {
  if (!row || !ADJUSTABLE_STATUSES.includes(row.status)) return null;
  const take = r2(Math.min(Math.max(0, row.late_fees), Math.max(0, amount)));
  if (take <= 0) return null;
  return {
    row, take,
    lateFeesAfter: r2(row.late_fees - take),
    balanceAfter: row.balance_due == null ? null : r2(Math.max(0, row.balance_due - take)),
  };
}

export async function forgiveLateFees(admin: Admin, input: ForgiveInput, actor: { userId: string; email: string | null }, opts: { now?: Date; deps?: Record<string, unknown> } = {}): Promise<ForgiveResult> {
  const reason = input.reason.trim();
  if (!reason) throw new Error("Choose A Reason.");
  const { easternParts } = await import("@/lib/rent-reminders");
  const now = opts.now ?? new Date();
  const today = easternParts(now).date;
  const read = await readRentalLedger(admin, input.rentalId, today, opts.deps);
  const before = read.ledger;
  const openBefore = r2(before.weeks.filter((w) => w.owing).reduce((t, w) => t + w.open, 0));
  if (input.expectedOpen != null && Math.abs(input.expectedOpen - openBefore) > 0.009) {
    throw new Error("Late Fees Changed Since You Opened This. Refresh And Try Again.");
  }
  const plan = planForgiveness(before, input.mode);
  if (plan.problem) throw new Error(plan.problem);

  const warnings: string[] = [];
  const result: ForgiveResult = { total: 0, storage: read.storage, allocations: [], forgivenessIds: [], waiverIds: [], paymentUpdates: [], warnings, openBefore, openAfter: openBefore };
  // What each week actually drops by (equals the plan with the table; with waivers the weekly cap can absorb some).
  const dropByWeek = new Map<string, number>();

  if (read.storage === "table") {
    for (const a of plan.allocations) dropByWeek.set(a.dueDate, r2((dropByWeek.get(a.dueDate) ?? 0) + a.amount));
    // Work out the rent row changes first so each credit records what it took off the row (Undo puts exactly that back).
    const reductions = new Map<string, ReturnType<typeof paymentReduction>>();
    const perAllocTake = new Map<number, number>();
    for (const [due, drop] of dropByWeek) {
      const week = before.weeks.find((w) => w.dueDate === due);
      const row = read.rows.find((r) => r.id === week?.paymentId);
      const red = paymentReduction(row, drop);
      reductions.set(due, red);
      let left = red?.take ?? 0;
      plan.allocations.forEach((a, i) => {
        if (a.dueDate !== due || left <= 0) return;
        const t = r2(Math.min(left, a.amount));
        perAllocTake.set(i, t);
        left = r2(left - t);
      });
    }
    const rows = plan.allocations.map((a, i) => {
      const week = before.weeks.find((w) => w.dueDate === a.dueDate);
      return {
        rental_id: input.rentalId, due_date: a.dueDate, fee_date: a.feeDate, amount: a.amount, reason: reason.slice(0, 80),
        note: input.note?.trim().slice(0, 500) || null, payment_id: week?.paymentId ?? null, payment_late_fee_reduced: perAllocTake.get(i) ?? 0,
        forgiven_by: actor.userId, forgiven_by_email: actor.email,
      };
    });
    const ins = await admin.from(FORGIVENESS_TABLE).insert(rows).select("id");
    if (ins?.error || !ins?.data) throw new Error("Could Not Save The Forgiveness. Nothing Was Changed.");
    result.forgivenessIds = (ins.data as any[]).map((x) => x.id);
    for (const [due, red] of reductions) {
      if (!red) continue;
      const ok = await applyRowReduction(admin, red);
      if (ok) result.paymentUpdates.push({ paymentId: red.row.id, lateFeesBefore: red.row.late_fees, lateFeesAfter: red.lateFeesAfter, balanceBefore: red.row.balance_due, balanceAfter: red.balanceAfter });
      else {
        warnings.push(`The rent row for the week due ${due} could not be lowered. The forgiveness is saved and the daily sweep will not add those fees back.`);
        const ids = result.forgivenessIds.filter((_, i) => plan.allocations[i]?.dueDate === due);
        if (ids.length) await admin.from(FORGIVENESS_TABLE).update({ payment_late_fee_reduced: 0 }).in("id", ids);
      }
    }
  } else {
    const asWaivers = planAsWaivers(before, plan);
    if (!asWaivers.ok) {
      throw new Error(`${asWaivers.why} Needs The Pending Database Update (Late Fee Forgiveness). Until It Is Approved, Forgive Whole Days From The Oldest, Or Forgive All.`);
    }
    for (const w of asWaivers.waivers) {
      const res = await admin.from("rent_late_fee_waivers").upsert({
        rental_id: input.rentalId, due_date: w.dueDate, waived_through: w.waivedThrough, amount_waived: null,
        reason: `Forgiven: ${forgiveReasonLabel(reason)}${input.note?.trim() ? `. ${input.note.trim()}` : ""}`.slice(0, 500),
        waived_by: actor.userId, waived_by_email: actor.email,
      }, { onConflict: "rental_id,due_date" }).select("id").single();
      if (res?.error || !res?.data) throw new Error(result.waiverIds.length ? "Some Days Were Forgiven, But Not All. Refresh And Check." : "Could Not Save The Forgiveness. Nothing Was Changed.");
      result.waiverIds.push(res.data.id);
    }
    const after = await readRentalLedger(admin, input.rentalId, today, opts.deps);
    for (const w of before.weeks) {
      const a = after.ledger.weeks.find((x) => x.dueDate === w.dueDate);
      const drop = r2(w.open - (a?.open ?? w.open));
      if (drop > 0) dropByWeek.set(w.dueDate, drop);
    }
    for (const [due, drop] of dropByWeek) {
      const week = before.weeks.find((w) => w.dueDate === due);
      const red = paymentReduction(read.rows.find((r) => r.id === week?.paymentId), drop);
      if (!red) continue;
      if (await applyRowReduction(admin, red)) result.paymentUpdates.push({ paymentId: red.row.id, lateFeesBefore: red.row.late_fees, lateFeesAfter: red.lateFeesAfter, balanceBefore: red.row.balance_due, balanceAfter: red.balanceAfter });
      else warnings.push(`The rent row for the week due ${due} could not be lowered. Refresh and check.`);
    }
  }

  result.total = r2([...dropByWeek.values()].reduce((t, x) => t + x, 0));
  result.allocations = plan.allocations.map((a) => ({ dueDate: a.dueDate, feeDate: a.feeDate, amount: a.amount }));
  result.openAfter = r2(Math.max(0, openBefore - result.total));
  if (read.storage === "waivers" && result.total < plan.total) warnings.push(`The weekly late fee cap absorbed $${r2(plan.total - result.total).toFixed(2)} of this.`);
  return result;
}

async function applyRowReduction(admin: Admin, red: NonNullable<ReturnType<typeof paymentReduction>>): Promise<boolean> {
  const patch: Record<string, unknown> = { late_fees: red.lateFeesAfter };
  if (red.balanceAfter != null) patch.balance_due = red.balanceAfter;
  // Guarded on the status and the late fees we read, so a payment or sweep in between is never overwritten.
  const u = await admin.from("payments").update(patch).eq("id", red.row.id).eq("status", red.row.status).eq("late_fees", red.row.late_fees).select("id");
  return !u?.error && Array.isArray(u?.data) && u.data.length > 0;
}

/** Owner only: take a forgiveness back. Puts back exactly what it took off the open rent row. Sends nothing. */
export async function undoLateFeeForgiveness(admin: Admin, input: { forgivenessId: string; note: string | null }, actor: { userId: string; email: string | null }) {
  const r = await admin.from(FORGIVENESS_TABLE).select("id,rental_id,due_date,fee_date,amount,payment_id,payment_late_fee_reduced,undone_at").eq("id", input.forgivenessId).maybeSingle();
  if (r?.error && isMissingTable(r.error, FORGIVENESS_TABLE)) throw new Error("Undo Needs The Pending Database Update.");
  if (r?.error || !r?.data) throw new Error("Forgiveness Not Found.");
  const row = r.data;
  if (row.undone_at) throw new Error("Already Undone.");
  const u = await admin.from(FORGIVENESS_TABLE).update({ undone_at: new Date().toISOString(), undone_by: actor.userId, undone_by_email: actor.email, undo_note: input.note?.trim().slice(0, 500) || null })
    .eq("id", row.id).is("undone_at", null).select("id");
  if (u?.error || !u?.data?.length) throw new Error("Could Not Undo. Nothing Was Changed.");
  let restored = 0;
  const back = r2(Number(row.payment_late_fee_reduced ?? 0));
  if (row.payment_id && back > 0) {
    const p = await admin.from("payments").select("id,status,late_fees,balance_due").eq("id", row.payment_id).maybeSingle();
    if (!p?.error && p?.data && ADJUSTABLE_STATUSES.includes(String(p.data.status))) {
      const lf = Number(p.data.late_fees ?? 0);
      const patch: Record<string, unknown> = { late_fees: r2(lf + back) };
      if (p.data.balance_due != null) patch.balance_due = r2(Number(p.data.balance_due) + back);
      const w = await admin.from("payments").update(patch).eq("id", p.data.id).eq("status", p.data.status).eq("late_fees", lf).select("id");
      if (!w?.error && w?.data?.length) restored = back;
    }
  }
  return { id: row.id, rentalId: row.rental_id as string, dueDate: String(row.due_date).slice(0, 10), feeDate: row.fee_date ? String(row.fee_date).slice(0, 10) : null, amount: Number(row.amount), restoredToRow: restored };
}


/** Open rent rows (never paid, processing or closed) with money still owed, oldest first. */
export function openDealRows(rows: RentalLedgerRead["rows"]): DealRow[] {
  return rows
    .filter((r) => ADJUSTABLE_STATUSES.includes(r.status) && rowParts({ amount: r.amount, balanceDue: r.balance_due, lateFees: r.late_fees }).balance > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map((r) => {
      const parts = rowParts({ amount: r.amount, balanceDue: r.balance_due, lateFees: r.late_fees });
      const deal = parseDeal(r.notes);
      return { paymentId: r.id, dueDate: r.due_date, amount: r.amount, balanceDue: r.balance_due, lateFees: parts.lateFees, rent: parts.rent, balance: parts.balance, deal: deal && Math.abs(deal.fees - parts.lateFees) < 0.005 ? deal : null };
    });
}

export type DealInput = { rentalId: string; dueDate: string; mode: DealMode; amount: number; note: string | null };
export type DealResult = { paymentId: string; dueDate: string; mode: DealMode; lateFeesBefore: number; lateFeesAfter: number; balanceBefore: number; balanceAfter: number; total: number };

/**
 * Staff agreed a figure with a renter: add late fees to the open rent row, or set the week's agreed total. Updates that
 * row's late_fees and balance_due (every view reads them) and tags its notes so the Status column shows the deal and the
 * daily sweep leaves the row alone. Guarded on what we read, so a payment or sweep in between is never overwritten.
 * Never touches Stripe, never sends anything, never changes a paid, processing or closed row.
 */
export async function setLateFeeDealAmount(admin: Admin, input: DealInput, actor: { userId: string; email: string | null }, opts: { now?: Date } = {}): Promise<DealResult> {
  const due = String(input.dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error("Pick A Due Week.");
  if (input.mode !== "add" && input.mode !== "total") throw new Error("Pick Add Fees Or Agreed Total.");
  const found = await admin.from("payments").select("id,type,status,amount,late_fees,balance_due,due_date,notes").eq("rental_id", input.rentalId).eq("type", "rent").eq("due_date", due).in("status", ADJUSTABLE_STATUSES);
  if (found?.error) throw new Error("Could Not Read The Rent Row. Nothing Was Changed.");
  const rows = (found?.data ?? []) as any[];
  if (rows.length !== 1) throw new Error(rows.length ? "More Than One Open Rent Row For That Week. Nothing Was Changed." : "That Week Has No Open Rent Row.");
  const row = rows[0];
  const plan = planDealAmount({ amount: Number(row.amount ?? 0), balanceDue: row.balance_due == null ? null : Number(row.balance_due), lateFees: Number(row.late_fees ?? 0) }, input.mode, input.amount);
  if (!plan.ok) throw new Error(plan.problem);
  const { easternParts } = await import("@/lib/rent-reminders");
  const today = easternParts(opts.now ?? new Date()).date;
  const who = actor.email ? actor.email.split("@")[0] : "Team";
  const tag = formatDealTag({ total: plan.total, fees: plan.lateFeesAfter, date: today, note: who + (input.note?.trim() ? ": " + input.note.trim() : "") });
  const patch = { late_fees: plan.lateFeesAfter, balance_due: plan.balanceAfter, notes: withDealTag(row.notes, tag) };
  const u = await admin.from("payments").update(patch).eq("id", row.id).eq("status", row.status).eq("late_fees", row.late_fees).select("id");
  if (u?.error || !u?.data?.length) throw new Error("This Rent Row Changed. Refresh And Try Again. Nothing Was Changed.");
  return { paymentId: row.id, dueDate: due, mode: input.mode, lateFeesBefore: plan.lateFeesBefore, lateFeesAfter: plan.lateFeesAfter, balanceBefore: plan.balanceBefore, balanceAfter: plan.balanceAfter, total: plan.total };
}

export const CAPS_TABLE = "rent_late_fee_caps";
export const MAX_CAP_DAYS = 30;

export type CapInput = { rentalId: string; dueDate: string; /** Null removes the cap. */ maxDays: number | null; reason: string };
export type CapResult = {
  maxDays: number | null;
  dueDate: string;
  /** What the week's open late fees were before and after (the rent row is lowered to match when a cap cuts it). */
  openBefore: number;
  openAfter: number;
  paymentUpdates: { paymentId: string; lateFeesBefore: number; lateFeesAfter: number; balanceBefore: number | null; balanceAfter: number | null }[];
  warnings: string[];
};

/**
 * A deal that stops a week's late fees after N days ("fees capped at 3 days"). Saves the cap
 * (rent_late_fee_caps), lowers the open rent row to what the cap allows, and the daily sweep honors
 * it from then on. Null removes the cap; the sweep then catches the fees up to the policy. Sends nothing.
 * Needs the proposed table: without it nothing is changed.
 */
export async function setLateFeeCap(admin: Admin, input: CapInput, actor: { userId: string; email: string | null }, opts: { now?: Date; deps?: Record<string, unknown> } = {}): Promise<CapResult> {
  const reason = input.reason.trim();
  if (!reason) throw new Error("Enter A Reason.");
  const due = String(input.dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error("Pick A Due Week.");
  if (input.maxDays != null && !(Number.isInteger(input.maxDays) && input.maxDays >= 0 && input.maxDays <= MAX_CAP_DAYS)) throw new Error(`Days Must Be 0 To ${MAX_CAP_DAYS}.`);
  const { easternParts } = await import("@/lib/rent-reminders");
  const today = easternParts(opts.now ?? new Date()).date;
  const before = await readRentalLedger(admin, input.rentalId, today, opts.deps);
  const week = before.ledger.weeks.find((w) => w.dueDate === due && w.owing);
  if (!week) throw new Error("That Week Is Not Owed Right Now.");
  const probe = await admin.from(CAPS_TABLE).select("id").limit(1);
  if (probe?.error && isMissingTable(probe.error, CAPS_TABLE)) throw new Error("Caps Need The Pending Database Update. Nothing Was Changed.");

  if (input.maxDays == null) {
    const del = await admin.from(CAPS_TABLE).delete().eq("rental_id", input.rentalId).eq("due_date", due);
    if (del?.error) throw new Error("Could Not Remove The Cap. Nothing Was Changed.");
  } else {
    const up = await admin.from(CAPS_TABLE).upsert({
      rental_id: input.rentalId, due_date: due, max_days: input.maxDays, reason: reason.slice(0, 500),
      set_by: actor.userId, set_by_email: actor.email,
    }, { onConflict: "rental_id,due_date" }).select("id").single();
    if (up?.error || !up?.data) throw new Error("Could Not Save The Cap. Nothing Was Changed.");
  }

  const after = await readRentalLedger(admin, input.rentalId, today, opts.deps);
  const weekAfter = after.ledger.weeks.find((w) => w.dueDate === due);
  const { paymentUpdates, warnings } = await lowerRowsToLedger(admin, before, after, "The cap is saved and the daily sweep will not add more fees.");
  return { maxDays: input.maxDays, dueDate: due, openBefore: week.open, openAfter: weekAfter?.open ?? week.open, paymentUpdates, warnings };
}

/**
 * After a deal changes the ledger (a waiver or a cap), lower each open rent row by what its week dropped, so
 * the rent row, the Due cell, the Status column and the balance all agree. Never raises a row, never touches
 * a paid or processing row, never touches Stripe.
 */
export async function lowerRowsToLedger(admin: Admin, before: RentalLedgerRead, after: RentalLedgerRead, savedNote: string): Promise<{ paymentUpdates: CapResult["paymentUpdates"]; warnings: string[] }> {
  const paymentUpdates: CapResult["paymentUpdates"] = [];
  const warnings: string[] = [];
  for (const w of before.ledger.weeks) {
    if (!w.owing) continue;
    const a = after.ledger.weeks.find((x) => x.dueDate === w.dueDate);
    const drop = r2(w.open - (a?.open ?? w.open));
    if (drop <= 0) continue;
    const red = paymentReduction(before.rows.find((r) => r.id === w.paymentId), drop);
    if (red && (await applyRowReduction(admin, red))) paymentUpdates.push({ paymentId: red.row.id, lateFeesBefore: red.row.late_fees, lateFeesAfter: red.lateFeesAfter, balanceBefore: red.row.balance_due, balanceAfter: red.balanceAfter });
    else warnings.push(`The rent row for the week due ${w.dueDate} could not be lowered. ${savedNote} Refresh and check.`);
  }
  return { paymentUpdates, warnings };
}

/** Waive a week's late fees (whole week, or through a date) and lower the open rent row to match. Sends nothing. */
export async function waiveLateFeeAndSync(
  admin: Admin,
  input: { rentalId: string; dueDate: string; waivedThrough: string | null; reason: string; amountWaived: number | null },
  actor: { userId: string; email: string | null },
  opts: { now?: Date; deps?: Record<string, unknown> } = {},
): Promise<{ id: string; paymentUpdates: CapResult["paymentUpdates"]; warnings: string[] }> {
  const { easternParts } = await import("@/lib/rent-reminders");
  const { waiveRentLateFee } = await import("@/lib/rent-reminders.server");
  const today = easternParts(opts.now ?? new Date()).date;
  const before = await readRentalLedger(admin, input.rentalId, today, opts.deps);
  const saved = await waiveRentLateFee(admin, input, actor);
  const after = await readRentalLedger(admin, input.rentalId, today, opts.deps);
  const { paymentUpdates, warnings } = await lowerRowsToLedger(admin, before, after, "The waiver is saved and the daily sweep will not add those fees.");
  return { id: saved.id, paymentUpdates, warnings };
}


/**
 * Status column deal chips (Paused Until, Waived, Capped, Deal $X) for every active rental, read from the
 * database only. Kept apart from getRentalLateFees on purpose: that one walks Stripe per rental, and adding
 * the late fee context there made it fail live (most likely the host's per-request subrequest budget), so
 * the Status column lost every chip (Dec 13 2026, Schrita's Deal $500 and Paused Until). This makes a fixed
 * number of queries, whatever the number of rentals, and never calls Stripe.
 */
export async function loadDealChips(admin: Admin, today: string): Promise<{ rentalId: string; openWeeks: string[]; deals: import("@/lib/late-fee-deals").LateFeeDealChip[] }[]> {
  const { lateFeeDealChips } = await import("@/lib/late-fee-deals");
  const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
  const { activeDailyPlan } = await import("@/lib/rent-standing");
  const rentals = await admin.from("rentals").select("id").eq("status", "active");
  if (rentals?.error) throw new Error("Could Not Read Rentals.");
  const ids: string[] = ((rentals?.data ?? []) as any[]).map((r) => r.id);
  if (!ids.length) return [];
  const [ctx, pay, plans] = await Promise.all([
    loadLateFeeContext(admin, ids),
    admin.from("payments").select("rental_id,due_date,notes,late_fees").in("rental_id", ids).eq("type", "rent").in("status", ADJUSTABLE_STATUSES).lt("due_date", today),
    loadDailyRentPlans(admin).catch(() => new Map()),
  ]);
  // An active deal states the agreed payment itself (the legacy tag is the fallback): the rent and fees the ledger has due on its date.
  const dealPay = new Map<string, { total: number; fees: number; due: string }>();
  try {
    const { rentalDeals } = await import("@/lib/deal-records.server");
    const { dealPaymentSummary } = await import("@/lib/deal-schedule");
    const { ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger } = await import("@/lib/rental-ledger");
    const deals = await rentalDeals(admin, ids);
    const dealt = [...new Set(deals.filter((d) => d.status === "active").map((d) => d.rentalId))];
    if (dealt.length) {
      const [rr, pp] = await Promise.all([admin.from("rentals").select("*").in("id", dealt), admin.from("payments").select("*").in("rental_id", dealt)]);
      for (const r of (rr?.error ? [] : rr?.data ?? []) as any[]) {
        const rows = ((pp?.error ? [] : pp?.data ?? []) as any[]).filter((p) => p.rental_id === r.id).map((p) => ledgerPaymentFromRow(p));
        const ledger = rentalLedger({ today, rental: ledgerRentalFromRow(r), payments: rows, dailyPlan: (plans as Map<string, any>).get(r.id) ?? null, deals });
        const s = dealPaymentSummary(deals, r.id, ledger.charges);
        if (s) dealPay.set(r.id, s);
      }
    }
  } catch {
    // No deal record readable: the legacy tag chip as before.
  }
  const weeksBy = new Map<string, string[]>();
  const rowsBy = new Map<string, { notes: unknown; lateFees: unknown }[]>();
  for (const p of (pay?.error ? [] : pay?.data ?? []) as any[]) {
    push(weeksBy, p.rental_id, String(p.due_date).slice(0, 10));
    push(rowsBy, p.rental_id, { notes: p.notes, lateFees: p.late_fees });
  }
  return ids.map((id) => {
    const openWeeks = [...new Set(weeksBy.get(id) ?? [])].sort();
    const daily = activeDailyPlan((plans as Map<string, any>).get(id) ?? null, today);
    const deals = daily ? [] : lateFeeDealChips({
      today, dueDates: openWeeks, policy: ctx.policy,
      waivers: ctx.waiversBy.get(id) ?? [], deals: ctx.dealsBy.get(id) ?? [], caps: ctx.capsBy.get(id) ?? [],
      dealRows: rowsBy.get(id) ?? [],
      dealPayment: dealPay.get(id) ?? null,
    });
    return { rentalId: id, openWeeks, deals };
  });
}
