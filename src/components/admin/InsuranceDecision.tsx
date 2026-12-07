import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ShieldOff } from "lucide-react";
import { ModalBody, ModalButton, ModalFooter, ModalHeader, ModalShell } from "./modal";
import { AppSelect } from "@/components/ui/app-select";
import { clearInsuranceDecision, getInsuranceDecision, setInsuranceDeclined } from "@/lib/insurance-decision.functions";
import {
  checkInsuranceDeclineReason,
  insuranceDeclinedLabel,
  INSURANCE_DECLINE_REASON_MAX,
  type InsuranceDecidedBy,
  type InsuranceDecision,
} from "@/lib/insurance-decision";
import { fmtDateTime } from "@/lib/date-format";

const input = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm";

/**
 * Record "Insurance Declined / No Insurance" for a renter (Manager or Owner).
 * Saves one audit entry. It never verifies insurance, refunds a fee, charges
 * anyone, changes a reservation or starts a rental.
 */
export function InsuranceDeclineDialog({ open, onOpenChange, applicationId, rentalId, driverName, onSaved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  applicationId: string;
  rentalId?: string | null;
  driverName: string | null;
  onSaved: (decision: InsuranceDecision) => void;
}) {
  const save = useServerFn(setInsuranceDeclined);
  const [decidedBy, setDecidedBy] = useState<InsuranceDecidedBy>("renter");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const check = checkInsuranceDeclineReason(reason);
  const submit = async () => {
    if (!check.ok) return;
    setBusy(true);
    try {
      const res = await save({ data: { applicationId, rentalId: rentalId ?? null, decidedBy, reason: check.reason } });
      toast.success(insuranceDeclinedLabel(res.decision));
      onOpenChange(false);
      setReason("");
      onSaved(res.decision);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save The Insurance Decision");
    } finally {
      setBusy(false);
    }
  };
  if (!open) return null;
  const close = () => { if (!busy) onOpenChange(false); };
  return (
    <ModalShell onClose={close} size="sm" label="Insurance Declined">
      <ModalHeader title="Insurance Declined" subtitle={driverName ?? "Renter"} onClose={close} />
      <ModalBody className="space-y-3">
        <p className="text-sm text-[#55555E]">
          Records that this renter is renting without insurance. The insurance steps stop showing as missing. Nothing is verified, charged or refunded, and the rental does not start.
        </p>
        <div>
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="insurance-decided-by">Decided By</label>
          <AppSelect id="insurance-decided-by" className={input} value={decidedBy} onChange={(e) => setDecidedBy(e.target.value === "company" ? "company" : "renter")} data-testid="insurance-decided-by">
            <option value="renter">Renter</option>
            <option value="company">Company</option>
          </AppSelect>
        </div>
        <div>
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="insurance-decline-reason">Reason</label>
          <textarea id="insurance-decline-reason" className={input} rows={3} maxLength={INSURANCE_DECLINE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="insurance-decline-reason" />
        </div>
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={close}>Cancel</ModalButton>
        <ModalButton variant="primary" onClick={() => void submit()} disabled={busy || !check.ok}>Save Decision</ModalButton>
      </ModalFooter>
    </ModalShell>
  );
}

/** Driver profile card: shows the decision on record and lets a Manager or Owner set or remove it. */
export function InsuranceDecisionCard({ applicationId, driverName, canDecide, onChanged }: {
  applicationId: string;
  driverName: string | null;
  canDecide: boolean;
  onChanged?: () => void;
}) {
  const load = useServerFn(getInsuranceDecision);
  const clear = useServerFn(clearInsuranceDecision);
  const [decision, setDecision] = useState<InsuranceDecision | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    void load({ data: { applicationId } })
      .then((r) => { if (!cancelled) { setDecision(r.decision); setLoaded(true); } })
      .catch(() => { if (!cancelled) { setDecision(null); setLoaded(true); } });
    return () => { cancelled = true; };
  }, [applicationId, load]);

  const onClear = async () => {
    const reason = window.prompt("Why is this decision being removed? Saved in the audit log.")?.trim();
    if (!reason) return;
    setBusy(true);
    try {
      await clear({ data: { applicationId, reason } });
      setDecision(null);
      toast.success("Insurance Decision Removed");
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Remove The Insurance Decision");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-white" data-testid="insurance-decision">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <ShieldOff className="h-4 w-4 text-muted-foreground" />
        <div className="text-sm font-semibold">Insurance Decision</div>
        <span className="ml-2 inline-flex items-center rounded-full border border-[#EDEDF0] bg-[#FAFAFB] px-2 py-0.5 text-[10px] font-semibold text-[#55555E]" data-testid="insurance-decision-status">
          {!loaded ? "Loading" : decision ? insuranceDeclinedLabel(decision) : "None Recorded"}
        </span>
      </div>
      <div className="space-y-2 p-4">
        {decision ? (
          <p className="text-[12px] text-[#55555E]">
            {decision.reason}
            {decision.at ? ` · ${fmtDateTime(decision.at)}` : ""}
            {decision.byEmail ? ` · ${decision.byEmail}` : ""}
          </p>
        ) : (
          <p className="text-[12px] text-[#55555E]">
            Use this when the renter, or the company, decides the rental goes ahead without insurance. It is a recorded choice, not a verification.
          </p>
        )}
        {canDecide && loaded && !decision ? (
          <button type="button" className="text-xs font-medium text-[#D03020] hover:underline" onClick={() => setOpen(true)}>
            Mark Insurance Declined
          </button>
        ) : null}
        {canDecide && decision ? (
          <button type="button" disabled={busy} className="text-xs font-medium text-[#55555E] hover:underline disabled:opacity-50" onClick={() => void onClear()}>
            {busy ? "Saving…" : "Remove Decision"}
          </button>
        ) : null}
        {!canDecide ? <p className="text-[11px] text-muted-foreground">Only A Manager Or Admin Can Change This.</p> : null}
      </div>
      {open ? (
        <InsuranceDeclineDialog
          open={open}
          onOpenChange={setOpen}
          applicationId={applicationId}
          driverName={driverName}
          onSaved={(d) => { setDecision(d); onChanged?.(); }}
        />
      ) : null}
    </div>
  );
}
