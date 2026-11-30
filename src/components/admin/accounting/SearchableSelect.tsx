import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

export type SearchableOption = { value: string; label: string; search?: string; icon?: ReactNode; detail?: string };

/**
 * Shared white dropdown with a search box (the PnlRenterFilter pattern), for
 * the Accounting Filters popover. "" is the All option. No native select.
 */
export function SearchableSelect({
  label,
  allLabel,
  options,
  value,
  onChange,
  searchable = true,
  testId,
}: {
  label: string;
  allLabel: string;
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  searchable?: boolean;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value) ?? null;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((o) => `${o.label} ${o.search ?? ""} ${o.detail ?? ""}`.toLowerCase().includes(needle));
  }, [options, query]);
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          data-testid={testId}
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-[#EDEDF0] bg-white px-3 text-left text-sm text-[#111114]"
        >
          {selected?.icon ? <span className="shrink-0">{selected.icon}</span> : null}
          <span className="min-w-0 flex-1 truncate">{selected ? selected.label : allLabel}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-[#55555E]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[16rem] border-[#EDEDF0] bg-white p-0 text-[#111114] shadow-md">
        <Command shouldFilter={false} className="rounded-lg bg-white text-[#111114]">
          {searchable ? <CommandInput value={query} onValueChange={setQuery} placeholder={`Search ${label}`} aria-label={`Search ${label}`} /> : null}
          <CommandList className="max-h-72">
            <CommandGroup>
              <CommandItem value="__all__" onSelect={() => choose("")}>
                <Check className={cn("mr-2 h-4 w-4", value ? "opacity-0" : "opacity-100")} />
                {allLabel}
              </CommandItem>
              {filtered.map((o) => (
                <CommandItem key={o.value} value={o.value} onSelect={() => choose(o.value)}>
                  <Check className={cn("mr-2 h-4 w-4 shrink-0", value === o.value ? "opacity-100" : "opacity-0")} />
                  {o.icon ? <span className="mr-2 shrink-0">{o.icon}</span> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.detail ? <span className="block truncate text-xs text-[#55555E]">{o.detail}</span> : null}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {filtered.length === 0 ? <div role="status" className="py-6 text-center text-sm text-[#55555E]">No Matches</div> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
