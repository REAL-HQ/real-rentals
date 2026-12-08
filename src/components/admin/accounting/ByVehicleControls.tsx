import { useState } from "react";
import { ChevronLeft, ChevronRight, Target } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VEHICLE_VIEWS, type VehicleTableView } from "@/lib/by-vehicle-period";
import { NET_GOAL_MAX } from "@/lib/fixed-costs";
import { saveNetGoal } from "@/lib/fixed-costs.functions";

/** Day | Week | Month | Year for the By Vehicle table: the flat switch Earnings > History uses. */
export function VehicleViewSwitch({ view, onChange }: { view: VehicleTableView; onChange: (view: VehicleTableView) => void }) {
  return (
    <div role="tablist" aria-label="By Vehicle View" data-testid="pnl-car-view" className="inline-flex h-9 shrink-0 items-center rounded-lg bg-[#F0F0F2] p-0.5">
      {VEHICLE_VIEWS.map((item) => {
        const selected = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`pnl-car-view-${item.id}`}
            onClick={() => onChange(item.id)}
            className={`h-8 rounded-md px-3 text-[12px] font-medium ${selected ? "bg-[#111114] text-white" : "bg-transparent text-[#3C3C43] hover:bg-white"}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** Previous and next day or week, with the one in view between them. Next is off once the next one has not started. */
export function VehicleDateStepper({ label, unit, onPrev, onNext }: { label: string; unit: "Day" | "Week"; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  const btn = "grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE] disabled:opacity-40";
  return (
    <div className="inline-flex shrink-0 items-center gap-1.5" data-testid="pnl-car-stepper">
      <button type="button" className={btn} onClick={onPrev ?? undefined} disabled={!onPrev} aria-label={`Previous ${unit}`} data-testid="pnl-car-prev"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
      <span className="min-w-[8.5rem] text-center text-[13px] font-medium tabular-nums text-[#111114]" data-testid="pnl-car-date">{label}</span>
      <button type="button" className={btn} onClick={onNext ?? undefined} disabled={!onNext} aria-label={`Next ${unit}`} data-testid="pnl-car-next"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}

/** The typed goal in dollars, or null when it is not a usable amount. */
export function parseGoalInput(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 && value <= NET_GOAL_MAX ? value : null;
}

/**
 * Owner only: the one fleet-wide monthly net goal per car. Saved through saveNetGoal (Owner checked
 * on the server, app_settings, audit logged). `onSaved` lets the table recalculate at once.
 */
export function NetGoalButton({ goal, onSaved }: { goal: number; onSaved: (goal: number) => void }) {
  const save = useServerFn(saveNetGoal);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const value = parseGoalInput(text);
  const submit = async () => {
    if (value == null || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await save({ data: { goal: value } });
      onSaved(result.goal);
      setOpen(false);
    } catch (error: unknown) {
      setProblem(error instanceof Error ? error.message : "The goal could not be saved");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setText(String(goal)); setProblem(null); } }}>
      <PopoverTrigger asChild>
        <button type="button" data-testid="pnl-car-goal-button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#EDEDF0] bg-white px-3 text-[13px] font-medium text-[#111114]">
          <Target className="h-4 w-4" aria-hidden="true" />
          Goal
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(18rem,calc(100vw-2rem))] border-[#EDEDF0] bg-white p-4 text-[#111114] shadow-lg" data-testid="pnl-car-goal-popover">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="block text-[13px] font-medium" htmlFor="pnl-car-goal-input">Monthly net goal per car</label>
          <div className="flex h-9 items-center rounded-lg border border-[#EDEDF0] bg-white px-3 focus-within:border-[#111114]">
            <span className="text-sm text-[#55555E]">$</span>
            <input id="pnl-car-goal-input" data-testid="pnl-car-goal-input" inputMode="decimal" autoFocus value={text} onChange={(event) => setText(event.target.value)} className="h-full w-full bg-transparent pl-1 text-sm tabular-nums outline-hidden" aria-invalid={text !== "" && value == null ? true : undefined} />
          </div>
          {problem ? <p className="text-[12px] text-[#D03020]" data-testid="pnl-car-goal-problem">{problem}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg border border-[#EDEDF0] bg-white px-3 text-[13px] font-medium" data-testid="pnl-car-goal-cancel">Cancel</button>
            <button type="submit" disabled={value == null || busy} className="h-9 rounded-lg bg-[#D03020] px-4 text-[13px] font-medium text-white disabled:opacity-50" data-testid="pnl-car-goal-save">Save</button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
