import { DriverProfileName, VehicleRenterCell } from "./VehicleRenterCell";
import { formatRentalDurationForVehicle } from "@/lib/rental-duration";
import { useDurationSwaps } from "@/lib/use-active-vehicle-renters";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { rowOpenProps, rowHref, ROW_OPEN_CLASS } from "@/lib/row-click";
import { formatRevenue } from "@/lib/driver-revenue";
import { CalendarCheck, ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import { listBookings } from "@/lib/bookings.functions";
import {
  BOOKING_LIST_PAGE_SIZE,
  BOOKING_PHASE_LABEL,
  bookingDates,
  bookingStatusLabel,
  bookingStatusTone,
  bookingVehicleName,
  isBookingPhaseFilter,
  rentRateText,
  type BookingListResult,
  type BookingPhase,
  type BookingRow,
} from "@/lib/bookings-list";
import { BookingDetails } from "./BookingDetails";
import { BookingConversion } from "./BookingConversion";
import { AdminTableScroll } from "./AdminTableScroll";
import { EmptyState, StatusPill } from "./ui";
import { fmtDate } from "@/lib/date-format";
import { contractTodayIso, newAgreementDue } from "@/lib/agreement-dates";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { endedLengthDays, orderByLength, owesAmount, type BookingsListMode, type RentalLengthOrder } from "@/lib/rental-length-order";
import { RentalLengthSort } from "./RentalLengthSort";
import { listKeptFeeCreditOffers } from "@/lib/forfeited-fee-credit.functions";
import {
  creditCountdownLabel,
  creditDaysLeft,
  creditExpired,
  creditForCancelledRental,
  type CancelledRentalCredit,
  type ForfeitedFeeCreditMode,
  type KeptFeeOffer,
} from "@/lib/forfeited-fee-credit";
import { convertReservationFeeToCredit } from "@/lib/rental-hold.functions";
import { ROW_MENU_COLUMN } from "./open-column";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLedgerVersion } from "@/lib/ledger-refresh";

// Bookings: every rental, in one list.
//
// Until now a rental could only be seen from the driver who had it, one record
// at a time, and only while it was ACTIVE — a finished rental was effectively
// gone from the back office. This is the list, and in this phase a booking IS
// a rental: no new table, no second record, nothing written from this screen.
//
// Money is Manager-and-above and the server simply does not send it to a
// Coordinator (`canSeeMoney`), so the columns below are absent rather than
// hidden — the rule this codebase keeps: UI hiding is not a boundary.
//
// Completed and Cancelled are their own tabs. This list keeps search and sort.
// There is deliberately no phase chip: the tab already says which rows these are.

type ListState = { q?: string; phase?: string; sort?: string; page?: string; vehicle?: string };

const PHASE_TONE: Record<BookingPhase, "green" | "neutral" | "red" | "amber"> = {
  active: "green",
  completed: "neutral",
  cancelled: "red",
  reserved: "amber",
  swap: "amber",
};

const usd = (n: number | null | undefined) => (n == null ? "—" : `$${Number(n).toLocaleString()}`);

function DriverCell({ b }: { b: BookingRow }) {
  if (!b.driverName) return <span className="text-muted-foreground">Driver record not linked</span>;
  return (
    <span className="block min-w-0">
      <span className="block truncate font-medium text-foreground">
        <DriverProfileName name={b.driverName} renterId={b.applicationId} />
      </span>
      {b.driverEmail && (
        <span className="block truncate text-xs text-muted-foreground">{b.driverEmail.includes("@") ? <>{b.driverEmail.slice(0, b.driverEmail.indexOf("@") + 1)}<wbr />{b.driverEmail.slice(b.driverEmail.indexOf("@") + 1)}</> : b.driverEmail}</span>
      )}
    </span>
  );
}

