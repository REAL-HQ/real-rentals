import { useState } from "react";
import { Target } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { NET_GOAL_MAX } from "@/lib/fixed-costs";
import { saveNetGoal } from "@/lib/fixed-costs.functions";

/** The Goal button's tooltip, its accessible name and the popover's title: one wording. */
export const NET_GOAL_TITLE = "Monthly Net Goal Per Car";

/** The word shown on the button, beside the icon. */
export const NET_GOAL_LABEL = "Goal";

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
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button type="button" data-testid="pnl-car-goal-button" aria-label={NET_GOAL_TITLE} className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#EDEDF0] bg-white px-3 text-[13px] font-medium text-[#111114] hover:border-[#C8C8CE]">
                <Target className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span data-testid="pnl-car-goal-label">{NET_GOAL_LABEL}</span>
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="rounded-lg border-[#D6D6DB] px-3 py-1.5 text-[12.5px] text-[#111114] shadow-lg" data-testid="pnl-car-goal-tip">{NET_GOAL_TITLE}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent align="end" collisionPadding={16} className="w-[min(18rem,calc(100vw-2rem))] border-[#EDEDF0] bg-white p-4 text-[#111114] shadow-lg" data-testid="pnl-car-goal-popover">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="block text-[15px] font-semibold" htmlFor="pnl-car-goal-input" data-testid="pnl-car-goal-title">{NET_GOAL_TITLE}</label>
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
