// Deal amounts: staff agree a late fee figure with a renter (for example "add $50" or "the week is $500 in
// total") and the system holds it on the open rent row. No new table: the row's late_fees and balance_due carry the
// amount, and one tag in its notes records the deal so the Status column, the Manage Late Fees window and the daily
// sweep all know about it. Pure and client-safe. Nothing here touches Stripe or sends a message.
//
//   [late-fee-deal total=500.00 fees=150.00 date=2026-12-13] free text note

export type DealMode = "add" | "total";

export type DealRowInput = { amount: number; balanceDue: number | null; lateFees: number };

export type DealAmountPlan =
  | { ok: true; rent: number; lateFeesBefore: number; lateFeesAfter: number; balanceBefore: number; balanceAfter: number; total: number }
  | { ok: false; problem: string };

export type ParsedDeal = { total: number; fees: number; date: string };

/** An open rent row staff can set a deal amount on, as the Manage Late Fees window shows it. */
export type DealRow = { paymentId: string; dueDate: string; amount: number; balanceDue: number | null; lateFees: number; rent: number; balance: number; deal: ParsedDeal | null };

/** The most dollars one deal may add to a week's fees. */
export const MAX_DEAL_FEES = 2000;

const round2 = (n: number) => Math.round(n * 100) / 100;
export const TAG_RE = /\[late-fee-deal total=(\d+(?:\.\d{1,2})?) fees=(\d+(?:\.\d{1,2})?) date=(\d{4}-\d{2}-\d{2})\]/g;

/** What the open rent row holds: rent still owed (without fees), its fees, and the balance. */
export function rowParts(row: DealRowInput) {
  const lateFees = Math.max(0, round2(Number(row.lateFees) || 0));
  const balance = round2(row.balanceDue == null ? (Number(row.amount) || 0) + lateFees : Number(row.balanceDue) || 0);
  const rent = Math.max(0, round2(balance - lateFees));
  return { rent, lateFees, balance };
}

/**
 * Work out the row after a deal.
 *   add    put this many dollars on top of the late fees already recorded.
 *   total  the week is this amount in all (rent still owed plus fees); the fees become the difference.
 */
export function planDealAmount(row: DealRowInput, mode: DealMode, value: number): DealAmountPlan {
  const v = round2(Number(value));
  if (!Number.isFinite(v) || v <= 0) return { ok: false, problem: mode === "add" ? "Enter An Amount To Add." : "Enter The Agreed Total." };
  const { rent, lateFees, balance } = rowParts(row);
  const lateFeesAfter = mode === "add" ? round2(lateFees + v) : round2(v - rent);
  if (lateFeesAfter < 0) return { ok: false, problem: "The Total Can't Be Less Than The Rent Owed." };
  if (lateFeesAfter > MAX_DEAL_FEES) return { ok: false, problem: "That Is Too Much For One Week." };
  const balanceAfter = round2(rent + lateFeesAfter);
  return { ok: true, rent, lateFeesBefore: lateFees, lateFeesAfter, balanceBefore: balance, balanceAfter, total: balanceAfter };
}

/** The tag staff and the sweep read. A note, if any, follows it on the same line. */
export function formatDealTag(args: { total: number; fees: number; date: string; note?: string | null }): string {
  const note = String(args.note ?? "").replace(/[\r\n\[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  return `[late-fee-deal total=${round2(args.total).toFixed(2)} fees=${round2(args.fees).toFixed(2)} date=${args.date}]${note ? ` ${note}` : ""}`;
}

/** The latest deal tag in a row's notes, or null. */
export function parseDeal(notes: unknown): ParsedDeal | null {
  const text = String(notes ?? "");
  let last: ParsedDeal | null = null;
  for (const m of text.matchAll(TAG_RE)) last = { total: Number(m[1]), fees: Number(m[2]), date: m[3]! };
  return last;
}

/** The deal on a row, only while the row still holds it (a later waiver or edit makes the tag stale). */
export function activeDeal(notes: unknown, lateFees: unknown): ParsedDeal | null {
  const d = parseDeal(notes);
  if (!d) return null;
  return Math.abs(round2(Number(lateFees) || 0) - d.fees) < 0.005 ? d : null;
}

/** Notes with the new tag added and any older deal tag line replaced, so a row carries one deal. */
export function withDealTag(notes: unknown, tagLine: string): string {
  const kept = String(notes ?? "").split(/\r?\n/).filter((l) => l.trim() && !l.includes("[late-fee-deal "));
  return [...kept, tagLine].join("\n").slice(0, 2000);
}

/** The Status column chip: "Deal $500". */
export function dealChipLabel(deal: ParsedDeal): string {
  const v = round2(deal.total);
  return `Deal ${Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`}`;
}
