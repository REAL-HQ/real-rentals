import { AdminToolbar, TOOLBAR, TopSearchChip } from "./AdminToolbar";
import { rowOpenProps, rowHref } from "@/lib/row-click";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listVehicles } from "@/lib/vehicles-list.functions";
import { getVehicleCardStats } from "@/lib/vehicle-card-stats.functions";
import { vehicleCardLines } from "@/lib/vehicle-card-stats";
import { VehicleGridCard } from "./VehicleGridCard";
import { KeysTrackerIcons } from "./KeysTrackerIcons";
import { SpareTrackersPill } from "./SpareTrackersPill";
import {
  availabilityLabel,
  vehicleListDisplayStatus,
  vehicleRowNumber,
  isReadinessFilter,
  KEYS_TRACKER_FILTER,
  READINESS_BANDS,
  READINESS_HINT,
  READINESS_LABEL,
  VEHICLE_LIST_PAGE_SIZE,
  ON_RENT_STATUS_FILTER,
  type ReadinessBand,
  type VehicleListRow,
} from "@/lib/vehicles-list";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { VehicleStaffPhoto } from "./VehicleStaffPhoto";
import { VehicleCell } from "./VehicleCell";
import { listVehicleMedia, type VehicleMedia } from "@/lib/vehicle-media.functions";
import { VehicleProfile } from "./VehicleProfile";
import { VehiclesCalendar } from "./VehiclesCalendar";
import { VehiclePhotoViewer } from "./VehiclePhotos";
import { AddVehicleDialog } from "./AddVehicleDialog";
import { VehicleLifecycleDialog, type LifecycleMode } from "./VehicleLifecycleDialog";
import { toast } from "sonner";
import { Plus, Trash2, Car, Copy, List, LayoutGrid, CalendarDays, ChevronLeft, ChevronRight, ChevronDown, Wrench, CheckCircle2, Gauge, Download } from "lucide-react";
import { KpiCard, type KpiCardTone } from "./KpiCard";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { VehicleListingActions } from "./VehicleListingActions";
import { restoreVehicle, updateVehicleSection } from "@/lib/vehicles.functions";
import {
  VEHICLE_STATUS_MENU_OPTIONS,
  vehicleStatusMenuChoice,
  vehicleStatusMenuCurrent,
  vehicleStatusMenuRestore,
} from "@/lib/vehicle-status-menu";
import { displayVehicleWord } from "@/lib/display-normalize";
import { vehiclesListModel, vehiclesListTitle } from "@/lib/vehicles-list-title";
import { bodyTypeLabel } from "@/lib/vehicle-defaults";
import { vehiclesCsv, vehiclesCsvFileName } from "@/lib/vehicles-export";
import { getMilesByYear } from "@/lib/mileage-log.functions";
import { milesByYearDefaultYear } from "@/lib/mileage-log";
import { downloadText, toCsv } from "./accounting/TableBits";
import { EmptyState } from "./ui";
import { adminUpcomingPill, easternTodayIso } from "@/lib/listing-availability";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fmtDateWeekday } from "@/lib/date-format";
import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { MaintenanceDue } from "./MaintenanceDue";
import { MAINTENANCE_DUE_ENABLED } from "@/lib/maintenance-due";
import { MaintenanceLogBadge, MaintenanceLogBadgeSource } from "./MaintenanceLog";
import { RenewalVehicleBadge, RenewalVehicleIcon, renewalIndicatorStyle, useRenewalBadges } from "./RenewalBadge";
import type { LogAttention } from "@/lib/maintenance-log";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type ListState = {
  q?: string;
  status?: string;
  body?: string;
  partner?: string;
  sort?: string;
  page?: string;
  view?: string;
  ready?: string;
};
const VIEW_KEY = "rr.vehicles.view";

/** Vehicles-only density: the full filter/action set fits a 100% desktop view. */
const VEHICLE_TOOLBAR = {
  // The compact AdminToolbar sizes the search and filter cells; controls fill them.
  search: "h-8 w-full min-w-0 rounded-md border border-border bg-white px-2.5 text-[13px]",
  select: "h-8 w-full min-w-0 bg-white text-[13px] text-foreground",
  button: TOOLBAR.button.replace("h-9", "h-8").replace("px-3.5", "px-3").replace("text-sm", "text-[13px]"),
  primary: TOOLBAR.primary.replace("h-9", "h-8").replace("px-3.5", "px-3").replace("text-sm", "text-[13px]"),
  segmented: TOOLBAR.segmented.replace("h-9", "h-8"),
  segment: TOOLBAR.segment.replace("px-2", "px-1.5").replace("text-xs", "text-[11px]"),
} as const;

function vehicleName(v: VehicleListRow) {
  return [v.year, displayVehicleWord(v.make ?? ""), displayVehicleWord(v.model ?? "")].filter(Boolean).join(" ");
}

/** Cards view title: keeps the year (Cards has no Year column) and adds "Hybrid" for hybrid cars. */
function vehicleCardName(v: VehicleListRow) {
  return vehiclesListTitle(v, { includeYear: true }, displayVehicleWord) || vehicleName(v);
}

/** Icon-only copy control used next to the shared plate / VIN line. */
function CopyVinButton({ vin }: { vin: string }) {
  return (
    <button
      type="button"
      aria-label={`Copy full VIN ${vin}`}
      title={`Copy ${vin}`}
      onClick={(event) => { event.stopPropagation(); void navigator.clipboard.writeText(vin); toast.success(`VIN copied: ${vin}`); }}
      className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-white hover:text-foreground"
    >
      <Copy className="h-3.5 w-3.5" />
    </button>
  );
}

function CopyVin({ vin }: { vin: string | null }) {
  if (!vin) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate font-mono" title={vin}>…{vin.slice(-6)}</span>
      <CopyVinButton vin={vin} />
    </span>
  );
}

