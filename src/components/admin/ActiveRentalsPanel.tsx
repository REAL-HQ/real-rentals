import { useMemo, useEffect, useState } from "react";
import { dailyRateLabel } from "@/lib/rent-standing";
import { Link, useNavigate } from "@tanstack/react-router";
import { rowOpenProps, rowHref, ROW_OPEN_CLASS } from "@/lib/row-click";
import { BOOKING_FROM_LIST_STATE, bookingRowSearch } from "@/lib/bookings-workspace";
import { useServerFn } from "@tanstack/react-start";
import { CalendarCheck, MoreVertical } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, SegmentedTabs, countLabel as countNoun, segmentedTabClass } from "./ui";
import { AdminTableScroll } from "./AdminTableScroll";
import { DriverProfileName, VehicleRenterCell } from "./VehicleRenterCell";
import { formatRentalDurationForVehicle } from "@/lib/rental-duration";
import { useDurationSwaps } from "@/lib/use-active-vehicle-renters";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { ROW_MENU_COLUMN } from "./open-column";
import { formatRevenue } from "@/lib/driver-revenue";
import { owesDueLine } from "@/lib/owes-due-line";
import { lifetimeLine, totalWeeksLine } from "@/lib/renter-history";
import { RenterTags } from "./RenterTags";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  dueTotalLine,
  rentalStatusText,
  etDateISO,
  formatBoardDate,
  formatWeeklyRate,
  paymentStatusLabel,
  weeksInLabel,
  type ActiveRentalRow,
} from "@/lib/active-rentals";
import { activeLengthDays, orderByLength, owesAmount, type BookingsListMode, type RentalLengthOrder } from "@/lib/rental-length-order";
import { RentalLengthSort } from "./RentalLengthSort";
import { listActiveRentals } from "@/lib/active-rentals.functions";
import { getRentalLateFeeDeals, getRentalLateFees, type RentalLateFeeStatus } from "@/lib/rent-reminders.functions";
import type { LateFeeDealChip } from "@/lib/late-fee-deals";
import { money } from "@/lib/rent-reminders";
import { RecordPaymentDialog, WaiveLateFeeDialog, lateFeeLabel } from "./RentPaymentActions";
import { CustomPaymentLinkDialog } from "./CustomPaymentLinkDialog";
import { autopayRowLabel, formatChargeDate } from "@/lib/autopay-status";
import { OverdueStatus } from "./OverdueStatus";
import { ManageLateFeesDialog } from "./ManageLateFeesDialog";
import { ReturnFlowDialog } from "./ReturnFlowDialog";
import { RETURN_FLOW_ENABLED } from "@/lib/return-flow";
import { useInvalidateLedger, useLedgerVersion } from "@/lib/ledger-refresh";
import { CardPendingChip } from "./InsuranceCardPending";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "overdue", label: "Overdue" },
  { id: "issues", label: "Issues" },
] as const;

function countLabel(value: number | null): string {
  return value == null ? "Unavailable" : String(value);
}

function documentLabel(row: ActiveRentalRow): string {
  if (row.documentsExpiring == null) return "Unavailable";
  return row.documentsExpiring ? "Expiring" : "Current";
}

function isAbortError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { name?: string; message?: string; cause?: { name?: string } };
  const msg = String(err.message ?? "");
  return (
    err.name === "AbortError" ||
    err.cause?.name === "AbortError" ||
    /aborted|ERR_CONNECTION_CLOSED|Failed to fetch|The operation was aborted/i.test(msg)
  );
}

