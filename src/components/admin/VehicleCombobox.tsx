"use client";

import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { displayTitleCase, displayVehicleWord } from "@/lib/display-normalize";
import { VehiclePickerPhoto, type EnlargedPhoto } from "./VehiclePickerPhoto";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { futureAssignPill } from "@/lib/future-assign";
import {
  formatVehicleLabel,
  vehicleMatchesQuery,
  type VehicleLabelSource,
} from "@/lib/vehicle-label";
import { vehicleCellParts } from "@/lib/vehicle-cell";

export type VehicleComboboxVehicle = VehicleLabelSource & { id: string; available_from?: string | null };

/** Yellow "Available: Tue, Jan 5" for a future-dated car staff can assign now, otherwise null. */
function upcomingPill(v: VehicleComboboxVehicle): string | null {
  return futureAssignPill({ status: v.status ?? null, available_from: v.available_from ?? null });
}

type Props = {
  vehicles: VehicleComboboxVehicle[];
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  placeholder?: string;
  /** Show a clear / none option. Default true. */
  allowNone?: boolean;
  noneLabel?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  /** Staff vehicle choices use the same thumbnail-first columns by default. */
  photoColumns?: boolean;
  /** Let the chosen vehicle's label wrap onto a second line instead of cutting it off with "…". */
  wrapSelected?: boolean;
  "aria-label"?: string;
};

/**
 * Searchable vehicle picker. Value is always vehicle.id.
 * Works inside dialogs (modal popover + elevated z-index).
 */
