// Late fees under a deal on record (deal-schedule.ts), in the shapes the late fee ledger already reads
// (late-fee-ledger.ts), so the daily sweep, rent reminders and failed payment notices honor the deal:
//   waive_days        no fee accrues on the waived days (a deal window)
//   move_due          no fee accrues from the old due date through the new one (a deal window)
//   late_fee_cap      the week's fees stop after N chargeable days (a cap)
//   late_fee_forgive  the week charges no fee (a cap of 0 days)
// late_fee_set and late_fee_add are amounts, applied by the resolver; the sweep leaves them alone.
// Pure: no database.
import type { LedgerCap, LedgerDeal } from "@/lib/late-fee-ledger";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";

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
