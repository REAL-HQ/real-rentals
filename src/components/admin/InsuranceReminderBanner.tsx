import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import type { InsuranceFollowUp } from "@/lib/insurance-cost-sync";
import { closeInsuranceReminder, getRenterInsuranceReminder, type RenterInsuranceReminder } from "@/lib/insurance-cost-sync.functions";
import { announceReminderChanged, followUpLine, INSURANCE_COPY as C, INSURANCE_REMINDER_CHANGED_EVENT, RENTER_INSURANCE_HREF } from "@/lib/insurance-cost-sync";

/**
 * Renter profile: shows when this renter's insurance cost needs a look (a
 * Skip reminder, or the car or policy changed after the cost was saved).
 * No amounts here. Owner gets Add Cost; Manager and up can Dismiss or mark
 * No Insurance to stop tracking it. Never says the renter is insured.
 */
export function InsuranceReminderBanner({ applicationId, canClose, isOwner }: { applicationId: string; canClose: boolean; isOwner: boolean }) {
  const load = useServerFn(getRenterInsuranceReminder);
  const close = useServerFn(closeInsuranceReminder);
  const [res, setRes] = useState<RenterInsuranceReminder | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    load({ data: { applicationId } }).then(setRes).catch(() => setRes(null));
  }, [load, applicationId]);
  useEffect(() => {
    refresh();
    window.addEventListener(INSURANCE_REMINDER_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(INSURANCE_REMINDER_CHANGED_EVENT, refresh);
  }, [refresh]);
  if (!res || res.status !== "ok") return null;
  const f = res.followUp;
  const act = async (action: "dismiss" | "no_insurance") => {
    setBusy(true);
    try {
      await close({ data: { rentalId: f.rentalId, action } });
      announceReminderChanged();
      toast.success(action === "dismiss" ? "Reminder Dismissed" : "Insurance Not Tracked");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };
  return <InsuranceReminderBannerView followUp={f} plate={res.plate} canClose={canClose} isOwner={isOwner} busy={busy} onAct={(a) => void act(a)} />;
}

/** The banner itself, without loading. */
export function InsuranceReminderBannerView({ followUp, plate, canClose, isOwner, busy, onAct }: {
  followUp: InsuranceFollowUp;
  plate: string | null;
  canClose: boolean;
  isOwner: boolean;
  busy: boolean;
  onAct: (action: "dismiss" | "no_insurance") => void;
}) {
  return (
    <div role="status" data-testid="insurance-reminder-banner" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F2C94C] bg-[#FFF8E1] px-4 py-2.5 text-[13px] text-[#5C4A00]">
      <span>
        <span className="font-semibold">{followUpLine(followUp)}</span>
        {plate ? ` · ${plate}` : ""}. Add the updated insurance cost when it is in.
      </span>
      <span className="flex flex-wrap gap-2">
        {isOwner ? <a href={RENTER_INSURANCE_HREF} className="inline-flex h-7 items-center rounded-full bg-[#D03020] px-3 text-[12px] font-semibold text-white hover:bg-[#B5281A]">{C.addCost}</a> : null}
        {canClose ? (
          <>
            <button type="button" disabled={busy} onClick={() => onAct("dismiss")} data-testid="insurance-reminder-dismiss" className="h-7 rounded-full border border-[#E4E4E8] bg-white px-3 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50">{C.dismiss}</button>
            <button type="button" disabled={busy} onClick={() => onAct("no_insurance")} data-testid="insurance-reminder-none" className="h-7 rounded-full border border-[#E4E4E8] bg-white px-3 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50">{C.noInsurance}</button>
          </>
        ) : null}
      </span>
    </div>
  );
}
