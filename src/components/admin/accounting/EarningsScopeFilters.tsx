import { useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DateJumpPanel } from "@/components/admin/DateNav";
import type { ReactNode } from "react";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { AppSelect } from "@/components/ui/app-select";
import { MONTH_LABELS } from "@/lib/earnings-hub";
import { earningsWeekLabel } from "@/lib/earnings-week";
import { SearchableSelect } from "./SearchableSelect";
import { SegmentPills } from "./AccountingToolbar";

/** Month mode or Week mode (Dolmar, Dec 16 2026). */
export type EarningsPeriodMode = "month" | "week";
const MODE_ITEMS: readonly { id: EarningsPeriodMode; label: string }[] = [{ id: "month", label: "Month" }, { id: "week", label: "Week" }];

/**
 * The ONE filter bar for Earnings > Overview (Dolmar, Dec 8 2026): All Vehicles, Month ("All
 * Months" plus each month) and Year ("All Years" plus each year), then whatever the page adds
 * (the Filters button). It drives the headline, the chart, the cards and every report below; the
 * By Vehicle table has no period controls of its own.
 *
 * Month | Week switch (Dec 16 2026): Month mode shows the Month and Year dropdowns; Week mode shows the Week
 * dropdown ("Dec 13 – Dec 19", newest first) in the Month dropdown's place, then the same Year dropdown
 * (Dec 17 2026), which scopes the weeks to that year. Week mode has no All Years.
 */
