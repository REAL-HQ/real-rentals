import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { AppSelect } from "@/components/ui/app-select";
import { MONTH_LABELS } from "@/lib/earnings-hub";
import { SearchableSelect } from "./SearchableSelect";

/**
 * All Vehicles, Month ("All Months" plus each month) and Year. One set of controls for the
 * Earnings chart and the By Vehicle table, so both look and behave the same.
 */
export function EarningsScopeFilters({
  vehicles,
  vehicleId,
  month,
  year,
  years,
  thisYear,
  onVehicle,
  onMonth,
  onYear,
  testId,
  vehicleLabel,
  vehicleWidth = "sm:w-[26rem]",
  className = "flex w-full flex-wrap items-center gap-2 sm:w-auto",
  allMonths = false,
  allTime,
}: {
  vehicles: VehicleComboboxVehicle[];
  vehicleId: string;
  /** 1 through 12, or null for All Months. */
  month: number | null;
  year: number;
  years: readonly number[];
  thisYear: number;
  onVehicle: (id: string) => void;
  onMonth: (month: number | null) => void;
  onYear: (year: number) => void;
  /** Prefix for the test ids: `<testId>-filters`, `<testId>-month`, `<testId>-year`. */
  testId: string;
  vehicleLabel: string;
  /** Width of the vehicle picker from the sm breakpoint up. */
  vehicleWidth?: string;
  className?: string;
  /** Show All Months as chosen even though `month` holds a month (By Vehicle's Year view and All Time). */
  allMonths?: boolean;
  /** Adds "All Time" as the last Year choice. Only By Vehicle passes it; the chart has no All Time. */
  allTime?: { selected: boolean; onSelect: () => void };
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
      <div className="w-[9.5rem]">
        <AppSelect
          aria-label="Month"
          data-testid={`${testId}-month`}
          value={month == null || allMonths ? "all" : String(month)}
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
      <div className="w-28">
        <SearchableSelect
          label="Year"
          allLabel={String(thisYear)}
          searchable={false}
          allowAll={false}
          testId={`${testId}-year`}
          options={[...years.map((y) => ({ value: String(y), label: String(y) })), ...(allTime ? [{ value: "all", label: "All Time" }] : [])]}
          value={allTime?.selected ? "all" : String(year)}
          onChange={(v) => (v === "all" && allTime ? allTime.onSelect() : onYear(Number(v) || thisYear))}
        />
      </div>
    </div>
  );
}
