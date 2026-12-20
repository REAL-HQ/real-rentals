import { LinkedVehicleCell } from "./VehicleCell";
import { AppSelect } from "@/components/ui/app-select";
import { paymentOverlap } from "@/lib/payment-overlap";
import { createRevenueBoundary, paymentRevenue, type RevenueSession } from "@/lib/revenue-state";
import { tierFromRoles, tierAllows, type StaffTier } from "@/lib/roles";
import { OVERVIEW_TODAY_ENABLED } from "@/lib/overview-today-flag";
import LeadPriorities from "./LeadPriorities";
import OverviewToday from "./OverviewToday";
import { BookingFollowupSlot } from "./BookingFollowupSlot";
import { BookingConversion } from "./BookingConversion";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { displayPersonName } from "@/lib/display-normalize";
import {
  Car,
  CreditCard,
  Wrench,
  ArrowUpRight,
  Plus,
  CheckCircle2,
  Users,
  ChevronDown,
  TrendingUp,
  Receipt,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { BilledCollectedChart } from "./BilledCollectedChart";
import { SectionCard, MicroLabel, StatusPill, ReadinessStatePill } from "./ui";
import { KPI_CARD_TONES, type KpiCardTone } from "./KpiCard";
import { VehicleStatusBadge } from "@/components/VehicleStatusBadge";
import { compareReadiness, type ReadinessResult } from "@/lib/readiness";
import {
  summarizeFleet,
  summarizeFleetOccupancy,
  activeRentalVehicleIds,
  fleetSnapshotSlices,
  type FleetSummary,
  type FleetStatusMismatch,
} from "@/lib/fleet-summary";
import { buildWeeklyBilledCollected, OVERVIEW_REVENUE_TYPES } from "@/lib/overview-weekly-revenue";
import { coveredRentIds, fleetOverdue, ledgerPaymentFromRow } from "@/lib/rental-ledger";
import { etToday } from "@/lib/money-rules";
import { isUnpaidReservationFee } from "@/lib/payments-summary";
import { useLedgerVersion } from "@/lib/ledger-refresh";
import { useLedgerSnapshot } from "@/lib/use-ledger-snapshot";
import { useEasternDay } from "@/hooks/use-eastern-day";
import { getOverviewApplicants } from "@/lib/admin-overview.functions";
import { MaintenanceDueTile } from "./MaintenanceLog";
import { MAINTENANCE_LOG_ENABLED } from "@/lib/maintenance-log-flag";
import {
  APPLICANT_WINDOW,
  type OverviewApplicantRow,
  type ReadinessByApplicant,
} from "@/lib/admin-overview";
import { useServerFn } from "@tanstack/react-start";
import { getFleetMaintenance } from "@/lib/maintenance.functions";
import { applicationStage, wizardProgress } from "@/lib/application-stage";

/**
 * How many applicants the dashboard pulls in to derive readiness from.
 *
 * Readiness is computed, not stored, so "who is a Hot Prospect" cannot be a
 * WHERE clause. This bounds the work instead. Raise it, or move to a
 * projection built from the same module, when the pipeline outgrows it — do
 * not add a cached column, which is how the old score came to disagree with
 * the data it was derived from.
 */

type ApplicantRow = OverviewApplicantRow;
import {
  RANGE_LABELS,
  resolveRange,
  priorRange,
  describeRange,
  type RangeKey,
  type DayRange,
} from "@/lib/date-range";
import { fmtDate } from "@/lib/date-format";
import type React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getStripeCollections } from "@/lib/stripe-collections.functions";
import { getProjectedRevenueSummary } from "@/lib/projected-revenue.functions";
import type { ProjectedRevenueSummary } from "@/lib/projected-revenue";
import { centsToDollars } from "@/lib/projected-revenue";
import { readWithRetry, recordedRevenueTotal, revenueCardDisplay, revenueCarCount } from "@/lib/revenue-card";
import { CarCountPill } from "./CarCountPill";
import { passThroughByPayment, TOLL_LINK_COLUMNS, tollLinkFromRow } from "@/lib/pass-through";
import { earningsInRange, rangeBucketLine, stripeCheck, STRIPE_CHECK_BADGE, type RangeEarnings } from "@/lib/earnings-range";
import { formatEarnings } from "@/lib/earnings-hub";
import { usdCents } from "@/lib/usd-cents";
import { useNavigate } from "@tanstack/react-router";
import { DocumentsExpiringChip } from "./DocumentsExpiring";
import { DealMismatchBanner } from "./DealMismatchBanner";
import { stripeCollectionsQuery } from "@/lib/stripe-collections-query";
import { COLLECTIONS_WATCH_STATUSES } from "@/lib/collections-watch";
import { Button } from "@/components/ui/button";
import { Tooltip as ControlTooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { serviceSummaryPreview, type ServiceSummaryRow } from "./overview-summary-details";
import { ActiveRentersDetails } from "./ActiveRentersDetails";
import { getOverviewActiveRenters } from "@/lib/overview-active-renters.functions";
import { ACTIVE_RENTER_COPY, type ActiveRentersSummary } from "@/lib/overview-active-renters";
import { STATUS_COLORS, STATUS_TEXT } from "@/lib/status-colors";

type WeekPoint = import("@/lib/overview-weekly-revenue").WeekPoint;

/**
 * What counts as revenue.
 *
 * The same rule vehicle_pl() uses: money actually received, excluding
 * deposits. A deposit is the renter's money held against damage — it is on the
 * balance sheet, not the income statement, and counting it made a good week
 * look better than it was. The old Weekly Revenue figure summed every paid
 * row regardless of type, deposits included. Shared with Billed vs Collected.
 */
const REVENUE_TYPES = OVERVIEW_REVENUE_TYPES;

/**
 * What counts as collections.
 *
 * Money that was due and did not arrive. Not the same as "unpaid": the old
 * figure summed every row whose status was not 'paid', which swept in
 * invoices that are simply not due yet and showed them as outstanding debt.
 */
function usd(n: number | undefined | null) {
  return usdCents(n);
}
function timeAgo(iso?: string | null) {
  if (!iso) return "—";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
function initials(name?: string | null) {
  const parts = (name || "?").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}
function shortDate(iso?: string | null) {
  if (!iso) return "—";
  return fmtDate(iso);
}
export function OverviewPanel({ canSeeCollections = false, tier = null }: { canSeeCollections?: boolean; tier?: StaffTier | null }) {
  const client=useQueryClient();
  const [boundary,setBoundary]=useState<RevenueSession>({epoch:0,ready:false,collections:false});
  useEffect(()=>{
    let currentUser:string|null=null;
    const gate=createRevenueBoundary(async userId=>{
      const {data,error}=await supabase.from("user_roles").select("role").eq("user_id",userId);
      if(error || !data) throw new Error("Revenue authorization unavailable");
      const tier=tierFromRoles(data.map(r=>r.role));
      return {allowed:!!tier,collections:tierAllows(tier,"manager")};
    },()=>{void client.cancelQueries({queryKey:["stripe-collections"]});client.removeQueries({queryKey:["stripe-collections"]});},setBoundary);
    const ticket=gate.ticket();
    const {data:subscription}=supabase.auth.onAuthStateChange((_event,session)=>{
      currentUser=session?.user.id??null;gate.change(currentUser);
    });
    void supabase.auth.getSession().then(({data})=>{
      if(gate.ticket()===ticket){currentUser=data.session?.user.id??null;gate.change(currentUser);}
    }).catch(()=>{if(gate.ticket()===ticket)gate.change(null);});
    const recheck=()=>gate.change(currentUser);
    window.addEventListener("focus",recheck);
    return ()=>{subscription.subscription.unsubscribe();window.removeEventListener("focus",recheck);gate.dispose();};
  },[client]);
  if(!boundary.ready) return <div role="status">Revenue and overview unavailable until current access is verified.</div>;
  return <OverviewContent key={`${boundary.epoch}:${canSeeCollections}`} canSeeCollections={canSeeCollections && boundary.collections} tier={tier} />;
}

function OverviewContent({ canSeeCollections = false, tier = null }: { canSeeCollections?: boolean; tier?: StaffTier | null }) {
  const [fleet, setFleet] = useState<FleetSummary>(() => summarizeFleet([]));
  const [fleetMismatches, setFleetMismatches] = useState<FleetStatusMismatch[]>([]);
  const [opsUpdatedAt, setOpsUpdatedAt] = useState<Date | null>(null);
  // Null, not 0, until the read lands. A rendered 0 reads as "nobody
  // applied"; the truth before the answer arrives is "we do not know yet",
  // and after a failure it is "we could not find out".
  const [newApps, setNewApps] = useState<number | null>(null);
  const [pendingApps, setPendingApps] = useState<number | null>(null);
  const [appsFailed, setAppsFailed] = useState(false);
  const [rawOverdueCount, setOverdueCount] = useState(0);
  const [rawOverdueRenters, setOverdueRenters] = useState(0);
  const [rawOverdueAmt, setOverdueAmt] = useState(0);
  const [rawLateFees, setLateFees] = useState(0);
  // Collections card reads the shared ledger snapshot (rental-ledger.ts), the same numbers as
  // Payments > Overdue Now: covered weeks and daily plans honored, Reservation Fee holds left out.
  // The raw read above stays as the fallback while the snapshot loads or for tiers without it.
  const ledgerSnap = useLedgerSnapshot(canSeeCollections);
  // Eastern Time day (money-rules.ts): a page left open past midnight ET re-reads every period number.
  const etDayNow = useEasternDay();
  const overdueAmt = ledgerSnap.data ? ledgerSnap.data.overdue.total : rawOverdueAmt;
  const overdueCount = ledgerSnap.data ? ledgerSnap.data.overdue.rows : rawOverdueCount;
  const overdueRenters = ledgerSnap.data ? ledgerSnap.data.overdue.renters : rawOverdueRenters;
  const lateFees = ledgerSnap.data ? ledgerSnap.data.overdue.lateFees : rawLateFees;
  // A payment change on any page (ledger-refresh.ts) reloads every Overview read.
  const ledgerVersion = useLedgerVersion();
  const [activeRentalCount, setActiveRentalCount] = useState<number | null>(null);
  const loadActiveRenters = useServerFn(getOverviewActiveRenters);
  const [renterSummary, setRenterSummary] = useState<ActiveRentersSummary | null>(null);
  const [renterSummaryFailed, setRenterSummaryFailed] = useState(false);
  const [opsRefreshKey, setOpsRefreshKey] = useState(0);
  // A new Eastern day reloads every Overview read (the 12-week chart, projected
  // rent, revenue), the same way a payment change does.
  const firstEtDay = useRef(etDayNow);
  useEffect(() => {
    if (firstEtDay.current === etDayNow) return;
    firstEtDay.current = etDayNow;
    setOpsRefreshKey((n) => n + 1);
  }, [etDayNow]);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [weekly, setWeekly] = useState<WeekPoint[]>([]);
  const [rangeKey, setRangeKey] = useState<RangeKey>("last_7");
  const [customRange, setCustomRange] = useState<Partial<DayRange>>({});
  const [revenue, setRevenue] = useState<number | null>(null);
  // One Number (plan step 4): the hub buckets and the Stripe-linked part of the shown figure.
  const [revenueSplit, setRevenueSplit] = useState<RangeEarnings | null>(null);
  const [revenueCars, setRevenueCars] = useState<number | null>(null);
  const [priorRevenue, setPriorRevenue] = useState<number | null>(null);
  const [revenueLoading, setRevenueLoading] = useState(true);
  const [revenueFailed, setRevenueFailed] = useState(false);
  const [revenueRetryKey, setRevenueRetryKey] = useState(0);
  const [internalNonStripe, setInternalNonStripe] = useState<number | null>(null);
  const [overlapOwed, setOverlapOwed] = useState<number | null>(null);
  const [appSort, setAppSort] = useState<"newest" | "oldest" | "readiness" | "attention">("newest");
  const [nextReturn, setNextReturn] = useState<string | null>(null);
  const [recentApps, setRecentApps] = useState<ApplicantRow[]>([]);
  // Readiness arrives already computed. The licence, insurance, screening
  // and document evidence it is derived from stays on the server.
  const [readiness, setReadiness] = useState<ReadinessByApplicant>({});
  const [canSeeReadiness, setCanSeeReadiness] = useState(true);
  const loadApplicants = useServerFn(getOverviewApplicants);
  const fleetMaint = useServerFn(getFleetMaintenance);
  const [svc, setSvc] = useState({ overdue: 0, due: 0, dueSoon: 0, open: 0, conflict: 0 });
  const [servicePreview, setServicePreview] = useState<ServiceSummaryRow[] | null>(null);
  const [serviceFailed, setServiceFailed] = useState(false);
  useEffect(() => {
    // Canonical maintenance-due engine (same as the Service page) — never a local re-derivation.
    let live = true;
    fleetMaint().then((r) => {
      if (!live) return;
      setSvc(r.counts);
      setServicePreview(serviceSummaryPreview([...r.attention, ...r.upcoming]));
      setServiceFailed(false);
    }).catch(() => { if (live) { setServicePreview(null); setServiceFailed(true); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opsRefreshKey]);

  useEffect(() => {
    if (ledgerVersion) setOpsRefreshKey((n) => n + 1);
  }, [ledgerVersion]);

  useEffect(() => {
    const onFocus = () => setOpsRefreshKey((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    let live = true;
    loadActiveRenters({ data: {} })
      .then((summary) => {
        if (!live) return;
        setRenterSummary(summary);
        setRenterSummaryFailed(false);
      })
      .catch(() => {
        if (!live) return;
        setRenterSummary(null);
        setRenterSummaryFailed(true);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opsRefreshKey]);

  useEffect(() => {
    (async () => {
      const now = new Date();
      const d84 = new Date(now.getTime() - 84 * 864e5).toISOString();

      // The applicant reads happen on the server now. Migration 0030
      // revokes the blanket SELECT on applications and its column
      // allow-list carries no deleted_at, which all three of these
      // filtered on — so in the browser they would fail for every tier.
      // The server also decides whether readiness comes back at all.
      const applicantsP = loadApplicants({ data: undefined })
        .then((r) => ({ ok: true as const, r }))
        .catch(() => ({ ok: false as const, r: null }));

      const [
        overdueQ,
        pay12wQ,
        billed12wQ,
        nextReturnQ,
        allVehiclesQ,
        activeRentalsQ,
        toll12wQ,
      ] = await Promise.all([
        // Collections: due and not received. `current` is issued-but-not-yet-due
        // and is deliberately absent.
        supabase
          .from("payments")
          .select("id, rental_id, amount, balance_due, late_fees, driver_id, type, reason, notes, status, due_date, paid_date, net_collected, refunded_amount")
          .in("status", [...COLLECTIONS_WATCH_STATUSES]),
        supabase
          .from("payments")
          .select("id, rental_id, driver_id, net_collected, paid_date, due_date, type, status, amount, balance_due, late_fees, refunded_amount, reason, notes, stripe_payment_intent_id")
          .in("status", ["paid", "refunded"])
          .in("type", REVENUE_TYPES as unknown as string[])
          .gte("paid_date", d84),
        supabase
          .from("payments")
          .select("id, rental_id, driver_id, amount, balance_due, late_fees, due_date, paid_date, type, status, reason, notes, net_collected, refunded_amount")
          .in("type", REVENUE_TYPES as unknown as string[])
          .gte("due_date", d84),
        supabase
          .from("rentals")
          .select("end_date")
          .eq("status", "active")
          .not("end_date", "is", null)
          .gte("end_date", etToday(now))
          .order("end_date", { ascending: true })
          .limit(1),
        supabase
          .from("vehicles")
          .select(
            "id, status, archived_at, current_odometer, last_oil_change_miles, oil_interval_miles, last_tire_date, last_brake_inspection_date",
          ),
        // Live active rentals drive occupancy; vehicle.status alone can lag.
        supabase
          .from("rentals")
          .select("id, vehicle_id", { count: "exact" })
          .eq("status", "active"),
        supabase.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).limit(5000),
      ]);

      const vehicleRows = (allVehiclesQ.data ?? []) as {
        id: string;
        status: string | null;
        archived_at: string | null;
      }[];
      const activeRows = (activeRentalsQ.data ?? []) as { id: string; vehicle_id: string | null }[];
      const occupancy = summarizeFleetOccupancy(vehicleRows, activeRentalVehicleIds(activeRows));
      const { mismatches, ...fleetSummary } = occupancy;
      setFleet(fleetSummary);
      setFleetMismatches(mismatches);
      setActiveRentalCount(typeof activeRentalsQ.count === "number" ? activeRentalsQ.count : activeRows.length);

      // Hot Prospect is not a column you can filter on — it is derived from
      // the application, the screening and the documents. That derivation
      // now happens on the server, which returns the verdict and keeps the
      // evidence. The window is bounded (APPLICANT_WINDOW) because readiness
      // is computed on read, so the rows have to come back.
      const applicants = await applicantsP;
      if (applicants.ok && applicants.r) {
        setNewApps(applicants.r.newApps);
        setPendingApps(applicants.r.pendingApps);
        setRecentApps(applicants.r.applicants);
        setReadiness(applicants.r.readiness ?? {});
        setCanSeeReadiness(!!applicants.r.canSeeReadiness);
        setAppsFailed(false);
      } else {
        // Leave the counts null. A dashboard that renders 0 because the read
        // failed is a confident lie about the pipeline, and somebody acts on
        // it.
        setAppsFailed(true);
      }
      // Fallback until the shared snapshot loads. Same fleetOverdue rule as
      // Payments and Earnings: balance_due of 0 stays 0, covered weeks drop out.
      const overdueRows = ((overdueQ.data ?? []) as any[]).filter((row) => !isUnpaidReservationFee(row));
      const coverRows = [...overdueRows, ...((pay12wQ.data ?? []) as any[])];
      const seen = new Set<string>();
      const unique = coverRows.filter((row) => {
        const id = row?.id ? String(row.id) : "";
        if (!id) return true;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      const payments = unique.map((row) => ledgerPaymentFromRow(row));
      const summary = fleetOverdue([], payments, coveredRentIds(payments), etToday(now));
      setOverdueAmt(summary.total);
      setOverdueCount(summary.rows);
      setOverdueRenters(summary.renters);
      setLateFees(summary.lateFees);


      // 12-week weekly buckets — same revenue types as the Revenue card
      // (multi-method collected; deposits excluded from billed and collected).
      const billedRows = ((billed12wQ.data ?? []) as { due_date: string | null; amount: number | null; type: string | null; status?: string | null; reason?: string | null; notes?: string | null }[])
        .filter((row) => !isUnpaidReservationFee(row));
      const tollRows = toll12wQ.error || !Array.isArray(toll12wQ.data) ? [] : (toll12wQ.data as Record<string, unknown>[]);
      const chartPays = (pay12wQ.data ?? []) as { id?: string | null; notes?: string | null; paid_date: string | null; net_collected: number | null; type: string | null; status: string | null; amount: number | null; refunded_amount: number | null }[];
      setWeekly(
        buildWeeklyBilledCollected({
          now,
          collected: chartPays,
          billed: billedRows,
          label: (d) => fmtDate(d),
          passThrough: passThroughByPayment(tollRows.map(tollLinkFromRow), chartPays),
        }),
      );
      setNextReturn((nextReturnQ.data?.[0]?.end_date as string | undefined) ?? null);
      setOpsUpdatedAt(new Date());
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opsRefreshKey]);

  const { total, rentable, rented } = fleet;
  const vehiclesAvail = fleet.available;
  const utilPct = fleet.utilizationPct;
  const fleetSlices = fleetSnapshotSlices(fleet);
  const pctOf = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  // ---- revenue for the selected range -------------------------------------
  // Its own effect, so changing the range refetches two small queries rather
  // than the whole dashboard.
  const range = useMemo(
    () => resolveRange(rangeKey, new Date(), customRange),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeKey, customRange, etDayNow],
  );
  const compare = useMemo(() => priorRange(range), [range]);

  useEffect(() => {
    if(!canSeeCollections) {setRevenue(null);setPriorRevenue(null);setInternalNonStripe(null);setOverlapOwed(null);setRevenueFailed(false);setRevenueLoading(false);return;}
    let live = true;
    setRevenueLoading(true);
    setRevenueFailed(false);
    (async () => {
      const q = (r: DayRange) =>
        supabase
          .from("payments")
          .select("id, net_collected, stripe_payment_intent_id, stripe_invoice_id, failure_reason, notified_status, status, type, reason, notes, amount, refunded_amount, paid_date, vehicle_id", { count: "exact" })
          .in("status", ["paid", "refunded"])
          .in("type", REVENUE_TYPES as unknown as string[])
          .gte("paid_date", r.from)
          .lte("paid_date", r.to);
      // A transient read failure retries before the card gives up; the
      // recorded total is the card's floor, so it must not blank on one blip.
      const read = (r: DayRange) => readWithRetry(() => q(r), (res) => !!res.error || !Array.isArray(res.data), { alive: () => live });
      // Toll and ticket bills: Revenue counts only our fee on them (lib/pass-through.ts), the same rule Earnings uses.
      const tollRead = readWithRetry(
        () => supabase.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).limit(5000),
        (res) => !!res.error || !Array.isArray(res.data),
        { alive: () => live },
      );
      const [cur, prev, tolls] = await Promise.all([read(range), read(compare), tollRead]);
      if (!live) return;
      // A failed toll read must not count the bills as revenue: the card says it could not load.
      if (tolls.error || !Array.isArray(tolls.data)) throw new Error("toll read failed");
      const tollLinks = (tolls.data as Record<string, unknown>[]).map(tollLinkFromRow);
      const passThrough = passThroughByPayment(tollLinks, (cur.data ?? []) as { id?: string | null; notes?: string | null }[]);
      // Display floor: tolerant sum of recorded payments ($0 when none).
      // Consolidation inputs stay strict (paymentRevenue fails closed) so a
      // doubtful read can never be presented as Stripe-verified.
      const strict = paymentRevenue(cur);
      // One Number (plan step 4): the Earnings hub's range math (earnings-range.ts), the same
      // collectedOn rule as Payments > Collected and the hub. recordedRevenueTotal only flags a failed read.
      const split = recordedRevenueTotal(cur) === null ? null : earningsInRange((cur.data ?? []) as never, range.from, range.to, passThrough);
      const shownTotal = split ? split.totalCents / 100 : null;
      setRevenue(shownTotal);
      setRevenueSplit(split);
      setRevenueCars(split ? revenueCarCount((cur.data ?? []) as never, range.from, range.to) : null);
      setRevenueFailed(shownTotal === null);
      setInternalNonStripe(strict?.nonStripe ?? null);
      setOverlapOwed(paymentOverlap(cur));
      setPriorRevenue(recordedRevenueTotal(prev) === null ? null : earningsInRange((prev.data ?? []) as never, compare.from, compare.to, passThroughByPayment(tollLinks, (prev.data ?? []) as { id?: string | null; notes?: string | null }[])).totalCents / 100);
      setRevenueLoading(false);
    })().catch(()=>{
      if(!live)return;
      setRevenue(null);setRevenueSplit(null);setRevenueFailed(true);setInternalNonStripe(null);setOverlapOwed(null);setPriorRevenue(null);setRevenueLoading(false);
    });
    return () => {
      live = false;
    };
  }, [range, compare, canSeeCollections, opsRefreshKey, revenueRetryKey]);

  const revenueDelta = useMemo(() => {
    // No prior revenue is not a 100% rise; it is a comparison that cannot be
    // made, and saying so is more honest than printing a number.
    if (priorRevenue === null || revenue === null || priorRevenue === 0) return null;
    return Math.round(((revenue - priorRevenue) / priorRevenue) * 100);
  }, [revenue, priorRevenue]);

  // Projected vs collected rent for the current ET week and month. Separate
  // from the range picker total above, which counts every revenue type in the
  // selected range. These rows are rent only. Projected is the full weekly
  // schedule for the period, including weeks already due. Collected is rent
  // recorded in that same period.
  const loadProjected = useServerFn(getProjectedRevenueSummary);
  const [projected, setProjected] = useState<ProjectedRevenueSummary | null>(null);
  const [projectedLoading, setProjectedLoading] = useState(false);
  useEffect(() => {
    if (!canSeeCollections) { setProjected(null); setProjectedLoading(false); return; }
    let live = true;
    setProjectedLoading(true);
    loadProjected()
      .then((res) => {
        if (!live) return;
        setProjected(res.status === "ready" ? res.summary : null);
        setProjectedLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setProjected(null);
        setProjectedLoading(false);
      });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSeeCollections, opsRefreshKey]);

  const serviceAttention = svc.overdue + svc.due + svc.open + svc.conflict;

  // Readiness for every applicant in the window, computed on the server and
  // keyed by applicant id. Both the priority strip and the recent list read
  // this map, so they cannot disagree about the same person. Empty for a
  // Coordinator, who is not sent the evidence it summarises.
  const readinessIndex = useMemo(
    () => new Map<string, ReadinessResult>(Object.entries(readiness)),
    [readiness],
  );

  const sortedApps = useMemo(() => {
    const rows = [...recentApps];
    const t = (a: ApplicantRow) => new Date(a.created_at ?? 0).getTime();
    switch (appSort) {
      case "oldest":
        return rows.sort((a, b) => t(a) - t(b));
      case "readiness":
        // State first, then how much we know — the module's own ordering, so
        // the dashboard and the drivers list rank people identically.
        return rows.sort((a, b) => {
          const ra = readinessIndex.get(a.id);
          const rb = readinessIndex.get(b.id);
          if (!ra || !rb) return t(b) - t(a);
          return compareReadiness(ra, rb) || t(b) - t(a);
        });
      case "attention":
        return rows.sort((a, b) => {
          const w = (x: ApplicantRow) => (applicationStage(x.status).needsAttention ? 0 : 1);
          return w(a) - w(b) || t(b) - t(a);
        });
      default:
        return rows.sort((a, b) => t(b) - t(a));
    }
  }, [recentApps, appSort, readinessIndex]);

  return (
    <div className="max-lg:min-w-0 space-y-6">
      {/* Heading — the floating Weekly Revenue metric that sat here has moved
          into the Revenue card, where it has a range and a comparison. */}
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-[#111114]">Overview</h1>
        <p className="text-[13px] text-[#55555E] mt-1">Pipeline, Fleet And Revenue At A Glance</p>
      </div>

      {OVERVIEW_TODAY_ENABLED && canSeeCollections && <OverviewToday />}

      {/* Four cards sit above Lead Priorities so the health check is first.
          Order: Revenue, Collections, Service, then Active Renters. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <RevenueCard
          amount={revenue}
          split={revenueSplit}
          cars={revenueCars}
          delta={revenueDelta}
          loading={revenueLoading}
          failed={revenueFailed}
          onRetry={() => setRevenueRetryKey((k) => k + 1)}
          range={range}
          compare={compare}
          rangeKey={rangeKey}
          onRangeKey={setRangeKey}
          custom={customRange}
          onCustom={setCustomRange}
          consolidated={canSeeCollections ? { internalNonStripe } : null}
          overlapOwed={overlapOwed}
          projected={projected}
          projectedLoading={projectedLoading}
          expanded={summaryExpanded}
          onExpand={() => setSummaryExpanded((value) => !value)}
        />

        <ActionCard
          icon={overdueAmt > 0 ? CreditCard : CheckCircle2}
          eyebrow="Collections"
          title={overdueAmt > 0 ? `${usd(overdueAmt)} Due` : "All Current"}
          hint={
            overdueAmt > 0
              ? `${overdueRenters || overdueCount} ${overdueRenters === 1 ? "renter" : "renters"} past due`
              : "$0 outstanding"
          }
          href="/admin"
          search={{ tab: "accounting", view: "payments", filter: "overdue" }}
          control="view"
          surface="yellow"
          tint={overdueAmt > 0 ? "red" : undefined}
          badge={overdueAmt > 0 ? (overdueRenters || overdueCount) : undefined}
          expanded={summaryExpanded}
          onExpand={() => setSummaryExpanded((value) => !value)}
          details={<>
            <SummaryDetailRow label="Past Due Renters" value={overdueRenters} />
            <SummaryDetailRow label="Open Charges" value={overdueCount} />
            <SummaryDetailRow label="Outstanding" value={usd(overdueAmt)} />
          </>}
        />

        <ActionCard
          icon={serviceAttention > 0 || svc.dueSoon > 0 ? Wrench : CheckCircle2}
          eyebrow="Service"
          title={
            svc.overdue > 0 ? `${svc.overdue} Overdue`
            : svc.due > 0 ? `${svc.due} Due`
            : svc.open + svc.conflict > 0 ? `${svc.open + svc.conflict} Need Attention`
            : svc.dueSoon > 0 ? `${svc.dueSoon} Due Soon`
            : "All Clear"
          }
          hint={
            [
              svc.overdue > 0 && svc.due > 0 ? `${svc.due} due` : null,
              svc.open > 0 && (svc.overdue > 0 || svc.due > 0) ? `${svc.open} open` : null,
              svc.conflict > 0 && (svc.overdue > 0 || svc.due > 0) ? `${svc.conflict} mileage to review` : null,
              svc.dueSoon > 0 && serviceAttention > 0 ? `${svc.dueSoon} due soon` : null,
            ].filter(Boolean).join(" · ") || (serviceAttention + svc.dueSoon === 0 ? "0 due" : "View Service")
          }
          href="/admin"
          search={{ tab: "maintenance" }}
          control="view"
          surface="red"
          tint={svc.overdue > 0 ? "red" : svc.due + svc.open + svc.conflict > 0 ? "amber" : undefined}
          badge={serviceAttention > 0 ? serviceAttention : undefined}
          expanded={summaryExpanded}
          onExpand={() => setSummaryExpanded((value) => !value)}
          details={servicePreview?.length ? (
            <div className="space-y-2">
              {servicePreview.map((row) => (
                <Button key={row.vehicle.id} asChild variant="link" className="h-auto w-full justify-start p-0 text-left whitespace-normal text-foreground hover:text-destructive">
                  <Link to="/admin" search={{ tab: "vehicles", id: row.vehicle.id }}>
                    <Car className="shrink-0 text-destructive" />
                    <span className="min-w-0 flex-1">
                      <LinkedVehicleCell vehicleId={row.vehicle.id} size="sm" fallback={{ unitNumber: row.vehicle.unit_number }} />
                      <span className="block text-[10px] font-normal text-muted-foreground">
                        {row.vehicle.status === "maintenance" ? <VehicleStatusBadge status="maintenance" /> : row.item}
                        {row.vehicle.status === "maintenance" ? null : ` · ${row.due.state === "due_soon" ? "Due Soon" : row.due.state === "overdue" ? "Overdue" : row.due.state === "due" ? "Due" : row.due.state === "conflict" ? "Needs Review" : "Open"}`}
                      </span>
                    </span>
                    <ArrowUpRight className="shrink-0 text-muted-foreground" />
                  </Link>
                </Button>
              ))}
            </div>
          ) : <p className="text-[11px] text-muted-foreground">{serviceFailed ? "Service Details Unavailable" : servicePreview === null ? "Loading Service Details…" : "No Vehicles Need Service"}</p>}
        />

        <ActionCard
          icon={Users}
          eyebrow="Active Renters"
          title={activeRentalCount === null ? "—" : String(activeRentalCount)}
          hint={activeRentalCount === 0 ? ACTIVE_RENTER_COPY.emptyHint : ACTIVE_RENTER_COPY.hint}
          href="/admin"
          search={{ tab: "drivers", filter: "active" }}
          control="view"
          expanded={summaryExpanded}
          onExpand={() => setSummaryExpanded((value) => !value)}
          details={
            <ActiveRentersDetails
              summary={renterSummary}
              failed={renterSummaryFailed}
              canOpenBoard={canSeeCollections}
            />
          }
        />
        {MAINTENANCE_LOG_ENABLED ? <MaintenanceDueTile /> : null}
      </div>

      <LeadPriorities
        isManager={canSeeCollections}
        tier={tier}
        refreshKey={opsRefreshKey}
        readiness={readiness}
        canSeeReadiness={canSeeReadiness}
      />
      <BookingFollowupSlot />
      <BookingConversion canView={canSeeCollections} />

      {canSeeCollections ? (
        <div className="flex flex-wrap items-center gap-2">
          <DocumentsExpiringChip />
          <DealMismatchBanner />
        </div>
      ) : null}

      {/* Fleet snapshot + Applications queue */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <SectionCard
          className="lg:col-span-3"
          title="Fleet Snapshot"
          subtitle={
            fleetMismatches.length
              ? `Utilization From Active Rentals · ${fleetMismatches.length} status ${fleetMismatches.length === 1 ? "mismatch" : "mismatches"}`
              : "Utilization From Active Rentals"
          }
          right={
            <div className="flex items-center gap-3">
              {opsUpdatedAt && (
                <span className="text-[11px] text-[#9A9AA3]">
                  Updated {opsUpdatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </span>
              )}
              <button
                type="button"
                onClick={() => setOpsRefreshKey((n) => n + 1)}
                className="text-[12px] text-[#55555E] hover:text-[#D03020]"
              >
                Refresh
              </button>
              <Link
                to="/admin"
                search={{ tab: "vehicles" }}
                className="inline-flex items-center gap-1 text-[12px] text-[#55555E] hover:text-[#D03020]"
              >
                Open Fleet <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          }
        >
          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-6 lg:grid-cols-[auto_1fr]">
            <SegmentedDonut total={total} segments={fleetSlices} />
            <div>
              <ul className="space-y-1.5">
                {fleetSlices.map((s) => (
                  <li key={s.key} className="flex items-center gap-2 text-[13px]">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ background: s.color }}
                    />
                    <span className="min-w-0 flex-1 text-[#111114] lg:min-w-[auto]">{s.label}</span>
                    <span className="shrink-0 tabular-nums font-medium text-[#111114] lg:shrink">{s.value}</span>
                    <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-[#9A9AA3] lg:shrink">
                      {pctOf(s.value)}%
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 lg:flex-nowrap lg:gap-x-0 lg:gap-y-0">
                  <MicroLabel className="min-w-0 lg:min-w-[auto]">Utilization {utilPct === null ? "—" : `${utilPct}%`} (Of Rentable)</MicroLabel>
                  <span className="shrink-0 text-[11px] text-[#9A9AA3] tabular-nums lg:shrink">
                    {rented} of {rentable} rentable
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#EDEDF0] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${utilPct ?? 0}%`, background: STATUS_COLORS.green }}
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="mt-5 pt-5 border-t border-[#EDEDF0]">
            <div className="grid grid-cols-3 gap-2">
              <OpStat label="Available Now" value={String(vehiclesAvail)} />
              <OpStat
                label="Active Rentals"
                value={activeRentalCount === null ? "—" : String(activeRentalCount)}
              />
              <OpStat label="Next Return" value={shortDate(nextReturn)} />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Link
                to="/admin"
                search={{ tab: "bookings" }}
                className="inline-flex items-center gap-1 text-[12px] text-[#55555E] hover:text-[#D03020]"
              >
                Open Active <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
              {fleetMismatches.length > 0 && (
                <span className="text-[11px] text-[#946800]">
                  {fleetMismatches.length} vehicle {fleetMismatches.length === 1 ? "status does" : "statuses do"} not match active rentals
                </span>
              )}
            </div>
          </div>
        </SectionCard>

        <SectionCard
          className="lg:col-span-2"
          title={
            <span className="inline-flex items-center gap-2">
              Recent Applications
              {newApps !== null && newApps > 0 && (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#D03020] text-white text-[10px] font-semibold">
                  {newApps}
                </span>
              )}
            </span>
          }
          subtitle={
            appsFailed
              ? "Counts Unavailable"
              : [
                  newApps !== null && newApps > 0 ? `${newApps} New Leads` : null,
                  pendingApps !== null && pendingApps > 0 ? `${pendingApps} Incomplete` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Newest first"
          }
          padded={false}
          right={
            <div className="flex items-center gap-2">
              <AppSelect
                value={appSort}
                onChange={(e) => setAppSort(e.target.value as typeof appSort)}
                aria-label="Sort Applications"
                className="h-7 rounded-md border border-[#EDEDF0] bg-white px-1.5 text-[11px] text-[#55555E] outline-none focus:border-[#D03020]"
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                {canSeeReadiness && <option value="readiness">Readiness</option>}
                <option value="attention">Needs Attention</option>
              </AppSelect>
              <Link
                to="/admin"
                search={{ tab: "drivers" }}
                className="inline-flex items-center gap-1 text-[12px] text-[#55555E] hover:text-[#D03020]"
              >
                View All <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          }
        >
          {recentApps.length === 0 ? (
            <div
              className="px-5 py-10 text-center text-[13px] text-[#9A9AA3]"
              data-applicants-state={appsFailed ? "failed" : "empty"}
            >
              {appsFailed ? "Could Not Load Applications." : "No Applications Yet."}
            </div>
          ) : (
            <ul>
              {sortedApps.slice(0, 5).map((a) => {
                // Lifecycle from status. current_step only says how far through
                // the wizard a Pending applicant got.
                const stage = applicationStage(a.status);
                const progress = wizardProgress(a.status, a.current_step);
                const unread = a.status === "new" && !a.reviewed_at;
                return (
                  <li key={a.id} className="border-b border-[#EDEDF0] last:border-b-0">
                    <Link
                      to="/admin"
                      search={{ tab: "drivers", id: a.id }}
                      className="flex flex-wrap items-center max-lg:gap-x-3 max-lg:gap-y-2 px-4 py-3 transition-colors hover:bg-[#FAFAFB] sm:px-5 lg:flex-nowrap lg:gap-3"
                    >
                      <div className="flex w-full min-w-0 items-center gap-3 sm:w-auto sm:flex-1 lg:contents">
                        <div className="w-9 h-9 shrink-0 rounded-full bg-gradient-to-br from-[#F4F4F6] to-[#EDEDF0] grid place-items-center text-[12px] font-semibold text-[#55555E]">
                          {initials(a.full_name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 truncate text-[13px] font-medium text-[#111114]">
                            {unread && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D03020]"
                                title="Not Yet Opened"
                              />
                            )}
                            <span className="truncate">{a.full_name ? displayPersonName(a.full_name) : "Unnamed Driver"}</span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-[#9A9AA3]">
                            {timeAgo(a.created_at)}
                            {progress ? ` · ${progress}` : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pl-12 sm:pl-0 lg:contents">
                        <StatusPill tone={stage.tone as any}>{stage.label}</StatusPill>
                        {(() => {
                          const r = readinessIndex.get(a.id);
                          // The old bare score pill lived here. A number on its
                          // own could not say whether 100 meant a complete
                          // applicant or two lucky answers, so the state goes in
                          // its place and the figures stay on the profile.
                          return r ? <ReadinessStatePill state={r.state} short /> : null;
                        })()}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Billed vs Collected — full width */}
      {(() => {
        const totBilled = weekly.reduce((a, w) => a + w.billed, 0);
        const totCollected = weekly.reduce((a, w) => a + w.collected, 0);
        const collectionRate = totBilled > 0 ? Math.round((totCollected / totBilled) * 100) : null;
        const hasActivity = totBilled > 0 || totCollected > 0;

        // A flat $0 chart 240px tall says nothing and takes the space of the
        // thing that would. Until money moves, say so in one line.
        if (!hasActivity) {
          return (
            <SectionCard title="Billed Vs Collected">
              <div className="py-6 text-center">
                <div className="mx-auto h-9 w-9 rounded-full bg-[#F4F4F6] grid place-items-center text-[#9A9AA3]">
                  <TrendingUp className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="mt-3 text-[13px] font-medium text-[#111114]">
                  No Payment Activity Yet
                </div>
                <p className="mt-1 text-[12px] text-[#9A9AA3] max-w-[380px] mx-auto leading-relaxed">
                  Revenue and collections will appear here after your first rental begins.
                </p>
              </div>
            </SectionCard>
          );
        }
        // Worst week = biggest shortfall (billed - collected) among weeks with billing.
        let worst: WeekPoint | null = null;
        let worstGap = 0;
        for (const w of weekly) {
          // The in-progress week is still being collected; it cannot be the worst.
          if (w.current) continue;
          const gap = w.billed - w.collected;
          if (w.billed > 0 && gap > worstGap) {
            worstGap = gap;
            worst = w;
          }
        }
        return (
          <SectionCard
            title="Billed Vs Collected"
            subtitle={
              collectionRate == null
                ? "Last 12 Weeks · Rent / Fees · Multi-Method Collected"
                : `Last 12 Weeks · ${collectionRate}% Collection Rate · Multi-Method${worst ? ` · Worst Week ${shortDate(worst.iso)}` : ""}`
            }
            right={
              <div className="flex max-w-[11rem] flex-wrap justify-end max-lg:gap-x-3 max-lg:gap-y-0.5 sm:max-w-none lg:max-w-none lg:flex-nowrap lg:items-baseline lg:justify-start lg:gap-3">
                <span className="text-[11px] text-[#55555E]">
                  Billed{" "}
                  <span className="tabular-nums font-medium text-[#111114]">{usd(totBilled)}</span>
                </span>
                <span className="text-[11px] text-[#55555E]">
                  Collected{" "}
                  <span className="tabular-nums font-medium" style={{ color: STATUS_TEXT.green }}>
                    {usd(totCollected)}
                  </span>
                </span>
                <span
                  className="text-[11px]"
                  style={{ color: overdueAmt > 0 ? STATUS_TEXT.red : "#9A9AA3" }}
                >
                  Past Due <span className="tabular-nums font-medium">{usd(overdueAmt)}</span>
                  {lateFees > 0 ? <span className="tabular-nums">, incl. {usd(lateFees)} Late Fees</span> : null}
                </span>
              </div>
            }
          >
            <BilledCollectedChart weekly={weekly} />
          </SectionCard>
        );
      })()}
    </div>
  );
}

function SummaryExpandControl({ expanded, onExpand }: { expanded: boolean; onExpand: () => void }) {
  const label = expanded ? "Collapse All Summary Cards" : "Expand All Summary Cards";
  return (
    <TooltipProvider delayDuration={200}>
      <ControlTooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={label}
            aria-expanded={expanded}
            aria-controls="fleet-summary-details revenue-summary-details collections-summary-details service-summary-details active-summary-details"
            onClick={(event) => { event.stopPropagation(); onExpand(); }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <ChevronDown className={expanded ? "rotate-180 transition-transform motion-reduce:transition-none" : "transition-transform motion-reduce:transition-none"} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </ControlTooltip>
    </TooltipProvider>
  );
}

function SummaryDetails({ expanded, label, children }: { expanded: boolean; label: string; children: React.ReactNode }) {
  return (
    <div
      id={`${label.split(" ")[0].toLowerCase()}-summary-details`}
      role="region"
      aria-label={label}
      hidden={!expanded}
      className="mt-3 min-h-20 space-y-1 border-t border-border pt-3"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {expanded ? children : null}
    </div>
  );
}

function SummaryDetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground"><span>{label}</span><span className="tabular-nums text-foreground">{value}</span></div>;
}

/**
 * A card that leads somewhere.
 *
 * The control on the right says what the card does. Four identical plus icons
 * implied you could create revenue and create collections; the plus now
 * appears only on Add Vehicle, which is the one card that creates anything.
 */
function ActionCard({
  icon: Icon,
  eyebrow,
  title,
  hint,
  href,
  search,
  control,
  badge,
  tint,
  surface = "white",
  expanded,
  onExpand,
  details,
}: {
  icon: any;
  eyebrow: string;
  title: string;
  hint?: string;
  href: string;
  search: { tab?: string; id?: string; filter?: string; add?: "1"; view?: string };
  control: "add" | "view";
  badge?: number;
  tint?: "red" | "amber";
  surface?: "white" | "yellow" | "red";
  expanded: boolean;
  onExpand: () => void;
  details: React.ReactNode;
}) {
  const tone: KpiCardTone =
    surface === "red" || tint === "red" ? "red" : surface === "yellow" || tint === "amber" ? "yellow" : eyebrow === "Active Renters" ? "green" : "blue";
  const palette = KPI_CARD_TONES[tone];
  const badgeBg = tone === "yellow" ? "bg-[#FEF9C3] text-[#A16207] border border-[#FDE047]" : "bg-[#FEE2E2] text-[#DC2626] border border-[#FCA5A5]";

  return (
    <div
      className="group relative min-w-0 overflow-hidden rounded-xl border px-4 py-3.5"
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
      data-tone={tone}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] font-semibold" style={{ color: palette.title }}>{eyebrow}</div>
        <div className="flex shrink-0 items-center gap-1">
          <Button asChild variant={control === "add" ? "default" : "link"} size={control === "add" ? "icon" : "sm"} className={control === "add" ? "h-7 w-7 rounded-full" : "h-7 px-1 text-[11px]"} style={{ color: palette.title }}>
            <Link to={href} search={search} aria-label={control === "add" ? "Add Vehicle" : `View ${eyebrow}`}>
              {control === "add" ? <Plus strokeWidth={2} /> : <>View <ArrowUpRight /></>}
            </Link>
          </Button>
          <SummaryExpandControl expanded={expanded} onExpand={onExpand} />
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: palette.iconBg, color: palette.value }} aria-hidden="true">
            <Icon className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
      <Link to={href} search={search} className="block">
      <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
        <div className="text-2xl font-bold tabular-nums tracking-tight sm:text-[26px]" style={{ color: palette.value }}>{title}</div>
        {badge != null && (
          <span
            className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-semibold ${badgeBg}`}
          >
            {badge}
          </span>
        )}
      </div>
      {hint && <div className="mt-1 truncate text-xs" style={{ color: palette.title }}>{hint}</div>}
      </Link>
      <SummaryDetails expanded={expanded} label={`${eyebrow} Details`}>{details}</SummaryDetails>
    </div>
  );
}

/**
 * Revenue, for a range you choose.
 *
 * Not a link: the control here is the range, so the card is a panel rather
 * than a destination. The figure is money received in the range, excluding
 * deposits, against the equally long stretch immediately before it.
 */
export function RevenueCard({
  amount,
  split = null,
  cars = null,
  delta,
  loading,
  failed = false,
  onRetry,
  range,
  compare,
  rangeKey,
  onRangeKey,
  custom,
  onCustom,
  consolidated,
  overlapOwed,
  projected,
  projectedLoading,
  expanded,
  onExpand,
}: {
  amount: number | null;
  split?: RangeEarnings | null;
  /** Cars with money counted in this range. Null hides the pill. */
  cars?: number | null;
  delta: number | null;
  loading: boolean;
  failed?: boolean;
  onRetry?: () => void;
  range: DayRange;
  compare: DayRange;
  rangeKey: RangeKey;
  onRangeKey: (k: RangeKey) => void;
  custom: Partial<DayRange>;
  onCustom: (c: Partial<DayRange>) => void;
  consolidated?: { internalNonStripe: number | null } | null;
  overlapOwed?: number | null;
  projected?: ProjectedRevenueSummary | null;
  projectedLoading?: boolean;
  expanded: boolean;
  onExpand: () => void;
}) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  // Owner/Manager only (Coordinators never mount the request; server re-checks).
  // Shares the Collections section's cache entry — no duplicate provider request.
  const loadCollections = useServerFn(getStripeCollections);
  const sq = useQuery(stripeCollectionsQuery(loadCollections, "live", range.from, range.to, Boolean(consolidated)));
  // One Number (plan step 4): the card always shows the shared figure, the same as the
  // Earnings hub and Payments. Stripe's net (after fees) no longer replaces it; Stripe
  // checks it instead: the recorded money that went through Stripe should equal what
  // Stripe collected before fees.
  const shown = revenueCardDisplay({ consolidated: null, recorded: loading ? null : amount, recordedFailed: !loading && failed });
  const check = consolidated && !sq.isError && sq.data ? stripeCheck(split?.stripeLinkedCents ?? null, sq.data) : { status: "unverified" as const };
  const bucketLine = split && split.totalCents ? rangeBucketLine(split.buckets, (c) => formatEarnings(c)) : "";
  const shownLoading = shown.amount === null && !failed;
  const shownAmount = shown.amount;
  const coverage = shown.source === "recorded" ? STRIPE_CHECK_BADGE[check.status] : shown.badge;
  const stripeNote = !consolidated
    ? ""
    : sq.isFetching && !sq.data
      ? " Stripe is still being verified."
      : sq.isError
        ? " Stripe could not be verified just now."
        : "";
  const coverageHint = shown.source === "recorded"
    ? check.status === "match"
      ? "Money received in this period, the same figure as Earnings and Payments. The Stripe part matches what Stripe collected before fees."
      : check.status === "differs"
        ? `Money received in this period, the same figure as Earnings and Payments. The Stripe part differs from Stripe by ${formatEarnings(Math.abs(check.diffCents), true)} (Stripe collected ${formatEarnings(check.stripeCents, true)} before fees). Review in Collections.`
        : "Money received in this period, the same figure as Earnings and Payments." + stripeNote
      : failed
        ? "The payments for this period could not be read. Click Retry to try again."
        : "Loading recorded payments for this period.";
  const goPayments = () => !open && navigate({ to: "/admin", search: { tab: "accounting", view: "payments" } });
  const label = RANGE_LABELS.find((r) => r.key === rangeKey)?.label ?? "Range";

  return (
    <div
      role="link"
      tabIndex={0}
      aria-label="Revenue — Open Payments"
      onClick={goPayments}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); goPayments(); } }}
      className="relative min-w-0 cursor-pointer overflow-hidden rounded-xl border px-4 py-3.5"
      style={{ backgroundColor: KPI_CARD_TONES.green.bg, borderColor: KPI_CARD_TONES.green.border }}
      data-tone="green"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] font-semibold" style={{ color: KPI_CARD_TONES.green.title }}>Revenue</div>
        <div className="flex min-w-0 items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
          onKeyDown={(e) => e.stopPropagation()}
          className="h-7 gap-1 bg-transparent px-2 text-[11px] text-muted-foreground"
        >
          {label} <ChevronDown className="w-3 h-3" />
        </Button>
        <SummaryExpandControl expanded={expanded} onExpand={onExpand} />
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: KPI_CARD_TONES.green.iconBg, color: KPI_CARD_TONES.green.value }} aria-hidden="true">
          <Receipt className="h-3.5 w-3.5" />
        </span>
        </div>
      </div>

      <div className="mt-1.5 flex items-center gap-2 text-[10px] font-semibold" style={{ color: KPI_CARD_TONES.green.title }}>
        <span
          title={coverageHint}
          aria-label={`${coverage}: ${coverageHint}`}
          className="normal-case tracking-normal rounded border px-1 py-px text-[10px] font-medium"
          style={{ borderColor: KPI_CARD_TONES.green.border, color: KPI_CARD_TONES.green.title }}
        >
          {coverage}
        </span>
        {cars != null && shownAmount != null ? <span className="ml-auto"><CarCountPill n={cars} help="Cars that brought in revenue this period." testId="revenue-cars" /></span> : null}
      </div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums leading-none sm:text-[26px]" style={{ color: KPI_CARD_TONES.green.value }}>
        {shownAmount != null ? usd(shownAmount) : shownLoading ? <span className="text-[#C7C7CC]">—</span> : (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRetry?.(); }}
            onKeyDown={(e) => e.stopPropagation()}
            className="text-[13px] font-medium text-[#55555E] underline underline-offset-2"
          >
            Retry
          </button>
        )}
      </div>
      {bucketLine ? <div className="mt-1 truncate text-xs" style={{ color: KPI_CARD_TONES.green.title }} data-testid="revenue-buckets">{bucketLine}</div> : null}
      {overlapOwed != null && overlapOwed > 0 && (
        <div className="mt-1 text-xs" style={{ color: KPI_CARD_TONES.yellow.value }}>
          Possible Double Collection / Refund Owed · {usd(overlapOwed)}
        </div>
      )}
      <div className="mt-1 truncate text-xs" style={{ color: KPI_CARD_TONES.green.title }}>
        {describeRange(range)}
        {delta != null ? (
          <>
            <span className="mx-1 text-[#C7C7CC]">·</span>
            <span className="font-medium" style={{ color: delta >= 0 ? STATUS_TEXT.green : STATUS_TEXT.red }}>
              {delta >= 0 ? "+" : ""}
              {delta}%
            </span>
            <span className="text-[#9A9AA3]"> vs prior</span>
          </>
        ) : (
          <>
            <span className="mx-1 text-[#C7C7CC]">·</span>
            <span className="text-[#9A9AA3]">no prior revenue to compare</span>
          </>
        )}
      </div>

      <SummaryDetails expanded={expanded} label="Revenue Details">
          <div
            className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-baseline gap-x-1 gap-y-1"
            aria-label="Rent, Projected then Collected"
          >
            <div
              className="text-[10px] font-semibold text-muted-foreground"
              title="Rent for the calendar week and month, apart from the total above."
            >
              Rent
            </div>
            <div
              className="text-right text-[10px] font-semibold text-muted-foreground"
              title="Rent expected for the whole period, including deals and weeks already due."
            >
              Projected
            </div>
            <div className="text-center text-[10px] font-normal text-[#C7C7CC]" aria-hidden="true">/</div>
            <div
              className="text-right text-[10px] font-semibold text-muted-foreground"
              title="Rent recorded in the period, with the Reservation Fee credited to rent. Deposits and late fees are not included."
            >
              Collected
            </div>
            {(["week", "month"] as const).map((key) => {
              const row = projected?.[key];
              const label = key === "week" ? "This Week" : "This Month";
              const projectedText = projectedLoading || !row ? "—" : usd(centsToDollars(row.projectedCents));
              const collectedText = projectedLoading || !row ? "—" : usd(centsToDollars(row.collectedCents));
              return (
                <Fragment key={key}>
                  <div className="whitespace-nowrap text-[11px] text-muted-foreground" aria-label={`${label}: Projected ${projectedText}, Collected ${collectedText}`}>
                    {label}
                  </div>
                  <div className="whitespace-nowrap text-right text-[11px] tabular-nums text-foreground" aria-hidden="true">{projectedText}</div>
                  <div className="text-center text-[11px] text-[#C7C7CC]" aria-hidden="true">/</div>
                  <div className="whitespace-nowrap text-right text-[11px] tabular-nums text-foreground" aria-hidden="true">{collectedText}</div>
                </Fragment>
              );
            })}
          </div>
      </SummaryDetails>

      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute z-30 right-4 top-14 w-52 rounded-lg border border-[#EDEDF0] bg-white shadow-lg py-1">
            {RANGE_LABELS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => {
                  onRangeKey(r.key);
                  if (r.key !== "custom") setOpen(false);
                }}
                className={`block w-full text-left px-3 py-1.5 text-[12px] hover:bg-[#FAFAFB] ${
                  rangeKey === r.key ? "text-[#D03020] font-medium" : "text-[#111114]"
                }`}
              >
                {r.label}
              </button>
            ))}
            {rangeKey === "custom" && (
              <div className="px-3 py-2 border-t border-[#EDEDF0] space-y-1.5">
                <label className="block">
                  <span className="text-[10px] tracking-[0.12em] font-semibold text-[#9A9AA3]">
                    From
                  </span>
                  <input
                    type="date"
                    value={custom.from ?? range.from}
                    onChange={(e) => onCustom({ ...custom, from: e.target.value })}
                    className="mt-0.5 w-full h-7 rounded-md border border-[#EDEDF0] px-1.5 text-[11px] outline-none focus:border-[#D03020]"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] tracking-[0.12em] font-semibold text-[#9A9AA3]">
                    To
                  </span>
                  <input
                    type="date"
                    value={custom.to ?? range.to}
                    onChange={(e) => onCustom({ ...custom, to: e.target.value })}
                    className="mt-0.5 w-full h-7 rounded-md border border-[#EDEDF0] px-1.5 text-[11px] outline-none focus:border-[#D03020]"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-full rounded-md bg-[#111114] text-white py-1 text-[11px] font-medium hover:opacity-90"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </>
      )}
      <span className="sr-only">Comparing against {describeRange(compare)}</span>
    </div>
  );
}

function OpStat({ label, value, tone }: { label: string; value: string; tone?: "red" }) {
  const palette = tone === "red" ? KPI_CARD_TONES.red : label === "Available Now" || label === "Active Rentals" ? KPI_CARD_TONES.green : KPI_CARD_TONES.blue;
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border px-2 py-2.5 sm:px-3 lg:min-w-[auto] lg:px-3" style={{ backgroundColor: palette.bg, borderColor: palette.border }}>
      <div className="text-[9px] font-semibold leading-tight tracking-normal sm:text-[10px] lg:text-[10px] lg:leading-normal" style={{ color: palette.title }}>
        {label}
      </div>
      <div
        className="mt-1 break-words text-[16px] font-bold tabular-nums leading-tight sm:text-[18px] lg:break-normal lg:text-[18px] lg:leading-none"
        style={{ color: palette.value }}
      >
        {value}
      </div>
    </div>
  );
}

function SegmentedDonut({
  total,
  segments,
}: {
  total: number;
  segments: { key: string; label: string; value: number; color: string }[];
}) {
  const size = 160,
    stroke = 16,
    r = (size - stroke) / 2,
    c = 2 * Math.PI * r;
  const gap = 2; // px gap between segments
  let offset = 0;
  // Scale to the center total so a missing slice leaves a gap instead of
  // stretching the categories that happened to be drawn.
  const denom = total > 0 ? total : 1;
  return (
    <div className="relative mx-auto shrink-0 sm:mx-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="#EDEDF0"
          strokeWidth={stroke}
          fill="none"
        />
        {segments.map((s) => {
          if (s.value <= 0) return null;
          const len = (s.value / denom) * c;
          const dash = Math.max(0, len - gap);
          const el = (
            <circle
              key={s.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={s.color}
              strokeWidth={stroke}
              fill="none"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className="text-[26px] font-semibold text-[#111114] tabular-nums leading-none">
            {total}
          </div>
          <div className="text-[10px] text-[#9A9AA3] mt-1 tracking-[0.12em] font-semibold">
            Total Vehicles
          </div>
        </div>
      </div>
    </div>
  );
}