function BookingVehicleCell({ b, swaps }: { b: BookingRow; swaps: ReturnType<typeof useDurationSwaps> }) {
  if (!b.vehicleId) return <span className="text-muted-foreground">Unknown</span>;
  return (
    <VehicleRenterCell
      vehicleId={b.vehicleId}
      vehicle={b}
      thumbnailPath={b.thumbnailPath ?? null}
      renterName={b.driverName}
      renterId={b.applicationId}
      duration={formatRentalDurationForVehicle({ id: b.id, status: b.phase === "active" ? "active" : b.status, start_date: b.startDate, end_date: b.endDate, vehicle_id: b.vehicleId }, b.vehicleId, swaps, contractTodayIso())}
    />
  );
}

/** Active rentals only: the 11-month mark, shown from 30 days before it. Computed from the start date. */
function NewAgreementDueBadge({ phase, startDate }: { phase: string; startDate: string | null }) {
  if (phase !== "active") return null;
  const due = newAgreementDue(startDate, contractTodayIso());
  if (!due) return null;
  return (
    <span className="mt-1 block" data-testid="new-agreement-due">
      <StatusPill tone={due.overdue ? "red" : "amber"} className="px-2 py-0 text-[10px]">
        New Agreement Due {fmtDate(due.dueOn)}
      </StatusPill>
    </span>
  );
}

function RentalLength({ label }: { label: string | null | undefined }) {
  if (!label) return null;
  return (
    <span className="block text-xs text-foreground" data-testid="rental-length">
      {label}
    </span>
  );
}

