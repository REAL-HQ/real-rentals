import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import {
  filterAddPaymentDrivers,
  noneMatchesDriverQuery,
  titleCaseDriverName,
  type AddPaymentDriver,
} from "@/lib/add-payment-drivers";

type DriverOption = AddPaymentDriver & {
  vehicle_id?: string | null;
  weekly_rent?: number | null;
};

/**
 * Searchable white Driver/Renter picker for Add Payment.
 * Values stay driver ids; names are Title Cased for display only.
 */
export function AddPaymentDriverSelect({
  drivers,
  value,
  onChange,
}: {
  drivers: readonly DriverOption[];
  value: string | null | undefined;
  onChange: (driverId: string | null, driver: DriverOption | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = value ? drivers.find((driver) => driver.id === value) ?? null : null;
  const filtered = useMemo(() => filterAddPaymentDrivers(drivers, query), [drivers, query]);
  const showNone = noneMatchesDriverQuery(query);
  const selectedLabel = selected ? titleCaseDriverName(selected.full_name) : "None";

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const choose = (driverId: string | null, driver: DriverOption | null) => {
    onChange(driverId, driver);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label="Driver"
          data-testid="add-payment-driver"
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-white px-3 py-2 text-left text-sm text-foreground shadow-sm"
        >
          <span className="min-w-0 flex-1 truncate">{selectedLabel}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="z-[220] w-[var(--radix-popover-trigger-width)] min-w-[16rem] border-[#EDEDF0] bg-white p-0 text-[#111114] shadow-md"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setQuery("");
        }}
        data-testid="add-payment-driver-menu"
      >
        <Command shouldFilter={false} className="rounded-md bg-white text-[#111114]">
          <CommandInput
            ref={searchRef}
            value={query}
            onValueChange={setQuery}
            placeholder="Search Drivers..."
            aria-label="Search Drivers"
            data-testid="add-payment-driver-search"
            onKeyDown={(event) => event.stopPropagation()}
          />
          <CommandList className="max-h-72">
            <CommandGroup>
              {showNone ? (
                <CommandItem value="none" onSelect={() => choose(null, null)}>
                  <Check className={cn("mr-2 h-4 w-4", !value ? "opacity-100" : "opacity-0")} />
                  None
                </CommandItem>
              ) : null}
              {filtered.map((driver) => {
                const label = titleCaseDriverName(driver.full_name);
                return (
                  <CommandItem key={driver.id} value={driver.id} onSelect={() => choose(driver.id, driver)}>
                    <Check className={cn("mr-2 h-4 w-4 shrink-0", value === driver.id ? "opacity-100" : "opacity-0")} />
                    <span className="truncate">{label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {!showNone && filtered.length === 0 ? (
              <div role="status" className="py-6 text-center text-sm text-[#55555E]">
                No Matches
              </div>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
