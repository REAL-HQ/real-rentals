import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, Circle, Link as LinkIcon, RotateCcw } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { copyRenewalLink, getNewRentalState, startNewRental } from "@/lib/returning-renter.functions";
import { overrideReasonProblem, type ChecklistStep, type NewRentalBlocker } from "@/lib/returning-renter";
import type { NewRentalState } from "@/lib/returning-renter.server";
import { fmtDate } from "@/lib/date-format";
import { useDnc } from "@/components/admin/DncGuard";
import { LinkedVehicleCell } from "@/components/admin/VehicleCell";

const primary =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-[#111114] px-3 text-[12px] font-medium text-white hover:bg-[#2A2A30] disabled:opacity-50";
const secondary =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E2E6] bg-white px-3 text-[12px] font-medium text-[#111114] hover:bg-[#F4F4F6] disabled:opacity-50";

export type NewRentalCardViewProps = {
  state: Pick<NewRentalState, "eligibility" | "newRentalStartedAt" | "original" | "checklist" | "vehicleId">;
  isManager: boolean;
  busy?: boolean;
  onStart: () => void;
  onCopyLink: () => void;
  /** Swappable for screenshots (no server). */
  renderVehicle?: (vehicleId: string) => React.ReactNode;
};

/** Pure view: button, blockers, checklist. The container below wires the server. */
export function NewRentalCardView({ state, isManager, busy, onStart, onCopyLink, renderVehicle }: NewRentalCardViewProps) {
  const { eligibility, checklist } = state;
  const showButton = isManager && !eligibility.inProgress && (eligibility.eligible || eligibility.overridable);
  if (!eligibility.inProgress && !showButton) return null;
  return (
    <section data-testid="new-rental-card" className="rounded-xl border border-[#EDEDF0] bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <RotateCcw className="h-4 w-4 text-[#9A9AA3]" aria-hidden="true" />
        <h3 className="text-[13px] font-semibold text-[#111114]">Returning</h3>
        {state.original.approvedAt ? (
          <span className="rounded-full bg-[#F4F4F6] px-2 py-0.5 text-[11px] text-[#55555E]">
            Approved {fmtDate(state.original.approvedAt)}
          </span>
        ) : null}
        <div className="ml-auto flex flex-wrap gap-2">
          {showButton ? (
            <button type="button" className={primary} disabled={busy} onClick={onStart} data-testid="new-rental-start">
              New Rental
            </button>
          ) : null}
          {eligibility.inProgress && isManager ? (
            <button type="button" className={secondary} disabled={busy} onClick={onCopyLink} data-testid="new-rental-copy-link">
              <LinkIcon className="h-3.5 w-3.5" /> Copy Link
            </button>
          ) : null}
        </div>
      </div>
      {showButton && !eligibility.eligible ? (
        <p className="mt-2 text-[12px] text-[#8A5A00]">Override Needed: {eligibility.blockers.map((b) => b.label).join(", ")}</p>
      ) : null}
      {eligibility.inProgress && checklist ? (
        <ol className="mt-3 divide-y divide-[#F0F0F2]" data-testid="new-rental-checklist">
          {state.newRentalStartedAt ? (
            <li className="pb-2 text-[12px] text-[#9A9AA3]">Started {fmtDate(state.newRentalStartedAt)}</li>
          ) : null}
          {checklist.map((s: ChecklistStep) => (
            <li key={s.key} className="flex items-center gap-2 py-2 text-[13px]">
              {s.done ? <CheckCircle2 className="h-4 w-4 text-[#1E8A4C]" /> : <Circle className="h-4 w-4 text-[#C4C4CC]" />}
              <span className="w-32 font-medium text-[#111114]">{s.label}</span>
              {s.key === "vehicle" && state.vehicleId ? (
                <span className="min-w-0 flex-1">{renderVehicle ? renderVehicle(state.vehicleId) : <LinkedVehicleCell vehicleId={state.vehicleId} />}</span>
              ) : (
                <span className={s.done ? "text-[#1E8A4C]" : "text-[#9A9AA3]"}>{s.detail}</span>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

export function NewRentalOverrideDialog({
  open,
  blockers,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  blockers: NewRentalBlocker[];
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState("");
  const needsReason = blockers.length > 0;
  const problem = needsReason ? overrideReasonProblem(reason) : null;
  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-w-md bg-white">
        <DialogHeader>
          <DialogTitle>New Rental</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm text-[#55555E]">
          <p>Keeps their approval and clears the old car, dates, rate and deposit. Nothing is sent to the renter.</p>
          {needsReason ? (
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-[#111114]">Override Reason</span>
              <span className="mb-1 block text-[12px] text-[#8A5A00]">{blockers.map((b) => b.label).join(", ")}</span>
              <textarea
                className="min-h-[88px] w-full rounded-md border border-[#E2E2E6] bg-white p-2 text-[13px] text-[#111114]"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                data-testid="new-rental-reason"
              />
            </label>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <button type="button" className={secondary} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy || !!problem}
            onClick={() => onConfirm(needsReason ? reason.trim() : null)}
            data-testid="new-rental-confirm"
          >
            Confirm
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Profile card: loads state, starts a New Rental, copies the Renewal link (never sends it). */
export function NewRentalCard({
  applicationId,
  isManager,
  onStarted,
}: {
  applicationId: string;
  isManager: boolean;
  onStarted?: () => void;
}) {
  const load = useServerFn(getNewRentalState);
  const start = useServerFn(startNewRental);
  const copy = useServerFn(copyRenewalLink);
  const { confirmContact } = useDnc();
  const [state, setState] = useState<NewRentalState | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    load({ data: { applicationId } })
      .then(setState)
      .catch(() => setState(null));
  }, [applicationId, load]);
  useEffect(() => refresh(), [refresh]);
  if (!state) return null;
  return (
    <>
      <NewRentalCardView
        state={state}
        isManager={isManager}
        busy={busy}
        onStart={() => setOpen(true)}
        onCopyLink={async () => {
          if (!(await confirmContact({ applicationId }, "Copy A Renewal Link To Send"))) return;
          setBusy(true);
          try {
            const res = await copy({ data: { applicationId } });
            await navigator.clipboard.writeText(res.url).catch(() => {});
            toast.success("Renewal Link Copied");
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could Not Copy The Link");
          } finally {
            setBusy(false);
          }
        }}
      />
      <NewRentalOverrideDialog
        open={open}
        blockers={state.eligibility.eligible ? [] : state.eligibility.blockers}
        busy={busy}
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          setBusy(true);
          try {
            const res = await start({ data: { applicationId, overrideReason: reason } });
            if (!res.ok) throw new Error(res.error);
            toast.success("New Rental Started");
            setOpen(false);
            onStarted?.();
            refresh();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could Not Start");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
