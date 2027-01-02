import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { updateRentalStartDate } from "@/lib/rental-start-date.functions";
import { fmtDate } from "@/lib/date-format";
import { DatePickerInput } from "@/components/ui/date-picker-input";

const inputCls = "h-9 w-full rounded-md border border-[#E5E5EA] bg-white px-3 text-sm text-[#111114]";

/** Start Date edit, shown only before the agreement is sent. */
export function StartDateControl({
  applicationId,
  rentalId,
  value,
  canEdit,
  onSaved,
}: {
  applicationId: string;
  rentalId?: string | null;
  value: string | null;
  canEdit: boolean;
  onSaved?: (startDate: string) => void;
}) {
  const save = useServerFn(updateRentalStartDate);
  const [draft, setDraft] = useState(value ?? "");
  const [busy, setBusy] = useState(false);

  if (!canEdit) {
    return <span>{value ? fmtDate(value) : "Not Recorded"}</span>;
  }

  async function commit() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft) || draft === (value ?? "")) return;
    setBusy(true);
    try {
      const r = await save({ data: { applicationId, rentalId: rentalId ?? null, startDate: draft } });
      onSaved?.(r.startDate);
      toast.success("Start Date Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save Start Date");
    } finally {
      setBusy(false);
    }
  }

  return (
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground">Start Date</span>
      <DatePickerInput
        type="date"
        aria-label="Start Date"
        className={inputCls}
        value={draft}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
      />
    </label>
  );
}
