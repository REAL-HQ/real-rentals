import { paymentDealDue } from "@/lib/payment-deal";
import { dealRowDue, movedDueByPayment } from "@/lib/deal-schedule";
import { VehicleRenterCell } from "./VehicleRenterCell";
import { paymentMethodLabel } from "@/lib/stripe-payment-method";
import { enumDisplayLabel, formatStatusLabel } from "@/lib/ui-display-labels";
import { useNavigate } from "@tanstack/react-router";
import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { rowNav } from "@/lib/row-click";
import { ManageLateFeesDialog } from "./ManageLateFeesDialog";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { supabase } from "@/integrations/supabase/client";
import type { Payment, Application, Vehicle } from "./types";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AdminTableScroll } from "./AdminTableScroll";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { sortRows, type ColumnSort } from "@/lib/admin-table-sort";
import { cyclePaymentColumnSort, DEFAULT_PAYMENT_SORT, paymentSortFromSearch, paymentSortSearchValue, paidOnDate, paidOnSortValue, sortPaymentsByDue, type PaymentSortKey } from "@/lib/payments-list-sort";
import { DUE_TAB_FILTER, PAYMENT_QUICK_TABS, isDueTabRow, isHiddenFromAll, isPaidTabRow, isTabFilter, quickTabForFilter, statusFilterForTab, type PaymentQuickTab } from "@/lib/payments-quick-tabs";
import { ManualPaymentsWorkspace } from "./ManualPaymentsWorkspace";
import { QuickPaymentDialog } from "./QuickPaymentDialog";
import { StatusPill, EmptyState, paymentStatusTone, paymentStatusPillStyle } from "./ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Check, ListFilter } from "lucide-react";
import { STATUS_TEXT } from "@/lib/status-colors";
import { fmtDate as formatDate } from "@/lib/date-format";
import { useInvalidateLedger, useLedgerVersion } from "@/lib/ledger-refresh";
import { useLedgerSnapshot } from "@/lib/use-ledger-snapshot";
import { useEasternDay } from "@/hooks/use-eastern-day";
import { etToday } from "@/lib/money-rules";
import { isDueToday, isPastDueDay } from "@/lib/due-today";
import { dealDueKeys, isDealScheduledRow, rentalMethodLabels, unbilledRows } from "@/lib/unbilled-rows";
import { buildLedgerSnapshot, coveredRentIds, ledgerPaymentFromRow, ledgerRentalFromRow, unbilledOwed } from "@/lib/rental-ledger";
import type { DailyRentPlan } from "@/lib/rent-standing";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { rowStillOpen } from "@/lib/payments-summary";
import type { QuickChargeRow } from "@/lib/quick-payment";
import { FAILED_RECENT_FILTER, buildPaymentsSummary, countsAsOwed, displayRowBalance, isOverdueRow, isRecentFailure, isUnpaidReservationFee, isZeroMoneyRow, rowOwed } from "@/lib/payments-summary";
import { coveredRentDisplay, standingFromPayment } from "@/lib/payments-covered-label";
import { CollectionsPanel } from "./CollectionsPanel";
import { PaymentsCashflowCard } from "./PaymentsCashflowCard";
import { RecoveryNoticePanel } from "./RecoveryNoticePanel";
import { listRecoveryNotices, type RecoveryNoticesData } from "@/lib/final-notices.functions";
import { groupRecovery, recoveryCardHint, summarizeRecoveryNotices } from "@/lib/recovery-final-notice";
import { PaymentDetailDrawer } from "./PaymentDetailDrawer";
import { WeekCalendarPanel } from "./accounting/WeekCalendar";
import { buildPaymentsCashflowSummary } from "@/lib/payments-cashflow";
import { attachAgreementPickup, currentAgreementByApplication, isPickupHoldStatus } from "@/lib/earnings-expected";
import { durationForRow, durationRentalsFromRows, type DurationRental } from "@/lib/rental-renter-lookup";
import { useDurationSwaps } from "@/lib/use-active-vehicle-renters";
import { buildRangeCalendar, revenueRange, revenueSpanOf } from "@/lib/week-calendar";
import type { WeekCalendarResponse } from "@/lib/week-calendar.functions";
import { STRIPE_UNMATCHED_PAYMENTS_ENABLED } from "@/lib/stripe-unmatched-flag";
import { UnmatchedStripePayments } from "./UnmatchedStripePayments";
import { UnmatchedPaymentsQueue } from "./UnmatchedPaymentsQueue";
import { passThroughByPayment, TOLL_LINK_COLUMNS, tollLinkFromRow, type TollChargeLink } from "@/lib/pass-through";
import { UnmatchedRenterPayments } from "./RenterPayments";
import { BILLING_DAY_CHANGE_ENABLED, BILLING_ONE_TIME_EXTENSION_ENABLED, BILLING_PM_UPDATE_LINK_ENABLED } from "@/lib/billing-controls-flag";
import { BillingControls } from "./BillingControls";
import type { StaffTier } from "@/lib/roles";
import { tierAllows } from "@/lib/roles";
import { PAYMENT_CATEGORIES, PAYMENT_CATEGORY_LABEL, paymentCategory, paymentCategoryLabel, paymentReasonNote, type PaymentCategory } from "@/lib/payment-category";
import { WaivedTag, isWaivedCharge } from "./WaivedTag";
import { manualPaymentRow } from "@/lib/manual-payment";
import { OPEN_STATUSES, STATUS_MENU_OPTIONS, canTake, type PaymentStatusAction } from "@/lib/payment-status-rules";
import { changePaymentStatus } from "@/lib/payment-status.functions";
import { releaseUnconfirmedPayment } from "@/lib/payment-unconfirmed.functions";
import { chargeCardOnRental } from "@/lib/rental-payments.functions";
import { getStripeEnvironment } from "@/lib/stripe";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { AddPaymentDriverSelect } from "@/components/admin/AddPaymentDriverSelect";
import { StripeCollections } from "./StripeCollections";
import { RefundReservationDialog } from "./RefundReservationDialog";
import { OfferCreditDialog } from "./OfferCreditDialog";
import { CustomPaymentLinkDialog } from "./CustomPaymentLinkDialog";
import { offerReservationFeeCreditAction } from "@/lib/rental-hold.functions";
import { RESERVATION_FEE_REASON } from "@/lib/reservation-fee";
import { refundReasonFromNotes, reservationFeeRefundedDetail } from "@/lib/reservation-fee-refund";
import { DatePickerInput } from "@/components/ui/date-picker-input";
const STATUSES = [
  "upcoming",
  "pending",
  "current",
  "paid",
  "overdue",
  "past_due",
  "failed",
  "unpaid",
  "collections",
  "refunded",
  "waived",
  "void",
] as const;
/** ?filter=collections-tab opens Payments > Collections (the renter profile's Collections card links here). */
export const COLLECTIONS_TAB_FILTER = "collections-tab";
const STATUS_LABEL: Record<string, string> = {
  upcoming: "Upcoming",
  pending: "Pending",
  current: "Due",
  paid: "Paid",
  overdue: "Overdue",
  past_due: "Past Due",
  failed: "Failed",
  unpaid: "Unpaid",
  collections: "Collections",
  refunded: "Refunded",
  waived: "Waived",
  void: "Void",
  late: "Late",
};
const STATUS_FILTERS = ["all", "overdue", ...STATUSES.filter((status) => status !== "overdue")] as const;
const SORT_OPTIONS = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "due_asc", label: "Due Date: Earliest" },
  { value: "due_desc", label: "Due Date: Latest" },
  { value: "paid_desc", label: "Paid On: Latest" },
  { value: "amount_desc", label: "Amount: Highest" },
] as const;
const TYPES = ["rent", "deposit", "late_fee", "toll", "damage", "fee", "other"] as const;

const PAYMENT_SORT_KIND: Record<PaymentSortKey, "text" | "number" | "date"> = {
  driver: "text",
  vehicle: "text",
  vehicle_renter: "text",
  type: "text",
  amount: "number",
  due: "date",
  paid_on: "date",
  status: "text",
  method: "text",
  late_fees: "number",
  balance: "number",
};

/** Clearing a header restores Due newest first, including its active arrow. */
// Date-only values (due_date, paid_date) are calendar dates: formatDate reads
// "2026-11-05" as Nov 5. new Date() would read it as UTC midnight, a day early in ET.
function fmtDate(iso?: string | null) {
  if (!iso) return "–";
  return formatDate(iso) || "–";
}

