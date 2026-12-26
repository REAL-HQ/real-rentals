// Apply active fee-waiver deal lines to billed charges, and keep new billing
// from adding a waived fee. Server only. Missing deal tables read as no waivers.
import {
  feeTypeOfCharge,
  passThroughParts,
  waivedDollars,
  waiverAlreadyApplied,
  waiverCoversType,
  waiverMatchesCharge,
  withWaiverNote,
  type FeeWaiverLine,
  type FeeWaiverType,
  type WaiverCharge,
} from "@/lib/fee-waiver";
import { isMissingTable, loadActiveDeals } from "@/lib/deal-records.server";
import type { DealLine, DealRecord } from "@/lib/deal-schedule";

type Admin = any;
const money = (n: number) => Math.round(n * 100) / 100;
const OPEN = ["upcoming", "current", "overdue", "past_due", "late", "failed", "unpaid", "pending"];

export function waiverLineOf(line: DealLine): FeeWaiverLine | null {
  if (line.kind !== "fee_waiver") return null;
  return {
    feeTypes: line.feeTypes ?? [],
    waiverScope: line.waiverScope ?? null,
    waiverMode: line.waiverMode ?? null,
    amountCents: line.amountCents,
    waiverPercent: line.waiverPercent ?? null,
    appliesFrom: line.appliesFrom,
    appliesThrough: line.appliesThrough,
    targetPaymentId: line.targetPaymentId,
    targetDueDate: line.targetDueDate,
  };
}

export function waiverLinesOf(deals: readonly DealRecord[] | null | undefined): FeeWaiverLine[] {
  return (deals ?? []).flatMap((d) => d.status === "active" ? d.lines.map(waiverLineOf).filter((l): l is FeeWaiverLine => !!l) : []);
}

export async function loadWaiverLines(admin: Admin, rentalId: string): Promise<FeeWaiverLine[]> {
  try {
    return waiverLinesOf(await loadActiveDeals(admin, { rentalIds: [rentalId] }));
  } catch (e) {
    if (isMissingTable(e as any, "rental_deals") || isMissingTable(e as any, "rental_deal_lines")) return [];
    return [];
  }
}

/** Combined waiver for one fee type on one day: the strongest matching line. */
export function matchingWaiver(lines: readonly FeeWaiverLine[], row: WaiverCharge, today: string, lateFeeSlice = false): FeeWaiverLine | null {
  const hits = lines.filter((l) => waiverMatchesCharge(l, row, { today, lateFeeSlice }));
  if (!hits.length) return null;
  const full = hits.find((l) => (l.waiverMode ?? "full") === "full");
  if (full) return full;
  return hits[0]!;
}

export function lateFeeWaiverOn(lines: readonly FeeWaiverLine[], today: string, dueDate: string, paymentId?: string | null): FeeWaiverLine | null {
  return matchingWaiver(lines, { id: paymentId ?? null, type: "late_fee", dueDate: today }, today, true);
}

export async function lateFeesWaivedForRental(admin: Admin, rentalId: string, today: string): Promise<boolean> {
  const lines = await loadWaiverLines(admin, rentalId);
  return lines.some((l) => waiverCoversType(l.feeTypes, "late_fee") && (l.waiverMode ?? "full") === "full" && (l.waiverScope === "standing" ? (!l.appliesThrough || l.appliesThrough >= today) && (!l.appliesFrom || l.appliesFrom <= today) : l.waiverScope === "range" ? !!l.appliesFrom && !!l.appliesThrough && today >= l.appliesFrom && today <= l.appliesThrough : false));
}

async function bookCompanyTollExpense(admin: Admin, row: { vehicle_id?: string | null; rental_id?: string | null; amount: number; due_date?: string | null; id: string }, note: string) {
  if (!row.vehicle_id || !(row.amount > 0)) return;
  try {
    await admin.from("vehicle_expenses").insert({
      vehicle_id: row.vehicle_id,
      category: "tolls",
      description: "Waived Toll Principal",
      amount: money(row.amount),
      incurred_on: String(row.due_date ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10),
      notes: note.slice(0, 500),
      reference: "waiver:" + row.id,
    });
  } catch {
    /* expense category or table may refuse; the waiver still stands */
  }
}

/**
 * Mark existing unpaid charges that fall in a newly saved waiver. Full waivers
 * set status waived. Partial waivers lower amount and balance_due. Nothing is
 * deleted. Paid rows are left alone.
 */
