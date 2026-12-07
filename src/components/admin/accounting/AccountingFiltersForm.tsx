import { useMemo } from "react";
import { etToday } from "@/lib/money-rules";
import { Calendar } from "@/components/ui/calendar";
import { VehicleCombobox, type VehicleComboboxVehicle } from "@/components/admin/VehicleCombobox";
import { ACCOUNTING_PERIODS, type AccountingFilterKey, type AccountingFilters } from "@/lib/accounting-filters";
import { formatDateUs } from "@/lib/fixed-costs";
import { FilterField } from "./AccountingToolbar";
import { SearchableSelect, type SearchableOption } from "./SearchableSelect";
import { RenterAvatar } from "./RenterAvatar";

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fromYmd(s: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

export type FilterOptions = {
  vehicles: VehicleComboboxVehicle[];
  renters: { id: string; name: string; photoUrl?: string | null }[];
  sources: SearchableOption[];
  sourceLabel: string;
  categories: SearchableOption[];
  vendors: SearchableOption[];
  statuses: SearchableOption[];
};

/** The fields inside the Filters popover. Edits a draft; Apply Filters commits it. */
export function AccountingFiltersForm({ keys, draft, onDraft, options }: { keys: readonly AccountingFilterKey[]; draft: AccountingFilters; onDraft: (next: AccountingFilters) => void; options: FilterOptions }) {
  const set = (patch: Partial<AccountingFilters>) => onDraft({ ...draft, ...patch });
  const renterOptions = useMemo<SearchableOption[]>(() => options.renters.map((r) => ({ value: r.id, label: r.name, icon: <RenterAvatar name={r.name} photoUrl={r.photoUrl} /> })), [options.renters]);
  const today = fromYmd(etToday());
  return (
    <>
      {keys.includes("period") && (
        <FilterField label="Period">
          <SearchableSelect
            label="Period"
            allLabel="This Month"
            searchable={false}
            testId="filter-period"
            options={ACCOUNTING_PERIODS.filter((p) => p.id !== "this_month").map((p) => ({ value: p.id, label: p.label }))}
            value={draft.period === "this_month" ? "" : draft.period}
            onChange={(v) => set({ period: (v || "this_month") as AccountingFilters["period"], ...(v === "custom" ? {} : { from: "", through: "" }) })}
          />
          {draft.period === "custom" && (
            <div className="mt-2 rounded-lg border border-[#EDEDF0]" data-testid="filter-custom-range">
              <Calendar
                mode="range"
                numberOfMonths={1}
                disabled={today ? { after: today } : undefined}
                selected={{ from: fromYmd(draft.from), to: fromYmd(draft.through) }}
                onSelect={(range) => set({ from: range?.from ? ymd(range.from) : "", through: range?.to ? ymd(range.to) : range?.from ? ymd(range.from) : "" })}
                className="mx-auto"
              />
              <p className="border-t border-[#EDEDF0] px-3 py-2 text-[12px] text-[#55555E]">
                {draft.from && draft.through ? `${formatDateUs(draft.from)} To ${formatDateUs(draft.through)}` : "Pick A Start And End Date"}
              </p>
            </div>
          )}
        </FilterField>
      )}
      {keys.includes("vehicle") && (
        <FilterField label="Vehicle">
          <VehicleCombobox vehicles={options.vehicles} value={draft.vehicleId || null} onChange={(id) => set({ vehicleId: id ?? "" })} placeholder="All Vehicles" noneLabel="All Vehicles" aria-label="Vehicle" />
        </FilterField>
      )}
      {keys.includes("renter") && (
        <FilterField label="Renter">
          <SearchableSelect label="Renter" allLabel="All Renters" options={renterOptions} value={draft.renterId} onChange={(v) => set({ renterId: v })} testId="filter-renter" />
        </FilterField>
      )}
      {keys.includes("source") && (
        <FilterField label={options.sourceLabel}>
          <SearchableSelect label={options.sourceLabel} allLabel={options.sourceLabel === "Method" ? "All Methods" : "All Sources"} options={options.sources} value={draft.source} onChange={(v) => set({ source: v })} searchable={false} testId="filter-source" />
        </FilterField>
      )}
      {keys.includes("category") && (
        <FilterField label="Category">
          <SearchableSelect label="Category" allLabel="All Categories" options={options.categories} value={draft.category} onChange={(v) => set({ category: v })} testId="filter-category" />
        </FilterField>
      )}
      {keys.includes("vendor") && (
        <FilterField label="Vendor">
          <SearchableSelect label="Vendor" allLabel="All Vendors" options={options.vendors} value={draft.vendor} onChange={(v) => set({ vendor: v })} testId="filter-vendor" />
        </FilterField>
      )}
      {keys.includes("status") && (
        <FilterField label="Status">
          <SearchableSelect label="Status" allLabel="All Statuses" options={options.statuses} value={draft.status} onChange={(v) => set({ status: v })} searchable={false} testId="filter-status" />
        </FilterField>
      )}
    </>
  );
}