export function ActiveRentalsPanel({
  previewRows,
  initialLengthOrder = "default",
  initialFilter = "all",
}: {
  previewRows?: ActiveRentalRow[];
  initialLengthOrder?: BookingsListMode;
  initialFilter?: (typeof FILTERS)[number]["id"];
} = {}) {
  const navigate = useNavigate();
  const durationSwaps = useDurationSwaps(!previewRows);
  const fetchBoard = useServerFn(listActiveRentals);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>(initialFilter);
  const [lengthOrder, setLengthOrder] = useState<BookingsListMode>(initialLengthOrder);
  const [rows, setRows] = useState<ActiveRentalRow[]>(previewRows ?? []);
  const [loaded, setLoaded] = useState({ payments: true, issues: true, incidents: true, documents: true });
  const [loading, setLoading] = useState(!previewRows);
  const fetchFees = useServerFn(getRentalLateFees);
  const fetchDeals = useServerFn(getRentalLateFeeDeals);
  // Deal chips come from their own database-only read, so a slow or failed Stripe read never hides them.
  const [dealsBy, setDealsBy] = useState<Map<string, LateFeeDealChip[]>>(new Map());
  const [fees, setFees] = useState<Map<string, RentalLateFeeStatus>>(new Map());
  const [feesLoaded, setFeesLoaded] = useState(!!previewRows);
  const [reload] = useState(0);
  // Shared money refresh (ledger-refresh.ts): a payment change on any page reloads this board.
  const ledgerVersion = useLedgerVersion();
  const invalidate = useInvalidateLedger();
  // Reload this board and every other money view (the version bump reloads this one).
  const refresh = () => invalidate();
  const [dialog, setDialog] = useState<{ kind: "pay" | "waive" | "return" | "fees" | "link"; row: ActiveRentalRow } | null>(null);

  useEffect(() => {
    if (previewRows) return;
    let alive = true;
    fetchDeals()
      .then((res) => { if (alive) setDealsBy(new Map(res.rows.map((r) => [r.rentalId, r.deals]))); })
      .catch(() => { if (alive) setDealsBy(new Map()); });
    return () => { alive = false; };
  }, [fetchDeals, previewRows, ledgerVersion]);

  useEffect(() => {
    if (previewRows) return;
    let alive = true;
    setFeesLoaded(false);
    fetchFees()
      .then((res) => {
        if (alive) setFees(new Map(res.rows.map((r) => [r.rentalId, r])));
      })
      .catch((e) => {
        if (!alive || isAbortError(e)) return;
        setFees(new Map());
      })
      .finally(() => {
        if (alive) setFeesLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [fetchFees, reload, previewRows, ledgerVersion]);

  useEffect(() => {
    if (previewRows) return;
    let alive = true;
    setLoading(true);
    fetchBoard({ data: {} })
      .then((res) => {
        if (!alive) return;
        setRows(res.rows);
        setLoaded({
          payments: res.paymentsLoaded,
          issues: res.issuesLoaded,
          incidents: res.incidentsLoaded,
          documents: res.documentsLoaded,
        });
      })
      .catch((e) => {
        if (!alive || isAbortError(e)) return;
        toast.error(e instanceof Error ? e.message : "Could not load active rentals");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [fetchBoard, reload, previewRows, ledgerVersion]);

  const today = etDateISO();
  // Revenue is manager data the server attaches to every row of this board.
  const showRevenue = rows.some((row) => row.driverRevenue !== undefined);
  // Owes counts every open charge on the shared ledger (rent, fees, tolls, other), not rent rows only.
  const owedOf = (row: ActiveRentalRow) => row.owedNow ?? row.rentOwed ?? 0;
  const owesCount = rows.filter((row) => owesAmount(owedOf(row))).length;
  const lengthSort: RentalLengthOrder = lengthOrder === "owes" ? "default" : lengthOrder;
  const visible = useMemo(() => {
    const filtered = rows.filter((row) => {
      if (lengthOrder === "owes" && !owesAmount(owedOf(row))) return false;
      if (filter === "overdue") return (row.overdueDays ?? 0) > 0;
      if (filter === "issues") return (row.openIssues ?? 0) > 0;
      return true;
    });
    return orderByLength(filtered, (row) => activeLengthDays(row.startDate, today), lengthSort);
  }, [rows, filter, lengthOrder, lengthSort, today]);
  const sorted = useTableSort(visible, {
    driver: { kind: "text", get: (row) => row.driverName },
    vehicle: { kind: "text", get: (row) => vehicleSortText({ label: row.vehicleLabel, vinLast6: row.vehicleVinLast6, unitNumber: row.vehicleUnit }) },
    started: { kind: "date", get: (row) => row.startDate },
    rate: { kind: "number", get: (row) => (row.cadence === "daily" && row.dailyRate ? row.dailyRate : row.weeklyRate), firstDir: "desc" },
    revenue: { kind: "number", get: (row) => row.rentalRevenue ?? row.driverRevenue, firstDir: "desc" },
    due: { kind: "date", get: (row) => row.nextPaymentDue },
    status: { kind: "status", get: (row) => rentalStatusText(row, today) },
  });

  return (
    <div className="space-y-6" data-testid="active-rentals">
      <div className="admin-sticky-bar flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs label="Active Rentals">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={segmentedTabClass(filter === item.id)}
            >
              {item.label}
            </button>
          ))}
        </SegmentedTabs>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">
            {countNoun(visible.length, "Active Rental")}
          </span>
          <RentalLengthSort value={lengthOrder} onChange={setLengthOrder} owesCount={owesCount} />
        </div>
      </div>

      {!loaded.payments || !loaded.issues || !loaded.incidents || !loaded.documents ? (
        <p className="text-sm text-[#D03020]">
          {[
            !loaded.payments ? "Payment status is unavailable." : null,
            !loaded.issues ? "Open issue counts are unavailable." : null,
            !loaded.incidents ? "Open incident counts are unavailable." : null,
            !loaded.documents ? "Document expiry is unavailable." : null,
          ]
            .filter(Boolean)
            .join(" ")}{" "}
          Unavailable means that read did not load.
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="w-6 h-6" strokeWidth={1.75} />}
          title={filter === "all" ? "No Active Rentals" : "Nothing In This Filter"}
          hint="Rentals with status Active show up here."
        />
      ) : (
        <AdminTableScroll className="mt-4 rounded-2xl border border-[#EDEDF0] bg-white">
          {/* Fits ~1000px content width at 1280 / 100% zoom: no min-width, merged cells. */}
          <table className="w-full table-fixed text-left text-sm" data-testid="active-rentals-table" data-bookings-table>
            <thead className="text-[11px] font-semibold text-[#55555E]">
              <tr className="border-b border-[#EDEDF0]">
                <th scope="col" className="w-7 min-w-7 px-0.5 py-2.5 text-center font-semibold" aria-label="Row Number">#</th>
                <SortableColumnHeader label="Driver" className="w-[14%] px-2 py-2.5 font-semibold" {...sorted.header("driver")} />
                <SortableColumnHeader label="Vehicle" className="w-[26%] px-2 py-2.5 font-semibold" {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Started" className="w-[14%] px-2 py-2.5 font-semibold" {...sorted.header("started")} />
                <SortableColumnHeader label="Rate" className="w-[9%] px-2 py-2.5 font-semibold" {...sorted.header("rate")} />
                {showRevenue ? <SortableColumnHeader label="Revenue" className="w-[9%] px-2 py-2.5 font-semibold" data-revenue-header {...sorted.header("revenue")} /> : null}
                <SortableColumnHeader label="Due" className="w-[13%] px-2 py-2.5 font-semibold" {...sorted.header("due")} />
                <SortableColumnHeader label="Status" className="w-[9%] px-2 py-2.5 font-semibold" {...sorted.header("status")} />
                <th className={`${ROW_MENU_COLUMN} py-2.5`} aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row, index) => {
                const vehiclePlate = (row.vehicleLabel || "").split(" · ").slice(1).join(" · ") || null;
                const fee = fees.get(row.id);
                // Late shows the fees recorded on the unpaid rent rows, the same figure as Fees in the Due cell,
                // so the two can never disagree. Only when payments did not load does it fall back to the
                // Stripe-based estimate. It only shows beside an overdue badge: a rental the shared rent standing
                // calls Current (rent paid on any row, or a daily plan) never carries a Late amount.
                const lateAmount = row.lateFeesOwed != null ? row.lateFeesOwed : fee && !fee.waived ? fee.lateFee : 0;
                const lateDue = lateAmount > 0 && (row.overdueDays ?? 0) > 0;
                return (
                  <tr
                    key={row.id}
                    className={`border-b border-[#EDEDF0] last:border-0 ${ROW_OPEN_CLASS}`}
                    data-testid="active-rental-row"
                    {...rowOpenProps(
                      // Open the record over this tab, so closing it comes back here.
                      () => void navigate({ to: "/admin", search: bookingRowSearch("active", row.id), state: BOOKING_FROM_LIST_STATE } as never),
                      rowHref(bookingRowSearch("active", row.id)),
                    )}
                  >
                    <td className="w-7 min-w-7 px-0.5 py-2 text-center tabular-nums text-muted-foreground" data-testid="booking-row-number">{index + 1}</td>
                    <td className="px-2 py-2 align-middle font-medium text-[#111114]">
                      <DriverProfileName name={row.driverName} renterId={row.applicationId} className="block truncate" />
                      {row.renterTags ? <RenterTags tags={row.renterTags} className="mt-0.5 flex-wrap" /> : null}
                      {row.cardPending ? <span className="mt-0.5 block"><CardPendingChip note={row.cardPending.note} /></span> : null}
                    </td>
                    <td className="px-2 py-2 align-middle text-[#111114]">
                      <VehicleRenterCell
                        vehicleId={row.vehicleId}
                        vehicle={{ label: row.vehicleLabel, plate: vehiclePlate, vinLast6: row.vehicleVinLast6, unitNumber: row.vehicleUnit }}
                        thumbnailPath={row.thumbnailPath ?? null}
                        renterName={row.driverName}
                        renterId={row.applicationId}
                        duration={formatRentalDurationForVehicle({ id: row.id, status: "active", start_date: row.startDate, vehicle_id: row.vehicleId }, row.vehicleId, durationSwaps, etDateISO())}
                      />
                    </td>
                    <td className="px-2 py-2 align-middle">
                      <span className="block whitespace-nowrap">{formatBoardDate(row.startDate)}</span>
                      <span className="block text-xs text-muted-foreground">{weeksInLabel(row.weeksIn)}</span>
                      {row.renterTags && totalWeeksLine(row.renterTags) ? (
                        <span className="block whitespace-nowrap text-[11px] text-muted-foreground" data-testid="total-weeks-line">{totalWeeksLine(row.renterTags)}</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 align-middle whitespace-nowrap" data-testid="rate-cell">
                      {row.cadence === "daily" && row.dailyRate ? (
                        dailyRateLabel(row.dailyRate)
                      ) : (
                        formatWeeklyRate(row.weeklyRate)
                      )}
                    </td>
                    {showRevenue ? (
                      <td className="px-2 py-2 align-middle whitespace-nowrap tabular-nums" data-testid="revenue-cell">
                        {formatRevenue(row.rentalRevenue === undefined ? row.driverRevenue : row.rentalRevenue)}
                        {lifetimeLine(row.rentalRevenue, row.driverRevenue) ? (
                          <span className="block text-[11px] font-normal text-muted-foreground" data-testid="lifetime-revenue-line">{lifetimeLine(row.rentalRevenue, row.driverRevenue)}</span>
                        ) : null}
                      </td>
                    ) : null}
                    <td className="px-2 py-2 align-middle">
                      <span className="block whitespace-nowrap">{formatBoardDate(row.nextPaymentDue) || "No Due Date"}</span>
                      <span className="block text-xs text-muted-foreground">
                        {paymentStatusLabel(row.lastPaymentStatus, row.paymentsLoaded)}
                        {row.lastPaymentViaStripe ? " · Stripe" : ""}
                      </span>
                      {owedOf(row) > 0 ? (
                        <span className="block whitespace-nowrap text-xs font-medium text-[#111114]" data-testid="rent-owed" title={row.owedBreakdown ?? undefined}>
                          {owesDueLine(owedOf(row), row.owedByKind, formatWeeklyRate).text}
                        </span>
                      ) : null}
                      {owedOf(row) > 0 && row.owedBreakdown && row.owedByKind && owesDueLine(owedOf(row), row.owedByKind, formatWeeklyRate).showBreakdown ? (
                        <span className="block truncate text-[11px] text-muted-foreground" data-testid="owed-breakdown">
                          {row.owedBreakdown}
                        </span>
                      ) : null}
                      {dueTotalLine(row, today) ? (
                        <span className="block whitespace-nowrap text-[11px] text-muted-foreground" data-testid="due-total-line">
                          Due {formatBoardDate(dueTotalLine(row, today)!.date)} · {formatWeeklyRate(dueTotalLine(row, today)!.amount)}
                        </span>
                      ) : null}
                      {row.autopay ? (
                        <span
                          className="block whitespace-nowrap text-[11px] font-medium text-[#1F7F36]"
                          data-testid="autopay-indicator"
                          title={row.nextCharge ? `Next Charge ${formatChargeDate(row.nextCharge)}` : undefined}
                        >
                          {autopayRowLabel(true, row.nextCharge)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 align-middle">
                      {fee ? (
                        // Manager and above (the late fee read is manager-only): opens Manage Late Fees, never the row.
                        <button
                          type="button"
                          data-no-row-click
                          data-testid="late-fee-cell"
                          aria-label={`Manage Late Fees For ${row.driverName}`}
                          title="Manage Late Fees"
                          className="-m-1 rounded-md p-1 text-left hover:bg-[#F5F5F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDialog({ kind: "fees", row });
                          }}
                        >
                          <OverdueCellBody row={row} fee={fee} deals={dealsBy.get(row.id) ?? fee?.deals ?? []} feesLoaded={feesLoaded} lateDue={lateDue} lateAmount={lateAmount} today={today} />
                        </button>
                      ) : (
                        <OverdueCellBody row={row} fee={fee} deals={dealsBy.get(row.id) ?? []} feesLoaded={feesLoaded} lateDue={lateDue} lateAmount={lateAmount} today={today} />
                      )}
                    </td>
                    <td className={`${ROW_MENU_COLUMN} py-2`}>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Actions For ${row.driverName}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-soft hover:text-foreground"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48 bg-white">
                            {row.applicationId ? (
                              <DropdownMenuItem asChild>
                                <Link to="/admin" search={{ tab: "drivers", id: row.applicationId }}>
                                  Driver
                                </Link>
                              </DropdownMenuItem>
                            ) : null}
                            {row.vehicleId ? (
                              <DropdownMenuItem asChild>
                                <Link to="/admin" search={{ tab: "vehicles", id: row.vehicleId }}>
                                  Vehicle
                                </Link>
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuSeparator />
                            {fees.get(row.id)?.mode === "manual" ? (
                              <DropdownMenuItem onSelect={() => setDialog({ kind: "pay", row })}>Record Payment</DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem onSelect={() => setDialog({ kind: "link", row })}>Payment Link</DropdownMenuItem>
                            {fees.get(row.id) ? (
                              <DropdownMenuItem onSelect={() => setDialog({ kind: "fees", row })}>Manage Late Fees</DropdownMenuItem>
                            ) : null}
                            {fees.get(row.id)?.owing || (fees.get(row.id)?.openWeeks.length ?? 0) > 0 ? (
                              <DropdownMenuItem onSelect={() => setDialog({ kind: "waive", row })}>Waive Late Fee</DropdownMenuItem>
                            ) : null}
                            {fees.get(row.id) ? <DropdownMenuSeparator /> : null}
                            {RETURN_FLOW_ENABLED ? (
                              <DropdownMenuItem onSelect={() => setDialog({ kind: "return", row })}>Return</DropdownMenuItem>
                            ) : null}
                            {RETURN_FLOW_ENABLED ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuItem asChild>
                              <Link to="/admin" search={{ tab: "issues", filter: "driver" }}>Issues: {countLabel(row.openIssues)}</Link>
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <Link to="/admin" search={{ tab: "issues", filter: "incident" }}>Incidents: {countLabel(row.openIncidents)}</Link>
                            </DropdownMenuItem>
                            {row.applicationId ? (
                              <DropdownMenuItem asChild>
                                <Link to="/admin" search={{ tab: "drivers", id: row.applicationId }}>
                                  Documents: {documentLabel(row)}
                                </Link>
                              </DropdownMenuItem>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminTableScroll>
      )}
      {dialog?.kind === "link" ? (
        <CustomPaymentLinkDialog open onClose={() => setDialog(null)} rentalId={dialog.row.id} driverName={dialog.row.driverName} />
      ) : null}
      {dialog?.kind === "pay" ? (
        <RecordPaymentDialog
          open
          onOpenChange={(v) => {
            if (!v) setDialog(null);
          }}
          rentalId={dialog.row.id}
          driverName={dialog.row.driverName}
          weeklyRate={typeof dialog.row.weeklyRate === "number" ? dialog.row.weeklyRate : null}
          onSaved={() => refresh()}
        />
      ) : null}
      {dialog?.kind === "return" && RETURN_FLOW_ENABLED ? (
        <ReturnFlowDialog
          rentalId={dialog.row.id}
          driverName={dialog.row.driverName}
          onClose={() => setDialog(null)}
          onCompleted={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "fees" ? (
        <ManageLateFeesDialog
          open
          onOpenChange={(v) => {
            if (!v) setDialog(null);
          }}
          rentalId={dialog.row.id}
          driverName={dialog.row.driverName}
          onChanged={() => refresh()}
        />
      ) : null}
      {dialog?.kind === "waive" ? (
        <WaiveLateFeeDialog
          open
          onOpenChange={(v) => {
            if (!v) setDialog(null);
          }}
          rentalId={dialog.row.id}
          driverName={dialog.row.driverName}
          status={fees.get(dialog.row.id)}
          recordedFee={dialog.row.lateFeesOwed ?? null}
          onSaved={() => refresh()}
        />
      ) : null}
    </div>
  );
}

function OverdueCellBody({ row, fee, deals, feesLoaded, lateDue, lateAmount, today }: { row: ActiveRentalRow; fee: RentalLateFeeStatus | undefined; deals: LateFeeDealChip[]; feesLoaded: boolean; lateDue: boolean; lateAmount: number; today: string }) {
  return (
    <>
      <OverdueStatus days={row.overdueDays} due={row.nextPaymentDue} today={today} />
      {lateDue ? (
        <span className="mt-1 block text-xs font-medium text-[#D03020]" data-testid="late-fee">
          Late {money(lateAmount)}
        </span>
      ) : fee && fee.forgiven > 0 ? (
        <span className="mt-1 block text-xs text-muted-foreground" data-testid="late-fee">
          Forgiven {lateFeeLabelMoney(fee.forgiven)}
        </span>
      ) : (
        <span className="sr-only" data-testid="late-fee">
          {lateFeeLabel(fee, feesLoaded)}
        </span>
      )}
      {deals.map((d) => (
        <span key={d.kind} className="block whitespace-nowrap text-[11px] font-medium text-[#55555E]" data-testid="late-fee-deal" data-deal-kind={d.kind} title={d.title}>
          {d.label}
        </span>
      ))}
    </>
  );
}

function lateFeeLabelMoney(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