export async function applyWaiverToOpenCharges(admin: Admin, opts: { rentalId: string; dealId: string; lines: readonly DealLine[]; today: string; actorLabel: string }): Promise<{ waived: number; reduced: number }> {
  const waivers = opts.lines.map(waiverLineOf).filter((l): l is FeeWaiverLine => !!l);
  if (!waivers.length) return { waived: 0, reduced: 0 };
  const pays = await admin.from("payments").select("id,rental_id,vehicle_id,type,reason,notes,status,amount,balance_due,late_fees,due_date").eq("rental_id", opts.rentalId).limit(1000);
  if (pays.error) throw new Error(pays.error.message);
  let waived = 0;
  let reduced = 0;
  for (const p of (pays.data ?? []) as any[]) {
    const status = String(p.status ?? "").toLowerCase();
    if (!OPEN.includes(status) && status !== "collections") continue;
    if (waiverAlreadyApplied(p.notes)) continue;
    const due = String(p.due_date ?? "").slice(0, 10) || opts.today;
    const lateFees = Math.max(0, Number(p.late_fees ?? 0));
    const isRent = String(p.type ?? "rent") === "rent";

    if (isRent && lateFees > 0.004) {
      const w = matchingWaiver(waivers, { ...p, dueDate: due }, opts.today, true);
      if (w) {
        const take = waivedDollars(lateFees, w);
        if (take > 0.004) {
          const left = money(lateFees - take);
          const bal = money(Math.max(0, Number(p.balance_due ?? p.amount ?? 0) - take));
          const note = withWaiverNote(p.notes, `Late Fee waived $${take.toFixed(2)} by ${opts.actorLabel} deal ${opts.dealId}`);
          await admin.from("payments").update({ late_fees: left, balance_due: bal, notes: note }).eq("id", p.id);
          reduced++;
          try {
            await admin.from("audit_log").insert({
              action: "payment.fee_waived",
              summary: `Waived $${take.toFixed(2)} late fee on payment ${p.id}`,
              entity_type: "payment",
              entity_id: p.id,
              actor_email: opts.actorLabel,
              metadata: { deal_id: opts.dealId, rental_id: opts.rentalId, fee_type: "late_fee", waived: take },
            });
          } catch { /* audit must not undo the waiver */ }
        }
      }
    }

    if (isRent) continue;
    const feeType = feeTypeOfCharge({ ...p, dueDate: due });
    if (!feeType) continue;
    const w = matchingWaiver(waivers, { ...p, dueDate: due }, opts.today);
    if (!w) continue;

    const parts = passThroughParts(p);
    let take = 0;
    let companyToll = 0;
    if (parts && (feeType === "toll" || feeType === "citation")) {
      const principalType: FeeWaiverType = feeType === "toll" ? "toll" : "citation";
      const feeKind: FeeWaiverType = feeType === "toll" ? "toll_fee" : "citation_fee";
      const principalWaiver = matchingWaiver(waivers.filter((l) => waiverCoversType(l.feeTypes, principalType) || l.feeTypes.includes("all")), { ...p, dueDate: due }, opts.today);
      const feeWaiver = matchingWaiver(waivers.filter((l) => waiverCoversType(l.feeTypes, feeKind) || l.feeTypes.includes("all")), { ...p, dueDate: due }, opts.today);
      const pTake = principalWaiver ? waivedDollars(parts.principal, principalWaiver) : 0;
      const fTake = feeWaiver ? waivedDollars(parts.fee, feeWaiver) : 0;
      take = money(pTake + fTake);
      if (feeType === "toll") companyToll = pTake;
    } else {
      const owed = Math.max(0, Number(p.balance_due ?? p.amount ?? 0));
      take = waivedDollars(owed, w);
      if (feeType === "toll") companyToll = take;
    }
    if (take <= 0.004) continue;

    const owed = Math.max(0, Number(p.balance_due ?? p.amount ?? 0));
    const left = money(Math.max(0, owed - take));
    const full = left <= 0.004;
    const note = withWaiverNote(p.notes, `${feeType} waived $${take.toFixed(2)} by ${opts.actorLabel} deal ${opts.dealId}`);
    const patch: Record<string, unknown> = full
      ? { status: "waived", balance_due: 0, notes: note }
      : { amount: money(Math.max(0, Number(p.amount ?? 0) - take)), balance_due: left, notes: note };
    await admin.from("payments").update(patch).eq("id", p.id);
    if (full) waived++; else reduced++;
    if (companyToll > 0.004) await bookCompanyTollExpense(admin, { id: p.id, vehicle_id: p.vehicle_id, rental_id: p.rental_id, amount: companyToll, due_date: p.due_date }, note);
    try {
      await admin.from("audit_log").insert({
        action: "payment.fee_waived",
        summary: `Waived $${take.toFixed(2)} ${feeType} on payment ${p.id}`,
        entity_type: "payment",
        entity_id: p.id,
        actor_email: opts.actorLabel,
        metadata: { deal_id: opts.dealId, rental_id: opts.rentalId, fee_type: feeType, waived: take, full },
      });
    } catch { /* audit must not undo the waiver */ }
  }
  return { waived, reduced };
}

