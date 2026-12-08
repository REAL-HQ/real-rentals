import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Target } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Calendar } from "@/components/ui/calendar";
import { AppSelect } from "@/components/ui/app-select";
import { VEHICLE_PERIOD_TOGGLE, dayRangeLabel, shiftVehicleDate, withVehicleDate, withVehicleMonth, withVehicleYear, type VehiclePeriodToggleId, type VehicleTablePeriod, type VehicleTableScope } from "@/lib/by-vehicle-period";
import { MONTH_LABELS } from "@/lib/earnings-hub";
import { NET_GOAL_MAX } from "@/lib/fixed-costs";
import { saveNetGoal } from "@/lib/fixed-costs.functions";
import { SearchableSelect } from "./SearchableSelect";

/** The Goal button's tooltip, its accessible name and the popover's title: one wording. */
export const NET_GOAL_TITLE = "Monthly Net Goal Per Car";

/** Day | Week | Month | Year | All Time for the By Vehicle table: the flat switch Earnings > History uses. */
export function VehicleViewSwitch({ value, onChange }: { value: VehiclePeriodToggleId; onChange: (id: VehiclePeriodToggleId) => void }) {
  return (
    <div role="tablist" aria-label="By Vehicle Period" data-testid="pnl-car-view" className="inline-flex h-9 shrink-0 items-center rounded-lg bg-[#F0F0F2] p-0.5">
      {VEHICLE_PERIOD_TOGGLE.map((item) => {
        const selected = value === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`pnl-car-view-${item.id}`}
            onClick={() => onChange(item.id)}
            className={`h-8 whitespace-nowrap rounded-md px-2.5 text-[12px] font-medium ${selected ? "bg-[#111114] text-white" : "bg-transparent text-[#3C3C43] hover:bg-white"}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function toDate(ymd: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}
function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Previous and next day or week around the one in view, which opens a calendar. Next is off once the next one has not started. */
function VehicleDateStepper({ scope, period, today, onScope }: { scope: VehicleTableScope; period: Pick<VehicleTablePeriod, "from" | "end">; today: string; onScope: (next: VehicleTableScope) => void }) {
  const [open, setOpen] = useState(false);
  const unit = scope.view === "day" ? "Day" : "Week";
  const prev = shiftVehicleDate(scope, -1, today);
  const next = shiftVehicleDate(scope, 1, today);
  const label = period.from && period.end ? dayRangeLabel(period.from, period.end) : "";
  const from = period.from ? toDate(period.from) : undefined;
  const end = period.end ? toDate(period.end) : undefined;
  const btn = "grid h-9 w-8 shrink-0 place-items-center rounded-lg border border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE] disabled:opacity-40";
  return (
    <div className="inline-flex shrink-0 items-center gap-1" data-testid="pnl-car-stepper">
      <button type="button" className={btn} onClick={prev ? () => onScope({ ...scope, date: prev }) : undefined} disabled={!prev} aria-label={`Previous ${unit}`} data-testid="pnl-car-prev"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`Choose ${unit}, ${label}`} data-testid="pnl-car-date" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#EDEDF0] bg-white px-2.5 text-[13px] font-medium tabular-nums text-[#111114] hover:border-[#C8C8CE]">
            {label}
            <ChevronDown className="h-4 w-4 shrink-0 text-[#55555E]" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto border-[#EDEDF0] bg-white p-0 text-[#111114] shadow-lg" data-testid="pnl-car-calendar">
          <Calendar
            mode="single"
            numberOfMonths={1}
            {...(from ? { defaultMonth: from } : {})}
            {...(toDate(today) ? { disabled: { after: toDate(today) as Date } } : {})}
            selected={scope.view === "day" ? from : undefined}
            {...(scope.view === "week" && from && end ? { modifiers: { inWeek: { from, to: end } }, modifiersClassNames: { inWeek: "bg-[#F0F0F2]" } } : {})}
            onSelect={(picked) => { if (picked) { onScope(withVehicleDate(scope, toYmd(picked), today)); setOpen(false); } }}
          />
        </PopoverContent>
      </Popover>
      <button type="button" className={btn} onClick={next ? () => onScope({ ...scope, date: next }) : undefined} disabled={!next} aria-label={`Next ${unit}`} data-testid="pnl-car-next"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}

/**
 * The ONE picker beside the toggle. It changes with the view: a day, a week (both with previous /
 * next and a calendar), month + year, a year, and nothing at all for All Time.
 */
export function VehiclePeriodPicker({ scope, period, today, years, onScope }: { scope: VehicleTableScope; period: Pick<VehicleTablePeriod, "from" | "end">; today: string; years: readonly number[]; onScope: (next: VehicleTableScope) => void }) {
  if (scope.allTime) return null;
  if (scope.view === "day" || scope.view === "week") return <VehicleDateStepper scope={scope} period={period} today={today} onScope={onScope} />;
  const thisYear = Number(today.slice(0, 4)) || scope.year;
  return (
    <div className="inline-flex shrink-0 items-center gap-1" data-testid="pnl-car-picker">
      {scope.view === "month" ? (
        <div className="w-[5.25rem]">
          <AppSelect
            aria-label="Month"
            data-testid="pnl-car-month"
            value={String(scope.month)}
            onChange={(event) => onScope(withVehicleMonth(scope, Number(event.target.value) || scope.month, today))}
            className="h-9 w-full rounded-lg border-[#EDEDF0] px-2.5 text-sm shadow-none"
          >
            {MONTH_LABELS.map((label, index) => <option key={label} value={String(index + 1)}>{label}</option>)}
          </AppSelect>
        </div>
      ) : null}
      <div className="w-[5.5rem]">
        <SearchableSelect
          label="Year"
          allLabel={String(thisYear)}
          searchable={false}
          allowAll={false}
          testId="pnl-car-year"
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
          value={String(scope.year)}
          onChange={(v) => onScope(withVehicleYear(scope, Number(v) || thisYear, today))}
        />
      </div>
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
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button type="button" data-testid="pnl-car-goal-button" aria-label={NET_GOAL_TITLE} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE]">
                <Target className="h-4 w-4" aria-hidden="true" />
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="rounded-lg border-[#D6D6DB] px-3 py-1.5 text-[12.5px] text-[#111114] shadow-lg" data-testid="pnl-car-goal-tip">{NET_GOAL_TITLE}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent align="end" className="w-[min(18rem,calc(100vw-2rem))] border-[#EDEDF0] bg-white p-4 text-[#111114] shadow-lg" data-testid="pnl-car-goal-popover">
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
