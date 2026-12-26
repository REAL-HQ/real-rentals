import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Handshake } from "lucide-react";
import { SectionCard, EmptyState, StatusPill } from "./ui";
import { DealDialog } from "./DealDialog";
import { DealStripeChanges } from "./DealStripeChanges";
import { HelpTip } from "./accounting/HelpTip";
import { useInvalidateLedger } from "@/lib/ledger-refresh";
import { DEAL_LINE_LABEL, dealBadgeHelp, type DealLine } from "@/lib/deal-schedule";
import { dealDateLabel } from "@/lib/deal-form";
import { cancelDeal, endDealWaiver, getRentalDeals, type RentalDeals } from "@/lib/deals.functions";
import { FEE_WAIVER_LABEL, standingWaiverOpen, type FeeWaiverType } from "@/lib/fee-waiver";
import { etToday } from "@/lib/money-rules";

// Booking details > Deals: every deal on the booking (active first), its lines and its history, the New Deal
// button and Cancel. Manager and above (the server functions check).

const STATUS_LABEL: Record<string, string> = { active: "Active", draft: "Draft", settled: "Settled", cancelled: "Cancelled", superseded: "Replaced" };
const ACTION_LABEL: Record<string, string> = {
  created: "Created", activated: "Activated", edited: "Edited", superseded: "Replaced", settled: "Settled", cancelled: "Cancelled",
  stripe_planned: "Stripe Planned", stripe_approved: "Stripe Approved", stripe_applied: "Stripe Applied", stripe_failed: "Stripe Failed",
  link_created: "Link Created", link_sent: "Link Sent", link_deactivated: "Link Off", line_paid: "Paid", ended: "Ended",
};
const usdCents = (c: number | null) => (c == null ? "" : "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDay(ymd: string | null | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return "";
  const [, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return MONTHS[(m ?? 1) - 1] + " " + d;
}
function waiverFeeName(types: readonly string[] | null | undefined): string {
  const list = types ?? [];
  if (!list.length || list.includes("all")) return "All Fees";
  if (list.length === 1 && list[0] === "late_fee") return "Late Fees";
  return list.map((t) => FEE_WAIVER_LABEL[t as FeeWaiverType] ?? t).join(", ");
}
/** "Late Fees Waived · Since Dec 1", "Cleaning Waived · Dec 25", "Toll Fee 50% Off · Dec 1 – Dec 31". */
export function waiverLineSummary(l: DealLine): string {
  const name = waiverFeeName(l.feeTypes);
  const mode = l.waiverMode ?? "full";
  const head = mode === "percent" ? name + " " + (l.waiverPercent ?? 0) + "% Off"
    : mode === "amount" ? name + " " + usdCents(l.amountCents) + " Off"
    : name + " Waived";
  if (l.waiverScope === "standing" && l.appliesFrom) return head + " · Since " + shortDay(l.appliesFrom);
  if (l.waiverScope === "range" && l.appliesFrom && l.appliesThrough) return head + " · " + shortDay(l.appliesFrom) + " – " + shortDay(l.appliesThrough);
  const day = l.dueOn ?? l.targetDueDate ?? l.appliesFrom;
  return day ? head + " · " + shortDay(day) : head;
}

/** One line in plain words: "Waive Days Dec 14, 2026 - Dec 15, 2026". */
export function dealLineSummary(l: DealLine): string {
  const range = l.appliesFrom && l.appliesThrough ? " " + dealDateLabel(l.appliesFrom) + " - " + dealDateLabel(l.appliesThrough) : "";
  const due = l.dueOn ? " Due " + dealDateLabel(l.dueOn) : "";
  switch (l.kind) {
    case "waive_days": return DEAL_LINE_LABEL[l.kind] + range;
    case "prorate": return DEAL_LINE_LABEL[l.kind] + range + " at " + usdCents(l.dailyRateCents) + "/Day" + due;
    case "credit": return DEAL_LINE_LABEL[l.kind] + " " + usdCents(l.amountCents) + (l.creditReason ? " (" + l.creditReason + ")" : "");
    case "custom_charge": return (l.label ?? DEAL_LINE_LABEL[l.kind]) + " " + usdCents(l.amountCents) + due;
    case "move_due": return DEAL_LINE_LABEL[l.kind] + (l.targetDueDate ? " from " + dealDateLabel(l.targetDueDate) : "") + " to " + dealDateLabel(l.dueOn);
    case "installment": return DEAL_LINE_LABEL[l.kind] + " " + usdCents(l.amountCents) + due;
    case "rate_change": return DEAL_LINE_LABEL[l.kind] + " to " + usdCents(l.newWeeklyRateCents) + "/Week from " + dealDateLabel(l.appliesFrom);
    case "pass_through": return DEAL_LINE_LABEL[l.kind] + " " + usdCents(l.passThroughCents) + " plus " + usdCents(l.ourFeeCents) + due;
    case "late_fee_cap": return DEAL_LINE_LABEL[l.kind] + " at " + (l.capDays ?? 0) + " Days";
    case "fee_waiver": return waiverLineSummary(l);
    default: return DEAL_LINE_LABEL[l.kind] + (l.amountCents != null ? " " + usdCents(l.amountCents) : "");
  }
}

/** The header badge: "Deal", with one sentence on hover. */
export function DealBadge({ nextDue }: { nextDue: { date: string; amount: number } | null }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[12px] font-medium text-[#3B5BDB]" title={dealBadgeHelp(nextDue)} data-testid="deal-badge">
      Deal
    </span>
  );
}

export function DealsTab({ rentalId, onHasDeal }: { rentalId: string; onHasDeal?: (next: { date: string; amount: number } | null, active: boolean) => void }) {
  const load = useServerFn(getRentalDeals);
  const runCancel = useServerFn(cancelDeal);
  const runEnd = useServerFn(endDealWaiver);
  const invalidate = useInvalidateLedger();
  const [d, setD] = useState<RentalDeals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const r = await load({ data: { rentalId } });
      setD(r);
      onHasDeal?.(r.nextDue, r.deals.some((x) => x.status === "active"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Deals could not be loaded.");
    }
  }, [load, rentalId, onHasDeal]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function cancel(dealId: string) {
    const reason = window.prompt("Why cancel this deal?");
    if (!reason?.trim()) return;
    try {
      await runCancel({ data: { dealId, reason } });
      toast.success("Deal cancelled.");
      invalidate();
      void refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not cancel the deal.");
    }
  }

  async function endWaiver(dealId: string) {
    try {
      await runEnd({ data: { dealId } });
      toast.success("Waiver ended.");
      invalidate();
      void refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not end the waiver.");
    }
  }

  return (
    <SectionCard
      title="Deals"
      icon={<Handshake className="w-4 h-4" strokeWidth={1.75} />}
      right={d?.ready ? <button type="button" className="rounded-lg bg-[#111114] px-3 py-1.5 text-[13px] font-medium text-white" onClick={() => setOpen(true)} data-testid="new-deal">New Deal</button> : null}
    >
      {error ? <p className="text-sm text-[#D03020]">{error}</p> : null}
      {!d && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {d && !d.ready ? <EmptyState title="Deals Not On Yet" hint="The deal tables need to be added before deals can be saved." /> : null}
      {d?.ready && !d.deals.length ? <EmptyState title="No Deals" hint="Use New Deal to record what you agreed with the renter." /> : null}
      {d?.ready && d.deals.length ? (
        <ul className="grid gap-3">
          {d.deals.map((deal) => (
            <li key={deal.id} className="rounded-lg border border-border p-3 text-sm" data-testid="deal-row">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{deal.title}</strong>
                <StatusPill status={deal.status} tone={deal.status === "active" ? "green" : "neutral"}>{STATUS_LABEL[deal.status] ?? deal.status}</StatusPill>
                <span className="text-[12px] text-[#55555E]">Agreed {dealDateLabel(deal.agreedOn)} · {deal.approvedBy}</span>
                {deal.status === "active" && deal.lines.some((l) => standingWaiverOpen({ waiverScope: l.waiverScope ?? null, appliesThrough: l.appliesThrough }, etToday())) ? (
                  <button type="button" className="text-[13px] font-medium text-[#3B5BDB]" data-testid="end-waiver" onClick={() => void endWaiver(deal.id)}>End</button>
                ) : null}
                {deal.status === "active" ? <button type="button" className="ml-auto text-[13px] text-[#D03020]" onClick={() => void cancel(deal.id)}>Cancel</button> : null}
              </div>
              <ul className="mt-2 list-disc pl-5 text-[13px]">{deal.lines.map((l) => <li key={l.id}>{dealLineSummary(l)}</li>)}</ul>
              {deal.status === "active" && deal.stripeSync !== "not_needed" ? <DealStripeChanges dealId={deal.id} onDone={() => void refresh()} /> : null}
              {deal.renterNote ? <p className="mt-1 text-[12px] text-[#55555E]">Renter Note: {deal.renterNote}</p> : null}
              {deal.cancelReason ? <p className="mt-1 text-[12px] text-[#55555E]">Cancelled: {deal.cancelReason}</p> : null}
              <div className="mt-2 flex flex-wrap gap-x-3 text-[12px] text-[#55555E]">
                <span className="flex items-center gap-1">History <HelpTip label="History" help="Every change to this deal, newest first." /></span>
                {d.events.filter((e) => e.dealId === deal.id).map((e) => <span key={e.id}>{ACTION_LABEL[e.action] ?? e.action} {dealDateLabel(e.at.slice(0, 10))}</span>)}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {d?.ready ? <DealDialog open={open} onOpenChange={setOpen} rentalId={rentalId} charges={d.charges} approvers={d.approvers} onSaved={() => void refresh()} /> : null}
    </SectionCard>
  );
}