/** Shared vehicle cell plus the Vehicles-list photo gallery and copy-VIN control. */
function VehicleListCell({
  vehicle,
  titleExtra,
  after,
  renewal,
  omitYear = false,
}: {
  vehicle: VehicleListRow;
  titleExtra?: React.ReactNode;
  after?: React.ReactNode;
  /** Renewal icon (option B), shown right after the key and tracker icons. */
  renewal?: React.ReactNode;
  /** Desktop Vehicles list: the Year column shows the year, so the title leaves it out. */
  omitYear?: boolean;
}) {
  const loadMedia = useServerFn(listVehicleMedia);
  const staffPath = vehicle.thumbnailPath ?? null;
  const [opening, setOpening] = useState(false);
  const [viewer, setViewer] = useState<{ items: VehicleMedia[]; index: number } | null>(null);

  async function openPhotos(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (opening) return;
    setOpening(true);
    try {
      const result = await loadMedia({ data: { vehicleId: vehicle.id } });
      const confirmed = new Set(result.confirmedCarPhotoIds ?? []);
      const items = result.items.filter((item) => item.kind === "original" && confirmed.has(item.id));
      if (!items.length) {
        toast.error("No confirmed car photos are available for this vehicle.");
        return;
      }
      const lead = items.findIndex((item) => item.storage_path === staffPath);
      setViewer({ items, index: Math.max(0, lead) });
    } catch {
      toast.error("Could not load this vehicle's photos.");
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <VehicleCell
        vehicleId={vehicle.id}
        vehicle={{
          year: omitYear ? null : vehicle.year,
          make: vehicle.make,
          model: vehiclesListModel(vehicle, displayVehicleWord) || vehicle.model,
          plate: vehicle.license_plate,
          vin: vehicle.vin,
        }}
        compactPlateVin
        thumbnailPath={staffPath}
        onThumbClick={staffPath ? openPhotos : undefined}
        thumbBusy={opening}
        titleExtra={titleExtra}
        after={after}
        trailing={
          <>
            {vehicle.vin ? <CopyVinButton vin={vehicle.vin} /> : null}
            <KeysTrackerIcons v={vehicle} extra={renewal} />
          </>
        }
      />
      {viewer && (
        <VehiclePhotoViewer
          items={viewer.items}
          index={viewer.index}
          onIndex={(index) => setViewer((current) => current ? { ...current, index } : null)}
          onClose={() => setViewer(null)}
        />
      )}
    </>
  );
}

export function Availability({ v, menu }: { v: VehicleListRow; menu?: ListingMenu }) {
  const [editing, setEditing] = useState(false);
  const display = vehicleListDisplayStatus(v);
  const retired = display === "retired";
  const archived = !retired && display === "archived";
  const upcoming = retired || archived ? null : adminUpcomingPill(v);
  const pill = retired
    ? <VehicleStatusBadge status="retired" label="Retired" />
    : archived
    ? <VehicleStatusBadge variant="neutral" status="archived" label="Unlisted" />
    : upcoming
    ? <VehicleStatusBadge status={v.status} variant={upcoming.variant} label={upcoming.label} data-availability="upcoming" />
    : <VehicleStatusBadge status={v.on_rent ? "on_rent" : v.status} label={availabilityLabel(v)} />;
  if (!menu) return pill;
  // Available From: the whole team (Coordinator, Manager, Owner), never on a car that is
  // rented, unlisted, retired, sold or archived.
  const dates = menu.availableFrom && !v.on_rent && !retired && !archived && !["sold", "archived", "retired", "rented"].includes(String(v.status ?? "").toLowerCase())
    ? menu.availableFrom
    : null;
  const statusMenu = (children: ReactNode) => menu.status
    ? <StatusPillMenu v={v} menu={menu} status={menu.status} name="Availability" onAvailableFrom={dates ? () => setEditing(true) : undefined}>{children}</StatusPillMenu>
    : children;
  if (!dates) return <>{statusMenu(pill)}</>;
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <PopoverAnchor asChild>
        <span className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {upcoming || !menu.status ? (
            <>
              <PopoverTrigger asChild>
                <button type="button" aria-label="Change Available From" data-testid="available-from-pill" className="inline-flex rounded-full focus-visible:outline-2 focus-visible:outline-ring">
                  {pill}
                </button>
              </PopoverTrigger>
              {statusMenu(null)}
            </>
          ) : statusMenu(pill)}
        </span>
      </PopoverAnchor>
      <AvailableFromEditor v={v} save={dates} onDone={() => setEditing(false)} />
    </Popover>
  );
}

/** Pill date editor: Available From date, Save, and Clear. Same save as the editor. */
function AvailableFromEditor({ v, save, onDone }: { v: VehicleListRow; save: AvailableFromChange; onDone: () => void }) {
  const current = typeof v.available_from === "string" ? v.available_from.slice(0, 10) : "";
  const [day, setDay] = useState(current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDay(current); setError(null); }, [current]);
  const run = async (next: string | null) => {
    setError(null);
    const r = await save.onSave(v, next);
    if (r.ok) onDone();
    else setError(r.error);
  };
  return (
    <PopoverContent align="start" className="w-64 bg-white p-3 text-foreground" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} data-testid="available-from-editor">
      <label htmlFor={`af-${v.id}`} className="mb-1 block text-xs font-medium text-muted-foreground">Available From</label>
      <DatePickerInput
        id={`af-${v.id}`}
        type="date"
        value={day}
        min={easternTodayIso()}
        onChange={(e) => setDay(e.target.value)}
        aria-invalid={error ? true : undefined}
        className={`h-9 w-full rounded-md border bg-white px-2 text-sm ${error ? "border-[#DC2626]" : "border-border"}`}
      />
      {error ? <p role="alert" className="mt-1.5 text-[11px] font-medium text-[#DC2626]">{error}</p> : null}
      <div className="mt-3 flex items-center justify-between gap-2">
        <button type="button" disabled={save.busy || !current} onClick={() => void run(null)} className="h-8 rounded-md border border-[#D6D6DB] bg-white px-3 text-[12px] font-medium text-[#111114] hover:bg-[#FAFAFB] disabled:opacity-50">
          Clear
        </button>
        <button type="button" disabled={save.busy || !day || day === current} onClick={() => void run(day)} className="h-8 rounded-md bg-[#D03020] px-3 text-[12px] font-semibold text-white hover:bg-[#B52818] disabled:opacity-50">
          {save.busy ? "Saving…" : "Save"}
        </button>
      </div>
    </PopoverContent>
  );
}

/**
 * Availability caret: every status the editor's Status select offers, with the
 * current one checked. Saves through the editor's own path (menu.status), so
 * the editor's refusals come back as the same error. Archived opens the Unlist
 * dialog; Unlisted and Retired cars keep Relist / Return To Fleet.
 */