export function EarningsScopeFilters({
  vehicles,
  vehicleId,
  month,
  year,
  years,
  onVehicle,
  onMonth,
  onYear,
  week = null,
  weeks = [],
  onMode,
  onWeek,
  testId,
  vehicleLabel,
  vehicleWidth = "sm:w-[22rem]",
  className = "flex w-full flex-wrap items-center gap-2",
  children,
}: {
  vehicles: VehicleComboboxVehicle[];
  vehicleId: string;
  /** 1 through 12, or null for All Months. */
  month: number | null;
  /** A year, or null for All Years. */
  year: number | null;
  years: readonly number[];
  onVehicle: (id: string) => void;
  onMonth: (month: number | null) => void;
  onYear: (year: number | null) => void;
  /** Week mode: the chosen week's Sunday, or null in Month mode. */
  week?: string | null;
  /** The Week dropdown's choices, newest first. */
  weeks?: readonly { value: string; label: string }[];
  /** Without it the Month | Week switch is not drawn. */
  onMode?: (mode: EarningsPeriodMode) => void;
  onWeek?: (week: string) => void;
  /** Prefix for the test ids: `<testId>-filters`, `<testId>-month`, `<testId>-year`. */
  testId: string;
  vehicleLabel: string;
  /** Width of the vehicle picker from the sm breakpoint up. */
  vehicleWidth?: string;
  className?: string;
  /** Controls placed after Year, on the same row. */
  children?: ReactNode;
}) {
  return (
    <div className={className} data-testid={`${testId}-filters`}>
      <div className={`w-full min-w-0 ${vehicleWidth} sm:flex-none`} data-testid={`${testId}-vehicle`}>
        <VehicleCombobox
          vehicles={vehicles}
          value={vehicleId || null}
          onChange={(id) => onVehicle(id ?? "")}
          placeholder="All Vehicles"
          noneLabel="All Vehicles"
          aria-label={vehicleLabel}
          triggerClassName="rounded-lg border-[#D6D6DB] bg-white text-[#111114] hover:bg-white"
        />
      </div>
      {onMode ? (
        <SegmentPills items={MODE_ITEMS} value={week ? "week" : "month"} onChange={onMode} label="Period" testId={`${testId}-mode`} nowrap />
      ) : null}
      {week && onWeek ? (
        <div className="w-[10.5rem] max-sm:min-w-0 max-sm:flex-1">
          <AppSelect
            aria-label="Week"
            data-testid={`${testId}-week`}
            value={week}
            onChange={(event) => onWeek(event.target.value)}
            className="h-9 w-full rounded-lg border-[#EDEDF0] px-3 text-sm shadow-none"
          >
            {weeks.some((option) => option.value === week) ? null : <option value={week}>{earningsWeekLabel(week)}</option>}
            {weeks.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </AppSelect>
        </div>
      ) : null}
      {week && onWeek ? (
        <div className="w-32 max-sm:min-w-0 max-sm:flex-1">
          <SearchableSelect
            label="Year"
            allLabel="Year"
            allowAll={false}
            searchable={false}
            testId={`${testId}-year`}
            options={years.map((y) => ({ value: String(y), label: String(y) }))}
            value={year == null ? "" : String(year)}
            onChange={(v) => { const next = Number(v); if (Number.isInteger(next) && next > 0) onYear(next); }}
          />
        </div>
      ) : null}
      {!week ? (<>
      <div className="w-[9.5rem] max-sm:min-w-0 max-sm:flex-1">
        <AppSelect
          aria-label="Month"
          data-testid={`${testId}-month`}
          value={month == null ? "all" : String(month)}
          onChange={(event) => {
            const value = event.target.value;
            onMonth(value === "all" || value === "" ? null : Number(value));
          }}
          className="h-9 w-full rounded-lg border-[#EDEDF0] px-3 text-sm shadow-none"
        >
          <option value="all">All Months</option>
          {MONTH_LABELS.map((label, index) => <option key={label} value={String(index + 1)}>{label}</option>)}
        </AppSelect>
      </div>
      <div className="w-32 max-sm:min-w-0 max-sm:flex-1">
        <SearchableSelect
          label="Year"
          allLabel="All Years"
          searchable={false}
          testId={`${testId}-year`}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
          value={year == null ? "" : String(year)}
          onChange={(v) => onYear(v === "" ? null : Number(v) || null)}
        />
      </div>
      </>) : null}
      <EarningsDateJump
        month={month}
        year={year}
        week={week && onWeek ? week : null}
        onMonth={onMonth}
        onYear={onYear}
        onWeek={onWeek}
        testId={testId}
      />
      {children}
    </div>
  );
}

/**
 * Jump To Date for Earnings (VIB-332): the shared month/year picker with a
 * typed Go To Date. Picking sets the same Month and Year (or Week) the
 * dropdowns set, so nothing about the period changes.
 */
function EarningsDateJump({
  month,
  year,
  week,
  onMonth,
  onYear,
  onWeek,
  testId,
}: {
  month: number | null;
  year: number | null;
  week: string | null;
  onMonth: (month: number | null) => void;
  onYear: (year: number | null) => void;
  onWeek?: (week: string) => void;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const thisYear = Number(today.slice(0, 4));
  const y = year ?? thisYear;
  const viewed = week ?? (y + "-" + String(month ?? Number(today.slice(5, 7))).padStart(2, "0") + "-01");
  const label = week
    ? "Week Of " + MONTH_LABELS[Number(week.slice(5, 7)) - 1] + " " + Number(week.slice(8, 10))
    : (month ? MONTH_LABELS[month - 1] + " " : "") + (year ?? "All Years");
  const pick = (day: string) => {
    const py = Number(day.slice(0, 4));
    const pm = Number(day.slice(5, 7));
    if (week && onWeek) {
      const d = new Date(Date.UTC(py, pm - 1, Number(day.slice(8, 10))));
      d.setUTCDate(d.getUTCDate() - d.getUTCDay());
      onWeek(d.toISOString().slice(0, 10));
    } else {
      onYear(py);
      onMonth(pm);
    }
    setOpen(false);
  };
  const shift = (dir: -1 | 1) => {
    if (week && onWeek) {
      const d = new Date(week + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + dir * 7);
      onWeek(d.toISOString().slice(0, 10));
      return;
    }
    if (month == null) { onYear(y + dir); return; }
    let m = month + dir;
    let ny = y;
    if (m < 1) { m = 12; ny -= 1; }
    if (m > 12) { m = 1; ny += 1; }
    onYear(ny);
    onMonth(m);
  };
  const goToday = () => {
    if (week && onWeek) {
      const d = new Date(today + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() - d.getUTCDay());
      onWeek(d.toISOString().slice(0, 10));
      return;
    }
    onYear(thisYear);
    onMonth(Number(today.slice(5, 7)));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); shift(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); shift(1); }
    else if (e.key === "t" || e.key === "T") { e.preventDefault(); goToday(); }
  };
  return (
    <div className="flex items-center gap-1" data-testid={testId + "-date-jump"} onKeyDown={onKeyDown}>
      <button type="button" aria-label="Previous" onClick={() => shift(-1)} className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-[#EDEDF0] bg-white hover:border-[#C8C8CE]"><ChevronLeft className="h-4 w-4" /></button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Jump To Date" data-testid={testId + "-date-jump-title"} className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-[#EDEDF0] bg-white px-2.5 text-sm font-medium text-[#111114] hover:border-[#C8C8CE]">
            <CalendarDays className="h-4 w-4 text-[#55555E]" aria-hidden="true" />
            <span className="max-sm:hidden">{label}</span>
            <ChevronDown className="h-3.5 w-3.5 text-[#55555E]" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto rounded-xl border-[#EDEDF0] bg-white p-3">
          <DateJumpPanel viewedDay={viewed} today={today} onPick={pick} onToday={() => { goToday(); setOpen(false); }} />
        </PopoverContent>
      </Popover>
      <button type="button" aria-label="Next" onClick={() => shift(1)} className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-[#EDEDF0] bg-white hover:border-[#C8C8CE]"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}
