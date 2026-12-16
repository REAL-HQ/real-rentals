import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { HelpTip } from "./accounting/HelpTip";
import { approveDealStripe, getDealStripe, type DealStripeView } from "@/lib/deals.functions";

// Stripe Changes on a deal (DESIGN.md section 4): the list waiting for approval, and the owner's Approve.
// Staff only; never shown to renters.

const SYNC_LABEL: Record<string, string> = { pending_approval: "Waiting", approved: "Approved", applied: "Applied", failed: "Failed", not_needed: "None" };

export function DealStripeChanges({ dealId, onDone }: { dealId: string; onDone?: () => void }) {
  const load = useServerFn(getDealStripe);
  const approve = useServerFn(approveDealStripe);
  const [v, setV] = useState<DealStripeView | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => { void load({ data: { dealId } }).then(setV).catch(() => setV(null)); }, [load, dealId]);
  useEffect(refresh, [refresh]);
  if (!v || !v.plan || (!v.plan.actions.length && !v.plan.warnings.length)) return null;
  async function run() {
    setBusy(true);
    try {
      const r = await approve({ data: { dealId } });
      if (r.ok) toast.success("Stripe changes applied."); else toast.error(r.error ?? "A Stripe change failed.");
      refresh();
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not apply the Stripe changes.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 rounded-lg bg-[#F7F7F8] p-2 text-[13px]" data-testid="deal-stripe-changes">
      <div className="flex items-center gap-2">
        <strong>Stripe Changes</strong>
        <HelpTip label="Stripe Changes" help="These run in Stripe only after the owner approves them." />
        <span className="text-[12px] text-[#55555E]">{SYNC_LABEL[v.sync] ?? v.sync}</span>
        {v.canApprove ? (
          <button type="button" disabled={busy} className="ml-auto rounded-lg bg-[#111114] px-3 py-1 text-[12px] font-medium text-white disabled:opacity-40" onClick={() => void run()}>Approve</button>
        ) : null}
      </div>
      <ul className="mt-1 list-disc pl-5">{v.plan.actions.map((a) => <li key={a.idempotencyKey}>{a.label}</li>)}</ul>
      {v.plan.warnings.length ? <ul className="mt-1 list-disc pl-5 text-[#B45309]">{v.plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
      {!v.switchOn && v.sync === "pending_approval" ? <p className="mt-1 text-[12px] text-[#55555E]">Stripe changes for deals are turned off.</p> : null}
    </div>
  );
}