function isReservationFeePayment(p: { reason?: string | null; notes?: string | null }) {
  return p.reason === RESERVATION_FEE_REASON || /reservation_fee:/.test(String(p.notes ?? ""));
}
export function paymentStatusLabel(p: { id?: string | null; status?: string | null; type?: string | null; reason?: string | null; notes?: string | null; due_date?: string | null }, moved?: ReadonlyMap<string, string>) {
  // Under an active deal's Move Due line (else a legacy payment deal tag) the row is Due on the deal date,
  // not Overdue, until that day ends.
  const dealDue = (p.id ? moved?.get(String(p.id)) : undefined) ?? paymentDealDue(p as any);
  if (dealDue && dealDue >= etToday() && ["overdue", "past_due", "late", "failed"].includes(String(p.status ?? "").toLowerCase())) return dealDue === etToday() ? "Due Today" : "Due";
  if (String(p.notes ?? "").includes("reservation_fee_no_hold") && String(p.status ?? "") === "paid") return "Paid · No Car Held";
  if (String(p.status ?? "").toLowerCase() === "expired") return "Expired";
  if (isUnpaidReservationFee(p)) return "Awaiting Reservation Fee";
  if (isReservationFeePayment(p) && (p.status === "refunded" || refundReasonFromNotes(p.notes))) {
    return reservationFeeRefundedDetail(refundReasonFromNotes(p.notes));
  }
  // An open charge due today (rent, a toll, ticket or fee) is Due Today until the ET day ends,
  // even when a charge attempt already failed. After that day it is Overdue, failed or not.
  const st = String(p.status ?? "").toLowerCase();
  const due = String(dealDue ?? p.due_date ?? "").slice(0, 10);
  const openUnpaid = ["unpaid", "pending", "current", "upcoming", "overdue", "past_due", "late", "failed"].includes(st) && !isUnpaidReservationFee(p) && String(p.type ?? "") !== "deposit";
  if (openUnpaid && due && isDueToday(due)) return "Due Today";
  if (openUnpaid && due && isPastDueDay(due)) return "Overdue";
  return STATUS_LABEL[String(p.status ?? "")] ?? enumDisplayLabel(String(p.status ?? ""));
}

