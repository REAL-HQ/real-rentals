import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronsUpDown, Eye, LogOut, Sparkles } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { searchPreviewDrivers } from "@/lib/driver-preview.functions";
import { searchPreviewPartners } from "@/lib/partner-preview.functions";
import { DEMO_DRIVER_LABEL, DEMO_PARTNER_LABEL, showDemoInPicker, viewAsPickerEmpty, viewAsPortal, type ViewAsState } from "@/lib/driver-view-as";
import { formatStatusLabel } from "@/lib/ui-display-labels";
import { cn } from "@/lib/utils";

const DEMO_VALUE = "__demo__";

/**
 * Top bar while staff View As a driver or owner: who you are viewing, a
 * searchable picker (Demo Driver / Demo Owner, or any real account by name,
 * plate or email) and Exit View As. One component for both portals.
 */
export function ViewAsBar({
  state,
  driverName,
  onPickDemo,
  onPickDriver,
  onExit,
}: {
  state: ViewAsState;
  driverName: string | null;
  onPickDemo: () => void;
  onPickDriver: (id: string) => void;
  onExit: () => void;
}) {
  const portal = viewAsPortal(state);
  const current = state.mode === "demo" ? (portal === "partner" ? DEMO_PARTNER_LABEL : DEMO_DRIVER_LABEL) : driverName ?? (portal === "partner" ? "Owner" : "Driver");
  return (
    <div
      role="status"
      data-testid="view-as-bar"
      className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-[#EDEDF0] bg-[#111114] px-4 py-2.5 text-sm text-white"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <Eye className="h-4 w-4 text-[#FF6B5B]" /> View As
      </span>
      <ViewAsPicker current={current} state={state} onPickDemo={onPickDemo} onPickDriver={onPickDriver} />
      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/80">View Only</span>
      <span className="hidden flex-1 text-xs text-white/60 lg:block">
        {state.mode === "demo" ? (
          <>
            Sample data. No real {portal === "partner" ? "owner" : "driver"} is shown.{" "}
            <a href="/demo-vehicles/CREDITS.md" className="underline decoration-white/30 hover:decoration-white/80">Photo Credits</a>
          </>
        ) : "You are still signed in as yourself."}
      </span>
      <button
        type="button"
        onClick={onExit}
        data-testid="exit-view-as"
        className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#D03020] px-3 text-sm font-medium text-white hover:bg-[#B82818]"
      >
        <LogOut className="h-4 w-4" /> Exit View As
      </button>
    </div>
  );
}

function ViewAsPicker({
  current,
  state,
  onPickDemo,
  onPickDriver,
}: {
  current: string;
  state: ViewAsState;
  onPickDemo: () => void;
  onPickDriver: (id: string) => void;
}) {
  const portal = viewAsPortal(state);
  const searchDrivers = useServerFn(searchPreviewDrivers);
  const searchPartners = useServerFn(searchPreviewPartners);
  const search = portal === "partner" ? searchPartners : searchDrivers;
  const demoLabel = portal === "partner" ? DEMO_PARTNER_LABEL : DEMO_DRIVER_LABEL;
  const noun = portal === "partner" ? "Owners" : "Drivers";
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isLoading, error } = useQuery({
    queryKey: ["view-as-search", portal, debounced],
    queryFn: () => search({ data: { q: debounced, page: 0 } }),
    enabled: open,
  });
  const selectedId = state.mode === "driver" ? state.driverId : state.mode === "partner" ? state.partnerId : DEMO_VALUE;

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQ(""); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={`View As: ${current}. Change ${portal === "partner" ? "Owner" : "Driver"}`}
          data-testid="view-as-picker"
          className="inline-flex h-9 min-w-[200px] max-w-[320px] items-center justify-between gap-2 rounded-lg border border-[#EDEDF0] bg-white px-3 text-left text-sm font-medium text-[#111114] shadow-sm hover:bg-[#FAFAFB]"
        >
          <span className="truncate">{current}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-[#8E8E96]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="z-[200] w-[min(24rem,calc(100vw-2rem))] rounded-xl bg-white p-0 text-[#111114]">
        <Command shouldFilter={false} className="rounded-xl bg-white">
          <CommandInput value={q} onValueChange={setQ} placeholder="Search Name, Plate Or Email" aria-label={`Search ${noun}`} />
          <CommandList className="max-h-[50vh]">
            {showDemoInPicker(q) ? (
            <CommandGroup>
              <CommandItem
                value={DEMO_VALUE}
                onSelect={() => { setOpen(false); if (state.mode !== "demo") onPickDemo(); }}
                className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-[#111114] data-[selected=true]:bg-[#F4F4F6] data-[selected=true]:text-[#111114]"
              >
                <Sparkles className="h-4 w-4 text-[#D03020]" />
                <span className="flex-1">
                  <span className="block text-[13px] font-medium">{demoLabel}</span>
                  <span className="block text-[11px] text-[#8E8E96]">Sample Data</span>
                </span>
                <Check className={cn("h-4 w-4 text-[#D03020]", selectedId === DEMO_VALUE ? "opacity-100" : "opacity-0")} />
              </CommandItem>
            </CommandGroup>
            ) : null}
            <CommandGroup heading={noun}>
              {isLoading ? <div className="px-2 py-4 text-center text-xs text-[#8E8E96]">Searching…</div> : null}
              {error ? <div className="px-2 py-4 text-center text-xs text-[#D03020]">Search Failed</div> : null}
              {data && data.rows.length === 0 && !isLoading ? (() => {
                const empty = viewAsPickerEmpty(portal, debounced);
                return (
                <div data-testid="view-as-empty" className="px-3 py-4 text-center">
                  <div className="text-xs font-medium text-[#55555E]">{empty.title}</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-[#8E8E96]">
                    {empty.detailLines.map((line) => (
                      <div key={line} className="whitespace-nowrap">{line}</div>
                    ))}
                  </div>
                </div>
                );
              })() : null}
              {data?.rows.map((r) => (
                <CommandItem
                  key={r.id}
                  value={r.id}
                  onSelect={() => { setOpen(false); if (r.id !== selectedId) onPickDriver(r.id); }}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-[#111114] data-[selected=true]:bg-[#F4F4F6] data-[selected=true]:text-[#111114]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{r.name || (portal === "partner" ? "Unnamed Owner" : "Unnamed Driver")}</span>
                    <span className="block truncate text-[11px] text-[#8E8E96]">
                      {[r.plate, r.email, r.status ? formatStatusLabel(r.status) : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Check className={cn("h-4 w-4 text-[#D03020]", selectedId === r.id ? "opacity-100" : "opacity-0")} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