export function VehicleCombobox({
  vehicles,
  value,
  onChange,
  placeholder = "Select Vehicle…",
  allowNone = true,
  noneLabel = "— None —",
  disabled,
  className,
  triggerClassName,
  photoColumns = true,
  wrapSelected = false,
  "aria-label": ariaLabel = "Vehicle",
}: Props) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [enlarged, setEnlarged] = React.useState<EnlargedPhoto | null>(null);

  const selected = value ? vehicles.find((v) => v.id === value) : null;
  // A wider Status column when a dated pill ("Available: Tue, Jan 5") is listed.
  const anyUpcoming = vehicles.some((v) => upcomingPill(v));
  const gridCols = anyUpcoming ? "grid-cols-[1rem_3rem_minmax(0,1fr)_9.5rem]" : "grid-cols-[1rem_3rem_minmax(0,1fr)_5.5rem]";
  const statusText = (v: VehicleComboboxVehicle) => upcomingPill(v) ?? displayTitleCase(v.status ?? "");
  const filtered = React.useMemo(
    () => vehicles.filter((v) => vehicleMatchesQuery(v, q)),
    [vehicles, q],
  );

  return (
    <>
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-9 w-full min-w-0 max-w-full overflow-hidden items-center justify-between gap-2 rounded-md border border-border bg-popover px-3 text-left text-sm font-normal text-popover-foreground shadow-sm hover:bg-popover disabled:cursor-not-allowed disabled:opacity-50",
            photoColumns && selected && (wrapSelected ? "h-auto min-h-12 py-1.5" : "h-12"),
            triggerClassName,
          )}
        >
          {photoColumns && selected ? <VehiclePickerPhoto vehicleId={selected.id} /> : null}
          <span className={cn("min-w-0 flex-1", wrapSelected ? "whitespace-normal break-words leading-snug" : "truncate", !selected && "text-muted-foreground")}>
            {selected ? formatVehicleLabel(photoColumns ? { ...selected, unit_number: null, status: statusText(selected) } : { ...selected, status: upcomingPill(selected) ?? selected.status }) : placeholder}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          // z-[220]: the picker layer, above popovers and menus (z-[210]) so the list opens on top when the
          // picker sits inside a popover such as Accounting Filters (t901u), and below the photo lightbox (z-[300]).
          "z-[220] w-[var(--radix-popover-trigger-width)] min-w-[min(100vw-2rem,22rem)] max-w-[36rem] p-0",
          className,
          // Photo list is at least as wide as the trigger and never narrower than 28rem (clamped to the viewport), so the full year/make/model, plate and VIN last 6 show without truncation even from a narrow trigger.
          photoColumns && "w-[var(--radix-popover-trigger-width)] min-w-[min(28rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]",
        )}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => { if (enlarged) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (enlarged) e.preventDefault(); }}
      >
        <Command shouldFilter={false} className="rounded-md">
          <CommandInput
            value={q}
            onValueChange={setQ}
            placeholder="Search Plate, VIN, Unit, Make…"
            aria-label="Search Vehicles"
          />
          {photoColumns ? <div aria-hidden="true" className={cn("mx-1 grid items-center gap-2 border-b border-border px-2 py-2 text-[10px] font-semibold text-muted-foreground", gridCols)}>
            <span /><span>Photo</span><span>Vehicle · Plate · VIN</span><span>Status</span>
          </div> : null}
          <CommandList>
            {photoColumns ? (filtered.length === 0 ? <div role="status" className="py-6 text-center text-sm text-muted-foreground">No Vehicles Match.</div> : null) : <CommandEmpty>No vehicles match.</CommandEmpty>}
            <CommandGroup>
              {allowNone ? (
                <CommandItem
                  value="__none__"
                  className={photoColumns ? "min-h-11 data-[selected=true]:bg-muted data-[selected=true]:text-popover-foreground" : undefined}
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                    setQ("");
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", !value ? "opacity-100" : "opacity-0")} />
                  <span className="text-muted-foreground">{noneLabel}</span>
                </CommandItem>
              ) : null}
              {filtered.map((v) => {
                const pill = upcomingPill(v);
                const label = formatVehicleLabel(photoColumns ? { ...v, unit_number: null, status: statusText(v) } : { ...v, status: pill ?? v.status });
                const parts = vehicleCellParts({ year: v.year, make: displayVehicleWord(v.make ?? "") || v.make, model: displayVehicleWord(v.model ?? "") || v.model, plate: v.license_plate, vin: v.vin });
                return (
                  <CommandItem
                    key={v.id}
                    value={v.id}
                    aria-label={label}
                    className={photoColumns ? cn("grid min-h-14 gap-2 border-b border-border/50 py-2 last:border-b-0 data-[selected=true]:bg-muted data-[selected=true]:text-popover-foreground", gridCols) : undefined}
                    onSelect={() => {
                      onChange(v.id);
                      setOpen(false);
                      setQ("");
                    }}
                  >
                    <Check
                      className={cn("h-4 w-4 shrink-0", !photoColumns && "mr-2", value === v.id ? "opacity-100" : "opacity-0")}
                    />
                    {photoColumns ? <>
                      <VehiclePickerPhoto vehicleId={v.id} label={label} onEnlarge={setEnlarged} />
                      <span className="min-w-0">
                        <span className="block break-words text-[12px] font-medium">{parts.title}</span>
                        <span className="block break-words text-[11px] tabular-nums text-muted-foreground">{parts.detailLine}</span>
                      </span>
                      {pill
                        ? <VehicleStatusBadge status={v.status} variant="pending" label={pill} data-availability="upcoming" className="max-w-full px-1.5 text-[10px]" />
                        : <VehicleStatusBadge status={v.status} className="max-w-full px-1.5 text-[10px]" />}
                    </> : <span className="truncate">{label}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
    <Dialog open={!!enlarged} onOpenChange={(o) => { if (!o) setEnlarged(null); }}>
      <DialogContent
        data-testid="vehicle-photo-lightbox"
        overlayClassName="z-[300]"
        className="z-[301] w-[min(56rem,calc(100vw-1.5rem))] max-w-none gap-2 border-0 bg-black p-2 sm:rounded-lg [&>button]:text-white"
      >
        <DialogTitle className="pr-8 text-sm font-medium text-white">{enlarged?.label}</DialogTitle>
        <DialogDescription className="sr-only">Larger photo of this vehicle. Press Escape or Close to return to the list.</DialogDescription>
        {enlarged ? <img src={enlarged.url} alt={`${enlarged.label} Photo`} className="max-h-[75vh] w-full rounded-md object-contain" /> : null}
      </DialogContent>
    </Dialog>
    </>
  );
}

/** The one shared vehicle picker (thumbnail + enlarge, plate, VIN last 6, search). */
export { VehicleCombobox as VehiclePicker };