export function PaymentsPanel({
  initialFilter,
  autoOpenAdd,
  tier = null,
  initialRecordId,
  previewPayments,
  previewDrivers,
  previewRentals,
  previewDurationRentals,
  previewDailyPlans,
  previewVehicles,
  previewCalendar,
  hideActions = false,
  jumpMonth = null,
  previewSpan,
}: {
  initialFilter?: string;
  autoOpenAdd?: boolean;
  tier?: StaffTier | null;
  initialRecordId?: string;
  /** Skip the payments read. Screenshots and tests pass the rows. */
  previewPayments?: Payment[];
  /** Skip the driver read when previewing the ledger. */
  previewDrivers?: Application[];
  /** Active rentals for a fixture preview, so Overdue Now uses the same ledger as production. */
  previewRentals?: { id: string; application_id?: string | null; vehicle_id?: string | null; driver_id?: string | null; status?: string | null; next_payment_due?: string | null; weekly_rate?: number | string | null; autopay_active?: boolean | null; stripe_subscription_id?: string | null; start_date?: string | null; end_date?: string | null; repossessed_on?: string | null; balance_due_cents?: number | null; reservation_deposit_amount?: number | string | null; reservation_deposit_status?: string | null; reservation_deposit_payment_id?: string | null; agreement_balance_due?: string | number | null; agreement_weekly_amount?: number | null }[];
  /** Active and ended rentals for Vehicle & Renter duration. Defaults to previewRentals. */
  previewDurationRentals?: { id: string; application_id?: string | null; vehicle_id?: string | null; driver_id?: string | null; status?: string | null; start_date?: string | null; end_date?: string | null; repossessed_on?: string | null }[];
  /** Daily rent plans for a fixture preview, keyed by rental id. */
  previewDailyPlans?: ReadonlyMap<string, DailyRentPlan> | Readonly<Record<string, DailyRentPlan>> | null;
  previewVehicles?: Vehicle[];
  previewCalendar?: WeekCalendarResponse;
  hideActions?: boolean;
  jumpMonth?: string | null;
  previewSpan?: "month" | "week" | "day";
} = {}) {
  const navigate = useNavigate();
  const preview = previewPayments != null;
  const [payments, setPayments] = useState<Payment[]>(previewPayments ?? []);
  const [drivers, setDrivers] = useState<Application[]>(previewDrivers ?? []);
  const [vehicles, setVehicles] = useState<Vehicle[]>(previewVehicles ?? []);
  const [detailId, setDetailId] = useState<string | null>(initialRecordId ?? null);
  const [calendarSpan, setCalendarSpan] = useState(revenueSpanOf(previewSpan));
  const [calendarAnchor, setCalendarAnchor] = useState<string | null>(null);
  // Arriving from the dashboard's Collections card asks for everything
  // unresolved at once, which no single status covers.
  const [statusFilter, setStatusFilter] = useAdminSearchState<string>("filter", initialFilter && initialFilter !== COLLECTIONS_TAB_FILTER ? initialFilter : "all");
  const [typeFilter, setTypeFilter] = useAdminSearchState<PaymentCategory | "all">("cat", "all", ["all", ...PAYMENT_CATEGORIES]);
  // Quick-tab defaults stay Due ascending / Paid On descending; All is Due descending.
  const defaultSortValue = statusFilter === DUE_TAB_FILTER ? "due:asc" : statusFilter === "paid" ? "paid_on:desc" : "due:desc";
  const [sortValue, setSortValue] = useAdminSearchState<string>("sort", defaultSortValue);
  const columnSort = paymentSortFromSearch(sortValue);
  const setColumnSort = (next: ColumnSort<PaymentSortKey>) => setSortValue(paymentSortSearchValue(next));
  const [showAdd, setShowAdd] = useState(!!autoOpenAdd);
  const [addDueDate, setAddDueDate] = useState<string | null>(null);
  const [showPayLink, setShowPayLink] = useState(false);
  // Record Payment (Quick Payment): money received outside Stripe, recorded after staff confirm.
  const [quickPay, setQuickPay] = useState<{ driverId: string | null; paymentId: string | null } | null>(null);
  // Manual Payments open + its sub-tab live in the URL (open | pending | history); practice data never does.
  const [manualView, setManualView] = useAdminSearchState<"" | "open" | "pending" | "history">("manual", "", ["", "open", "pending", "history"]);
  const showManual = manualView !== "";
  const setShowManual = (open: boolean) => setManualView(open ? "open" : "");
  const [paymentsSection, setPaymentsSection] = useAdminSearchState<"ledger" | "stripe" | "collections">("sub", initialFilter === COLLECTIONS_TAB_FILTER ? "collections" : "ledger", ["ledger", "stripe", "collections"]);
  const canSeeCollections = tier === "owner" || tier === "manager";
  const [rentals, setRentals] = useState<{ id: string; application_id?: string | null; vehicle_id?: string | null; status: string | null; next_payment_due: string | null; weekly_rate: number | null; autopay_active: boolean | null; stripe_subscription_id: string | null; autopay_next_charge_on?: string | null; start_date?: string | null; end_date?: string | null; balance_due_cents?: number | null }[]>(() => (previewRentals ?? []).filter((r) => !isPickupHoldStatus(r.status)) as { id: string; status: string | null; next_payment_due: string | null; weekly_rate: number | null; autopay_active: boolean | null; stripe_subscription_id: string | null; start_date?: string | null; end_date?: string | null; balance_due_cents?: number | null }[]);
  const [holdRentals, setHoldRentals] = useState<Record<string, unknown>[]>(() => (previewRentals ?? []).filter((r) => isPickupHoldStatus(r.status)) as Record<string, unknown>[]);
  const [durationRentals, setDurationRentals] = useState<DurationRental[]>(() => durationRentalsFromRows((previewDurationRentals ?? previewRentals ?? []) as Record<string, unknown>[]));
  const durationSwaps = useDurationSwaps(!previewPayments);
  const [tollLinks, setTollLinks] = useState<TollChargeLink[]>([]);
  // Shared money ledger (rental-ledger.ts): the same snapshot Overview reads, and one refresh
  // key so a change here reloads Bookings and Overview too (ledger-refresh.ts).
  const ledgerVersion = useLedgerVersion();
  const invalidate = useInvalidateLedger();
  const previewPlanMap = useMemo(() => {
    if (!previewDailyPlans) return new Map<string, DailyRentPlan>();
    return previewDailyPlans instanceof Map ? new Map(previewDailyPlans) : new Map(Object.entries(previewDailyPlans));
  }, [previewDailyPlans]);
  const previewSnapshot = useMemo(() => {
    if (!preview) return null;
    return buildLedgerSnapshot({
      today: etToday(),
      rentals: (previewRentals ?? []).map((r) => ledgerRentalFromRow(r as unknown as Record<string, unknown>)),
      payments: (previewPayments ?? []).map((p) => ledgerPaymentFromRow(p as unknown as Record<string, unknown>)),
      dailyPlans: previewPlanMap,
    });
  }, [preview, previewRentals, previewPayments, previewPlanMap]);
  const queriedLedger = useLedgerSnapshot(!preview);
  const ledgerSnapshot = preview
    ? { data: previewSnapshot, loading: false, failed: false, updatedAt: 0 }
    : queriedLedger;
  const dailyPlans = useMemo(
    () => (preview ? previewPlanMap : new Map(Object.entries(ledgerSnapshot.data?.dailyPlans ?? {}))),
    [preview, previewPlanMap, ledgerSnapshot.data],
  );
  // Rows an active deal moved (Move Due lines): the date and status every row reads.
  const movedDue = useMemo(() => movedDueByPayment(ledgerSnapshot.data?.deals ?? null), [ledgerSnapshot.data]);
  // null = not loaded or not readable (Collections lines are Managers/Owners only).
  const [collectionItems, setCollectionItems] = useState<{ amount: number; amount_paid: number; status: string; application_id: string }[] | null>(null);
  const [collectionsNonce, setCollectionsNonce] = useState(0);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryData, setRecoveryData] = useState<RecoveryNoticesData | null>(null);
  const loadRecoveryNotices = useServerFn(listRecoveryNotices);
  useEffect(() => {
    if (preview || !canSeeCollections) return setRecoveryData(null);
    let cancelled = false;
    loadRecoveryNotices()
      .then((d) => { if (!cancelled) setRecoveryData(d); })
      .catch(() => { if (!cancelled) setRecoveryData(null); });
    return () => { cancelled = true; };
  }, [preview, canSeeCollections, collectionsNonce, loadRecoveryNotices]);
  const recoveryHint = useMemo(() => {
    if (!recoveryData?.installed) return null;
    return recoveryCardHint(summarizeRecoveryNotices(groupRecovery(recoveryData.items), recoveryData.notices, etToday()), true);
  }, [recoveryData]);
  const [refundRow, setRefundRow] = useState<{ id: string; name: string; amount: number } | null>(null);
  const [offerRow, setOfferRow] = useState<{ id: string; name: string; amount: number } | null>(null);
  const [offering, setOffering] = useState(false);
  const offerCredit = useServerFn(offerReservationFeeCreditAction);
  const [lateFeeRow, setLateFeeRow] = useState<{ rentalId: string; name: string } | null>(null);

  useEffect(() => {
    if (preview) return;
    supabase
      .from("payments")
      .select("*")
      .then(({ data }) => setPayments(data || []));
    supabase
      .from("applications")
      .select("id,full_name,vehicle_id,weekly_rent")
      .then(({ data }) => setDrivers((data as any) || []));
    if (!previewVehicles) {
      supabase
        .from("vehicles")
        .select("*")
        .then(({ data }) => setVehicles((data as any) || []));
    }
    supabase
      .from("rentals")
      .select("id,application_id,vehicle_id,status,next_payment_due,weekly_rate,autopay_active,stripe_subscription_id,autopay_next_charge_on,start_date,end_date,balance_due_cents")
      .eq("status", "active")
      .then(({ data }) => setRentals((data as any) || []));
    supabase
      .from("rentals")
      .select("id,application_id,driver_id,vehicle_id,status,next_payment_due,weekly_rate,start_date,end_date,reservation_deposit_amount,reservation_deposit_status,reservation_deposit_payment_id")
      .in("status", ["reserved", "pending_reservation"])
      .then(async ({ data }) => {
        const holds = ((data as Record<string, unknown>[]) || []);
        const appIds = [...new Set(holds.map((r) => (r.application_id == null ? "" : String(r.application_id))).filter(Boolean))];
        if (!appIds.length) { setHoldRentals(holds); return; }
        const agreements = await supabase.from("agreements").select("application_id,status,signed_at,sent_at,created_at,voided_at,merge_data").in("application_id", appIds);
        const byApp = currentAgreementByApplication((agreements.data ?? []) as Record<string, unknown>[]);
        setHoldRentals(holds.map((row) => attachAgreementPickup(row, row.application_id == null ? null : byApp.get(String(row.application_id)) ?? null)));
      });
    supabase
      .from("rentals")
      .select("id,application_id,driver_id,vehicle_id,status,start_date,end_date,repossessed_on")
      .in("status", ["active", "ended", "completed", "closed", "returned", "finished", "terminated"])
      .limit(5000)
      .then(({ data }) => setDurationRentals(durationRentalsFromRows((data ?? []) as Record<string, unknown>[])));
    supabase
      .from("toll_charges")
      .select(TOLL_LINK_COLUMNS)
      .not("payment_id", "is", null)
      .limit(5000)
      .then(({ data, error }) => {
        if (error || !Array.isArray(data)) { setTollLinks([]); return; }
        setTollLinks((data as Record<string, unknown>[]).map(tollLinkFromRow));
      });
  }, [preview, ledgerVersion, previewVehicles]);
  useEffect(() => {
    if (preview || !canSeeCollections) return setCollectionItems(null);
    (supabase as any)
      .from("collection_items")
      .select("amount,amount_paid,status,application_id")
      .then(({ data, error }: { data: any[] | null; error: unknown }) =>
        setCollectionItems(error ? null : (data ?? []).map((i) => ({ ...i, amount: Number(i.amount), amount_paid: Number(i.amount_paid) }))),
      );
  }, [preview, canSeeCollections, collectionsNonce]);

  const driverMap = useMemo(() => Object.fromEntries(drivers.map((d) => [d.id, d])), [drivers]);
  const vehicleMap = useMemo(() => Object.fromEntries(vehicles.map((v) => [v.id, v])), [vehicles]);

  // Payment rows are financial history. Every status change goes through changePaymentStatus,
  // which checks who may make it, applies it only if the row still has the status shown here,
  // and records actor, before/after and reason in the audit log. Paid, refunded, waived and void
  // rows are settled and never change here: a refund happens in the Stripe Dashboard.
  async function changeStatus(p: Payment, driverName: string, action: PaymentStatusAction, to?: string) {
    const amount = Number(p.balance_due) > 0 ? Number(p.balance_due) : Number(p.amount ?? 0);
    const money = `$${amount.toLocaleString()}`;
    const confirmText: Record<PaymentStatusAction, string> = {
      set_open_status: `Change this ${money} charge for ${driverName} to ${STATUS_LABEL[to ?? ""] ?? to}?`,
      mark_paid: `Record ${money} from ${driverName} as received outside Stripe (cash, Zelle, check)? This counts as revenue. Never use it for a card charge: Stripe charges are marked paid automatically.`,
      waive: `Waiving forgives ${money} that ${driverName} legitimately owes. It is no longer owed or collected. Continue?`,
      void: `Voiding removes ${money} from what ${driverName} owes. Only void a charge entered in error or replaced by another charge. Continue?`,
    };
    if (!window.confirm(confirmText[action])) return;
    let method: string | null = null;
    if (action === "mark_paid") {
      method = window.prompt("How was it received? (Cash, Zelle, Check...)")?.trim() || null;
      if (!method) return;
    }
    const reason = window.prompt(
      action === "mark_paid" ? "Reference (receipt, Zelle confirmation, who received it). Saved with the payment and in the audit log." : "Why? Saved with the payment and in the audit log.",
    )?.trim();
    if (!reason || reason.length < 3) return void (reason != null && toast.error("A reason of at least 3 characters is required."));
    try {
      const res = await changePaymentStatus({ data: { paymentId: p.id, action, expectedStatus: String(p.status), toStatus: to ?? null, reason, method } });
      if ("error" in res) return toast.error(res.error);
      const { data } = await supabase.from("payments").select("*").eq("id", p.id).maybeSingle();
      if (data) setPayments((list) => list.map((x) => (x.id === p.id ? (data as Payment) : x)));
      invalidate();
      toast.success(`${STATUS_LABEL[res.status] ?? res.status}: saved`);
    } catch {
      toast.error("Could not reach the server. Reload Payments before trying again.");
    }
  }
  // A Processing charge Stripe never confirmed: the server checks Stripe and releases it to Failed
  // only if Stripe shows nothing collected and nothing in flight. Owner only; audited.
  async function releaseUnconfirmed(p: Payment, driverName: string) {
    const money = `$${Number(p.amount ?? 0).toLocaleString()}`;
    if (!window.confirm(`Check Stripe for this ${money} charge to ${driverName}? If Stripe shows it was not collected and is not processing, it becomes Failed (still owed) and can be charged again. If Stripe collected it, nothing changes.`)) return;
    const reason = window.prompt("Why? (e.g. the charge timed out and never settled). Saved in the audit log.")?.trim();
    if (!reason || reason.length < 3) return void (reason != null && toast.error("A reason of at least 3 characters is required."));
    try {
      const res = await releaseUnconfirmedPayment({ data: { paymentId: p.id, reason } });
      if ("error" in res) return toast.error(res.error);
      const { data } = await supabase.from("payments").select("*").eq("id", p.id).maybeSingle();
      if (data) setPayments((list) => list.map((x) => (x.id === p.id ? (data as Payment) : x)));
      invalidate();
      toast.success(`Stripe shows it was not collected (${res.checked} payments checked). It is now Failed and still owed.`);
    } catch {
      toast.error("Could not reach the server. Nothing was changed.");
    }
  }
  // Owner: collect this existing charge with the card on file (a retry on the same row, never a
  // second charge). The server refuses while any charge on the rental is still Processing.
  async function chargeExisting(p: Payment, driverName: string) {
    const owed = Number(p.balance_due) > 0 ? Number(p.balance_due) : Number(p.amount ?? 0);
    if (!p.rental_id) return toast.error("This charge isn't linked to a rental, so it can't be charged to a card.");
    if (!window.confirm(`Charge $${owed.toLocaleString()} to ${driverName}'s card on file for this charge? Press once.`)) return;
    const reason = ({ rent: "rent", late_fee: "late_fee", toll: "toll", damage: "damage" } as Record<string, string>)[String(p.type)] ?? "other";
    try {
      const res = await chargeCardOnRental({ data: { rentalId: p.rental_id, amountCents: Math.round(owed * 100), reason: reason as any, paymentId: p.id, environment: getStripeEnvironment() } });
      if ("error" in res) toast.error(res.error);
      else if (res.status === "paid") toast.success(`Paid: $${owed.toFixed(2)} collected`);
      else toast.warning(`Charge of $${owed.toFixed(2)} submitted but not confirmed; Payments shows it as Processing. Don't charge again: check the payment in Stripe.`);
    } catch {
      toast.error("Could not reach the server. Check Payments before trying again.");
    }
    const { data } = await supabase.from("payments").select("*").eq("id", p.id).maybeSingle();
    if (data) setPayments((list) => list.map((x) => (x.id === p.id ? (data as Payment) : x)));
    invalidate();
  }
  async function add(p: Partial<Payment>) {
    if (!(Number(p.amount) > 0)) return toast.error("Enter an amount above $0.");
    // The new row owes its full amount (balance_due) and sits on the renter's rental, so it counts on
    // Bookings, Payments Outstanding and the balance the moment it is saved.
    const row = manualPaymentRow(p, rentals);
    const { data, error } = await supabase
      .from("payments")
      .insert(row as any)
      .select()
      .single();
    if (error) return toast.error(error.message);
    setPayments((cur) => [data as Payment, ...cur]);
    invalidate();
    setShowAdd(false);
    setAddDueDate(null);
  }

  function paymentSortValue(p: Payment, key: PaymentSortKey): unknown {
    switch (key) {
      case "driver": {
        const d = p.driver_id ? driverMap[p.driver_id] : null;
        return d?.full_name || (p.driver_id ? "Unnamed driver" : "");
      }
      case "vehicle": {
        const v = p.vehicle_id ? vehicleMap[p.vehicle_id] : null;
        return v ? `${v.year} ${v.make} ${v.model}` : "";
      }
      case "vehicle_renter": {
        const d = p.driver_id ? driverMap[p.driver_id] : null;
        const v = p.vehicle_id ? vehicleMap[p.vehicle_id] : null;
        return `${v ? `${v.year} ${v.make} ${v.model}` : ""} ${d?.full_name || ""}`.trim();
      }
      case "type":
        return paymentCategoryLabel(p);
      case "amount":
        return Number(p.amount);
      case "due":
        return dealRowDue(p as any, movedDue) || "";
      case "paid_on":
        return paidOnDate(p as any) ? paidOnSortValue(p as any) : "";
      case "status":
        return STATUS_LABEL[p.status as string] ?? formatStatusLabel(p.status);
      case "method":
        return paymentMethodLabel(p.payment_method, p);
      case "late_fees":
        return Number(p.late_fees || 0);
      case "balance":
        return p.balance_due == null ? "" : Number(p.balance_due);
    }
  }

  // $0 invoices owe nothing. Unpaid Reservation Fees are holds, shown on
  // Reserved. Paid, refunded, void and waived fees stay on this list.
  // Outstanding already skips unpaid fees via countsAsOwed.
  // A due row a separate paid row already settled is gone everywhere: the list,
  // Outstanding and every card read the same rows (superseded-charges.ts, t893u).
  const livePayments = useMemo(() => withoutSupersededCharges(payments), [payments]);
  const passThrough = useMemo(() => passThroughByPayment(tollLinks, livePayments.map((p) => ({ id: p.id, notes: (p as { notes?: string | null }).notes }))), [tollLinks, livePayments]);
  const ledgerPayments = useMemo(
    () => livePayments.filter((p) => !isZeroMoneyRow(p) && !isUnpaidReservationFee(p)),
    [livePayments],
  );
  // Rent rows a later payment already paid for, or a daily plan replaced (same rule as Bookings
  // and Overview, rental-ledger.ts): not owed. Due, Overdue and Failed read this set too.
  const coveredIds = useMemo(
    () => coveredRentIds(livePayments.map((p) => ledgerPaymentFromRow(p as unknown as Record<string, unknown>)), dailyPlans),
    [livePayments, dailyPlans],
  );
  // Record Payment lists what the Due tab lists: open, not covered by a later payment, not superseded.
  const quickCharges = useMemo(
    () => ledgerPayments.filter((p) => rowStillOpen(p as any, coveredIds)) as unknown as QuickChargeRow[],
    [ledgerPayments, coveredIds],
  );

  // Filter first, then sort a copy. Outstanding is computed from the filtered
  // set so clicking a header never changes the total. Covered rows (and $0
  // balances) leave Due, Overdue and Failed; they stay under All and Paid.
  const byStatus = (
    statusFilter === "all"
      ? ledgerPayments.filter((p) => !isHiddenFromAll(p))
      : statusFilter === DUE_TAB_FILTER
        ? ledgerPayments.filter((p) => isDueTabRow(p, coveredIds))
      : statusFilter === "overdue"
        ? ledgerPayments.filter((p) => isOverdueRow(p, coveredIds, etToday(), movedDue))
        : statusFilter === FAILED_RECENT_FILTER
          ? ledgerPayments.filter((p) => isRecentFailure(p as any, new Date(), coveredIds, movedDue))
        : statusFilter === "paid"
          ? ledgerPayments.filter((p) => isPaidTabRow(p, coveredIds))
          : ledgerPayments.filter((p) => p.status === statusFilter)
  );
  // Type filter reads the shared category (payment-category.ts): a Reservation Fee is
  // Reservation even while it is stored as type 'fee'.
  const filtered = typeFilter === "all" ? byStatus : byStatus.filter((p) => paymentCategory(p) === typeFilter);
  const typeCount = (t: PaymentCategory | "all") => (t === "all" ? byStatus.length : byStatus.filter((p) => paymentCategory(p) === t).length);

  const sorted = columnSort.key === "due"
    ? sortPaymentsByDue(filtered, columnSort.dir)
    : sortRows(filtered, (p) => paymentSortValue(p, columnSort.key), PAYMENT_SORT_KIND[columnSort.key], columnSort.dir);

  const dropdownSortValue = columnSort.key === "due"
    ? (columnSort.dir === "desc" ? "newest" : "oldest")
    : columnSort.key === "paid_on" && columnSort.dir === "desc"
      ? "paid_desc"
      : columnSort.key === "amount" && columnSort.dir === "desc" ? "amount_desc" : null;

  // Owed now: due/unpaid states only. Upcoming isn't due yet; paid, refunded,
  // waived and void owe nothing. A settled balance of 0 is 0, not the amount.
  // Rows in Collections are tracked on the Collections tab, never in Outstanding (payments-summary.ts,
  // shared with the summary cards so the cards and the rows always agree).
  // A covered rent row still owes its late fees when only fees are left on it.
  // The Paid tab lists money in, so Outstanding there still reads every open balance
  // for the chosen type instead of dropping to $0.
  const outstandingBase = statusFilter === "paid"
    ? (typeFilter === "all" ? ledgerPayments : ledgerPayments.filter((p) => paymentCategory(p) === typeFilter))
    : filtered;
  const totalDue = outstandingBase
    .filter((p) => countsAsOwed(p as any, coveredIds))
    .reduce((s, p) => s + rowOwed(p as any), 0);
  // Owed now with no row yet (a daily plan's unbilled day): the same ledger charges
  // Bookings "Owes" counts, so Outstanding matches Bookings (rental-ledger.ts unbilledOwed).
  const unbilledList = useMemo(() => {
    if (!ledgerSnapshot.data) return [];
    if (typeFilter !== "all" && typeFilter !== "rent") return [];
    const statusOk = statusFilter === "all" || statusFilter === DUE_TAB_FILTER || statusFilter === "paid" || statusFilter === "overdue";
    if (!statusOk) return [];
    const info = new Map(rentals.map((r) => [r.id, { driverId: r.application_id ?? null, vehicleId: r.vehicle_id ?? null }]));
    return unbilledRows(ledgerSnapshot.data.rentals, info, { overdueOnly: statusFilter === "overdue", kinds: typeFilter === "rent" ? ["rent"] : undefined });
  }, [ledgerSnapshot.data, rentals, typeFilter, statusFilter]);
  const unbilledInView = useMemo(() => {
    if (!ledgerSnapshot.data) return 0;
    if (typeFilter !== "all" && typeFilter !== "rent") return 0;
    const statusOk = statusFilter === "all" || statusFilter === DUE_TAB_FILTER || statusFilter === "paid" || statusFilter === "overdue";
    if (!statusOk) return 0;
    return unbilledOwed(ledgerSnapshot.data.rentals, { overdueOnly: statusFilter === "overdue", kinds: typeFilter === "rent" ? ["rent"] : undefined }).total;
  }, [ledgerSnapshot.data, typeFilter, statusFilter]);
  // The rows listed for it: the tabs that list open rent (All, Due, Overdue). The Paid tab only totals it.
  // An invoice-less week reads the same method label as that renter's other rent rows (Schrita's two Dec 16 weeks: Card on both).
  const methodByRental = useMemo(() => rentalMethodLabels(ledgerPayments as any), [ledgerPayments]);
  // A week an active deal collects on its Move Due date is billed through the deal, so it drops the "No Invoice" note and
  // reads like the deal's moved row (Schrita's Dec 16 weeks: Due Today, Card on both).
  const dealDue = useMemo(() => dealDueKeys(ledgerSnapshot.data?.deals ?? null), [ledgerSnapshot.data]);
  const unbilledShown = statusFilter === "paid" ? [] : unbilledList;
  const outstandingTotal = Math.round((totalDue + unbilledInView) * 100) / 100;
  // The Eastern day is a dependency, so the week and month cards move at midnight ET on an open page.
  const etDayNow = useEasternDay();
  const summary = useMemo(
    () => buildPaymentsSummary({ payments: livePayments as any, coveredIds, rentals, collectionItems, dailyPlans, deals: ledgerSnapshot.data?.deals ?? null, passThrough, now: new Date() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [livePayments, coveredIds, rentals, collectionItems, dailyPlans, etDayNow, passThrough],
  );
  const cashflow = useMemo(
    () => buildPaymentsCashflowSummary({
      today: etDayNow,
      payments: livePayments as any,
      rentals: [...rentals, ...holdRentals] as any,
      reservedRows: holdRentals,
      dailyPlans,
      deals: ledgerSnapshot.data?.deals ?? null,
      passThrough,
      collectionItems,
      coveredIds,
    }),
    [livePayments, rentals, holdRentals, dailyPlans, ledgerSnapshot.data, passThrough, collectionItems, coveredIds, etDayNow],
  );
  const detailPayment = detailId ? payments.find((p) => p.id === detailId) ?? livePayments.find((p) => p.id === detailId) ?? null : null;
  const previewCalendarData = useMemo(() => {
    if (!preview) return previewCalendar;
    const today = etDayNow;
    const anchor = calendarAnchor ?? (jumpMonth ? `${jumpMonth}-01` : today);
    const { from, through } = revenueRange(calendarSpan, anchor);
    const calendar = buildRangeCalendar({
      today,
      from,
      through,
      rentals: rentals.map((r) => ledgerRentalFromRow(r as unknown as Record<string, unknown>)),
      payments: livePayments.map((p) => ledgerPaymentFromRow(p as unknown as Record<string, unknown>)),
      dailyPlans,
      reservedRows: holdRentals,
    });
    const names: Record<string, { name: string; applicationId: string | null; vehicleId: string | null }> = {};
    for (const r of rentals) {
      names[r.id] = {
        name: (r.application_id && driverMap[r.application_id]?.full_name) || "Renter",
        applicationId: r.application_id ?? null,
        vehicleId: r.vehicle_id ?? null,
      };
    }
    return { calendar, rentals: names, payers: {} };
  }, [preview, previewCalendar, etDayNow, jumpMonth, calendarSpan, calendarAnchor, rentals, holdRentals, livePayments, dailyPlans, driverMap]);

  // Rent owed with no row yet, counted with its tab (rows listed with it, unbilled-rows.ts).
  const unbilledCount = (overdueOnly: boolean) => {
    if (!ledgerSnapshot.data) return 0;
    return unbilledRows(ledgerSnapshot.data.rentals, new Map(), { overdueOnly }).length;
  };
  const statusCount = (status: string) => {
    if (status === "all") return ledgerPayments.filter((payment) => !isHiddenFromAll(payment)).length + unbilledCount(false);
    if (status === DUE_TAB_FILTER) return ledgerPayments.filter((payment) => isDueTabRow(payment, coveredIds)).length + unbilledCount(false);
    if (status === "overdue") return ledgerPayments.filter((payment) => isOverdueRow(payment, coveredIds, etToday(), movedDue)).length + unbilledCount(true);
    if (status === FAILED_RECENT_FILTER) return ledgerPayments.filter((payment) => isRecentFailure(payment as any, new Date(), coveredIds, movedDue)).length;
    if (status === "paid") return ledgerPayments.filter((payment) => isPaidTabRow(payment, coveredIds)).length;
    return ledgerPayments.filter((payment) => payment.status === status).length;
  };
  const statusLabel = (status: string) => status === "all" ? "All" : status === DUE_TAB_FILTER ? "Due" : status === FAILED_RECENT_FILTER ? "Failed (Last 3 Days)" : STATUS_LABEL[status] ?? formatStatusLabel(status);

  // A tab already shows All, Due or Paid, so the Filters button only names a narrower status.
  const menuStatus = isTabFilter(statusFilter) ? "all" : statusFilter;
  const activeTab = quickTabForFilter(statusFilter);
  // Change filter and reset sort together so neither URL update overwrites the other.
  const selectTab = (tab: PaymentQuickTab) => {
    void navigate({ to: "/admin", resetScroll: false, search: (prev) => ({ ...prev, filter: tab === "all" ? undefined : statusFilterForTab(tab), sort: undefined }), replace: true });
  };

  return (
    <div className="max-lg:min-w-0">
      {paymentsSection === "ledger" ? (
        <>
          <PaymentsCashflowCard
            summary={cashflow}
            recoveryHint={recoveryHint}
            onRecoveryClick={canSeeCollections && !preview ? () => setRecoveryOpen(true) : undefined}
          />
          {recoveryOpen ? (
            <ModalShell onClose={() => setRecoveryOpen(false)} label="Recovery" size="workspace">
              <ModalHeader title="Recovery" onClose={() => setRecoveryOpen(false)} />
              <ModalBody>
                <RecoveryNoticePanel canEdit={canSeeCollections} onChanged={() => setCollectionsNonce((n) => n + 1)} />
              </ModalBody>
            </ModalShell>
          ) : null}
          <div className="mb-4">
            <WeekCalendarPanel
              refreshKey={ledgerVersion}
              span={calendarSpan}
              onSpanChange={setCalendarSpan}
              previewData={previewCalendarData}
              jumpMonth={jumpMonth}
              onAnchorChange={preview ? setCalendarAnchor : undefined}
              onOpenPayment={(paymentId) => { if (paymentId) setDetailId(paymentId); }}
              onAddPayment={(date) => { setAddDueDate(date); setShowAdd(true); }}
            />
          </div>
        </>
      ) : null}
      <div className="admin-sticky-bar mb-4 grid grid-cols-1 gap-2 pb-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {paymentsSection === "ledger" ? (
            <>
              <div role="tablist" aria-label="Payment Status" data-testid="payments-quick-tabs" className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-border bg-white p-0.5">
                {PAYMENT_QUICK_TABS.map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.value}
                    data-testid={`payments-quick-tab-${tab.value}`}
                    onClick={() => selectTab(tab.value)}
                    className={`h-full rounded px-3 text-xs font-medium transition-colors ${activeTab === tab.value ? "bg-[#111114] text-white" : "bg-white text-[#55555E] hover:bg-soft hover:text-foreground"}`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Payment Filters${menuStatus === "all" ? "" : `: ${statusLabel(menuStatus)}`}`}
                    title="Filter And Sort Payments"
                    className={`inline-flex h-8 min-w-0 items-center gap-1.5 whitespace-nowrap rounded-md border bg-white px-3 text-xs font-medium text-foreground hover:bg-soft ${menuStatus === "all" && typeFilter === "all" ? "border-border" : "border-foreground"}`}
                  >
                    <ListFilter className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Filters{menuStatus === "all" ? "" : `: ${statusLabel(menuStatus)} (${statusCount(menuStatus)})`}{typeFilter === "all" ? "" : `${menuStatus === "all" ? ":" : " ·"} ${PAYMENT_CATEGORY_LABEL[typeFilter]}`}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64 bg-white text-foreground">
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Payment Status</DropdownMenuLabel>
                  {STATUS_FILTERS.map((status) => (
                    <DropdownMenuItem
                      key={status}
                      onSelect={() => setStatusFilter(status)}
                      className="flex items-center justify-between gap-3 bg-white text-xs text-foreground focus:bg-muted"
                    >
                      <span>{statusLabel(status)} ({statusCount(status)})</span>
                      {statusFilter === status ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Payment Type</DropdownMenuLabel>
                  {(["all", ...PAYMENT_CATEGORIES] as const).map((t) => (
                    <DropdownMenuItem
                      key={`type-${t}`}
                      data-testid={`payments-type-filter-${t}`}
                      onSelect={() => setTypeFilter(t)}
                      className="flex items-center justify-between gap-3 bg-white text-xs text-foreground focus:bg-muted"
                    >
                      <span>{t === "all" ? "All Types" : PAYMENT_CATEGORY_LABEL[t]} ({typeCount(t)})</span>
                      {typeFilter === t ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  {canSeeCollections ? (
                    <DropdownMenuItem onSelect={() => setPaymentsSection("collections")} className="bg-white text-xs text-foreground focus:bg-muted">Collections</DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setPaymentsSection("stripe")} className="bg-white text-xs text-foreground focus:bg-muted">Stripe</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setShowManual(true)} className="bg-white text-xs text-foreground focus:bg-muted">Manual</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Sort Payments</DropdownMenuLabel>
                  {SORT_OPTIONS.map((option) => (
                    <DropdownMenuItem
                      key={option.value}
                      onSelect={() => {
                        if (option.value === "newest") setColumnSort(DEFAULT_PAYMENT_SORT);
                        else if (option.value === "oldest") setColumnSort({ key: "due", dir: "asc" });
                        else if (option.value === "due_asc") setColumnSort({ key: "due", dir: "asc" });
                        else if (option.value === "due_desc") setColumnSort({ key: "due", dir: "desc" });
                        else if (option.value === "paid_desc") setColumnSort({ key: "paid_on", dir: "desc" });
                        else setColumnSort({ key: "amount", dir: "desc" });
                      }}
                      className="flex items-center justify-between gap-3 bg-white text-xs text-foreground focus:bg-muted"
                    >
                      <span>{option.label}</span>
                      {dropdownSortValue === option.value ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="hidden min-w-0 items-baseline gap-3 whitespace-nowrap text-sm text-muted-foreground md:flex">
                <span>
                  Outstanding: <span className="font-semibold text-foreground" data-testid="payments-outstanding">${outstandingTotal.toLocaleString()}</span>
                </span>
              </div>
            </>
          ) : null}
        </div>
        {paymentsSection === "ledger" && !hideActions ? (
          <div className="flex shrink-0 items-center gap-2 max-lg:w-full">
            <button
              onClick={() => setShowManual(true)}
              className="ml-auto rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium max-lg:ml-0 max-lg:flex-1"
            >
              Manual
            </button>
            {tierAllows(tier, "manager") ? (
              <button
                onClick={() => setShowPayLink(true)}
                className="rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium max-lg:flex-1"
              >
                Payment Link
              </button>
            ) : null}
            {tierAllows(tier, "manager") ? (
              <button
                onClick={() => setQuickPay({ driverId: null, paymentId: null })}
                className="rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium whitespace-nowrap max-lg:flex-1"
                data-testid="record-payment-button"
              >
                Record Payment
              </button>
            ) : null}
            <button
              onClick={() => { setAddDueDate(null); setShowAdd(true); }}
              className="rounded-md bg-[#D03020] text-white px-3 py-1.5 text-sm font-medium hover:opacity-90 transition-opacity duration-150 max-lg:flex-1"
            >
              + Add Payment
            </button>
          </div>
        ) : null}
      </div>

      {paymentsSection === "collections" ? (
        <CollectionsPanel tier={tier} focusItemId={initialRecordId ?? null} onChanged={() => setCollectionsNonce((n) => n + 1)} />
      ) : paymentsSection === "stripe" ? (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white p-4 sm:p-5">
          <StripeCollections />
        </div>
      ) : (
      <>
      {preview ? null : <UnmatchedPaymentsQueue />}
      {!preview && STRIPE_UNMATCHED_PAYMENTS_ENABLED ? <UnmatchedStripePayments /> : null}
      {preview ? null : <UnmatchedRenterPayments />}
      {(BILLING_PM_UPDATE_LINK_ENABLED || BILLING_DAY_CHANGE_ENABLED || BILLING_ONE_TIME_EXTENSION_ENABLED) ? <BillingControls /> : null}

      {showManual && <ManualPaymentsWorkspace payments={payments} driverMap={driverMap} vehicleMap={vehicleMap} rentals={durationRentals} swaps={durationSwaps} tab={manualView || "open"} onTab={setManualView} onClose={() => setShowManual(false)} onChanged={() => { if (preview) return; invalidate(); supabase.from("payments").select("*").then(({ data }) => setPayments(data || [])); }} />}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-[#8A8A93]">Showing {sorted.length + unbilledShown.length} Payments</div>
      </div>
      <AdminTableScroll className="max-lg:min-w-0 rounded-2xl border border-[#EDEDF0] bg-white">
        <table className="w-full text-sm max-lg:min-w-[52rem]">
          <thead className="bg-[#F4F4F6] text-[12px] font-semibold text-[#3C3C43]">
            <tr>
              {([
                ["vehicle_renter", "Vehicle & Renter", "left"],
                ["type", "Type", "center"],
                ["amount", "Amount", "center"],
                ["late_fees", "Late Fees", "center"],
                ["balance", "Balance", "center"],
                ["due", "Due", "center"],
                ["paid_on", "Paid On", "center"],
                ["status", "Status", "center"],
              ] as const).map(([key, label, align]) => (
                <SortableColumnHeader
                  key={key}
                  label={label}
                  align={align}
                  active={columnSort?.key === key}
                  dir={columnSort?.key === key ? columnSort.dir : undefined}
                  onClick={() => setColumnSort(cyclePaymentColumnSort(columnSort, key))}
                />
              ))}
            </tr>
          </thead>
          <tbody className="[&>tr>td:not([colspan])]:py-3">
            {unbilledShown.map((u) => {
              const d = u.driverId ? driverMap[u.driverId] : null;
              const v = u.vehicleId ? vehicleMap[u.vehicleId] : null;
              const statusText = u.overdue ? "Overdue" : u.dueDate && String(u.dueDate).slice(0, 10) === etToday() ? "Due Today" : "Due";
              return (
                <tr
                  key={u.key}
                  data-testid="payments-unbilled-row"
                  {...rowNav(navigate, u.driverId ? { tab: "drivers", id: u.driverId } : null, "border-t border-[#EDEDF0]")}
                >
                  <td className="px-3 align-middle">
                    <PaymentsVehicleRenterCell
                      vehicleId={u.vehicleId}
                      vehicle={v}
                      renterName={d?.full_name || (u.driverId ? "Unnamed Driver" : "–")}
                      renterId={u.driverId}
                      duration={durationForRow(durationRentals, { rentalId: u.rentalId, driverId: u.driverId, vehicleId: u.vehicleId, today: etToday() }, durationSwaps)}
                    />
                  </td>
                  <td className="px-3 text-center text-[13px]">{u.label}</td>
                  <td className="px-3 text-center tabular-nums text-[13px]">${u.amount.toLocaleString()}</td>
                  <td className="px-3 text-center tabular-nums text-[13px] text-[#9A9AA3]">$0</td>
                  <td className="px-3 text-center tabular-nums text-[13px]">${u.amount.toLocaleString()}</td>
                  <td className="px-3 text-center text-[13px] text-[#55555E] tabular-nums">{fmtDate(u.dueDate)}</td>
                  <td className="px-3 text-center text-[13px] text-[#55555E] tabular-nums">–</td>
                  <td className="px-3 text-center whitespace-nowrap" data-testid="payment-status-cell">
                    <div className="flex flex-col items-center justify-center">
                      <StatusPill status={statusText} tone={paymentStatusTone(statusText)} style={paymentStatusPillStyle(statusText)}>{statusText}</StatusPill>
                      {isDealScheduledRow(u, dealDue) ? null : (
                        <span className="mt-0.5 block text-[11px] font-medium text-[#9A9AA3]" data-testid="payments-no-invoice-note">No Invoice</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {sorted.map((p) => {
              const d = p.driver_id ? driverMap[p.driver_id] : null;
              const v = p.vehicle_id ? vehicleMap[p.vehicle_id] : null;
              const driverName = d?.full_name || (p.driver_id ? "Unnamed Driver" : "–");
              const duration = durationForRow(durationRentals, { rentalId: p.rental_id, driverId: p.driver_id, vehicleId: p.vehicle_id, rowDate: p.paid_date || p.due_date || p.created_at, today: etToday() }, durationSwaps);
              const lateFees = Number(p.late_fees || 0);
              const plan = p.rental_id ? dailyPlans?.get(p.rental_id) ?? null : null;
              const peers = livePayments
                .filter((row) => (row.rental_id ?? null) === (p.rental_id ?? null))
                .map((row) => standingFromPayment(row));
              const cover = coveredRentDisplay(standingFromPayment(p), peers, { dailyPlan: plan });
              return (
                <tr
                  key={p.id}
                  className="cursor-pointer border-t border-[#EDEDF0] hover:bg-[#FAFAFB]"
                  onClick={() => setDetailId(p.id)}
                >
                  <td className="px-3 align-middle">
                    <PaymentsVehicleRenterCell
                      vehicleId={p.vehicle_id}
                      vehicle={v}
                      renterName={driverName}
                      renterId={p.driver_id}
                      duration={duration}
                    />
                  </td>
                  <td className="px-3 text-center text-[13px]" data-testid="payment-type-cell">
                    {paymentCategoryLabel(p)}
                    <WaivedTag show={isWaivedCharge(p)} />
                    {paymentReasonNote(p) ? <span className="block max-w-[180px] truncate text-[11px] text-muted-foreground" data-testid="payment-reason-note" title={paymentReasonNote(p) ?? undefined}>{paymentReasonNote(p)}</span> : null}
                  </td>
                  <td className="px-3 text-center tabular-nums text-[13px]">
                    ${Number(p.amount).toLocaleString()}
                  </td>
                  <td
                    className={`px-3 text-center tabular-nums text-[13px] ${lateFees > 0 ? "text-[#D03020] font-medium" : "text-[#9A9AA3]"}`}
                  >
                    {p.rental_id && (tier === "owner" || tier === "manager") && (lateFees > 0 || String(p.type ?? "rent") === "rent") ? (
                      <button
                        type="button"
                        data-no-row-click
                        data-testid="payments-late-fee-cell"
                        title="Manage Late Fees"
                        aria-label={`Manage Late Fees For ${driverName}`}
                        className="rounded px-1 hover:bg-[#F5F5F7] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/40"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLateFeeRow({ rentalId: p.rental_id!, name: driverName });
                        }}
                      >
                        ${lateFees.toLocaleString()}
                      </button>
                    ) : (
                      <>${lateFees.toLocaleString()}</>
                    )}
                  </td>
                  <td className="px-3 text-center tabular-nums text-[13px]">
                    ${displayRowBalance(p as any, coveredIds).toLocaleString()}
                  </td>
                  <td className="px-3 text-center text-[13px] text-[#55555E] tabular-nums">
                    {fmtDate(dealRowDue(p as any, movedDue))}
                  </td>
                  <td className="px-3 text-center text-[13px] text-[#55555E] tabular-nums max-lg:whitespace-nowrap" data-testid="payment-paid-on-cell">
                    {fmtDate(paidOnDate(p as any))}
                  </td>
                  <td className="px-3 text-center whitespace-nowrap" data-testid="payment-status-cell">
                    <div className="flex flex-col items-center justify-center">
                    {!canTake(tier, "set_open_status", String(p.status)) ? (
                      <StatusPill status={cover.statusLabel ?? paymentStatusLabel(p, movedDue)} tone={paymentStatusTone(cover.statusLabel ?? paymentStatusLabel(p, movedDue))} style={paymentStatusPillStyle(cover.statusLabel ?? paymentStatusLabel(p, movedDue))}>{cover.statusLabel ?? paymentStatusLabel(p, movedDue)}</StatusPill>
                    ) : (
                    <Select
                      value={p.status}
                      onValueChange={(s) => changeStatus(p, driverName, "set_open_status", s)}
                    >
                      <SelectTrigger className="relative inline-flex h-7 w-auto items-center justify-center whitespace-nowrap border-0 bg-transparent p-0 shadow-none hover:opacity-80 focus:ring-0 [&>span]:line-clamp-none [&>span]:inline-flex [&>span]:items-center [&>svg]:hidden">
                        <span className="relative inline-flex items-center justify-center whitespace-nowrap">
                          <StatusPill status={cover.statusLabel ?? paymentStatusLabel(p, movedDue)} tone={paymentStatusTone(cover.statusLabel ?? paymentStatusLabel(p, movedDue))} style={paymentStatusPillStyle(cover.statusLabel ?? paymentStatusLabel(p, movedDue))}>
                            {cover.statusLabel ?? paymentStatusLabel(p, movedDue)}
                          </StatusPill>
                          <ChevronDown className="absolute left-full top-1/2 ml-1 h-3 w-3 -translate-y-1/2 text-[#9A9AA3]" />
                        </span>
                      </SelectTrigger>
                      <SelectContent align="center" className="min-w-[11rem]">
                        {STATUS_MENU_OPTIONS.map((s) => (
                          <SelectItem key={s} value={s} className="text-[13px]">
                            {STATUS_LABEL[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    )}
                    {cover.note ? (
                      <span className="mt-0.5 block text-[11px] font-medium" style={{ color: STATUS_TEXT.green }} data-testid="payment-covered-note">{cover.note}</span>
                    ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
            {sorted.length === 0 && unbilledShown.length === 0 && (
              <tr>
                <td colSpan={8} className="p-4">
                  <EmptyState
                    title="No Payments Yet"
                    hint="Payments appear here once a driver is charged or a rental invoice is created."
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </AdminTableScroll>

      {showAdd && (
        <AddPayment
          drivers={drivers}
          vehicles={vehicles}
          initialDueDate={addDueDate}
          onClose={() => { setShowAdd(false); setAddDueDate(null); }}
          onSave={add}
        />
      )}
      <CustomPaymentLinkDialog open={showPayLink} onClose={() => setShowPayLink(false)} />
      <PaymentDetailDrawer
        payment={detailPayment}
        renterName={detailPayment?.driver_id ? (driverMap[detailPayment.driver_id]?.full_name || "Renter") : "Renter"}
        vehicleId={detailPayment?.vehicle_id ?? null}
        vehicle={detailPayment?.vehicle_id ? vehicleMap[detailPayment.vehicle_id] ?? null : null}
        statusLabel={detailPayment ? paymentStatusLabel(detailPayment, movedDue) : ""}
        duration={detailPayment ? durationForRow(durationRentals, { rentalId: detailPayment.rental_id, driverId: detailPayment.driver_id, vehicleId: detailPayment.vehicle_id, rowDate: detailPayment.paid_date || detailPayment.due_date || detailPayment.created_at, today: etToday() }, durationSwaps) : null}
        onClose={() => setDetailId(null)}
        actions={detailPayment ? (
          <>
            {canTake(tier, "mark_paid", String(detailPayment.status)) ? <button type="button" className="rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-medium whitespace-nowrap" data-testid="detail-record-payment" onClick={() => { setQuickPay({ driverId: detailPayment.driver_id ?? null, paymentId: detailPayment.id }); setDetailId(null); }}>Record Payment</button> : null}
            {canTake(tier, "mark_paid", String(detailPayment.status)) ? <button type="button" className="rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-medium" onClick={() => changeStatus(detailPayment, driverMap[detailPayment.driver_id ?? ""]?.full_name || "Renter", "mark_paid")}>Mark Paid</button> : null}
            {canTake(tier, "waive", String(detailPayment.status)) ? <button type="button" className="rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-medium" onClick={() => changeStatus(detailPayment, driverMap[detailPayment.driver_id ?? ""]?.full_name || "Renter", "waive")}>Waive</button> : null}
            {canTake(tier, "void", String(detailPayment.status)) ? <button type="button" className="rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-medium text-[#D03020]" onClick={() => changeStatus(detailPayment, driverMap[detailPayment.driver_id ?? ""]?.full_name || "Renter", "void")}>Void</button> : null}
            {detailPayment.driver_id ? <button type="button" className="rounded-md bg-[#111114] px-3 py-1.5 text-[12px] font-medium text-white" onClick={() => void navigate({ to: "/admin", search: { tab: "drivers", id: detailPayment.driver_id } as never })}>Profile</button> : null}
          </>
        ) : null}
      />
      {lateFeeRow ? (
        <ManageLateFeesDialog
          open
          onOpenChange={(v) => { if (!v) setLateFeeRow(null); }}
          rentalId={lateFeeRow.rentalId}
          driverName={lateFeeRow.name}
          onChanged={async () => {
            // Forgiving lowers the open rent row's late fees and balance: show it right away.
            const { data } = await supabase.from("payments").select("*").eq("rental_id", lateFeeRow.rentalId);
            if (data) setPayments((rows) => rows.map((r) => (data as Payment[]).find((x) => x.id === r.id) ?? r));
            invalidate();
          }}
        />
      ) : null}
      {offerRow ? (
        <OfferCreditDialog
          open
          driverName={offerRow.name === "—" ? null : offerRow.name}
          amount={offerRow.amount}
          busy={offering}
          onOpenChange={(v) => { if (!v && !offering) setOfferRow(null); }}
          onConfirm={(note) => {
            setOffering(true);
            void offerCredit({ data: { paymentId: offerRow.id, note } })
              .then((r) => {
                toast.success(`Credit Offered · Expires ${formatDate(r.expiresAt)}`);
                invalidate();
                setOfferRow(null);
              })
              .catch((e) => toast.error(e instanceof Error ? e.message : "Could Not Offer Credit"))
              .finally(() => setOffering(false));
          }}
        />
      ) : null}
      {quickPay ? (
        <QuickPaymentDialog
          drivers={drivers}
          charges={quickCharges}
          today={etToday()}
          initialDriverId={quickPay.driverId}
          initialPaymentId={quickPay.paymentId}
          onClose={() => setQuickPay(null)}
          onRecorded={async (id) => {
            const { data } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
            if (data) setPayments((rows) => rows.map((r) => (r.id === id ? (data as Payment) : r)));
            invalidate();
            setQuickPay(null);
          }}
        />
      ) : null}
      {refundRow ? (
        <RefundReservationDialog
          open
          onOpenChange={(v) => { if (!v) setRefundRow(null); }}
          paymentId={refundRow.id}
          driverName={refundRow.name}
          amount={refundRow.amount}
          onDone={async () => {
            const { data } = await supabase.from("payments").select("*").eq("id", refundRow.id).maybeSingle();
            if (data) setPayments((rows) => rows.map((r) => (r.id === data.id ? (data as Payment) : r)));
            invalidate();
            setRefundRow(null);
          }}
        />
      ) : null}
      </>
      )}
    </div>
  );
}

function AddPayment({
  drivers,
  vehicles,
  initialDueDate,
  onClose,
  onSave,
}: {
  drivers: Application[];
  vehicles: Vehicle[];
  initialDueDate?: string | null;
  onClose: () => void;
  onSave: (p: Partial<Payment>) => void;
}) {
  const [form, setForm] = useState<Partial<Payment>>({
    type: "rent",
    status: "current",
    amount: 0,
    // Eastern date: toISOString() is UTC, a day ahead after 7 PM ET.
    due_date: initialDueDate || etToday(),
  });
  return (
    <ModalShell onClose={onClose} size="md" label="Add Payment">
      <ModalHeader title="Add Payment" onClose={onClose} />
      <ModalBody>
        <div className="space-y-4 text-sm">
          <AddPaymentDriverSelect
            drivers={drivers}
            value={form.driver_id}
            onChange={(driverId, driver) => {
              setForm({
                ...form,
                driver_id: driverId,
                vehicle_id: driver?.vehicle_id || form.vehicle_id,
                amount: form.amount || driver?.weekly_rent || 0,
              });
            }}
          />
          <VehicleCombobox
            vehicles={vehicles as any}
            value={form.vehicle_id}
            onChange={(id) => setForm({ ...form, vehicle_id: id })}
            placeholder="Vehicle"
            aria-label="Vehicle"
          />
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
              <SelectTrigger className="bg-white text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {enumDisplayLabel(t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger className="bg-white text-foreground" data-testid="add-payment-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent data-testid="add-payment-status-menu">
                {/* A new charge starts owed. Money received is recorded with Mark as Paid, which is audited. */}
                {STATUS_MENU_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {formatStatusLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            <label className="text-xs">
              Amount
              <input
                type="number"
                value={form.amount as any}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                className={`${inputCls} mt-1.5`}
              />
            </label>
            <label className="text-xs">
              Due Date
              <DatePickerInput
                type="date"
                value={form.due_date || ""}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                className={`${inputCls} mt-1.5`}
              />
            </label>
          </div>
          <label className="block text-xs">
            Reason
            <input
              placeholder="Excessive Cleaning"
              maxLength={200}
              value={form.reason || ""}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              className={`${inputCls} mt-1.5`}
              data-testid="add-payment-reason"
            />
          </label>
          <input
            placeholder="Payment Method (e.g. Card, ACH)"
            value={form.payment_method || ""}
            onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
            className={inputCls}
          />
        </div>
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>Cancel</ModalButton>
        <ModalButton variant="primary" onClick={() => onSave(form)}>Add Payment</ModalButton>
      </ModalFooter>
    </ModalShell>
  );
}

function PaymentsVehicleRenterCell({
  vehicleId,
  vehicle,
  renterName,
  renterId,
  duration,
}: {
  vehicleId?: string | null;
  vehicle?: Vehicle | null;
  renterName: string;
  renterId?: string | null;
  duration?: string | null;
}) {
  return (
    <VehicleRenterCell
      vehicleId={vehicleId}
      vehicle={vehicle ? { year: vehicle.year, make: vehicle.make, model: vehicle.model, plate: vehicle.license_plate, vin: vehicle.vin } : undefined}
      renterName={renterName}
      renterId={renterId}
      duration={duration}
    />
  );
}
