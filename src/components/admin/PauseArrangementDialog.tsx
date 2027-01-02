import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ModalShell, ModalHeader, ModalBody, ModalFooter } from "@/components/admin/modal";
import { pauseArrangement, resumeArrangement } from "@/lib/ops-automation.functions";
import { etToday } from "@/lib/money-rules";
import { DatePickerInput } from "@/components/ui/date-picker-input";

export function PauseArrangementDialog({
  rentalId,
  paused,
  resumeOn,
  onClose,
  onSaved,
}: {
  rentalId: string;
  paused: boolean;
  resumeOn: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const pause = useServerFn(pauseArrangement);
  const resume = useServerFn(resumeArrangement);
  const [date, setDate] = useState(resumeOn ?? "");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = paused
        ? await resume({ data: { rentalId } })
        : await pause({ data: { rentalId, resumeOn: date, reason: reason || null, notes: notes || null } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(paused ? "Resumed" : "Paused");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="sm" label={paused ? "Resume" : "Pause"}>
      <ModalHeader title={paused ? "Resume" : "Pause"} subtitle={paused ? "Clears Stripe, the due date, and reminders." : "Updates Stripe, the due date, and reminders together."} onClose={onClose} />
      <ModalBody>
        {paused ? (
          <p className="text-sm text-[#55555E]">Resume now{resumeOn ? ` (was set for ${resumeOn})` : ""}.</p>
        ) : (
          <div className="space-y-3">
            <label className="block text-sm">
              Resume Date
              <DatePickerInput type="date" min={etToday()} value={date} onChange={(e) => setDate(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              Reason
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              Notes
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={3} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
            </label>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg border border-[#E4E4E8] bg-white text-sm">Cancel</button>
        <button type="button" disabled={busy || (!paused && !date)} onClick={() => void submit()} className="h-9 px-3 rounded-lg bg-[#111114] text-white text-sm disabled:opacity-50">
          {paused ? "Resume" : "Pause"}
        </button>
      </ModalFooter>
    </ModalShell>
  );
}
