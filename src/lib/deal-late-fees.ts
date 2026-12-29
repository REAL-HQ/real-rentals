// Late fees under a deal on record (deal-schedule.ts), in the shapes the late fee ledger already reads
// (late-fee-ledger.ts), so the daily sweep, rent reminders and failed payment notices honor the deal:
//   waive_days        no fee accrues on the waived days (a deal window)
//   move_due          no fee accrues from the old due date through the new one (a deal window)
//   late_fee_cap      the week's fees stop after N chargeable days (a cap)
//   late_fee_forgive  the week charges no fee (a cap of 0 days)
//   fee_waiver        a full standing or range Waiver covering late fees: no fee accrues on any day from
//                     its From date through its end (the line's, else the deal's; open-ended until ended).
//                     Matched by the fee's day, as the daily sweep does (fee-waiver.server.ts lateFeeWaiverOn).
// late_fee_set and late_fee_add are amounts, applied by the resolver; the sweep leaves them alone.
// Pure: no database.
import type { LedgerCap, LedgerDeal } from "@/lib/late-fee-ledger";
import { activeDeals, type DealLine, type DealRecord } from "@/lib/deal-schedule";
import { waiverCoversType } from "@/lib/fee-waiver";

/** Far end for an open-ended standing waiver (no line or deal end date). */
export const OPEN_ENDED = "9999-12-31";

/** The days a full late-fee Waiver line covers, or null when it does not waive late fees in full. */
export function lateFeeWaiverWindow(deal: Pick<DealRecord, "effectiveFrom" | "effectiveThrough">, l: DealLine): { from: string; through: string } | null {
  if (l.kind !== "fee_waiver" || !waiverCoversType(l.feeTypes ?? [], "late_fee")) return null;
  const full = (l.waiverMode ?? "full") === "full" || ((l.waiverMode ?? "") === "percent" && Number(l.waiverPercent ?? 0) >= 100);
  if (!full) return null;
  const from = l.appliesFrom ?? deal.effectiveFrom ?? null;
  if (!from) return null;
  const ends = [l.appliesThrough, deal.effectiveThrough].filter((d): d is string => !!d).sort();
  if (l.waiverScope === "standing") return { from, through: ends[0] ?? OPEN_ENDED };
  if (l.waiverScope === "range" && l.appliesFrom && l.appliesThrough) return { from: l.appliesFrom, through: ends[0]! };
  return null;
}

export type DealLateFeeRules = { windows: LedgerDeal[]; caps: LedgerCap[] };

export function lateFeeRulesFromDeals(deals: readonly DealRecord[] | null | undefined): Map<string, DealLateFeeRules> {
  const out = new Map<string, DealLateFeeRules>();
  const slot = (rentalId: string) => out.get(rentalId) ?? out.set(rentalId, { windows: [], caps: [] }).get(rentalId)!;
  for (const deal of activeDeals(deals)) {
    for (const l of deal.lines) {
      if (l.kind === "waive_days" && l.appliesFrom && l.appliesThrough) {
        slot(deal.rentalId).windows.push({ from: l.appliesFrom, through: l.appliesThrough });
      } else if (l.kind === "move_due" && l.targetDueDate && l.dueOn && l.dueOn > l.targetDueDate) {
        slot(deal.rentalId).windows.push({ from: l.targetDueDate, through: l.dueOn });
      } else if (l.kind === "late_fee_cap" && l.targetDueDate && l.capDays != null) {
        slot(deal.rentalId).caps.push({ dueDate: l.targetDueDate, maxDays: Math.max(0, Math.floor(l.capDays)) });
      } else if (l.kind === "late_fee_forgive" && l.targetDueDate) {
        slot(deal.rentalId).caps.push({ dueDate: l.targetDueDate, maxDays: 0 });
      } else if (l.kind === "fee_waiver") {
        const w = lateFeeWaiverWindow(deal, l);
        if (w && w.through >= w.from) slot(deal.rentalId).windows.push({ ...w, waiver: { reason: deal.reason ?? l.label ?? "Waiver deal" } });
      }
    }
  }
  return out;
}

/** Joins the deal record's rules onto the ones already loaded; the tighter cap wins for a week. */
export function mergeLateFeeRules(windows: LedgerDeal[] | undefined, caps: LedgerCap[] | undefined, extra: DealLateFeeRules | undefined): { windows: LedgerDeal[]; caps: LedgerCap[] } {
  const w = [...(windows ?? []), ...(extra?.windows ?? [])];
  const byDue = new Map<string, number>();
  for (const c of [...(caps ?? []), ...(extra?.caps ?? [])]) byDue.set(c.dueDate, Math.min(byDue.get(c.dueDate) ?? Infinity, c.maxDays));
  return { windows: w, caps: [...byDue].map(([dueDate, maxDays]) => ({ dueDate, maxDays })) };
}
