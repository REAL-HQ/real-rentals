import { useCallback, useEffect, useMemo, useState } from "react";
import { AppSelect } from "@/components/ui/app-select";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CalendarCheck, Loader2, MoreHorizontal } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { rowOpenProps, rowHref, ROW_OPEN_CLASS } from "@/lib/row-click";
import { BOOKING_FROM_LIST_STATE, bookingRowSearch } from "@/lib/bookings-workspace";
import { EmptyState, SegmentedTabs, segmentedTabClass } from "./ui";
import { AdminTableScroll } from "./AdminTableScroll";
import { DriverProfileName, VehicleRenterCell } from "./VehicleRenterCell";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { ROW_MENU_COLUMN } from "./open-column";
import {
  cancelReservation,
  listReservations,
  recordReservationFee,
  releaseUnpaidReservationFee,
} from "@/lib/reservations.functions";
import { reservationCanActivate, reservationFeeLabel, reservationOwes, unpaidReservationFeeLine, type AwaitingReservationFee, type ReservationRow } from "@/lib/reservations";
import { MANUAL_METHODS, easternParts } from "@/lib/rent-reminders";
import { fmtDate, formatReservationTime } from "@/lib/date-format";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ReserveCarDialog } from "./ReserveCarDialog";
import { SwitchReservationVehicleDialog } from "./SwitchReservationVehicleDialog";
import { OnHoldBadge, PutOnHoldDialog, ResumeHoldDialog } from "./OnHoldDialogs";
import { InsuranceDeclineDialog } from "./InsuranceDecision";
import { ReservedStageChip } from "./InsuranceCardPending";
import { ReservationActivateDialog } from "./ReservationActivateDialog";
import { RenterCreditsCard } from "./RenterCreditsCard";
import { convertReservationFeeToCredit } from "@/lib/rental-hold.functions";
import { isOnHoldStatus } from "@/lib/rental-hold";
import { isPendingReservationStatus, PENDING_RESERVATION_LABEL, WAITING_ON_INSURANCE_CARD } from "@/lib/pending-reservation";
import { releaseReservationHold } from "@/lib/reservations.functions";
import { ReleaseReservationFeeDialog } from "./ReleaseReservationFeeDialog";
import { holdTimeLeftLabel } from "@/lib/reservation-fee-hold";
import { etDateISO } from "@/lib/active-rentals";
import { heldLengthDays, orderByLength, type BookingsListMode, type RentalLengthOrder } from "@/lib/rental-length-order";
import { RentalLengthSort } from "./RentalLengthSort";
import { DatePickerInput } from "@/components/ui/date-picker-input";

function HoldCountdown({ startedAt }: { startedAt?: string | null }) {
  const label = holdTimeLeftLabel(startedAt);
  if (!label) return null;
  return (
    <span className="mt-1 block text-[11px] font-medium text-[#946800]" data-testid="reservation-hold-countdown">
      {label}
    </span>
  );
}

const input = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm";
const primary = "inline-flex h-9 items-center justify-center rounded-md bg-[#D03020] px-4 text-sm font-semibold text-white hover:bg-[#B52818] disabled:opacity-50";
const secondary = "inline-flex h-9 items-center justify-center rounded-md border border-[#D6D6DB] bg-white px-4 text-sm font-medium text-[#111114] hover:bg-[#FAFAFB]";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

