import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** archiveVehicle and restoreVehicle both require a Manager. Marketing-photo publish stays Admin-only and is not this path. */
export const LISTING_ACTION_DENIED = "A Manager or Admin can unlist or relist a vehicle.";

/**
 * Unlist opens the existing archive dialog. Relist is one click and calls
 * restoreVehicle. Both sit on the title row when layout is "title".
 */
export function VehicleListingActions({
  unlisted,
  canManage,
  busy = false,
  onUnlist,
  onRelist,
  layout,
}: {
  unlisted: boolean;
  canManage: boolean;
  busy?: boolean;
  onUnlist: () => void;
  onRelist: () => void;
  layout: "title" | "row";
}) {
  const relistClass =
    layout === "title"
      ? "inline-flex items-center rounded-md bg-[#1C8F57] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
      : "inline-flex h-7 items-center rounded-md bg-[#1C8F57] px-2.5 text-[12px] font-medium text-white disabled:opacity-50";
  const unlistClass =
    layout === "title"
      ? "inline-flex items-center rounded-md bg-[#E6E6EA] px-3 py-1.5 text-[12px] font-medium text-[#3F3F46]"
      : "inline-flex h-7 items-center rounded-md bg-[#E6E6EA] px-2.5 text-[12px] font-medium text-[#3F3F46]";

  if (layout === "title") {
    if (!canManage) {
      if (!unlisted) return null;
      return <span data-testid="relist-vehicle-denied" className="max-w-[16rem] text-right text-[12px] text-[#55555E]">{LISTING_ACTION_DENIED}</span>;
    }
    if (unlisted) {
      return (
        <button type="button" data-testid="relist-vehicle" disabled={busy} onClick={onRelist} className={relistClass}>
          {busy ? "Relisting…" : "Relist"}
        </button>
      );
    }
    return <button type="button" data-testid="unlist-vehicle" onClick={onUnlist} className={unlistClass}>Unlist</button>;
  }

  return (
    <div className="flex items-center justify-end gap-1.5" data-no-row-click>
      {unlisted ? (
        canManage ? (
          <button type="button" data-testid="relist-vehicle" disabled={busy} onClick={onRelist} className={relistClass}>
            {busy ? "Relisting…" : "Relist"}
          </button>
        ) : (
          <span data-testid="relist-vehicle-denied" className="max-w-[9rem] text-right text-[11px] leading-tight text-[#55555E]">{LISTING_ACTION_DENIED}</span>
        )
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Vehicle Actions"
            data-testid="vehicle-row-menu"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9A9AA3] hover:bg-[#F4F4F6] hover:text-[#111114]"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 bg-white">
          {unlisted ? (
            <DropdownMenuItem
              disabled={!canManage || busy}
              data-testid="relist-vehicle-menu"
              onSelect={() => { if (canManage) onRelist(); }}
            >
              {canManage ? "Relist" : LISTING_ACTION_DENIED}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={!canManage}
              data-testid="unlist-vehicle"
              onSelect={() => { if (canManage) onUnlist(); }}
            >
              {canManage ? "Unlist" : LISTING_ACTION_DENIED}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
