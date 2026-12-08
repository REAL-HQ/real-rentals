import type { ReactNode } from "react";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { AppSelect } from "@/components/ui/app-select";
import { MONTH_LABELS } from "@/lib/earnings-hub";
import { SearchableSelect } from "./SearchableSelect";

/**
 * The ONE filter bar for Earnings > Overview (Dolmar, Dec 8 2026): All Vehicles, Month ("All
 * Months" plus each month) and Year ("All Years" plus each year), then whatever the page adds
 * (the Filters button). It drives the headline, the chart, the cards and every report below; the
 * By Vehicle table has no period controls of its own.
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
      {children}
    </div>
  );
}
