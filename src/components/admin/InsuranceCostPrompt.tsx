import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FIXED_COST_FREQUENCIES, FREQUENCY_LABELS, type FixedCostFrequency } from "@/lib/fixed-costs";
import { saveFixedCost } from "@/lib/fixed-costs.functions";
import { getInsuranceCostPrompt, skipInsuranceCost, type InsurancePromptResponse } from "@/lib/insurance-cost-sync.functions";
import { announceReminderChanged, INSURANCE_COPY as C, INSURANCE_PROMPT_EVENT, REASON_LABELS, type InsuranceChangeReason, type InsurancePromptDetail } from "@/lib/insurance-cost-sync";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type Ready = Extract<InsurancePromptResponse, { status: "ok" }>;
export type InsurancePromptValue = Open;
type Open = { prompt: Ready; reason: InsuranceChangeReason; amount: string; frequency: FixedCostFrequency; nextDueOn: string; notes: string };

/**
 * The optional insurance cost prompt (Dolmar t905u). Mounted once on /admin.
 * It listens for requestInsurancePrompt() after a vehicle swap, a car switch
 * or an insurance upload, which are already saved by then, so it can never
 * hold them up. The Owner may enter the new cost or Skip; closing the window
 * is a Skip. Other staff get a reminder opened for them. Skip leaves a
 * reminder on Fixed Costs and the renter's profile.
 */
export function InsuranceCostPromptHost() {
  const load = useServerFn(getInsuranceCostPrompt);
  const skip = useServerFn(skipInsuranceCost);
  const save = useServerFn(saveFixedCost);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const settled = useRef(false);

  const remind = useCallback(async (rentalId: string, reason: InsuranceChangeReason) => {
    try {
      await skip({ data: { rentalId, reason } });
      announceReminderChanged();
      toast.message(C.reminderAdded, { description: "Add the insurance cost later on Fixed Costs." });
    } catch {
      // Check Policy still shows on Fixed Costs from the change itself.
    }
  }, [skip]);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      const detail = (e as CustomEvent<InsurancePromptDetail>).detail;
      if (!detail || (!detail.rentalId && !detail.applicationId)) return;
      void (async () => {
        let res: InsurancePromptResponse;
        try {
          res = await load({ data: { rentalId: detail.rentalId ?? null, applicationId: detail.applicationId ?? null } });
        } catch {
          return;
        }
        if (res.status !== "ok" || res.notTracked) return;
        if (!res.canEdit) {
          await remind(res.rental.id, detail.reason);
          return;
        }
        settled.current = false;
        setOpen({
          prompt: res,
          reason: detail.reason,
          amount: res.current ? String(res.current.amount) : "",
          frequency: res.current?.frequency ?? "monthly",
          nextDueOn: res.current?.nextDueOn ?? "",
          notes: res.current?.notes ?? "",
        });
      })();
    };
    window.addEventListener(INSURANCE_PROMPT_EVENT, onPrompt);
    return () => window.removeEventListener(INSURANCE_PROMPT_EVENT, onPrompt);
  }, [load, remind]);

  const onSkip = useCallback(async () => {
    if (!open || settled.current) return;
    settled.current = true;
    const { prompt, reason } = open;
    setOpen(null);
    await remind(prompt.rental.id, reason);
  }, [open, remind]);

  const onSave = async () => {
    if (!open) return;
    const amount = Number(open.amount);
    if (open.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) {
      toast.error("Enter An Amount Or Skip");
      return;
    }
    setBusy(true);
    try {
      const cur = open.prompt.current;
      await save({
        data: {
          id: cur?.itemId ?? null,
          kind: "insurance",
          scope: "rental",
          vehicleId: open.prompt.rental.vehicleId,
          rentalId: open.prompt.rental.id,
          label: cur?.label ?? "Renter Policy",
          provider: cur?.provider ?? null,
          amount,
          frequency: open.frequency,
          nextDueOn: open.nextDueOn || null,
          notes: open.notes || null,
        },
      });
      settled.current = true;
      announceReminderChanged();
      toast.success(C.costSaved);
      setOpen(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!open} onOpenChange={(v) => { if (!v) void onSkip(); }}>
      <DialogContent className="bg-white" data-testid="insurance-cost-prompt">
        <DialogHeader>
          <DialogTitle>{C.promptTitle}</DialogTitle>
        </DialogHeader>
        {open ? (
          <InsuranceCostForm value={open} busy={busy} onChange={setOpen} onSkip={() => void onSkip()} onSave={() => void onSave()} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const inputCls = "h-9 w-full rounded-lg border border-[#E4E4E8] bg-white px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#D03020]/30";

/** The prompt's fields and buttons, without loading. Skip is always enabled unless a save is running. */
export function InsuranceCostForm({ value: open, busy, onChange: setOpen, onSkip, onSave }: {
  value: Open;
  busy: boolean;
  onChange: (v: Open) => void;
  onSkip: () => void;
  onSave: () => void;
}) {
  const r = open.prompt.rental;
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <p className="text-[13px] text-[#55555E]">
        {REASON_LABELS[open.reason]}{r.renter ? ` for ${r.renter}` : ""}{r.vehicle?.plate ? ` on ${r.vehicle.plate}` : ""}. The change is already saved.
        {" "}If the new cost is not in yet, Skip and a reminder stays on Fixed Costs and the renter's profile.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="block text-[12px] font-medium text-[#55555E]">{C.amount}</span>
          <input inputMode="decimal" className={inputCls} value={open.amount} onChange={(e) => setOpen({ ...open, amount: e.target.value })} aria-label={C.amount} data-testid="insurance-cost-amount" />
        </label>
        <label className="block space-y-1">
          <span className="block text-[12px] font-medium text-[#55555E]">{C.billed}</span>
          <AppSelect className="w-full" aria-label={C.billed} value={open.frequency} onChange={(e) => setOpen({ ...open, frequency: e.target.value as FixedCostFrequency })}>
            {FIXED_COST_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
          </AppSelect>
        </label>
      </div>
      <label className="block space-y-1">
        <span className="block text-[12px] font-medium text-[#55555E]">{C.dueDate}</span>
        <DatePickerInput type="date" className={inputCls} value={open.nextDueOn} onChange={(e) => setOpen({ ...open, nextDueOn: e.target.value })} aria-label={C.dueDate} />
      </label>
      <label className="block space-y-1">
        <span className="block text-[12px] font-medium text-[#55555E]">{C.notes}</span>
        <input className={inputCls} value={open.notes} maxLength={500} onChange={(e) => setOpen({ ...open, notes: e.target.value })} aria-label={C.notes} />
      </label>
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" disabled={busy} onClick={onSkip} data-testid="insurance-cost-skip" className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] hover:bg-[#F4F4F6] disabled:opacity-50">{C.skip}</button>
        <button type="submit" disabled={busy} data-testid="insurance-cost-save" className="h-9 rounded-full bg-[#D03020] px-4 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{C.save}</button>
      </div>
    </form>
  );
}
