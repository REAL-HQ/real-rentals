import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { saveSpareTrackers } from "@/lib/spare-trackers.functions";
import { SPARE_TRACKERS_MAX } from "@/lib/tracker-health";

/** Spare GPS Trackers count on the Vehicles list. Click to change it (team only, display only). */
export function SpareTrackersPill({ count, onSaved }: { count: number; onSaved: () => void }) {
  const save = useServerFn(saveSpareTrackers);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(count));
  const [busy, setBusy] = useState(false);
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= SPARE_TRACKERS_MAX;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await save({ data: { count: n } });
      toast.success(`Spare GPS Trackers set to ${n}`);
      setOpen(false);
      onSaved();
    } catch (e: any) {
      toast.error(String(e?.message ?? "Could not save"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setValue(String(count)); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="spare-trackers"
          data-count={count}
          aria-label="Change Spare GPS Trackers"
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#EDEDF0] bg-white px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#1D4ED8]" />
          Spare GPS Trackers
          <span className="font-medium text-foreground">{count}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-3">
        <form
          className="space-y-2"
          onSubmit={(e) => { e.preventDefault(); void submit(); }}
        >
          <label htmlFor="spare-trackers-input" className="block text-xs font-medium text-foreground">Spare GPS Trackers</label>
          <input
            id="spare-trackers-input"
            data-testid="spare-trackers-input"
            type="number"
            inputMode="numeric"
            min={0}
            max={SPARE_TRACKERS_MAX}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm tabular-nums"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground">Cancel</button>
            <button type="submit" disabled={!valid || busy} className="h-7 rounded-md bg-foreground px-3 text-xs font-medium text-background disabled:opacity-50">{busy ? "Saving" : "Save"}</button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
