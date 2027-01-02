import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ModalShell, ModalHeader, ModalBody, ModalFooter } from "@/components/admin/modal";
import { oneClickRepo } from "@/lib/ops-automation.functions";
import { etToday } from "@/lib/money-rules";
import { invalidateLedger } from "@/lib/ledger-refresh";
import { DatePickerInput } from "@/components/ui/date-picker-input";

export function OneClickRepoDialog({
  rentalId,
  onClose,
  onSaved,
}: {
  rentalId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const run = useServerFn(oneClickRepo);
  const [repoDate, setRepoDate] = useState(etToday());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await run({ data: { rentalId, repoDate, note: note || null, vehicleStatus: "maintenance" } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(`Repo saved. Recovery fee $${r.recoveryFee.amount.toFixed(2)}.`);
      invalidateLedger();
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the repo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="sm" label="Repo">
      <ModalHeader title="Repo" subtitle="Adds the recovery fee, closes Stripe rent, blacklists, and moves the balance to Collections." onClose={onClose} />
      <ModalBody>
        <div className="space-y-3">
          <label className="block text-sm">
            Repo Date
            <DatePickerInput type="date" value={repoDate} onChange={(e) => setRepoDate(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
          <label className="block text-sm">
            Note
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm" />
          </label>
        </div>
      </ModalBody>
      <ModalFooter>
        <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg border border-[#E4E4E8] bg-white text-sm">Cancel</button>
        <button type="button" disabled={busy} onClick={() => void submit()} className="h-9 px-3 rounded-lg bg-[#D03020] text-white text-sm disabled:opacity-50">Repo</button>
      </ModalFooter>
    </ModalShell>
  );
}