/** Lower a new bill by any active waiver before the payments row is written. */
export async function applyWaiverToNewCharge(admin: Admin, input: {
  rentalId: string | null;
  today: string;
  amount: number;
  type: string;
  reason?: string | null;
  notes?: string | null;
  dueDate: string;
  vehicleId?: string | null;
}): Promise<{ amount: number; status: string; notes: string | null; waived: number; companyToll: number }> {
  const amount = money(Math.max(0, input.amount));
  if (!input.rentalId || amount <= 0) return { amount, status: "current", notes: input.notes ?? null, waived: 0, companyToll: 0 };
  const lines = await loadWaiverLines(admin, input.rentalId);
  if (!lines.length) return { amount, status: "current", notes: input.notes ?? null, waived: 0, companyToll: 0 };
  const row: WaiverCharge = { type: input.type, reason: input.reason, notes: input.notes, dueDate: input.dueDate };
  const feeType = feeTypeOfCharge(row);
  const w = matchingWaiver(lines, row, input.today);
  if (!w || !feeType) return { amount, status: "current", notes: input.notes ?? null, waived: 0, companyToll: 0 };

  const parts = passThroughParts(row);
  let take = 0;
  let companyToll = 0;
  if (parts && (feeType === "toll" || feeType === "citation")) {
    const principalType: FeeWaiverType = feeType === "toll" ? "toll" : "citation";
    const feeKind: FeeWaiverType = feeType === "toll" ? "toll_fee" : "citation_fee";
    const pTake = (waiverCoversType(w.feeTypes, principalType) || w.feeTypes.includes("all") ? waivedDollars(parts.principal, w) : 0);
    const feeW = matchingWaiver(lines.filter((l) => waiverCoversType(l.feeTypes, feeKind) || l.feeTypes.includes("all")), row, input.today);
    const fTake = feeW ? waivedDollars(parts.fee, feeW) : 0;
    take = money(pTake + fTake);
    if (feeType === "toll") companyToll = pTake;
  } else {
    take = waivedDollars(amount, w);
    if (feeType === "toll") companyToll = take;
  }
  const left = money(Math.max(0, amount - take));
  const notes = take > 0.004 ? withWaiverNote(input.notes, `${feeType} waived $${take.toFixed(2)}`) : (input.notes ?? null);
  if (companyToll > 0.004 && input.vehicleId) {
    await bookCompanyTollExpense(admin, { id: "new", vehicle_id: input.vehicleId, rental_id: input.rentalId, amount: companyToll, due_date: input.dueDate }, notes ?? "");
  }
  return { amount: left, status: left <= 0.004 ? "waived" : "current", notes, waived: take, companyToll };
}

export async function endStandingWaiver(admin: Admin, opts: { dealId: string; today: string; actor: { label: string; userId: string | null } }): Promise<void> {
  const deal = await admin.from("rental_deals").select("id,rental_id,status").eq("id", opts.dealId).maybeSingle();
  if (deal.error) throw new Error(isMissingTable(deal.error, "rental_deals") ? "Deals are not turned on yet. The deal tables need to be added first." : deal.error.message);
  if (!deal.data || deal.data.status !== "active") throw new Error("This deal is not active.");
  const lines = await admin.from("rental_deal_lines").select("id,kind,waiver_scope,applies_through").eq("deal_id", opts.dealId);
  if (lines.error) throw new Error(lines.error.message);
  const standing = ((lines.data ?? []) as any[]).filter((l) => l.kind === "fee_waiver" && l.waiver_scope === "standing" && !l.applies_through);
  if (!standing.length) throw new Error("This deal has no standing waiver to end.");
  for (const l of standing) {
    const up = await admin.from("rental_deal_lines").update({ applies_through: opts.today }).eq("id", l.id);
    if (up.error) throw new Error(up.error.message);
  }
  await admin.from("rental_deals").update({ effective_through: opts.today }).eq("id", opts.dealId);
  await admin.from("rental_deal_events").insert({ deal_id: opts.dealId, action: "ended", actor_user: opts.actor.userId, actor_label: opts.actor.label, after: { ended_on: opts.today } });
}
