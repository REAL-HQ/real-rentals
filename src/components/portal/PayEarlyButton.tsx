// Driver Portal → Payments: Pay Early for the next autopay week (pay-early.ts).
// Shown only when the server offers it (switch on, weekly autopay, next week not paid).
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { HelpTip } from "@/components/admin/accounting/HelpTip";
import { PAY_EARLY_HELP, PAY_EARLY_LABEL, payEarlyConfirmText, payEarlyDate, type PayEarlyOffer } from "@/lib/pay-early";

type PayResult = { ok: true; autopayMoved: boolean; nextChargeOn: string | null; status: "paid" | "pending" } | { error: string };

export function PayEarlyButton({
  loadOffer, pay, disabled, onPaid,
}: {
  loadOffer: () => Promise<PayEarlyOffer>;
  pay: (o: { dueDate: string; amountCents: number }) => Promise<PayResult>;
  disabled?: boolean;
  onPaid?: () => void;
}) {
  const [offer, setOffer] = useState<PayEarlyOffer | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = () => loadOffer().then(setOffer).catch(() => setOffer(null));
  useEffect(() => { void refresh(); }, []);

  if (!offer || !offer.show) return null;
  const o = offer;
  const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  async function confirm() {
    setBusy(true);
    try {
      const res = await pay({ dueDate: o.dueDate, amountCents: o.amountCents });
      if ("error" in res) throw new Error(res.error);
      if (res.status === "pending") toast.success("Payment submitted. We will confirm it shortly.");
      else toast.success(`Paid for the week of ${payEarlyDate(o.dueDate)}`);
      setOpen(false);
      onPaid?.();
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={disabled || busy}
          className="rounded-lg border border-border bg-white text-sm px-4 py-2 disabled:opacity-50"
        >
          {PAY_EARLY_LABEL}
        </button>
        <HelpTip label={PAY_EARLY_LABEL} help={PAY_EARLY_HELP} />
      </span>
      <AlertDialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{PAY_EARLY_LABEL}</AlertDialogTitle>
            <AlertDialogDescription>{payEarlyConfirmText(o)}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Week</span><span>{payEarlyDate(o.dueDate)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Amount</span><span>{usd(o.amountCents)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Next Charge</span><span>{payEarlyDate(o.nextChargeAfter)}</span></div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void confirm(); }}>
              {busy ? "Charging…" : "Pay Now"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
