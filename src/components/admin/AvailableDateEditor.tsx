import { useEffect, useState } from "react";
import { PopoverContent } from "@/components/ui/popover";
import { easternTodayIso } from "@/lib/listing-availability";
import { availableChoiceStartDay } from "@/lib/available-choice";

export type AvailableDateSave = {
  /** day = picked date (YYYY-MM-DD), null = clear the future date. */
  onSave: (day: string | null) => Promise<{ ok: true } | { ok: false; error: string }>;
  busy?: boolean;
};

/**
 * The one Available date box, shared by the Vehicles list, the Cards view and
 * the profile editor. Starts on today (Eastern time), or on the car's future
 * date when one is set. Today makes the car Available now; a later day sets
 * "Available: Tue, Jan 5". Clear removes a future date.
 */
export function AvailableDateEditor({
  id,
  availableFrom,
  save,
  onDone,
  inline = false,
}: {
  id: string;
  availableFrom: unknown;
  save: AvailableDateSave;
  onDone: () => void;
  /** Render the box itself (inside the profile editor) instead of a popover. */
  inline?: boolean;
}) {
  const today = easternTodayIso();
  const current = typeof availableFrom === "string" ? availableFrom.slice(0, 10) : "";
  const hasFuture = !!current && current > today;
  const start = availableChoiceStartDay(current, today);
  const [day, setDay] = useState(start);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDay(start); setError(null); }, [start]);
  const run = async (next: string | null) => {
    setError(null);
    const r = await save.onSave(next);
    if (r.ok) onDone();
    else setError(r.error);
  };
  const past = !!day && day < today;
  const body = (
    <>
      <label htmlFor={`av-${id}`} className="mb-1 block text-xs font-medium text-muted-foreground">Available</label>
      <input
        id={`av-${id}`}
        type="date"
        value={day}
        min={today}
        onChange={(e) => setDay(e.target.value)}
        aria-invalid={error || past ? true : undefined}
        className={`h-9 w-full rounded-md border bg-white px-2 text-sm ${error || past ? "border-[#DC2626]" : "border-border"}`}
        data-testid="available-date-input"
      />
      {error ? <p role="alert" className="mt-1.5 text-[11px] font-medium text-[#DC2626]">{error}</p> : null}
      <div className="mt-3 flex items-center justify-between gap-2">
        {hasFuture ? (
          <button type="button" disabled={save.busy} onClick={() => void run(null)} className="h-8 rounded-md border border-[#D6D6DB] bg-white px-3 text-[12px] font-medium text-[#111114] hover:bg-[#FAFAFB] disabled:opacity-50" data-testid="available-date-clear">
            Clear
          </button>
        ) : <span />}
        <button type="button" disabled={save.busy || !day || past} onClick={() => void run(day)} className="h-8 rounded-md bg-[#D03020] px-3 text-[12px] font-semibold text-white hover:bg-[#B52818] disabled:opacity-50" data-testid="available-date-save">
          {save.busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );
  if (inline) {
    return (
      <div className="mt-2 w-64 max-w-full rounded-md border border-border bg-white p-3 text-foreground shadow-sm" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} data-testid="available-from-editor">
        {body}
      </div>
    );
  }
  return (
    <PopoverContent
      align="start"
      collisionPadding={8}
      className="w-64 bg-white p-3 text-foreground"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onOpenAutoFocus={(e) => {
        // Land in the date field without scrolling the page.
        e.preventDefault();
        const el = document.getElementById(`av-${id}`);
        el?.focus({ preventScroll: true });
      }}
      data-testid="available-from-editor"
    >
      {body}
    </PopoverContent>
  );
}
