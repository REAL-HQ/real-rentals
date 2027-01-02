import { useEffect, useRef, useState } from "react";
import { Popover, PopoverAnchor } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { Field } from "./VehicleProfileFields";
import { planAvailableChoice } from "@/lib/available-choice";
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
  startToday = false,
}: {
  id: string;
  availableFrom: unknown;
  save: AvailableDateSave;
  onDone: () => void;
  /** Render the box itself (inside the profile editor) instead of a popover. */
  inline?: boolean;
  /** Start on today even when the car has a future date (profile Status dropdown). */
  startToday?: boolean;
}) {
  const today = easternTodayIso();
  const current = typeof availableFrom === "string" ? availableFrom.slice(0, 10) : "";
  const hasFuture = !!current && current > today;
  const start = startToday ? today : availableChoiceStartDay(current, today);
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

/**
 * Profile editors (Edit Vehicle and the Identity section): the Status dropdown.
 * Choosing Available, even when the car is already Available, does not change
 * the status. It opens the shared date box, starting on today, once the
 * dropdown has finished closing. The choice goes into the form's unsaved
 * edits and is saved with the form's Save Changes.
 */
export function StatusChoiceWithAvailable({
  id,
  value,
  availableFrom,
  options,
  onChange,
  onApply,
  hint,
  error,
}: {
  id: string;
  value: string;
  availableFrom: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
  onApply: (status: string | null, from: string | null) => void;
  hint?: string;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const pending = useRef(false);
  const [opens, setOpens] = useState(0);
  return (
    <Field label="Status" hint={hint} error={error}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div>
            <Select
              value={value}
              onValueChange={(v) => {
                if (v === "available") {
                  pending.current = true;
                  return;
                }
                onChange(v);
              }}
            >
              <SelectTrigger
                data-testid="profile-status-select"
                className={`h-9 w-full rounded-md border bg-white px-2.5 text-[13px] text-[#111114] shadow-none focus:ring-0 ${
                  error ? "border-[#D03020]" : "border-[#EDEDF0] focus:border-[#D03020]"
                }`}
              >
                <SelectValue placeholder="" />
              </SelectTrigger>
              <SelectContent
                onCloseAutoFocus={(e) => {
                  if (!pending.current) return;
                  pending.current = false;
                  // Keep focus from jumping back to the trigger, which would close the date box.
                  e.preventDefault();
                  setOpens((n) => n + 1);
                  setOpen(true);
                }}
              >
                {options.map((o) => (
                  <SelectItem
                    key={o.value}
                    value={o.value}
                    className="text-[13px] text-popover-foreground hover:bg-[#F5F5F7] focus:bg-[#F5F5F7] data-[highlighted]:bg-[#F5F5F7]"
                    // Picking Available when it is already the status fires no change, so catch the pick itself.
                    onPointerUp={o.value === "available" ? () => { pending.current = true; } : undefined}
                    onKeyDown={o.value === "available" ? (e) => { if (e.key === "Enter" || e.key === " ") pending.current = true; } : undefined}
                  >
                    <VehicleStatusBadge status={o.value} label={o.label} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </PopoverAnchor>
        <AvailableDateEditor
          key={opens}
          id={`profile-${id}`}
          availableFrom={availableFrom || null}
          startToday
          save={{
            onSave: async (next) => {
              const plan = planAvailableChoice({ status: value, available_from: availableFrom || null }, next, easternTodayIso());
              if (!plan.ok) return { ok: false, error: plan.error };
              onApply(plan.values.status ?? null, plan.values.available_from);
              return { ok: true };
            },
          }}
          onDone={() => setOpen(false)}
        />
      </Popover>
    </Field>
  );
}
