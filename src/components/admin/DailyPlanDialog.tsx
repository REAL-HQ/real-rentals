import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ModalShell, ModalHeader, ModalBody, ModalFooter } from "@/components/admin/modal";
import { clearRentalDailyPlan, saveRentalDailyPlan } from "@/lib/ops-automation.functions";
import { etToday } from "@/lib/money-rules";
import { DatePickerInput } from "@/components/ui/date-picker-input";

export function DailyPlanDialog({
  rentalId,
  dailyRate,
  startsOn,
  onClose,
  onSaved,
}: {
  rentalId: string;
  dailyRate: number | null;
  startsOn: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const save = useServerFn(saveRentalDailyPlan);
  const clear = useServerFn(clearRentalDailyPlan);
  const [rate, setRate] = useState(dailyRate != null ? String(dailyRate) : "50");
  const [start, setStart] = useState(startsOn ?? etToday());
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await save({ data: { rentalId, dailyRate: Number(rate), startsOn: start, endsOn: end || null, note: note || null } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success("Daily Plan Saved");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const clearPlan = async () => {
    setBusy(true);
    try {
      const r = await clear({ data: { rentalId } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success("Weekly Restored");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not clear.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="sm" label="Daily Plan">
      <ModalHeader title="Daily Plan" subtitle="Staff only. Public pages stay weekly." onClose={onClose} />
      <ModalBody>
        <div className="space-y-3">
          <label className="block text-sm">
            Daily Rate
            <input type="number" min="1" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            Starts On
            <DatePickerInput type="date" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            Ends On
            <DatePickerInput type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            Note
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
        </div>
      </ModalBody>
      <ModalFooter>
        {dailyRate != null && (
          <button type="button" disabled={busy} onClick={() => void clearPlan()} className="h-9 px-3 rounded-lg border border-[#E4E4E8] bg-white text-sm">Weekly</button>
        )}
        <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg border border-[#E4E4E8] bg-white text-sm">Cancel</button>
        <button type="button" disabled={busy} onClick={() => void submit()} className="h-9 px-3 rounded-lg bg-[#111114] text-white text-sm disabled:opacity-50">Save</button>
      </ModalFooter>
    </ModalShell>
  );
}