function RecordReservationFeeDialog({
  open,
  onOpenChange,
  row,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  row: ReservationRow;
  onSaved: () => void;
}) {
  const save = useServerFn(recordReservationFee);
  const chargeLabel = "Reservation Fee";
  const [amount, setAmount] = useState(row.depositAmount > 0 ? String(row.depositAmount) : "");
  const [method, setMethod] = useState<string>(MANUAL_METHODS[0].value);
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(easternParts(new Date()).date);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setAmount(row.depositAmount > 0 ? String(row.depositAmount) : "");
      setMethod(MANUAL_METHODS[0].value);
      setReference("");
      setPaidOn(easternParts(new Date()).date);
    }
  }, [open, row.depositAmount]);

  const submit = async () => {
    const n = Number(amount);
    if (!(n > 0)) {
      toast.error("Enter An Amount");
      return;
    }
    setBusy(true);
    try {
      await save({
        data: {
          rentalId: row.id,
          amount: n,
          method,
          reference: reference.trim() || null,
          paidOn,
        },
      });
      toast.success(`${chargeLabel} Recorded`);
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `Could Not Record The ${chargeLabel}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-white">
        <DialogHeader>
          <DialogTitle>Record {chargeLabel}: {row.driverName ?? "Driver"}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-[#55555E]">
          Paid outside the Stripe link (Cash App, Venmo, Zelle, cash). The Reservation Fee is applied to week 1; it is not a deposit. An open Stripe link for this renter is closed first.
        </p>
        <div className="grid gap-3">
          <Field label="Amount">
            <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
          </Field>
          <Field label="Method">
            <AppSelect className={input} value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">
              {MANUAL_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </AppSelect>
          </Field>
          <Field label="Reference">
            <input className={input} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Confirmation Or Note" aria-label="Reference" />
          </Field>
          <Field label="Date Paid">
            <DatePickerInput className={input} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} aria-label="Date Paid" />
          </Field>
        </div>
        <DialogFooter>
          <button type="button" className={secondary} onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="button" className={primary} disabled={busy} onClick={() => void submit()}>
            {busy ? "Saving…" : `Record ${chargeLabel}`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReservationsPanel({
  canManage = false,
  isOwner = false,
  previewRows,
  previewAwaitingFees,
  focusRentalId = null,
  initialLengthOrder = "default",
  previewColumnSort = null,
}: {
  canManage?: boolean;
  /** Owner tier, passed through to Activate Rental exactly as the profile passes it. */
  isOwner?: boolean;
  /** Skip the server read and render these rows. The alignment test uses this. */
  previewRows?: ReservationRow[];
  previewAwaitingFees?: AwaitingReservationFee[];
  /** When this rental is on the list, show only that booking. */
  focusRentalId?: string | null;
  initialLengthOrder?: BookingsListMode;
  /** Fixture renders only. Staff lists start in the loaded order until a header is clicked. */
  previewColumnSort?: { key: "driver" | "vehicle" | "reserved" | "pickup" | "fee" | "rate"; dir: "asc" | "desc" } | null;
} = {}) {
  const navigate = useNavigate();
  const load = useServerFn(listReservations);
  const cancel = useServerFn(cancelReservation);
  const releaseHold = useServerFn(releaseReservationHold);
  const releaseFee = useServerFn(releaseUnpaidReservationFee);
  const toCredit = useServerFn(convertReservationFeeToCredit);
  const [holdRow, setHoldRow] = useState<ReservationRow | null>(null);
  const [insuranceRow, setInsuranceRow] = useState<ReservationRow | null>(null);
  const [activateRow, setActivateRow] = useState<ReservationRow | null>(null);
  const [resumeRow, setResumeRow] = useState<ReservationRow | null>(null);
  const [rows, setRows] = useState<ReservationRow[]>(previewRows ?? []);
  const [awaitingFees, setAwaitingFees] = useState<AwaitingReservationFee[]>(previewAwaitingFees ?? []);
  const [feeFilter, setFeeFilter] = useState<"all" | "unpaid">("all");
  const [lengthOrder, setLengthOrder] = useState<BookingsListMode>(initialLengthOrder);
  // The $50 Reservation Fee lives in the reservation_deposit_* columns when its
  // switch is on; it is never called a deposit (Dolmar, t309u).
  const [feeOn, setFeeOn] = useState(!!previewRows);
  const today = etDateISO();
  const feeUnpaidRows = rows.filter((row) => reservationFeeLabel(row.depositStatus, feeOn) === "Unpaid");
  const feeScoped = feeFilter === "unpaid" ? feeUnpaidRows : rows;
  const owesCount = rows.filter((row) => reservationOwes(row.depositStatus, feeOn)).length;
  const lengthSort: RentalLengthOrder = lengthOrder === "owes" ? "default" : lengthOrder;
  const listed = lengthOrder === "owes" ? feeScoped.filter((row) => reservationOwes(row.depositStatus, feeOn)) : feeScoped;
  const ordered = useMemo(
    () => orderByLength(listed, (row) => heldLengthDays(row.createdAt, today), lengthSort),
    [listed, lengthSort, today],
  );
  const focusHits = Boolean(focusRentalId && ordered.some((row) => row.id === focusRentalId));
  const shown = focusHits ? ordered.filter((row) => row.id === focusRentalId) : ordered;
  const sorted = useTableSort(shown, {
    driver: { kind: "text", get: (row) => row.driverName },
    vehicle: { kind: "text", get: (row) => vehicleSortText({ label: row.vehicleLabel, plate: row.plate, vinLast6: row.vinLast6, unitNumber: row.unitNumber }) },
    reserved: { kind: "date", get: (row) => row.createdAt },
    pickup: { kind: "date", get: (row) => row.pickupDate },
    fee: { kind: "status", get: (row) => reservationFeeLabel(row.depositStatus, feeOn) },
    rate: { kind: "number", get: (row) => row.weeklyRate, firstDir: "desc" },
  }, { initial: previewColumnSort });
  const shownAwaiting = focusHits ? [] : awaitingFees;
  const chargeLabel = "Reservation Fee";
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(!previewRows);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [depositRow, setDepositRow] = useState<ReservationRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [switchRow, setSwitchRow] = useState<ReservationRow | null>(null);
  const [releaseFeeTarget, setReleaseFeeTarget] = useState<{ applicationId: string; driverName: string | null } | null>(null);
  const [releasingFee, setReleasingFee] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    setFailed(false);
    load()
      .then((r) => {
        setRows(r.rows);
        setAwaitingFees(r.awaitingFees ?? []);
        setFeeOn((r as { reservationFeeOn?: boolean }).reservationFeeOn === true);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (previewRows) return;
    refresh();
  }, [previewRows, refresh]);

  const onReleaseHold = async (row: ReservationRow) => {
    if (!window.confirm(`Release The Pending Reservation For ${row.driverName ?? "This Driver"}? The Car Returns To Available.`)) return;
    setBusyId(row.id);
    try {
      await releaseHold({ data: { rentalId: row.id } });
      toast.success("Hold Released");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Release The Hold");
    } finally {
      setBusyId(null);
    }
  };

  const onCancel = async (row: ReservationRow) => {
    if (!window.confirm(`Cancel The Reservation For ${row.driverName ?? "This Driver"}?`)) return;
    setBusyId(row.id);
    try {
      await cancel({ data: { rentalId: row.id } });
      toast.success("Reservation Cancelled");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Cancel");
    } finally {
      setBusyId(null);
    }
  };

  const onKeepAsCredit = async (row: ReservationRow) => {
    if (!row.depositPaymentId) return;
    if (!window.confirm(`Keep ${row.driverName ?? "This Renter"}'s Reservation Fee As A Credit Toward Their Next Rental?`)) return;
    setBusyId(row.id);
    try {
      const r = await toCredit({ data: { paymentId: row.depositPaymentId } });
      toast.success(`Credit Saved: $${r.amount.toFixed(2)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save Credit");
    } finally {
      setBusyId(null);
    }
  };

  const feeUnpaidCount = feeUnpaidRows.length + awaitingFees.length;
  const listEmpty = rows.length === 0 && awaitingFees.length === 0;
  const filterEmpty = shown.length === 0 && shownAwaiting.length === 0;

  return (
    <div className="space-y-6" data-testid="reservations-panel">
      <div className="admin-sticky-bar flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SegmentedTabs label="Reservation Fee">
            {([
              { id: "all" as const, label: "All" },
              { id: "unpaid" as const, label: `Fee Unpaid (${feeUnpaidCount})` },
            ]).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={feeFilter === item.id}
                onClick={() => setFeeFilter(item.id)}
                data-testid={item.id === "unpaid" ? "fee-unpaid-filter" : "fee-all-filter"}
                className={segmentedTabClass(feeFilter === item.id)}
              >
                {item.label}
              </button>
            ))}
          </SegmentedTabs>
          <p className="text-[13px] text-[#55555E]">
            {feeOn ? "Reservation Fee On" : "Reservation Fee Off"}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground" data-testid="reserved-count">
            {shown.length} Reserved Vehicle{shown.length === 1 ? "" : "s"}{rows.some((r) => isOnHoldStatus(r.status)) ? ` (${rows.filter((r) => isOnHoldStatus(r.status)).length} On Hold)` : ""}{rows.some((r) => isPendingReservationStatus(r.status)) ? ` (${rows.filter((r) => isPendingReservationStatus(r.status)).length} Pending Reservation)` : ""}
          </span>
          <RentalLengthSort value={lengthOrder} onChange={setLengthOrder} owesCount={owesCount} />
          {canManage ? (
            <button type="button" className={primary} onClick={() => setReserveOpen(true)}>
              Reserve A Car
            </button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-[#55555E]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading Reservations…
        </p>
      ) : failed ? (
        <p className="text-sm text-[#8A1C10]">Could Not Load Reservations. Apply The Rental Reservations Migration If It Is Missing.</p>
      ) : listEmpty ? (
        <EmptyState
          icon={<CalendarCheck className="w-6 h-6" strokeWidth={1.75} />}
          title="No Reserved Vehicles"
          hint="Rentals with status Reserved show up here."
        />
      ) : filterEmpty ? (
        <p className="text-sm text-[#55555E]">No Unpaid Reservation Fees</p>
      ) : (
        <AdminTableScroll className="rounded-2xl border border-[#EDEDF0] bg-white">
          <table className="w-full table-fixed text-left text-sm" data-testid="reserved-table" data-bookings-table>
            <thead className="text-[11px] font-semibold text-[#55555E]">
              <tr className="border-b border-[#EDEDF0]">
                <th scope="col" className="w-7 min-w-7 px-0.5 py-2.5 text-center font-semibold" aria-label="Row Number">#</th>
                <SortableColumnHeader label="Driver" className="w-[14%] px-2 py-2.5 font-semibold" {...sorted.header("driver")} />
                <SortableColumnHeader label="Vehicle" className="w-[37%] px-2 py-2.5 font-semibold" {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Reserved" className="w-[12%] px-2 py-2.5 font-semibold" {...sorted.header("reserved")} />
                <SortableColumnHeader label="Pickup" className="w-[13%] px-2 py-2.5 font-semibold" {...sorted.header("pickup")} />
                <SortableColumnHeader label={chargeLabel} className="w-[12%] px-2 py-2.5 font-semibold" {...sorted.header("fee")} />
                <SortableColumnHeader label="Rate" className="w-[8%] px-2 py-2.5 font-semibold" {...sorted.header("rate")} />
                {canManage ? <th className={`${ROW_MENU_COLUMN} py-2.5`} aria-hidden="true" /> : null}
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row, index) => {
                const fee = reservationFeeLabel(row.depositStatus, feeOn);
                const feeLine = fee === "Unpaid" ? unpaidReservationFeeLine(row.feeAmount ?? row.depositAmount, row.feeDueDate) : "";
                return (
                  <tr
                    key={row.id}
                    className={`border-b border-[#EDEDF0] last:border-0 ${ROW_OPEN_CLASS}`}
                    data-testid="reserved-row"
                    data-reservation-id={row.id}
                    {...rowOpenProps(
                      // Open the record over this tab, so closing it comes back here.
                      () => void navigate({ to: "/admin", search: bookingRowSearch("reserved", row.id), state: BOOKING_FROM_LIST_STATE } as never),
                      rowHref(bookingRowSearch("reserved", row.id)),
                    )}
                  >
                    <td className="w-7 min-w-7 px-0.5 py-2 text-center tabular-nums text-muted-foreground" data-testid="booking-row-number">{index + 1}</td>
                    <td className="px-2 py-2 align-middle font-medium text-[#111114]">
                      {row.driverName ? (
                        <DriverProfileName name={row.driverName} renterId={row.applicationId} className="block truncate" />
                      ) : (
                        <span className="block truncate">—</span>
                      )}
                      {isOnHoldStatus(row.status) ? <OnHoldBadge reason={row.holdReason} /> : null}
                      {isPendingReservationStatus(row.status) ? (
                        <span className="mt-0.5 flex flex-col items-start gap-0.5" data-reservation-status="pending_reservation">
                          <span className="inline-flex rounded-full bg-[#FFF4CC] px-2 py-0.5 text-[11px] font-medium text-[#7A5B00]">{PENDING_RESERVATION_LABEL}</span>
                          <span className="text-[11px] text-[#7A5B00]" data-insurance-declined={row.insuranceDeclined ? "true" : undefined}>{row.insuranceDeclined ?? (row.cardPending ? null : WAITING_ON_INSURANCE_CARD)}</span>
                        </span>
                      ) : row.insuranceDeclined ? (
                        <span className="mt-0.5 block text-[11px] text-[#55555E]" data-insurance-declined="true">{row.insuranceDeclined}</span>
                      ) : null}
                      {/* One process tag: ID Card Pending, then Pickup Pending until the rental goes active. */}
                      <span className="mt-0.5 block empty:hidden" data-testid="reserved-stage-tag"><ReservedStageChip status={row.status} cardPending={row.cardPending} /></span>
                      {row.bookedBy === "renter" ? (
                        <span
                          data-booked-by="renter"
                          title="The renter picked this pickup time on the Payment Received page"
                          className="mt-0.5 inline-flex rounded-full bg-[rgba(0,122,255,0.12)] px-2 py-0.5 text-[11px] font-medium text-[#3D4BB8]"
                        >
                          Renter-Booked
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 align-middle text-[#111114]">
                      <VehicleRenterCell
                        vehicleId={row.vehicleId}
                        vehicle={{ label: row.vehicleLabel, plate: row.plate, vinLast6: row.vinLast6, unitNumber: row.unitNumber }}
                        thumbnailPath={row.thumbnailPath ?? null}
                        renterName={row.driverName}
                        renterId={row.applicationId}
                      />
                    </td>
                    <td className="px-2 py-2 align-middle whitespace-nowrap">{fmtDate(row.createdAt)}</td>
                    <td className="px-2 py-2 align-middle">
                      {isPendingReservationStatus(row.status) && !row.pickupTime ? (
                        <span className="text-[#7A5B00]">Not Booked</span>
                      ) : (
                        <>
                          <span className="block whitespace-nowrap">{fmtDate(row.pickupDate)}</span>
                          <span className="block text-xs text-muted-foreground">
                            {row.pickupTime ? formatReservationTime(row.pickupTime) : "No Time Set"}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="px-2 py-2 align-middle">
                      <span
                        data-deposit-status={row.depositStatus}
                        data-fee-label={fee}
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          fee === "Unpaid"
                            ? "bg-[rgba(255,204,51,0.20)] text-[#946800]"
                            : fee === "Paid"
                              ? "bg-[#E7F6EC] text-[#1B6B3A]"
                              : "bg-[#F1F1F4] text-[#55555E]"
                        }`}
                      >
                        {fee}
                      </span>
                      {feeLine ? (
                        <span className="mt-1 block text-[11px] text-[#55555E]" data-testid="reservation-fee-unpaid">
                          {feeLine}
                        </span>
                      ) : null}
                      {fee === "Unpaid" ? <HoldCountdown startedAt={row.feeHoldStartedAt} /> : null}
                    </td>
                    <td className="px-2 py-2 align-middle whitespace-nowrap">
                      {typeof row.weeklyRate === "number" ? `$${row.weeklyRate.toLocaleString()}/wk` : "—"}
                    </td>
                    {canManage ? (
                      <td className={`${ROW_MENU_COLUMN} py-2`}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                aria-label={`Actions For ${row.driverName ?? "Reservation"}`}
                                disabled={busyId === row.id}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-soft hover:text-foreground"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="bg-white">
                              {feeOn && (row.depositStatus === "pending" || row.depositStatus === "not_required") && (
                                <DropdownMenuItem onSelect={() => setDepositRow(row)}>Record {chargeLabel}</DropdownMenuItem>
                              )}
                              {isPendingReservationStatus(row.status) ? (
                                <DropdownMenuItem onSelect={() => void onReleaseHold(row)}>Release Hold</DropdownMenuItem>
                              ) : isOnHoldStatus(row.status) ? (
                                <DropdownMenuItem onSelect={() => setResumeRow(row)}>Resume Reservation</DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onSelect={() => setHoldRow(row)}>Put On Hold</DropdownMenuItem>
                              )}
                              {isOnHoldStatus(row.status) && row.depositPaymentId ? (
                                <DropdownMenuItem onSelect={() => void onKeepAsCredit(row)}>Keep {chargeLabel} As Credit</DropdownMenuItem>
                              ) : null}
                              {!isOnHoldStatus(row.status) && !isPendingReservationStatus(row.status) && <DropdownMenuItem onSelect={() => setSwitchRow(row)}>Switch Vehicle</DropdownMenuItem>}
                              {row.feeAmount != null && row.applicationId ? (
                                <DropdownMenuItem onSelect={() => setReleaseFeeTarget({ applicationId: row.applicationId!, driverName: row.driverName })}>Release</DropdownMenuItem>
                              ) : null}
                              {row.pickupTime && !isOnHoldStatus(row.status) ? (
                                <DropdownMenuItem onSelect={() => void navigate({ to: "/pickup/$rentalId", params: { rentalId: row.id } })}>Pickup Checklist</DropdownMenuItem>
                              ) : null}
                              {reservationCanActivate(row, canManage) ? (
                                <DropdownMenuItem onSelect={() => setActivateRow(row)}>Activate Rental</DropdownMenuItem>
                              ) : null}
                              {row.applicationId && !row.insuranceDeclined ? (
                                <DropdownMenuItem onSelect={() => setInsuranceRow(row)}>Insurance Declined</DropdownMenuItem>
                              ) : null}
                              <DropdownMenuItem onSelect={() => void onCancel(row)}>Cancel Reservation</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
              {shownAwaiting.map((fee, awaitingIndex) => {
                const line = unpaidReservationFeeLine(fee.amount, fee.dueDate);
                return (
                  <tr
                    key={fee.paymentId}
                    className={`border-b border-[#EDEDF0] last:border-0 ${ROW_OPEN_CLASS}`}
                    data-testid="awaiting-fee-row"
                    data-payment-id={fee.paymentId}
                    {...rowOpenProps(() => void navigate({ to: "/admin", search: { tab: "drivers", id: fee.applicationId } as never }))}
                  >
                    <td className="w-7 min-w-7 px-0.5 py-2 text-center tabular-nums text-muted-foreground" data-testid="booking-row-number">{sorted.rows.length + awaitingIndex + 1}</td>
                    <td className="px-2 py-2 align-middle font-medium text-[#111114]">
                      <span className="block truncate">{fee.driverName ?? "—"}</span>
                    </td>
                    <td className="px-2 py-2 align-middle text-[#55555E]">{fee.vehicleLabel ?? "Not Held"}</td>
                    <td className="px-2 py-2 align-middle text-[#55555E]">—</td>
                    <td className="px-2 py-2 align-middle text-[#55555E]">—</td>
                    <td className="px-2 py-2 align-middle">
                      <span className="inline-flex rounded-full bg-[rgba(255,204,51,0.20)] px-2 py-0.5 text-xs font-medium text-[#946800]">Unpaid</span>
                      {line ? <span className="mt-1 block text-[11px] text-[#55555E]" data-testid="reservation-fee-unpaid">{line}</span> : null}
                      <HoldCountdown startedAt={fee.holdStartedAt} />
                    </td>
                    <td className="px-2 py-2 align-middle text-[#55555E]">—</td>
                    <td className="px-2 py-2 align-middle sticky right-0 bg-white">
                      <div className="flex items-center justify-end">
                        {canManage ? (
                          <button
                            type="button"
                            data-testid="release-reservation-fee"
                            className="ml-1 inline-flex h-8 items-center justify-center rounded-md border border-[#D6D6DB] bg-white px-2.5 text-xs font-medium text-[#111114] hover:bg-[#FAFAFB]"
                            onClick={() => setReleaseFeeTarget({ applicationId: fee.applicationId, driverName: fee.driverName })}
                          >
                            Release
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminTableScroll>
      )}

      {canManage ? (
        <ReserveCarDialog
          open={reserveOpen}
          onOpenChange={setReserveOpen}
          onSaved={refresh}
        />
      ) : null}
      {canManage && switchRow ? (
        <SwitchReservationVehicleDialog
          open={!!switchRow}
          onOpenChange={(v) => !v && setSwitchRow(null)}
          rentalId={switchRow.id}
          driverName={switchRow.driverName}
          currentVehicleLabel={[switchRow.vehicleLabel, switchRow.plate].filter(Boolean).join(" · ") || null}
          currentRate={typeof switchRow.weeklyRate === "number" ? switchRow.weeklyRate : null}
          pickupDate={switchRow.pickupDate ?? null}
          onSwitched={refresh}
        />
      ) : null}
      <ReleaseReservationFeeDialog
        open={!!releaseFeeTarget}
        driverName={releaseFeeTarget?.driverName ?? null}
        busy={releasingFee}
        onOpenChange={(open) => { if (!open && !releasingFee) setReleaseFeeTarget(null); }}
        onConfirm={() => {
          if (!releaseFeeTarget || releasingFee) return;
          const target = releaseFeeTarget;
          setReleasingFee(true);
          void releaseFee({ data: { applicationId: target.applicationId } })
            .then(() => {
              toast.success("Hold Released");
              setReleaseFeeTarget(null);
              refresh();
            })
            .catch((e) => toast.error(e instanceof Error ? e.message : "Could Not Release The Hold"))
            .finally(() => setReleasingFee(false));
        }}
      />
      <RenterCreditsCard
        canManage={canManage}
        rentals={rows.map((r) => ({ id: r.id, applicationId: r.applicationId, label: r.vehicleLabel ?? "Reservation" }))}
      />
      {insuranceRow?.applicationId ? (
        <InsuranceDeclineDialog
          open
          onOpenChange={(v) => !v && setInsuranceRow(null)}
          applicationId={insuranceRow.applicationId}
          rentalId={insuranceRow.id}
          driverName={insuranceRow.driverName}
          onSaved={() => { setInsuranceRow(null); refresh(); }}
        />
      ) : null}
      {activateRow?.applicationId && reservationCanActivate(activateRow, canManage) ? (
        <ReservationActivateDialog
          row={{ ...activateRow, applicationId: activateRow.applicationId }}
          isOwner={isOwner}
          onClose={() => setActivateRow(null)}
          onActivated={() => { setActivateRow(null); refresh(); }}
        />
      ) : null}
      {holdRow ? (
        <PutOnHoldDialog open={!!holdRow} onOpenChange={(v) => !v && setHoldRow(null)} rentalId={holdRow.id} driverName={holdRow.driverName} onSaved={refresh} />
      ) : null}
      {resumeRow ? (
        <ResumeHoldDialog open={!!resumeRow} onOpenChange={(v) => !v && setResumeRow(null)} rentalId={resumeRow.id} driverName={resumeRow.driverName} onSaved={refresh} />
      ) : null}
      {depositRow ? (
        <RecordReservationFeeDialog
          open={!!depositRow}
          onOpenChange={(v) => !v && setDepositRow(null)}
          row={depositRow}
          onSaved={refresh}
        />
      ) : null}
    </div>
  );
}