type StatusChange = { onPick: (next: string) => void; busy?: boolean };
type AvailableFromChange = { onSave: (v: VehicleListRow, next: string | null) => Promise<{ ok: true } | { ok: false; error: string }>; busy?: boolean };
function StatusPillMenu({ v, menu, status, name, children, onAvailableFrom }: { v: VehicleListRow; menu: ListingMenu; status: StatusChange; name: string; children: ReactNode; onAvailableFrom?: () => void }) {
  const current = vehicleStatusMenuCurrent(v);
  const restore = vehicleStatusMenuRestore(v);
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Change ${name}`} disabled={menu.busy || status.busy} className="inline-flex items-center gap-0.5 rounded-full focus-visible:outline-2 focus-visible:outline-ring">
            {children}
            <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" collisionPadding={8} className="bg-white text-foreground" onClick={(e) => e.stopPropagation()} data-testid="vehicle-status-menu">
          {VEHICLE_STATUS_MENU_OPTIONS.map((o) => (
            <DropdownMenuCheckboxItem
              key={o.value}
              checked={o.value === current}
              onSelect={() => {
                const choice = vehicleStatusMenuChoice(current, o.value);
                if (choice.kind === "archive") menu.onUnlist();
                else if (choice.kind === "save") status.onPick(choice.status);
              }}
              className="whitespace-nowrap text-[13px]"
              data-status-option={o.value}
            >
              {o.label}
            </DropdownMenuCheckboxItem>
          ))}
          {restore ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => menu.onRelist()} className="whitespace-nowrap pl-8 text-[13px]">{restore}</DropdownMenuItem>
            </>
          ) : null}
          {onAvailableFrom ? (
            <>
              <DropdownMenuSeparator />
              {/* Opens after the menu closes so focus lands in the date editor. */}
              <DropdownMenuItem onSelect={() => setTimeout(onAvailableFrom, 0)} className="whitespace-nowrap pl-8 text-[13px]" data-testid="available-from-menu-item">Available From</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** Unlist / Relist / Return To Fleet from a pill. Reuses the existing Unlist dialog and restoreVehicle. */
export type ListingMenu = { onUnlist: () => void; onRelist: () => void; busy?: boolean; status?: StatusChange; availableFrom?: AvailableFromChange };
function ListingPillMenu({ v, menu, name, children }: { v: VehicleListRow; menu: ListingMenu; name: string; children: ReactNode }) {
  const display = vehicleListDisplayStatus(v);
  const retired = display === "retired";
  const archived = !retired && (display === "archived" || v.status === "archived");
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Change ${name}`} disabled={menu.busy} className="inline-flex items-center gap-0.5 rounded-full focus-visible:outline-2 focus-visible:outline-ring">
            {children}
            <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="bg-white text-foreground" onClick={(e) => e.stopPropagation()}>
          {retired
            ? <DropdownMenuItem onSelect={() => menu.onRelist()}>Return To Fleet</DropdownMenuItem>
            : archived
            ? <DropdownMenuItem onSelect={() => menu.onRelist()}>Relist</DropdownMenuItem>
            : <DropdownMenuItem onSelect={() => menu.onUnlist()}>Unlisted</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/**
 * An open swap on this car. A signed swap leaves both cars where they were
 * until Complete Swap is pressed on the booking, so say so here and link there.
 */
export function SwapNotice({ v }: { v: VehicleListRow }) {
  const n = v.swap_notice;
  if (!n) return null;
  const signed = n.status === "signed";
  const cls = signed
    ? "inline-flex items-center rounded-full border border-[#F2C94C] bg-[#FFF8E1] px-2 py-0.5 text-[11px] font-medium text-[#7A5B00]"
    : "inline-flex items-center rounded-full border border-[#EDEDF0] bg-white px-2 py-0.5 text-[11px] text-[#55555E]";
  const title = signed
    ? `${n.role === "outgoing" ? "Outgoing Vehicle" : "Replacement Vehicle"} · Renter Signed · Open The Booking And Press Complete Swap At The Handover`
    : "Swap Agreement Waiting For The Renter's Signature";
  return n.href ? (
    <a href={n.href} data-testid="vehicle-swap-notice" title={title} onClick={(e) => e.stopPropagation()} className={cls}>
      {n.label}
    </a>
  ) : (
    <span data-testid="vehicle-swap-notice" title={title} className={cls}>{n.label}</span>
  );
}

/**
 * Readiness, in the list. Same pill as Availability (VehicleStatusBadge):
 * light fill, 1px border, text in that hue.
 *
 * Listed uses the green success pill. Listing Ready uses the light yellow
 * pending pill. Unlisted uses the gray Archived pill. Retired uses the red
 * attention pill. Rental Ready uses the amber warning pill. Needs Setup uses
 * the red attention pill.
 */
const READINESS_BADGE: Record<ReadinessBand, "success" | "pending" | "neutral" | "warning" | "attention"> = {
  listed: "success",
  listing_ready: "pending",
  unlisted: "neutral",
  retired: "attention",
  rental_ready: "warning",
  not_ready: "attention",
};
const READINESS_DOT: Record<ReadinessBand, string> = {
  listed: "bg-success",
  listing_ready: "bg-[#E6B325]",
  unlisted: "bg-muted-foreground",
  retired: "bg-destructive",
  rental_ready: "bg-warning-foreground",
  not_ready: "bg-destructive",
};

export function ReadinessPill({ v, menu }: { v: VehicleListRow; menu?: ListingMenu }) {
  const gaps = v.readinessGaps ?? [];
  const retired = vehicleListDisplayStatus(v) === "retired";
  const pill = (
    <VehicleStatusBadge
      variant={READINESS_BADGE[v.readiness]}
      status={v.readiness}
      label={READINESS_LABEL[v.readiness]}
      data-readiness={v.readiness}
      title={retired ? "Retired from the working fleet." : gaps.length ? `Missing: ${gaps.join(", ")}` : READINESS_HINT[v.readiness]}
    />
  );
  return menu ? <ListingPillMenu v={v} menu={menu} name="Readiness">{pill}</ListingPillMenu> : pill;
}

function Rate({ v }: { v: VehicleListRow }) {
  return v.weekly_rate == null ? <span className="text-muted-foreground">Rate Not Set</span> : <span className="font-medium text-foreground">${v.weekly_rate}/wk</span>;
}

type VehiclesPanelProps = {
  externalSearch?: string;
  /** Clears the shared top-bar search (it's applied here too). */
  onClearExternalSearch?: () => void;
  autoOpenAdd?: boolean;
  openId?: string | null;
  listState?: ListState;
  canSeeMaintenanceDue?: boolean;
  /** Archive and restore are Manager and Admin. Coordinators see why the button is unavailable. */
  canManageListing?: boolean;
  /** Set or clear Available From from the pill: Coordinator and up. */
  canEditAvailableFrom?: boolean;
  /** Whole-table vehicle count for the page title, including archived and retired. */
  onFleetTotal?: (total: number | null) => void;
};

export function VehiclesPanel(props: VehiclesPanelProps = {}) {
  return (
    <MaintenanceLogBadgeSource>
      {(reminders, remindersFailed) => <FleetVehicles {...props} reminders={reminders} remindersFailed={remindersFailed} />}
    </MaintenanceLogBadgeSource>
  );
}

function FleetVehicles({
  externalSearch = "",
  onClearExternalSearch,
  autoOpenAdd = false,
  openId = null,
  listState = {},
  canSeeMaintenanceDue = false,
  canManageListing = false,
  canEditAvailableFrom = canManageListing,
  onFleetTotal,
  reminders = {},
  remindersFailed = false,
}: VehiclesPanelProps & {
  canSeeMaintenanceDue?: boolean;
  reminders?: Record<string, LogAttention>;
  remindersFailed?: boolean;
} = {}) {
  const [partners, setPartners] = useState<Array<{ id: string; name: string }>>([]);
  const navigate = useNavigate();
  const viewing = openId;

  // List state lives in the URL so refresh, back and shared links keep it.
  const q = listState.q ?? "";
  const statusFilter = listState.status ?? "all";
  const bodyFilter = listState.body ?? "all";
  const partnerFilter = listState.partner ?? "all";
  const readyFilter = isReadinessFilter(listState.ready) ? listState.ready : "all";
  const sort = listState.sort ?? "unit";
  const page = Math.max(1, Number(listState.page) || 1);
  const [storedView, setStoredView] = useState<string | null>(null);
  useEffect(() => {
    try { setStoredView(window.localStorage.getItem(VIEW_KEY)); } catch { /* ignore */ }
  }, []);
  const requestedView = listState.view ?? storedView ?? "list";
  const dueAllowed = MAINTENANCE_DUE_ENABLED && canSeeMaintenanceDue;
  const renewalBadges = useRenewalBadges(canSeeMaintenanceDue);
  const renewalIconMode = renewalIndicatorStyle() === "icon";
  const renewalIcon = (id: string) => (renewalIconMode && renewalBadges[id] ? <RenewalVehicleIcon badge={renewalBadges[id]} /> : null);
  const renewalPill = (id: string) => (!renewalIconMode && renewalBadges[id] ? <RenewalVehicleBadge badge={renewalBadges[id]} /> : null);
  const view = requestedView === "due" && !dueAllowed ? "list" : requestedView;

  const listSearch = useCallback(
    (over: Partial<ListState> = {}) => {
      const next: ListState = { q, status: statusFilter, body: bodyFilter, partner: partnerFilter, sort, page: String(page), view: listState.view, ready: readyFilter, ...over };
      const out: Record<string, string> = { tab: "vehicles" };
      if (next.q) out.q = next.q;
      if (next.status && next.status !== "all") out.vstatus = next.status;
      if (next.body && next.body !== "all") out.body = next.body;
      if (next.partner && next.partner !== "all") out.partner = next.partner;
      if (next.sort && next.sort !== "unit") out.sort = next.sort;
      if (next.ready && next.ready !== "all") out.ready = next.ready;
      if (next.page && next.page !== "1") out.page = next.page;
      if (next.view) out.view = next.view;
      return out;
    },
    [q, statusFilter, bodyFilter, partnerFilter, sort, page, listState.view, readyFilter],
  );
  const setList = useCallback(
    (over: Partial<ListState>) => void navigate({ to: "/admin", resetScroll: false, search: listSearch({ page: "1", ...over }) as any, replace: true }),
    [navigate, listSearch],
  );
  const setViewing = useCallback(
    (id: string | null) => void navigate({ to: "/admin", resetScroll: false, search: (id ? { ...listSearch(), id } : listSearch()) as any }),
    [navigate, listSearch],
  );

  const [adding, setAddingLocal] = useState(autoOpenAdd);
  const setAdding = useCallback(
    (next: boolean) => {
      setAddingLocal(next);
      if (!next) void navigate({ to: "/admin", resetScroll: false, search: listSearch() as any, replace: true });
    },
    [navigate, listSearch],
  );
  useEffect(() => {
    if (autoOpenAdd) setAddingLocal(true);
  }, [autoOpenAdd]);

  // Typing is local; the URL (and the server query) follow after a pause.
  const [searchInput, setSearchInput] = useState(q);
  useEffect(() => setSearchInput(q), [q]);
  useEffect(() => {
    if (searchInput === q) return;
    const t = setTimeout(() => setList({ q: searchInput.trim() }), 300);
    return () => clearTimeout(t);
  }, [searchInput, q, setList]);

  const effectiveQ = (externalSearch || q).trim();
  const fetchList = useServerFn(listVehicles);
  const params = { q: effectiveQ, status: statusFilter, body: bodyFilter, partner: partnerFilter, sort, ready: readyFilter, page, pageSize: VEHICLE_LIST_PAGE_SIZE };
  const listQuery = useQuery({
    queryKey: ["admin-vehicles-list", params],
    queryFn: () => fetchList({ data: params }),
    placeholderData: keepPreviousData,
  });
  const result = listQuery.data;
  const rows = result?.rows ?? [];
  useEffect(() => {
    if (result?.fleetStats) onFleetTotal?.(Math.max(0, (result.fleetStats.total ?? 0) - (result.fleetStats.archived ?? 0) - (result.fleetStats.retired ?? 0)));
    else if (result?.fleetTotal != null) onFleetTotal?.(result.fleetTotal);
  }, [onFleetTotal, result?.fleetTotal]);
  const sortedVehicles = useTableSort(rows, {
    // Sort by make and model, then by year, so hybrids stay with the same model
    // in year order instead of being pushed after every non-hybrid of that model.
    vehicle: { kind: "text", get: (v) => [displayVehicleWord(v.make ?? ""), displayVehicleWord(v.model ?? ""), v.year ?? ""].filter(Boolean).join(" ") },
    year: { kind: "number", get: (v) => v.year },
    color: { kind: "text", get: (v) => v.color },
    type: { kind: "text", get: (v) => (v.body_type ? bodyTypeLabel(v.body_type) : null) },
    readiness: { kind: "status", get: (v) => READINESS_LABEL[v.readiness] },
    availability: { kind: "status", get: (v) => availabilityLabel(v) },
    rate: { kind: "number", get: (v) => v.weekly_rate, firstDir: "desc" },
  });
  const total = result?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / VEHICLE_LIST_PAGE_SIZE));
  const load = useCallback(() => void listQuery.refetch(), [listQuery]);

  useEffect(() => {
    supabase
      .from("partners")
      .select("id,name")
      .order("name")
      .then(({ data }) => setPartners(data || []));
  }, []);
  // No direct browser deletes: Archive / Restore / Delete Permanently all go
  // through audited server actions.
  const [lifecycle, setLifecycle] = useState<{ v: VehicleListRow; mode: LifecycleMode } | null>(null);
  const relistVehicle = useServerFn(restoreVehicle);
  const [relistingId, setRelistingId] = useState<string | null>(null);
  const saveStatus = useServerFn(updateVehicleSection);
  const [statusSavingId, setStatusSavingId] = useState<string | null>(null);
  // Same server save as the editor's Status select (identity section, status
  // only), so the same rules refuse the same changes with the same message.
  async function changeStatus(v: VehicleListRow, next: string) {
    if (!canManageListing || statusSavingId) return;
    setStatusSavingId(v.id);
    try {
      const result = await saveStatus({ data: { id: v.id, section: "identity", values: { status: next }, intended: ["status"] } });
      if (!result.ok) {
        toast.error(result.error ?? "Could not change this vehicle's status.");
        return;
      }
      const label = VEHICLE_STATUS_MENU_OPTIONS.find((o) => o.value === next)?.label ?? next;
      toast.success(`Status set to ${label}`);
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "A Manager or Admin can change a vehicle's status.");
    } finally {
      setStatusSavingId(null);
    }
  }
  // Available From from the pill or the status menu: the editor's save path
  // (identity section, available_from only), so the same rules and the same
  // audit entry apply. The whole team (Coordinator and up) may edit it.
  async function saveAvailableFrom(v: VehicleListRow, next: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!canEditAvailableFrom) return { ok: false, error: "Only the team can change Available From." };
    setStatusSavingId(v.id);
    try {
      const result = await saveStatus({ data: { id: v.id, section: "identity", values: { available_from: next }, intended: ["available_from"] } });
      if (!result.ok) return { ok: false, error: result.error ?? "Could not change Available From." };
      toast.success(next ? `Available From Set To ${fmtDateWeekday(next)}` : "Available From Cleared");
      load();
      return { ok: true };
    } catch (e: unknown) {
      return { ok: false, error: e instanceof Error ? e.message : "Could not change Available From." };
    } finally {
      setStatusSavingId(null);
    }
  }
  const listingMenu = (v: VehicleListRow): ListingMenu | undefined =>
    canManageListing
      ? { onUnlist: () => setLifecycle({ v, mode: "archive" }), onRelist: () => void relist(v), busy: relistingId === v.id,
          status: { onPick: (next) => void changeStatus(v, next), busy: statusSavingId === v.id },
          availableFrom: { onSave: saveAvailableFrom, busy: statusSavingId === v.id } }
      : undefined;
  // Coordinators get the Available From editor on the pill, nothing else.
  const availabilityMenu = (v: VehicleListRow): ListingMenu | undefined =>
    listingMenu(v) ?? (canEditAvailableFrom
      ? { onUnlist: () => {}, onRelist: () => {}, availableFrom: { onSave: saveAvailableFrom, busy: statusSavingId === v.id } }
      : undefined);
  async function relist(v: VehicleListRow) {
    if (!canManageListing || relistingId) return;
    setRelistingId(v.id);
    try {
      const result = await relistVehicle({ data: { id: v.id } });
      if (!result.ok) {
        toast.error(result.error ?? "Could not relist this vehicle.");
        return;
      }
      const missing = result.missing?.length ? ` Still missing: ${result.missing.join(", ")}.` : "";
      const retired = v.status === "retired";
      toast.success(retired ? "Returned To Fleet" : "Relisted", {
        description: retired
          ? `Status is Needs Setup until someone makes it Available.${missing}`
          : `Back on the public site, with status Needs Setup until someone makes it Available.${missing}`,
      });
      load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "A Manager or Admin can relist a vehicle.");
    } finally {
      setRelistingId(null);
    }
  }

  function chooseView(next: "list" | "cards" | "due" | "calendar") {
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* ignore */ }
    setStoredView(next);
    // Switching views keeps the scroll position (resetScroll: false), so a page
    // scrolled down in List or Cards opened Calendar with the stat cards slid
    // under the sticky page header, clipping their tops and labels. Start each
    // view at the top so the stat cards are fully visible.
    window.scrollTo({ top: 0, left: 0 });
    void navigate({ to: "/admin", resetScroll: false, search: listSearch({ view: next }) as any, replace: true });
  }
  // A restored scroll position (reload or back) can leave the stat cards under
  // the sticky header on first paint. If they are partly covered, scroll up
  // just enough to show them in full.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      const cards = document.querySelector<HTMLElement>("[data-testid=" + "vehicle-stat-cards" + "]");
      if (!cards) return;
      const sticky = Array.from(document.querySelectorAll<HTMLElement>("div")).find((el) => el.classList.contains("md:sticky") && el.classList.contains("md:top-0")) ?? null;
      const cover = sticky ? sticky.getBoundingClientRect().bottom : 0;
      const top = cards.getBoundingClientRect().top;
      if (window.scrollY > 0 && top < cover) window.scrollBy({ top: top - cover - 8, left: 0 });
    });
    return () => window.cancelAnimationFrame(id);
  }, [view]);

  const topSearch = externalSearch.trim();
  const hasActiveFilters = topSearch !== "" || q !== "" || statusFilter !== "all" || bodyFilter !== "all" || partnerFilter !== "all" || readyFilter !== "all";
  function clearAll() {
    setSearchInput("");
    setList({ q: "", status: "all", body: "all", partner: "all", ready: "all" });
    if (topSearch) onClearExternalSearch?.();
  }
  // Use the returned page while keepPreviousData is showing the prior page.
  const rowNumber = (index: number) => vehicleRowNumber(result?.page ?? page, result?.pageSize ?? VEHICLE_LIST_PAGE_SIZE, index);
  const firstShown = rows.length === 0 ? 0 : rowNumber(0);
  const lastShown = rows.length === 0 ? 0 : rowNumber(rows.length - 1);
  // Export CSV: exactly the rows on screen, in the order shown.
  const exportCsv = () => {
    const blob = new Blob([vehiclesCsv(sortedVehicles.rows, rowNumber)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = vehiclesCsvFileName();
    link.click();
    URL.revokeObjectURL(url);
  };
  // Mileage Log: year-end Miles By Year for every car (last year through January).
  const fetchMilesByYear = useServerFn(getMilesByYear);
  const [milesBusy, setMilesBusy] = useState(false);
  const exportMilesByYear = async () => {
    const year = milesByYearDefaultYear(new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }));
    setMilesBusy(true);
    try {
      const res = await fetchMilesByYear({ data: { year } });
      if (!res.ok) { toast.error(res.error); return; }
      downloadText(`miles-by-year-${year}.csv`, toCsv(res.rows));
    } finally {
      setMilesBusy(false);
    }
  };
  // Plan step 6 (Dolmar t985u): Earned this year (Owners), Utilization and Next on each card. Read only.
  const fetchCardStats = useServerFn(getVehicleCardStats);
  const cardIds = rows.map((v) => v.id);
  const cardStats = useQuery({
    queryKey: ["vehicle-card-stats", cardIds.join(",")],
    queryFn: () => fetchCardStats({ data: { vehicleIds: cardIds } }),
    enabled: cardIds.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
  const statById = new Map((cardStats.data?.stats ?? []).map((s) => [s.vehicleId, s]));
  const statYear = (cardStats.data?.today ?? "").slice(0, 4);

  const cardsGrid = (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-lg:min-w-0 ${view === "list" ? "md:hidden" : "xl:gap-5"}`}>
      {rows.map((v, index) => {
        if (view !== "list") {
          return (
            <VehicleGridCard
              key={v.id}
              v={v}
              index={rowNumber(index)}
              name={vehicleCardName(v)}
              stat={statById.get(v.id)}
              statYear={statYear}
              today={cardStats.data?.today ?? easternTodayIso()}
              reminder={reminders[v.id] ? <MaintenanceLogBadge state={reminders[v.id]} /> : null}
              renewal={renewalIcon(v.id) ?? renewalPill(v.id)}
              listingMenu={listingMenu(v)}
              availabilityMenu={availabilityMenu(v)}
              openProps={rowOpenProps(() => setViewing(v.id), rowHref({ tab: "vehicles", id: v.id }))}
              actions={(
                <>
                  <VehicleListingActions
                    layout="row"
                    unlisted={v.status === "archived"}
                    canManage={canManageListing && v.status !== "retired"}
                    busy={relistingId === v.id}
                    onUnlist={() => setLifecycle({ v, mode: "archive" })}
                    onRelist={() => void relist(v)}
                  />
                  {v.status === "archived" ? (
                    <button onClick={() => setLifecycle({ v, mode: "delete" })} aria-label="Delete Permanently" title="Delete Permanently" className="group rounded-md border border-border px-3 py-1.5 text-sm hover:border-real-red">
                      <Trash2 className="w-3.5 h-3.5 text-muted-foreground group-hover:text-real-red" />
                    </button>
                  ) : null}
                </>
              )}
            />
          );
        }
        return (
          <div key={v.id} {...rowOpenProps(() => setViewing(v.id), rowHref({ tab: "vehicles", id: v.id }))} className="rounded-2xl bg-soft overflow-hidden cursor-pointer transition-shadow hover:shadow-md max-lg:min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40">
            {view !== "list" && <div className="aspect-[4/3] bg-background flex items-center justify-center">
              <VehicleStaffPhoto path={v.thumbnailPath ?? null} name={vehicleName(v)} className="w-full h-full object-cover" />
            </div>}
            <div className="p-4">
              <div className="h-4 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground"><span className="mr-2 tabular-nums">#{rowNumber(index)}</span>{v.unit_number ?? ""}</div>
              {view === "list" ? (
                <div className="mt-1.5 flex min-w-0 items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <VehicleListCell
                      vehicle={v}
                      renewal={renewalIcon(v.id)}
                      after={v.swap_notice ? <div className="mt-1"><SwapNotice v={v} /></div> : null}
                    />
                  </div>
                  {reminders[v.id] ? <MaintenanceLogBadge state={reminders[v.id]} /> : null}
                </div>
              ) : (
                <div className="mt-0.5 truncate text-[17px] font-semibold tracking-tight">{vehicleCardName(v)}{reminders[v.id] ? <MaintenanceLogBadge state={reminders[v.id]} /> : null}</div>
              )}
              <dl className="mt-2.5 grid grid-cols-[44px_1fr] items-center gap-y-0.5 text-[13px] leading-6">
                <dt className="text-muted-foreground">Type</dt>
                <dd className="truncate">{v.body_type ? bodyTypeLabel(v.body_type) : <span className="text-muted-foreground">—</span>}</dd>
                <dt className="text-muted-foreground">Color</dt>
                <dd className="truncate">{displayVehicleWord(v.color ?? "") || <span className="text-muted-foreground">Not Set</span>}</dd>
                {view !== "list" ? <>
                  <dt className="text-muted-foreground">Plate</dt>
                  <dd className="flex min-w-0 items-center gap-1.5"><span className="truncate font-mono">{v.license_plate || <span className="text-muted-foreground">—</span>}</span><KeysTrackerIcons v={v} extra={renewalIcon(v.id)} /></dd>
                  <dt className="text-muted-foreground">VIN</dt>
                  <dd className="min-w-0"><CopyVin vin={v.vin} /></dd>
                </> : null}
              </dl>
              <div className="mt-2.5 text-[13px] text-muted-foreground"><Rate v={v} /></div>
              {statById.has(v.id) ? (
                <dl className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-background px-2.5 py-2 text-center" data-testid="vehicle-card-stats">
                  {vehicleCardLines(statById.get(v.id), statYear).map((line) => (
                    <div key={line.label} className="min-w-0">
                      <dt className="truncate text-[10.5px] text-muted-foreground">{line.label}</dt>
                      <dd className="truncate text-[13px] font-semibold tabular-nums">{line.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <div data-vehicle-status-row className="mt-2 flex items-center gap-1.5 whitespace-nowrap"><ReadinessPill v={v} menu={listingMenu(v)} /><Availability v={v} menu={availabilityMenu(v)} />{renewalPill(v.id)}</div>
              {view !== "list" && v.swap_notice ? <div className="mt-1.5"><SwapNotice v={v} /></div> : null}
              <div className="mt-3 flex items-center justify-end gap-2 max-lg:flex-wrap" onClick={(e) => e.stopPropagation()}>
                <VehicleListingActions
                  layout="row"
                  unlisted={v.status === "archived"}
                  canManage={canManageListing && v.status !== "retired"}
                  busy={relistingId === v.id}
                  onUnlist={() => setLifecycle({ v, mode: "archive" })}
                  onRelist={() => void relist(v)}
                />
                {v.status === "archived" ? (
                  <button onClick={() => setLifecycle({ v, mode: "delete" })} aria-label="Delete Permanently" title="Delete Permanently" className="group rounded-md border border-border px-3 py-1.5 text-sm hover:border-real-red">
                    <Trash2 className="w-3.5 h-3.5 text-muted-foreground group-hover:text-real-red" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const stats = result?.fleetStats ?? null;
  const statValue = (n: number | null | undefined) => (n == null ? "—" : String(n));
  // Unlisted (status archived) and Retired cars are not part of the vehicle count.
  const archivedCount = stats?.archived ?? 0;
  const retiredCount = stats?.retired ?? 0;
  const wholeTable = stats?.total ?? result?.fleetTotal;
  const unlistedExcludedTotal = wholeTable == null ? null : Math.max(0, wholeTable - archivedCount - retiredCount);

  return (
    <div className="min-w-0">
      {remindersFailed ? <p className="mb-3 text-sm text-[#D03020]" data-testid="maintenance-log-error">Could not load maintenance reminders.</p> : null}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="vehicle-stat-cards">
        <VehicleStatCard
          label="Total"
          value={statValue(unlistedExcludedTotal)}
          hint="Excludes Unlisted & Retired"
          tone="blue"
          icon={Car}
          active={statusFilter === "all"}
          onClick={() => setList({ status: "all" })}
        />
        <VehicleStatCard
          label="Rented"
          value={statValue(stats?.rented)}
          hint="Active Rentals"
          tone="green"
          icon={CheckCircle2}
          active={statusFilter === ON_RENT_STATUS_FILTER}
          onClick={() => setList({ status: ON_RENT_STATUS_FILTER })}
        />
        <VehicleStatCard
          label="Available"
          value={statValue(stats?.available)}
          tone="neutral"
          icon={CheckCircle2}
          active={statusFilter === "available"}
          onClick={() => setList({ status: "available" })}
        />
        <VehicleStatCard
          label="Maintenance"
          value={statValue(stats?.maintenance)}
          tone="red"
          icon={Wrench}
          active={statusFilter === "maintenance"}
          onClick={() => setList({ status: "maintenance" })}
        />
        <VehicleStatCard
          label="Utilization"
          value={stats?.utilizationPct == null ? "—" : `${stats.utilizationPct}%`}
          hint="Of Active Fleet"
          tone="blue"
          icon={Gauge}
        />
      </div>
      <AdminToolbar compact
        search={
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search Vehicles…"
            title="Search Unit, VIN, Plate, Year, Make, Or Model"
            aria-label="Search Vehicles"
            className={VEHICLE_TOOLBAR.search}
          />
        }
        filters={
          <>
          <Select value={statusFilter} onValueChange={(v) => setList({ status: v })}>
            <SelectTrigger className={VEHICLE_TOOLBAR.select} aria-label="Status"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Status: All</SelectItem>
              <SelectItem value={ON_RENT_STATUS_FILTER}>Rented</SelectItem>
              {(result?.statuses ?? []).filter((status) => status !== "rented").map((s) => <SelectItem key={s} value={s}><VehicleStatusBadge status={s} label={s === "archived" ? "Unlisted" : s === "retired" ? "Retired" : availabilityLabel({ on_rent: false, status: s })} /></SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={bodyFilter} onValueChange={(v) => setList({ body: v })}>
            <SelectTrigger className={VEHICLE_TOOLBAR.select} aria-label="Type"><SelectValue placeholder="Type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Type: All</SelectItem>
              {(result?.bodyTypes ?? []).map((b) => <SelectItem key={b} value={b}>{bodyTypeLabel(b)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={partnerFilter} onValueChange={(v) => setList({ partner: v })}>
            <SelectTrigger className={VEHICLE_TOOLBAR.select} aria-label="Owner"><SelectValue placeholder="Owner" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Owner: All</SelectItem>
              <SelectItem value="__none__">Unassigned</SelectItem>
              {partners.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setList({ sort: v })}>
            <SelectTrigger className={VEHICLE_TOOLBAR.select} aria-label="Sort"><SelectValue placeholder="Sort" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="unit">Sort: Unit</SelectItem>
              <SelectItem value="make">Sort: Make</SelectItem>
              <SelectItem value="year">Sort: Year</SelectItem>
              <SelectItem value="color">Sort: Color</SelectItem>
              <SelectItem value="type">Sort: Type</SelectItem>
              <SelectItem value="rate">Sort: Rate</SelectItem>
              <SelectItem value="newest">Sort: Newest</SelectItem>
            </SelectContent>
          </Select>
          </>
        }
        actions={
          <>
          <div className={`hidden md:inline-flex ${VEHICLE_TOOLBAR.segmented}`} role="group" aria-label="View">
            <button onClick={() => chooseView("list")} aria-pressed={view === "list"} className={`${VEHICLE_TOOLBAR.segment} ${view === "list" ? "bg-[#F1F1F4] font-medium" : "text-muted-foreground"}`}><List className="h-3.5 w-3.5" /> List</button>
            <button onClick={() => chooseView("cards")} aria-pressed={view === "cards"} className={`${VEHICLE_TOOLBAR.segment} ${view === "cards" ? "bg-[#F1F1F4] font-medium" : "text-muted-foreground"}`}><LayoutGrid className="h-3.5 w-3.5" /> Cards</button>
            <button onClick={() => chooseView("calendar")} aria-pressed={view === "calendar"} className={`${VEHICLE_TOOLBAR.segment} ${view === "calendar" ? "bg-[#F1F1F4] font-medium" : "text-muted-foreground"}`}><CalendarDays className="h-3.5 w-3.5" /> Calendar</button>
          </div>
          {dueAllowed && (
            <button onClick={() => chooseView("due")} aria-pressed={view === "due"} className={`${VEHICLE_TOOLBAR.button} text-xs ${view === "due" ? "bg-[#F1F1F4] font-medium" : "text-muted-foreground"}`}><Wrench className="h-3.5 w-3.5" /> Maintenance Due</button>
          )}
          {view !== "due" && (
            <button type="button" onClick={exportCsv} disabled={!sortedVehicles.rows.length} className={`${VEHICLE_TOOLBAR.button} disabled:opacity-40`} data-testid="vehicles-export-csv">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          )}
          {view !== "due" && (
            <button type="button" onClick={() => void exportMilesByYear()} disabled={milesBusy} className={`${VEHICLE_TOOLBAR.button} disabled:opacity-40`} data-testid="vehicles-miles-by-year">
              <Download className="h-3.5 w-3.5" /> Miles By Year
            </button>
          )}
          <button onClick={() => void navigate({ to: "/admin", search: { tab: "fleet_inbox" } as any })} className={VEHICLE_TOOLBAR.button} title="Import vehicles through Inbox">
            Import
          </button>
          <button onClick={() => setAdding(true)} className={VEHICLE_TOOLBAR.primary}>
            <Plus className="w-4 h-4" /> Add Vehicle
          </button>
          </>
        }
        footer={(
          <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span className="inline-flex min-w-0 items-center gap-2">
              <TopSearchChip value={externalSearch} onClear={() => onClearExternalSearch?.()} />
              {hasActiveFilters && (
                <button onClick={clearAll} className="inline-flex h-8 shrink-0 items-center px-2 text-sm text-muted-foreground hover:text-foreground">
                  Clear
                </button>
              )}
            </span>
            {view !== "due" && (
              <p className="shrink-0 text-xs text-muted-foreground" data-testid="vehicle-count">
                {unlistedExcludedTotal != null ? `${unlistedExcludedTotal} Vehicles Total${archivedCount > 0 ? ` · ${archivedCount} Unlisted` : ""}${retiredCount > 0 ? ` · ${retiredCount} Retired` : ""}` : listQuery.isPending ? "Loading Vehicle Total…" : "Vehicle Total Unavailable"}
                {result && hasActiveFilters && !listQuery.isPlaceholderData && <span> · {total} Matching</span>}
              </p>
            )}
          {/* Fleet-wide readiness lives IN the one sticky filter row: the bar
              publishes its own height and overlaps the 16px below it, so a
              second row OUTSIDE the bar is covered and unclickable (the toolbar
              footer is inside it). Counts cover
              everything the current search and filters match, not the page,
              and each chip is the filter for its own band. */}
            {result ? <span className="ml-auto inline-flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2" data-testid="fleet-readiness">
              <span className="whitespace-nowrap text-xs text-muted-foreground">Fleet Readiness</span>
              {READINESS_BANDS.map((band) => {
                const n = result.readinessCounts?.[band] ?? 0;
                const active = readyFilter === band;
                return (
                  <button
                    key={band}
                    onClick={() => setList({ ready: active ? "all" : band })}
                    aria-pressed={active}
                    data-band={band}
                    data-count={n}
                    title={READINESS_HINT[band]}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-white px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? "border-[#D03020] font-medium text-[#111114]"
                        : "border-[#EDEDF0] text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${READINESS_DOT[band]}`} />
                    {READINESS_LABEL[band]}
                    <span className="font-medium text-foreground">{n}</span>
                  </button>
                );
              })}
              {/* Keys and tracker (Dolmar t1540u): not a readiness band, so it sits apart. */}
              <span className="h-4 w-px bg-[#EDEDF0]" aria-hidden />
              <button
                onClick={() => setList({ ready: readyFilter === KEYS_TRACKER_FILTER ? "all" : KEYS_TRACKER_FILTER })}
                aria-pressed={readyFilter === KEYS_TRACKER_FILTER}
                data-band={KEYS_TRACKER_FILTER}
                data-count={result.keysTrackerNotReady ?? 0}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-white px-2.5 py-1 text-xs transition-colors ${
                  readyFilter === KEYS_TRACKER_FILTER
                    ? "border-[#D03020] font-medium text-[#111114]"
                    : "border-[#EDEDF0] text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                Not Ready
                <span className="font-medium text-foreground">{result.keysTrackerNotReady ?? 0}</span>
              </button>
              {result.spareTrackers != null && <SpareTrackersPill count={result.spareTrackers} onSaved={load} />}
              {readyFilter !== "all" && (
                <button
                  onClick={() => setList({ ready: "all" })}
                  className="whitespace-nowrap px-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  Show All
                </button>
              )}
              {result.readinessPartial && (
                <span
                  className="whitespace-nowrap text-xs text-[#946800]"
                  title="Only the first 2,000 vehicles were graded."
                >
                  Counted On The First 2,000 Vehicles
                </span>
              )}
            </span> : null}
          </div>
        )}
      />

      {/* Plan step 9 (Dolmar t985u): Fleet Calendar for the vehicles on this page. */}
      {view === "calendar" && rows.length > 0 && (
        <VehiclesCalendar vehicles={rows as never} onOpen={(id) => setViewing(id)} />
      )}

      {view === "due" && dueAllowed && (
        <MaintenanceDue query={effectiveQ} status={statusFilter} body={bodyFilter} partner={partnerFilter} />
      )}

      {view !== "due" && view === "list" && rows.length > 0 && (
        <div data-vehicles-table-scroller className="hidden md:block mt-3 min-w-0 overflow-x-auto overscroll-x-contain rounded-xl border border-border bg-white" role="region" aria-label="Vehicles Table" tabIndex={0}>
          <table className="w-full min-w-[48rem] text-[13px] [&_th]:px-2.5 [&_th]:py-1.5 [&_td]:px-2.5 [&_td]:py-1">
            <thead className="bg-[#FAFAFB] text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-10 px-3 py-2 font-medium" aria-label="Row Number">#</th>
                <SortableColumnHeader label="Vehicle" className="px-3 py-2 font-medium" {...sortedVehicles.header("vehicle")} />
                <SortableColumnHeader label="Year" className="px-3 py-2 font-medium" {...sortedVehicles.header("year")} />
                <SortableColumnHeader label="Color" className="px-3 py-2 font-medium" {...sortedVehicles.header("color")} />
                <SortableColumnHeader label="Type" className="px-3 py-2 font-medium" {...sortedVehicles.header("type")} />
                <SortableColumnHeader label="Readiness" className="px-3 py-2 font-medium" {...sortedVehicles.header("readiness")} />
                <SortableColumnHeader label="Availability" className="px-3 py-2 font-medium" {...sortedVehicles.header("availability")} />
                <SortableColumnHeader label="Weekly Rate" className="px-3 py-2 font-medium" {...sortedVehicles.header("rate")} />
                <th className="w-28 px-2 py-2 font-medium text-right" aria-label="Actions"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {sortedVehicles.rows.map((v, index) => (
                <tr key={v.id} className="group border-t border-border cursor-pointer hover:bg-[#FAFAFB] focus-visible:outline-none focus-visible:bg-[#FAFAFB] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D03020]/40 transition-colors" {...rowOpenProps(() => setViewing(v.id), rowHref({ tab: "vehicles", id: v.id }))}>
                  <td className="w-10 px-3 py-2 align-middle tabular-nums text-muted-foreground">{rowNumber(index)}</td>
                  <td className="px-3 py-2.5 min-w-0 max-w-[22rem] align-top">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <VehicleListCell
                          vehicle={v}
                          omitYear
                          renewal={renewalIcon(v.id)}
                          after={v.swap_notice ? <div className="mt-1"><SwapNotice v={v} /></div> : null}
                        />
                      </div>
                      {reminders[v.id] ? <MaintenanceLogBadge state={reminders[v.id]} /> : null}
                      {renewalPill(v.id)}
                    </div>
                  </td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap tabular-nums" data-vehicle-year>{v.year ?? <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap">{displayVehicleWord(v.color ?? "") || <span className="text-muted-foreground">Not Set</span>}</td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap">{v.body_type ? bodyTypeLabel(v.body_type) : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap"><ReadinessPill v={v} menu={listingMenu(v)} /></td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap"><Availability v={v} menu={availabilityMenu(v)} /></td>
                  <td className="px-3 py-2 align-middle whitespace-nowrap"><Rate v={v} /></td>
                  <td className="px-2 py-2 align-middle whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                    <VehicleListingActions
                      layout="row"
                      unlisted={v.status === "archived"}
                      canManage={canManageListing && v.status !== "retired"}
                      busy={relistingId === v.id}
                      onUnlist={() => setLifecycle({ v, mode: "archive" })}
                      onRelist={() => void relist(v)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view !== "due" && view !== "calendar" && rows.length > 0 && cardsGrid}

      {view !== "due" && result && total > 0 && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground max-lg:flex-wrap max-lg:gap-y-2">
          <span>Showing {firstShown}–{lastShown} of {total}</span>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => setList({ page: String(page - 1) })} aria-label="Previous Page" className="rounded-md border border-border bg-white p-1.5 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <span>Page {page} of {pages}</span>
            <button disabled={page >= pages} onClick={() => setList({ page: String(page + 1) })} aria-label="Next Page" className="rounded-md border border-border bg-white p-1.5 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      {view !== "due" && listQuery.isError && <div className="mt-6 text-sm text-real-red">Could not load vehicles.</div>}
      {view !== "due" && result && total === 0 && !hasActiveFilters && !effectiveQ && (
        <EmptyState className="mt-6" icon={<Car className="w-6 h-6" strokeWidth={1.75} />} title="No Vehicles Yet" hint={'Click "Add Vehicle" to put your first car into the fleet.'} />
      )}
      {view !== "due" && result && total === 0 && (hasActiveFilters || !!effectiveQ) && (
        <EmptyState
          className="mt-6"
          icon={<Car className="w-6 h-6" strokeWidth={1.75} />}
          title={topSearch ? `No Vehicles Match “${topSearch}”` : "No Matching Vehicles"}
          hint={
            readyFilter === KEYS_TRACKER_FILTER
              ? "Every vehicle in this view has a tracker and 2 keys."
              : readyFilter !== "all"
              ? `No vehicle in this view is ${READINESS_LABEL[readyFilter]}. ${READINESS_HINT[readyFilter]}`
              : topSearch
                ? `The top search “${topSearch}” is also applied here. Clear it to see every vehicle.`
                : "Try clearing a filter or searching for a different make or model."
          }
          action={hasActiveFilters ? <button onClick={clearAll} className={VEHICLE_TOOLBAR.button}>Clear Filters</button> : undefined}
        />
      )}

      {adding && (
        <AddVehicleDialog
          onClose={() => setAdding(false)}
          onCreated={async () => {
            load();
            setAdding(false);
          }}
        />
      )}
      {viewing && <VehicleProfile vehicleId={viewing} canManageListing={canManageListing} onClose={() => setViewing(null)} onChanged={load} />}
      {lifecycle && (
        <VehicleLifecycleDialog
          vehicle={{ id: lifecycle.v.id, unit_number: lifecycle.v.unit_number, label: vehicleName(lifecycle.v) }}
          mode={lifecycle.mode}
          onClose={() => setLifecycle(null)}
          onDone={() => { setLifecycle(null); load(); }}
        />
      )}
    </div>
  );
}

function VehicleStatCard({
  label,
  value,
  hint,
  tone,
  icon,
  active = false,
  onClick,
}: {
  label: string;
  value: string;
  hint?: string;
  tone: KpiCardTone;
  icon: typeof Car;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <KpiCard
      title={label}
      value={value}
      hint={hint}
      tone={tone}
      icon={icon}
      active={active}
      onClick={onClick}
    />
  );
}