function CancelledCreditNote({ credit, now }: { credit: CancelledRentalCredit; now: Date }) {
  const applied = credit.status === "applied";
  const expired = !applied && creditExpired(credit.expiresAt, now);
  const state = applied ? "applied" : expired ? "expired" : "available";
  const daysLeft = state === "available" ? creditDaysLeft(credit.expiresAt, now) : null;
  const urgent = daysLeft != null && daysLeft <= 7;
  const amount = Number.isFinite(credit.amount) ? `$${credit.amount.toFixed(2)}` : "";
  const status = applied ? "Credit Applied" : expired ? "Expired" : "Available";
  const when = credit.expiresAt
    ? `${expired ? "Expired" : "Expires"} ${fmtDate(credit.expiresAt)}`
    : null;
  return (
    <span className="block text-[11px] leading-snug text-[#55555E]" data-testid="cancelled-credit" data-credit-state={state}>
      <span className="block font-medium text-[#111114]">
        {amount ? `${amount} · ` : ""}{status}
      </span>
      {state === "available" ? (
        <span
          className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${urgent ? "bg-[rgba(255,204,51,0.20)] text-[#946800]" : "bg-[#F4F4F6] text-[#55555E]"}`}
          data-testid="credit-countdown"
        >
          {creditCountdownLabel(credit.expiresAt, now)}
        </span>
      ) : null}
      {state === "expired" ? (
        <span className="mt-1 inline-flex rounded-full bg-[#F4F4F6] px-2 py-0.5 text-[11px] font-medium text-[#55555E]">Expired</span>
      ) : null}
      {when ? <span className="mt-0.5 block text-[11px] text-muted-foreground">{when}</span> : null}
    </span>
  );
}

/** Credit column on Cancelled only. Nothing to show is a muted dash. */
function CancelledCreditCell({
  credit,
  undecided,
  now,
}: {
  credit: CancelledRentalCredit | null;
  undecided: boolean;
  now: Date;
}) {
  if (credit) return <CancelledCreditNote credit={credit} now={now} />;
  if (undecided) {
    return (
      <span className="block text-[11px] font-medium leading-snug text-[#946800]" data-testid="fee-kept-undecided">
        Fee Kept, Credit Not Decided
      </span>
    );
  }
  return (
    <span className="text-sm text-[#9A9AA3]" data-testid="cancelled-credit-empty" aria-label="No Credit">
      —
    </span>
  );
}

export function BookingsPanel({
  externalSearch = "",
  openId = null,
  listState = {},
  canViewConversion = false,
  /** Which rental statuses this list is allowed to show. */
  scope = "all",
  onCounts,
  previewRows,
  initialLengthOrder = "default",
  canManage = false,
  previewKeptFees,
  previewCreditMode = "case_by_case",
  previewMenuOpen = false,
  previewCredits,
  previewNow,
  onCloseRecord,
}: {
  externalSearch?: string;
  openId?: string | null;
  listState?: ListState;
  /** Owner and Manager. The conversion server function requires a manager, and the flag still has to be on. */
  canViewConversion?: boolean;
  scope?: "past" | "all" | "completed" | "cancelled";
  /** Completed and Cancelled totals, including swap rows counted with Cancelled. */
  onCounts?: (counts: { completed: number; cancelled: number; swap: number }) => void;
  /** Skip the server read and render these rows. The alignment test uses this. */
  previewRows?: BookingRow[];
  initialLengthOrder?: BookingsListMode;
  /** Manager+. The credit server function checks again. */
  canManage?: boolean;
  /** Skip the kept-fee lookup. Screenshots and tests pass these offers. */
  previewKeptFees?: KeptFeeOffer[];
  previewCreditMode?: ForfeitedFeeCreditMode;
  previewMenuOpen?: boolean;
  /** Skip the credit lookup. Screenshots and tests pass these rows. */
  previewCredits?: CancelledRentalCredit[];
  /** Fixed clock for the days-left pill. */
  previewNow?: Date;
  /** Closes the open record instead of returning to this list (a tab-neutral link closes to the booking's own tab). */
  onCloseRecord?: (phase?: BookingPhase) => void;
} = {}) {
  const navigate = useNavigate();
  const durationSwaps = useDurationSwaps(!previewRows);
  const [lengthOrder, setLengthOrder] = useState<BookingsListMode>(initialLengthOrder);
  const lengthSort: RentalLengthOrder = lengthOrder === "owes" ? "default" : lengthOrder;
  const [keptFees, setKeptFees] = useState<KeptFeeOffer[]>(previewKeptFees ?? []);
  const [credits, setCredits] = useState<CancelledRentalCredit[]>(previewCredits ?? []);
  const [creditMode, setCreditMode] = useState<ForfeitedFeeCreditMode>(previewCreditMode);
  const clock = previewNow ?? new Date();
  const loadOffers = useServerFn(listKeptFeeCreditOffers);
  const loadOffersRef = useRef(loadOffers);
  loadOffersRef.current = loadOffers;
  const keepFee = useServerFn(convertReservationFeeToCredit);

  // List state lives in the URL so refresh, back and shared links keep it.
  const q = listState.q ?? "";
  const endedScope = scope === "completed" || scope === "cancelled";
  const rawPhase = isBookingPhaseFilter(listState.phase) ? listState.phase : "all";
  const phase = endedScope || (scope === "past" && rawPhase === "active") ? "all" : rawPhase;
  const sort = listState.sort ?? "recent";
  const page = Math.max(1, Number(listState.page) || 1);
  const vehicleFilter = listState.vehicle ?? "";

  const listSearch = useCallback(
    (over: Partial<ListState> = {}) => {
      const next: ListState = {
        q,
        phase,
        sort,
        page: String(page),
        vehicle: vehicleFilter,
        ...over,
      };
      const view = scope === "cancelled" ? "cancelled" : scope === "completed" ? "completed" : "past";
      const out: Record<string, string> = { tab: "bookings", view };
      if (next.q) out.q = next.q;
      if (!endedScope && next.phase && next.phase !== "all") out.phase = next.phase;
      if (next.sort && next.sort !== "recent") out.sort = next.sort;
      if (next.page && next.page !== "1") out.page = next.page;
      if (next.vehicle) out.vehicle = next.vehicle;
      return out;
    },
    [q, phase, sort, page, vehicleFilter, scope, endedScope],
  );
  const setList = useCallback(
    (over: Partial<ListState>) =>
      void navigate({
        to: "/admin", resetScroll: false,
        search: listSearch({ page: "1", ...over }) as never,
        replace: true,
      }),
    [navigate, listSearch],
  );
  const setViewing = useCallback(
    (id: string | null) =>
      void navigate({
        to: "/admin", resetScroll: false,
        search: (id ? { ...listSearch(), id } : listSearch()) as never,
      }),
    [navigate, listSearch],
  );

  // Typing is local; the URL (and the server query) follow after a pause.
  const [searchInput, setSearchInput] = useState(q);
  useEffect(() => setSearchInput(q), [q]);
  useEffect(() => {
    if (searchInput === q) return;
    const t = setTimeout(() => setList({ q: searchInput.trim() }), 300);
    return () => clearTimeout(t);
  }, [searchInput, q, setList]);

  const effectiveQ = (externalSearch || q).trim();
  const fetchList = useServerFn(listBookings);
  const params = {
    q: effectiveQ,
    phase,
    scope,
    sort,
    length: lengthSort,
    owes: lengthOrder === "owes",
    page,
    pageSize: BOOKING_LIST_PAGE_SIZE,
    ...(vehicleFilter ? { vehicleId: vehicleFilter } : {}),
  };
  // A payment recorded anywhere (ledger-refresh.ts) reloads the balances here.
  const ledgerVersion = useLedgerVersion();
  const listQuery = useQuery({
    queryKey: ["admin-bookings-list", params, ledgerVersion],
    queryFn: () => fetchList({ data: params }),
    placeholderData: keepPreviousData,
    enabled: !previewRows,
  });
  const orderedPreview = useMemo(() => {
    if (!previewRows) return undefined;
    const source = lengthOrder === "owes" ? previewRows.filter((row) => owesAmount(row.balanceDue)) : previewRows;
    return orderByLength(source, (row) => endedLengthDays(row.startDate, row.endDate), lengthSort);
  }, [previewRows, lengthOrder, lengthSort]);
  const previewResult: BookingListResult | undefined =
    previewRows && orderedPreview
      ? {
          rows: orderedPreview,
          total: orderedPreview.length,
          page: 1,
          pageSize: BOOKING_LIST_PAGE_SIZE,
          counts: {
            active: 0,
            completed: previewRows.filter((r) => r.phase === "completed").length,
            cancelled: previewRows.filter((r) => r.phase === "cancelled").length,
            swap: previewRows.filter((r) => r.phase === "swap").length,
          },
          canSeeMoney: true,
          owesCount: previewRows.filter((row) => owesAmount(row.balanceDue)).length,
        }
      : undefined;
  const result = previewResult ?? listQuery.data;
  useEffect(() => {
    if (!result?.counts || !onCounts) return;
    onCounts({
      completed: result.counts.completed ?? 0,
      cancelled: result.counts.cancelled ?? 0,
      swap: result.counts.swap ?? 0,
    });
  }, [result, onCounts]);
  const rows = result?.rows ?? [];
  const showFeeMenu = scope === "cancelled" && canManage;
  const rentalIdKey = rows.map((row) => row.id).join(",");
  const applicationIdKey = rows.map((row) => row.applicationId ?? "").join(",");
  useEffect(() => {
    if (previewKeptFees || previewCredits || scope !== "cancelled") return;
    const uuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const ids = rentalIdKey.split(",").filter(uuid);
    const applicationIds = [...new Set(applicationIdKey.split(",").filter(uuid))];
    if (!ids.length) return;
    let alive = true;
    loadOffersRef.current({ data: { rentalIds: ids, applicationIds } })
      .then((found) => {
        if (!alive || !found?.offers || !found.mode) return;
        setKeptFees((current) => (JSON.stringify(current) === JSON.stringify(found.offers) ? current : found.offers));
        setCreditMode(found.mode);
        setCredits(found.credits ?? []);
      })
      .catch(() => {
        if (!alive) return;
        setKeptFees([]);
        setCredits([]);
      });
    return () => {
      alive = false;
    };
  }, [previewKeptFees, previewCredits, scope, rentalIdKey, applicationIdKey]);
  const offerFor = (id: string) => keptFees.find((offer) => offer.rentalId.toLowerCase() === id.toLowerCase()) ?? null;
  const creditFor = (row: BookingRow) =>
    scope === "cancelled" ? creditForCancelledRental({ id: row.id, applicationId: row.applicationId }, credits, clock) : null;
  const onKeepFee = async (offer: KeptFeeOffer, name: string | null) => {
    if (!window.confirm(`Keep ${name ?? "This Renter"}'s Reservation Fee As A Credit Toward Their Next Rental?`)) return;
    try {
      await keepFee({ data: { paymentId: offer.paymentId } });
      toast.success("Credit Saved");
      setKeptFees((current) => current.filter((row) => row.paymentId !== offer.paymentId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save Credit");
    }
  };
  const showCreditColumn = scope === "cancelled";
  // Cancelled adds Credit after Status. Percentages leave room for Rent, the
  // fixed Open button, and the row menu inside a 1280px window with the sidebar.
  // Revenue sits after Rent and is left out of the Cancelled view, which already
  // carries a Credit column.
  const widths = showCreditColumn
    ? { driver: "w-[22%]", vehicle: "w-[28%]", dates: "w-[13%]", status: "w-[11%]", credit: "w-[12%]", rent: "w-[11%]", revenue: "" }
    : { driver: "w-[19%]", vehicle: "w-[30%]", dates: "w-[15%]", status: "w-[12%]", credit: "", rent: "w-[12%]", revenue: "w-[10%]" };
  const total = result?.total ?? 0;
  const money = !!result?.canSeeMoney;
  const showRevenueColumn = money && !showCreditColumn;
  const sorted = useTableSort(rows, {
    driver: { kind: "text", get: (b) => b.driverName },
    vehicle: { kind: "text", get: (b) => vehicleSortText({ label: b.vehicleLabel, plate: b.plate, vinLast6: b.vinLast6, unitNumber: b.unitNumber }) },
    dates: { kind: "date", get: (b) => b.startDate },
    status: { kind: "status", get: (b) => bookingStatusLabel(b) },
    credit: { kind: "number", get: (b) => creditFor(b)?.amount ?? null, firstDir: "desc" },
    rent: { kind: "number", get: (b) => (b.dailyRate != null && Number(b.dailyRate) > 0 ? b.dailyRate : b.weeklyRate), firstDir: "desc" },
    revenue: { kind: "number", get: (b) => b.driverRevenue, firstDir: "desc" },
  });
  const pages = Math.max(1, Math.ceil(total / BOOKING_LIST_PAGE_SIZE));
  const firstShown = total === 0 ? 0 : (page - 1) * BOOKING_LIST_PAGE_SIZE + 1;
  const lastShown = Math.min(total, page * BOOKING_LIST_PAGE_SIZE);
  const hasActiveFilters = q !== "" || (!endedScope && phase !== "all") || !!vehicleFilter;
  const swapCount = result?.counts?.swap ?? 0;

  return (
    <div>
      <div className="admin-sticky-bar mb-4 flex flex-col gap-2 pb-2 lg:flex-row lg:items-center lg:gap-3">
        <div className="flex max-lg:w-full max-lg:min-w-0 flex-1 flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:gap-2">
        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search driver, email, unit, plate, VIN…"
          aria-label="Search rentals"
          className="w-full min-w-0 rounded-md border border-border bg-white px-3 py-2 text-sm lg:w-auto lg:min-w-[200px] lg:flex-1"
        />
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1 lg:contents">
          {endedScope && result && (
            <span className="whitespace-nowrap text-sm text-muted-foreground" data-testid="booking-count">
              {total} {scope === "cancelled" ? "Cancelled" : "Completed"} Rental{total === 1 ? "" : "s"}
              {scope === "cancelled" && swapCount > 0 ? ` · ${swapCount} Swap` : ""}
            </span>
          )}
          <RentalLengthSort
            value={lengthOrder}
            owesCount={result?.owesCount ?? null}
            onChange={(next) => {
              setLengthOrder(next);
              if (page !== 1) setList({});
            }}
          />
          <Select value={sort} onValueChange={(v) => setList({ sort: v })}>
            <SelectTrigger
              className="h-9 w-[150px] max-lg:shrink-0 bg-white text-foreground text-sm"
              aria-label="Sort"
            >
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="recent">Sort: Newest</SelectItem>
              <SelectItem value="oldest">Sort: Oldest</SelectItem>
              <SelectItem value="driver">Sort: Driver</SelectItem>
              <SelectItem value="vehicle">Sort: Unit</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <button
              onClick={() => {
                setSearchInput("");
                setList({ q: "", phase: "all", vehicle: "" });
              }}
              className="max-lg:shrink-0 max-lg:whitespace-nowrap px-2 text-sm text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          )}
        </div>
        </div>
      </div>

      <BookingConversion canView={canViewConversion} />

      {rows.length > 0 && (
        <AdminTableScroll className="hidden md:block rounded-xl border border-border bg-white">
          <table className="w-full table-fixed text-sm" data-bookings-table>
            <thead className="bg-[#FAFAFB] text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-7 min-w-7 px-0.5 py-2 text-center font-medium" aria-label="Row Number">#</th>
                <SortableColumnHeader label="Driver" className={`${widths.driver} px-2 py-2 font-medium`} {...sorted.header("driver")} />
                <SortableColumnHeader label="Vehicle" className={`${widths.vehicle} px-2 py-2 font-medium`} {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Dates" className={`${widths.dates} px-2 py-2 font-medium`} {...sorted.header("dates")} />
                <SortableColumnHeader label="Status" className={`${widths.status} px-2 py-2 font-medium`} {...sorted.header("status")} />
                {showCreditColumn ? <SortableColumnHeader label="Credit" className={`${widths.credit} px-2 py-2 font-medium`} {...sorted.header("credit")} /> : null}
                {money ? <SortableColumnHeader label="Rent" className={`${widths.rent} px-2 py-2 font-medium`} {...sorted.header("rent")} /> : null}
                {showRevenueColumn ? <SortableColumnHeader label="Revenue" className={`${widths.revenue} px-2 py-2 font-medium`} data-revenue-header {...sorted.header("revenue")} /> : null}
                {showFeeMenu ? <th className={`${ROW_MENU_COLUMN} py-2 font-medium`} /> : null}
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((b, index) => (
                <tr
                  key={b.id}
                  data-booking={b.id}
                  className={`border-t border-border ${ROW_OPEN_CLASS}`}
                  {...rowOpenProps(() => setViewing(b.id), rowHref({ ...listSearch(), id: b.id }))}
                >
                  <td className="w-7 min-w-7 px-0.5 py-2 text-center tabular-nums text-muted-foreground" data-testid="booking-row-number">{index + 1}</td>
                  <td className="px-2 py-2 align-top">
                    <DriverCell b={b} />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <BookingVehicleCell b={b} swaps={durationSwaps} />
                  </td>
                  <td className="px-2 py-2 align-top text-muted-foreground">
                    <span className="block">{b.startDate ? fmtDate(b.startDate) : "Not recorded"}</span>
                    <span className="block text-xs">
                      → {b.endDate ? fmtDate(b.endDate) : b.openEnded ? "Open-ended" : "Not recorded"}
                    </span>
                    <RentalLength label={b.lengthLabel} />
                    <NewAgreementDueBadge phase={b.phase} startDate={b.startDate} />
                  </td>
                  <td className="px-2 py-2 align-top">
                    <StatusPill status={b.phase} tone={bookingStatusTone(b, PHASE_TONE)}>
                      {bookingStatusLabel(b)}
                    </StatusPill>
                  </td>
                  {showCreditColumn ? (
                    <td className="px-2 py-2 align-top" data-testid="cancelled-credit-column">
                      <CancelledCreditCell
                        credit={creditFor(b)}
                        undecided={creditMode === "case_by_case" && !!offerFor(b.id) && !creditFor(b)}
                        now={clock}
                      />
                    </td>
                  ) : null}
                  {money ? (
                    <td className="px-2 py-2 align-top tabular-nums">
                      <span className="block">{rentRateText(b, usd)}</span>
                      {(b.balanceDue ?? 0) > 0 ? (
                        <span className="block text-xs font-medium text-[#D03020]">{usd(b.balanceDue)} due</span>
                      ) : (
                        <span className="block text-xs text-muted-foreground">Settled</span>
                      )}
                    </td>
                  ) : null}
                  {showRevenueColumn ? (
                    <td className="px-2 py-2 align-top tabular-nums" data-testid="driver-revenue-cell">
                      {formatRevenue(b.driverRevenue)}
                    </td>
                  ) : null}
                  {showFeeMenu ? (
                    <td className={`${ROW_MENU_COLUMN} relative py-2`} onClick={(e) => e.stopPropagation()}>
                      {offerFor(b.id) ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Actions For ${b.driverName ?? "Reservation"}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-[#FAFAFB] hover:text-foreground"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-white">
                            <DropdownMenuItem
                              onSelect={() => {
                                const offer = offerFor(b.id);
                                if (offer) void onKeepFee(offer, b.driverName);
                              }}
                            >
                              Keep Fee As Credit
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                      {previewMenuOpen && offerFor(b.id) ? (
                        <div className="absolute right-1 top-10 z-30 min-w-[11.5rem] rounded-md border border-[#EDEDF0] bg-white p-1 text-left shadow-sm" data-testid="kept-fee-menu">
                          <button
                            type="button"
                            className="w-full rounded-md px-2 py-1.5 text-left text-xs font-medium text-[#111114]"
                            onClick={() => {
                              const offer = offerFor(b.id);
                              if (offer) void onKeepFee(offer, b.driverName);
                            }}
                          >
                            Keep Fee As Credit
                          </button>
                        </div>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </AdminTableScroll>
      )}

      {rows.length > 0 && (
        <div className="md:hidden grid grid-cols-1 gap-3">
          {rows.map((b) => (
            <div
              key={b.id}
              {...rowOpenProps(() => setViewing(b.id), rowHref({ ...listSearch(), id: b.id }))}
              data-booking-card={b.id}
              className="rounded-2xl bg-soft p-4 cursor-pointer transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <DriverCell b={b} />
                </div>
                <StatusPill className="shrink-0" status={b.phase} tone={bookingStatusTone(b, PHASE_TONE)}>
                  {bookingStatusLabel(b)}
                </StatusPill>
              </div>
              <div className="mt-2 text-[13px] text-muted-foreground">
                {bookingVehicleName(b)}
              </div>
              <div className="mt-1 text-[13px] text-muted-foreground">
                {bookingDates(b.startDate, b.endDate, b.phase)}
                <RentalLength label={b.lengthLabel} />
              </div>
              {money && (
                <div className="mt-2 text-[13px]">
                  <span className="text-muted-foreground">{rentRateText(b, usd)}</span>
                  {(b.balanceDue ?? 0) > 0 && (
                    <span className="ml-2 font-medium text-[#D03020]">{usd(b.balanceDue)} due</span>
                  )}
                  {b.driverRevenue !== undefined && !showCreditColumn ? (
                    <span className="ml-2 text-muted-foreground" data-testid="driver-revenue-card">{formatRevenue(b.driverRevenue)} Revenue</span>
                  ) : null}
                </div>
              )}
              {showCreditColumn && (creditFor(b) || (creditMode === "case_by_case" && offerFor(b.id))) ? (
                <div className="mt-2">
                  <CancelledCreditCell
                    credit={creditFor(b)}
                    undecided={creditMode === "case_by_case" && !!offerFor(b.id) && !creditFor(b)}
                    now={clock}
                  />
                </div>
              ) : null}
              {showFeeMenu && offerFor(b.id) ? (
                <button
                  type="button"
                  className="mt-2 inline-flex h-8 items-center rounded-md border border-[#D6D6DB] bg-white px-2.5 text-xs font-medium text-[#111114]"
                  onClick={(e) => {
                    e.stopPropagation();
                    const offer = offerFor(b.id);
                    if (offer) void onKeepFee(offer, b.driverName);
                  }}
                >
                  Keep Fee As Credit
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {result && total > 0 && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground max-lg:flex-wrap max-lg:gap-x-3 max-lg:gap-y-2">
          <span>
            Showing {firstShown}–{lastShown} of {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setList({ page: String(page - 1) })}
              aria-label="Previous Page"
              className="rounded-md border border-border bg-white p-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              Page {page} of {pages}
            </span>
            <button
              disabled={page >= pages}
              onClick={() => setList({ page: String(page + 1) })}
              aria-label="Next Page"
              className="rounded-md border border-border bg-white p-1.5 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {listQuery.isError && (
        <div className="mt-6 text-sm text-real-red">Could not load rentals.</div>
      )}
      {result && total === 0 && !hasActiveFilters && !effectiveQ && (
        <EmptyState
          className="mt-6"
          icon={<CalendarCheck className="w-6 h-6" strokeWidth={1.75} />}
          title={
            scope === "completed"
              ? "No Completed Rentals"
              : scope === "cancelled"
                ? "No Cancelled Rentals"
                : scope === "past"
                  ? "No Past Rentals"
                  : "No Rentals Yet"
          }
          hint={
            scope === "completed"
              ? "Completed rentals show up here after they end."
              : scope === "cancelled"
                ? "Cancelled rentals show up here. A row ended by a vehicle swap is included and labeled Swap."
                : scope === "past"
                  ? "Completed and canceled rentals will show up here after they end."
                  : "A rental appears here when it is activated from an approved driver's record."
          }
        />
      )}
      {result && total === 0 && (hasActiveFilters || !!effectiveQ) && (
        <EmptyState
          className="mt-6"
          icon={<CalendarCheck className="w-6 h-6" strokeWidth={1.75} />}
          title="No Matching Rentals"
          hint={
            phase !== "all"
              ? `No ${BOOKING_PHASE_LABEL[phase as BookingPhase].toLowerCase()} rental matches this view.`
              : "Try clearing the filter or searching for a different driver, unit or plate."
          }
        />
      )}

      {openId && (
        <BookingDetails
          rentalId={openId}
          onClose={(phase) => (onCloseRecord ? onCloseRecord(phase) : setViewing(null))}
          // The driver link takes applications.id — the person's record — and
          // never rentals.driver_id, which is a portal login.
          onOpenDriver={(applicationId) =>
            void navigate({ to: "/admin", search: { tab: "drivers", id: applicationId } as never })
          }
          onOpenVehicle={(vehicleId) =>
            void navigate({ to: "/admin", search: { tab: "vehicles", id: vehicleId } as never })
          }
          // `msg` is not owned by any tab, so the existing overlay opens over
          // the booking and closing it returns here.
          onOpenMessages={(applicationId) =>
            void navigate({
              to: "/admin",
              search: { ...listSearch(), id: openId, msg: applicationId } as never,
            })
          }
          // Charges, Incidents and Maintenance keep their own workflows: the
          // booking shows what is already on this rental and sends you there to
          // add to it, rather than growing a second copy of each one.
          //
          // No vehicle is carried: `id` is owned by the drivers, vehicles,
          // inspections and bookings tabs, so the router would strip it a tick
          // later and none of those three panels reads it. Prefilling them is
          // its own small change, not something to fake from here.
          onOpenTab={(tab) => void navigate({ to: "/admin", search: { tab } as never })}
        />
      )}
    </div>
  );
}
