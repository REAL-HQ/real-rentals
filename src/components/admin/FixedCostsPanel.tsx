import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { STATUS_PILL, STATUS_TEXT } from "@/lib/status-colors";
import { PiggyBank, Radio, RefreshCw, Shield, Wallet } from "lucide-react";
import { FIXED_COSTS_LOAD_ERROR, loadWithRetry } from "@/lib/fixed-costs-load";
import { VEHICLE_SAVED_EVENT } from "@/lib/vehicle-saved-event";
import { useServerFn } from "@tanstack/react-start";
import { CarCountPill } from "./CarCountPill";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { rowOpenProps } from "@/lib/row-click";
import { FIXED_COSTS_ENABLED } from "@/lib/fixed-costs-flag";
import { endFixedCost, getFixedCosts, saveCarOverride, saveFixedCost, type FixedCostsResponse } from "@/lib/fixed-costs.functions";
import {
  FIXED_COST_FREQUENCIES,
  FIXED_COSTS_COPY as C,
  FREQUENCY_LABELS,
  KIND_LABELS,
  formatDateUs,
  NET_GOAL_PER_CAR,
  type CarNetRow,
  type CarNetStatus,
  type FixedCostCar,
  ROW_STATUS_LABELS,
  type FixedCostFrequency,
  type FixedCostItem,
  type FixedCostKind,
  type FixedCostRow,
  type FixedCostScope,
  gpsCarsLabel,
  fixedCostSummary,
  carLeftover,
  goalShortfall,
  wholeDollars,
  FIXED_COST_SECTIONS,
  resolveFixedCostSection,
  fixedCostSearchText,
  matchesFixedCostSearch,
  type FixedCostSection,
  sparesLabel,
  withTrackerCount,
} from "@/lib/fixed-costs";
import { DatePickerInput } from "@/components/ui/date-picker-input";

/** "Incl. $35 Waiver": the Damage Waiver part of a booking's weekly rate, as By Vehicle prints it. */
export function waiverText(waiverWeekly: number | null | undefined): string | null {
  if (waiverWeekly == null || !Number.isFinite(waiverWeekly) || waiverWeekly <= 0) return null;
  const cents = Math.round(waiverWeekly * 100);
  const amount = cents % 100 === 0 ? `${cents / 100}` : (cents / 100).toFixed(2);
  return `Incl. $${amount} Waiver`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
import { LinkedVehicleCell } from "./VehicleCell";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort, type TableSortColumn } from "@/lib/use-table-sort";
import { closeInsuranceReminder } from "@/lib/insurance-cost-sync.functions";
import { RenterInsuranceReminders } from "./RenterInsuranceReminders";
import { KpiCard, type KpiCardTone } from "./KpiCard";
import { announceReminderChanged, INSURANCE_COPY as IC, INSURANCE_REMINDER_CHANGED_EVENT, missingPolicyLabel } from "@/lib/insurance-cost-sync";
import { fixedCostDisplayLabel } from "@/lib/insurance-labels";

const money = (n: number | null | undefined) =>
  n == null ? "-" : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Draft = {
  id: string | null;
  kind: FixedCostKind;
  scope: FixedCostScope;
  vehicleId: string | null;
  rentalId: string | null;
  title: string;
  label: string;
  provider: string;
  amount: string;
  frequency: FixedCostFrequency;
  nextDueOn: string;
  notes: string;
};

function draftFromRow(row: FixedCostRow): Draft {
  // A row priced by the default is filled with its own line, not by editing the default.
  const own = row.status !== "default" && row.status !== "missing" && row.status !== "fleet";
  return {
    id: own ? row.itemId : null,
    kind: row.kind,
    scope: row.target.scope,
    vehicleId: row.target.vehicleId,
    rentalId: row.target.rentalId,
    title: own ? C.editCost : C.addCost,
    label: own ? row.label ?? "" : "",
    provider: own ? row.provider ?? "" : "",
    amount: own && row.amount != null ? String(row.amount) : "",
    frequency: own && row.frequency ? row.frequency : "monthly",
    nextDueOn: own ? row.nextDueOn ?? "" : "",
    notes: "",
  };
}

function draftFromDefault(kind: FixedCostKind, item: FixedCostItem | null): Draft {
  return {
    id: item?.id ?? null,
    kind,
    scope: "default",
    vehicleId: null,
    rentalId: null,
    title: kind === "gps" ? C.defaultGps : C.defaultInsurance,
    label: item?.label ?? "",
    provider: item?.provider ?? "",
    amount: item ? String(item.amount) : "",
    frequency: item?.frequency ?? "monthly",
    nextDueOn: item?.next_due_on ?? "",
    notes: item?.notes ?? "",
  };
}

function fleetDraft(kind: FixedCostKind): Draft {
  return { id: null, kind, scope: "fleet", vehicleId: null, rentalId: null, title: C.fleetLine, label: "", provider: "", amount: "", frequency: "monthly", nextDueOn: "", notes: "" };
}

type CarLine = { car: FixedCostCar; net: CarNetRow };

function fixedCostVehicleSort(vehicle: FixedCostCar["vehicle"] | null | undefined): string {
  if (!vehicle) return "";
  return vehicleSortText({ year: vehicle.year, make: vehicle.make, model: vehicle.model, plate: vehicle.plate, vin: vehicle.vin });
}

function lineVehicleSort(row: FixedCostRow): string {
  if (row.vehicleId) return fixedCostVehicleSort(row.vehicle);
  return vehicleSortText({ label: withTrackerCount(fixedCostDisplayLabel(row, C.fleetLine), row.trackerCount) });
}

function goalSortLabel(car: FixedCostCar, net: CarNetRow): string | null {
  if (car.expectedRevenue == null || net.status === "unknown") return null;
  if (net.status === "met") return C.goalMet;
  if (net.status === "below") return C.goalBelow;
  return C.goalIncomplete;
}

const vehicleCostColumns: Record<string, TableSortColumn<CarLine>> = {
  vehicle: { kind: "text", get: (line) => fixedCostVehicleSort(line.car.vehicle) },
  renter: { kind: "text", get: (line) => line.car.renter },
  rent: { kind: "number", get: (line) => line.car.expectedRevenue, firstDir: "desc" },
  gps: { kind: "number", get: (line) => line.car.gps, firstDir: "desc" },
  commercial: { kind: "number", get: (line) => line.car.roamly, firstDir: "desc" },
  renterCost: { kind: "number", get: (line) => line.car.renterPolicy, firstDir: "desc" },
  reserve: { kind: "number", get: (line) => line.net.reserveApplied, firstDir: "desc" },
  monthly: { kind: "number", get: (line) => line.net.cost, firstDir: "desc" },
  profit: { kind: "number", get: (line) => carLeftover(line.net), firstDir: "desc" },
  goal: { kind: "status", get: (line) => goalSortLabel(line.car, line.net) },
};

const reserveCostColumns: Record<string, TableSortColumn<CarLine>> = {
  vehicle: { kind: "text", get: (line) => fixedCostVehicleSort(line.car.vehicle) },
  renter: { kind: "text", get: (line) => line.car.renter },
  target: { kind: "number", get: (line) => line.net.reserveTarget, firstDir: "desc" },
  setAside: { kind: "number", get: (line) => line.net.reserveApplied, firstDir: "desc" },
  status: { kind: "status", get: (line) => (line.car.reserveOverridden ? C.override : line.net.reserveReduced ? C.reduced : C.full) },
};

function commercialCostColumns(dueOn: string | null): Record<string, TableSortColumn<CarLine>> {
  return {
    vehicle: { kind: "text", get: (line) => fixedCostVehicleSort(line.car.vehicle) },
    renter: { kind: "text", get: (line) => line.car.renter },
    monthly: { kind: "number", get: (line) => line.car.roamly, firstDir: "desc" },
    due: { kind: "date", get: () => dueOn },
    status: { kind: "status", get: (line) => (line.car.roamly == null ? ROW_STATUS_LABELS.missing : C.split) },
  };
}

const lineCostColumns: Record<string, TableSortColumn<FixedCostRow>> = {
  vehicle: { kind: "text", get: (row) => lineVehicleSort(row) },
  renter: { kind: "text", get: (row) => row.renter },
  frequency: { kind: "status", get: (row) => (row.frequency ? FREQUENCY_LABELS[row.frequency] : null) },
  amount: { kind: "number", get: (row) => row.amount, firstDir: "desc" },
  monthly: { kind: "number", get: (row) => row.monthly, firstDir: "desc" },
  due: { kind: "date", get: (row) => row.nextDueOn },
  status: { kind: "status", get: (row) => ROW_STATUS_LABELS[row.status] },
};

function SortedRows<T, K extends string>({ rows, columns, children }: {
  rows: readonly T[];
  columns: Record<K, TableSortColumn<T>>;
  children: (sorted: { rows: T[]; header: (key: K) => { active: boolean; dir?: "asc" | "desc"; onClick: () => void } }) => ReactNode;
}) {
  const sorted = useTableSort(rows, columns);
  return children({ rows: sorted.rows, header: sorted.header });
}

/**
 * Accounting > Expenses > Fixed (t870u, t874u). The design is the old Fixed
 * Costs page, moved as is. Inside Accounting the toolbar search drives
 * `query` (so there is one search box) and Refresh bumps `refreshKey`.
 * Standalone (no props) it keeps its own search box.
 */
export function FixedCostsPanel({ query: sharedQuery, refreshKey = 0 }: { query?: string; refreshKey?: number } = {}) {
  const load = useServerFn(getFixedCosts);
  const save = useServerFn(saveFixedCost);
  const end = useServerFn(endFixedCost);
  const [res, setRes] = useState<FixedCostsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const saveOverride = useServerFn(saveCarOverride);
  const closeReminder = useServerFn(closeInsuranceReminder);
  const [ov, setOv] = useState<{ vehicleId: string; label: string; reserve: string; goal: string } | null>(null);
  // One tab per section, kept in the URL as &section= so a refresh stays put (Dolmar t856u).
  const urlSearch = useSearch({ strict: false }) as { section?: string };
  const navigate = useNavigate();
  const [section, setSectionState] = useState<FixedCostSection>(() => resolveFixedCostSection(urlSearch?.section));
  useEffect(() => { setSectionState(resolveFixedCostSection(urlSearch?.section)); }, [urlSearch?.section]);
  const setSection = useCallback((id: FixedCostSection) => {
    setSectionState(id);
    void navigate({ to: "/admin", resetScroll: false, search: (prev: Record<string, unknown>) => ({ ...prev, section: id === "vehicles" ? undefined : id }), replace: true } as never);
  }, [navigate]);
  const [ownQuery, setQuery] = useState("");
  const query = sharedQuery ?? ownQuery;

  // Latest load wins, so a slow earlier call (focus, Refresh) never overwrites a newer one.
  const loadSeq = useRef(0);
  const refresh = useCallback(() => {
    const seq = ++loadSeq.current;
    setError(null);
    loadWithRetry(() => load())
      .then((next) => { if (seq === loadSeq.current) setRes(next); })
      .catch((e) => {
        if (seq !== loadSeq.current) return;
        if (typeof console !== "undefined") console.warn("Fixed Costs load failed", e);
        setError(FIXED_COSTS_LOAD_ERROR);
      });
  }, [load]);
  useEffect(() => { refresh(); }, [refresh, refreshKey]);
  // A car's price can change on another page or in a vehicle drawer: reload so Rent stays live.
  useEffect(() => {
    const onChange = () => refresh();
    window.addEventListener(VEHICLE_SAVED_EVENT, onChange);
    window.addEventListener("vehicle-profile-refresh", onChange);
    window.addEventListener("focus", onChange);
    window.addEventListener(INSURANCE_REMINDER_CHANGED_EVENT, onChange);
    return () => {
      window.removeEventListener(INSURANCE_REMINDER_CHANGED_EVENT, onChange);
      window.removeEventListener(VEHICLE_SAVED_EVENT, onChange);
      window.removeEventListener("vehicle-profile-refresh", onChange);
      window.removeEventListener("focus", onChange);
    };
  }, [refresh]);

  const report = res?.report ?? null;
  const groups = useMemo(() => {
    const rows = report?.rows ?? [];
    const byMissing = (a: FixedCostRow, b: FixedCostRow) => Number(b.status === "missing") - Number(a.status === "missing");
    return [
      { id: "commercial" as const, kind: "insurance" as const, title: C.commercial, rows: rows.filter((r) => r.kind === "insurance" && r.target.scope === "fleet") },
      { id: "renter" as const, kind: "insurance" as const, title: C.renterPolicy, rows: rows.filter((r) => r.kind === "insurance" && r.target.scope !== "fleet").sort(byMissing) },
      { id: "gps" as const, kind: "gps" as const, title: KIND_LABELS.gps, rows: rows.filter((r) => r.kind === "gps").sort(byMissing) },
    ];
  }, [report]);

  if (!FIXED_COSTS_ENABLED) return null;
  if (error) {
    return (
      <div className="rounded-[16px] border border-[#E8E8EC] bg-white p-4" data-testid="fixed-costs-error">
        <div className="text-[15px] font-medium text-[#55555E]">{error}</div>
        <button type="button" onClick={refresh} className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#D03020] hover:underline" data-testid="fixed-costs-retry">
          <RefreshCw className="h-3 w-3" aria-hidden="true" /> Retry
        </button>
      </div>
    );
  }
  if (!res || !report) return <p className="text-[13px] text-[#55555E]">Loading Fixed Costs</p>;
  const setupNeeded = res.status === "setup_needed";
  const t = report.totals;
  // The Owner's fleet-wide net goal (By Vehicle > Goal): the same value By Vehicle measures against.
  const fleetGoal = report.netGoal ?? NET_GOAL_PER_CAR;
  const missing = t.missingInsurance + t.missingGps;
  const summary = fixedCostSummary(report);
  const budget = summary.budget;
  const all = summary.total;
  // Search filters the rows of the open tab. Totals always stay full-fleet.
  const carHits = report.cars.map((_, i) => i).filter((i) => matchesFixedCostSearch(query, fixedCostSearchText({ vehicle: report.cars[i].vehicle, renter: report.cars[i].renter })));
  const rowHits = (rows: FixedCostRow[]) => rows.filter((r) => matchesFixedCostSearch(query, fixedCostSearchText({ vehicle: r.vehicle, renter: r.renter, label: r.kind === "insurance" || (r.kind === "gps" && r.label) ? fixedCostDisplayLabel(r) : r.label, provider: r.kind === "insurance" ? fixedCostDisplayLabel(r) : r.provider })));
  const followUps = report.insurance?.followUps ?? [];
  const notTrackedIds = new Set(followUps.filter((f) => f.notTracked).map((f) => f.rentalId));
  const noPolicyAll = report.rentersWithoutPolicy.filter((r) => matchesFixedCostSearch(query, fixedCostSearchText({ vehicle: r.vehicle, renter: r.renter })));
  const noPolicyHits = noPolicyAll.filter((r) => !notTrackedIds.has(r.rentalId));
  const notTrackedHits = noPolicyAll.filter((r) => notTrackedIds.has(r.rentalId));
  const missingPolicyCount = report.insurance?.missingCount ?? report.rentersWithoutPolicy.length;
  const checkHits = followUps.filter((f) => f.checkPolicy).filter((f) => {
    const row = report.rows.find((r) => r.target.rentalId === f.rentalId);
    return matchesFixedCostSearch(query, fixedCostSearchText({ vehicle: row?.vehicle ?? null, renter: f.renter }));
  });
  const renterHint = [
    t.missingInsurance ? `${t.missingInsurance} ${C.missingCost}` : null,
    missingPolicyLabel(missingPolicyCount),
    followUps.some((f) => f.checkPolicy) ? `${followUps.filter((f) => f.checkPolicy).length} ${IC.checkPolicy}` : null,
  ].filter(Boolean).join(" · ") || undefined;

  const reminderAction = async (rentalId: string, action: "dismiss" | "no_insurance" | "track") => {
    setBusy(true);
    try {
      await closeReminder({ data: { rentalId, action } });
      announceReminderChanged();
      toast.success(action === "dismiss" ? "Reminder Dismissed" : action === "no_insurance" ? "Insurance Not Tracked" : "Insurance Tracked");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };
  const openRentalCost = (rentalId: string, vehicleId: string | null) => {
    const row = report.rows.find((r) => r.kind === "insurance" && r.target.rentalId === rentalId);
    setDraft(row ? draftFromRow(row) : { id: null, kind: "insurance", scope: "rental", vehicleId, rentalId, title: C.addCost, label: "", provider: "", amount: "", frequency: "monthly", nextDueOn: "", notes: "" });
  };

  const submit = async () => {
    if (!draft) return;
    const amount = Number(draft.amount);
    if (draft.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) {
      toast.error("Enter An Amount");
      return;
    }
    setBusy(true);
    try {
      await save({
        data: {
          id: draft.id,
          kind: draft.kind,
          scope: draft.scope,
          vehicleId: draft.vehicleId,
          rentalId: draft.rentalId,
          label: draft.label || null,
          provider: draft.provider || null,
          amount,
          frequency: draft.frequency,
          nextDueOn: draft.nextDueOn || null,
          notes: draft.notes || null,
        },
      });
      toast.success("Cost Saved");
      setDraft(null);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  const submitOverride = async (clear: boolean) => {
    if (!ov) return;
    const parse = (v: string) => (v.trim() === "" ? null : Number(v));
    const reserve = clear ? null : parse(ov.reserve);
    const goal = clear ? null : parse(ov.goal);
    if ((reserve != null && (!Number.isFinite(reserve) || reserve < 0)) || (goal != null && (!Number.isFinite(goal) || goal < 0))) {
      toast.error("Enter An Amount");
      return;
    }
    setBusy(true);
    try {
      await saveOverride({ data: { vehicleId: ov.vehicleId, reserve, goal } });
      toast.success(clear ? "Override Cleared" : "Override Saved");
      setOv(null);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  const endLine = async () => {
    if (!draft?.id) return;
    setBusy(true);
    try {
      await end({ data: { id: draft.id } });
      toast.success("Cost Ended");
      setDraft(null);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not End");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="fixed-costs-panel">
      {setupNeeded ? (
        <div role="status" className="rounded-xl border border-[#F2C94C] bg-[#FFF8E1] px-4 py-3 text-[13px] text-[#5C4A00]">
          <span className="font-semibold">{C.setupNeeded}.</span> {C.setupHint}
        </div>
      ) : null}

      <div className="space-y-3" data-testid="fixed-costs-totals">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="fixed-costs-monthly">
          {/* With Reserve leads: it is the figure the P&L charges as Fixed (Dolmar, Nov 30 2026). */}
          <Total label={C.monthlyCost} value={money(all.withReserve)} hint={C.withReserve} strong tone="red" />
          <Total label={C.monthlyCost} value={money(all.withoutReserve)} hint={C.withoutReserve} strong tone="red" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="fixed-costs-parts">
          <Total onClick={() => setSection("gps")} active={section === "gps"} label={C.gpsTotal} value={money(all.gps)} hint={[[gpsCarsLabel(t.gpsCars), sparesLabel(t.spareCount, summary.overheadTotals.gps > 0)].filter(Boolean).join(" · "), t.missingGps ? `${t.missingGps} ${C.missingCost}` : ""].filter(Boolean).join(" · ")} />
          <Total onClick={() => setSection("commercial")} active={section === "commercial"} label={C.roamlyTotal} value={money(all.commercial)} cars={{ n: t.commercialCars, help: "Cars the commercial policy cost is split across." }} />
          <Total onClick={() => setSection("renter")} active={section === "renter"} label={C.renterTotal} value={money(all.renter)} hint={renterHint} />
          <Total onClick={() => setSection("reserve")} active={section === "reserve"} tone="yellow" label={C.reserveTotal} value={money(budget.reserve)} hint={[C.reserveBasis, budget.reserve < t.reserveMonthly ? `Target ${money(t.reserveMonthly)}` : `${t.carCount} ${C.vehiclesAt} ${money(report.cars[0]?.reserve ?? 0)}`].join(" · ")} />
        </div>
      </div>

      {missing > 0 ? (
        <p className="text-[13px] text-[#D03020]" data-testid="fixed-costs-missing">
          {missing} {missing === 1 ? "row needs" : "rows need"} a cost before the total is complete.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="fixed-costs-toolbar">
        <div role="tablist" aria-label={C.sections} className="inline-flex max-w-full flex-wrap rounded-lg bg-[#F0F0F2] p-0.5" data-testid="fixed-costs-tabs">
          {FIXED_COST_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={section === sec.id}
              data-testid={`fixed-costs-tab-${sec.id}`}
              onClick={() => setSection(sec.id)}
              className={`rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap ${section === sec.id ? "bg-white text-[#111114] shadow-sm" : "text-[#55555E] hover:text-[#111114]"}`}
            >
              {sec.label}
            </button>
          ))}
        </div>
        {sharedQuery === undefined ? <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={C.searchPlaceholder}
          aria-label={C.search}
          title="Search Year, Make, Model, Plate, VIN (Last 6), Renter, Or Line"
          data-testid="fixed-costs-search"
          className="h-9 w-full max-w-[300px] rounded-lg border border-[#E4E4E8] bg-white px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#D03020]/30"
        /> : null}
      </div>

      {section === "vehicles" ? (
      <section className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-per-car">
        <header className="border-b border-[#EDEDF0] px-4 py-3">
          <h2 className="text-[15px] font-semibold">{C.perCar}</h2>
          <p className="text-[12px] text-[#55555E]">{C.netGoal}: <span data-testid="fixed-costs-net-goal">{money(fleetGoal)}</span> {C.perVehicle}. {C.perCarHint}.</p>
        </header>
        <FilterNote shown={carHits.length} total={report.cars.length} query={query} />
        {report.cars.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-[#55555E]">{C.noVehicles}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <SortedRows rows={carHits.map((i) => ({ car: report.cars[i], net: budget.rows[i] }))} columns={vehicleCostColumns}>
              {(sorted) => (
              <>
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr data-testid="fixed-cost-columns">
                  <SortableColumnHeader label={C.vehicle} className="px-4 py-2 font-medium" {...sorted.header("vehicle")} />
                  <SortableColumnHeader label={C.renter} className="px-4 py-2 font-medium" {...sorted.header("renter")} />
                  <SortableColumnHeader label={C.colRent} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("rent")} />
                  <SortableColumnHeader label={C.colGps} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("gps")} />
                  <SortableColumnHeader label={C.colCommercial} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("commercial")} />
                  <SortableColumnHeader label={C.colRenter} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("renterCost")} />
                  <SortableColumnHeader label={C.colReserve} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("reserve")} />
                  <SortableColumnHeader label={C.monthlyCost} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("monthly")} />
                  <SortableColumnHeader label={C.colRevenue} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("profit")} />
                  <SortableColumnHeader label={C.goal} className="px-4 py-2 font-medium" {...sorted.header("goal")} />
                </tr>
              </thead>
              <tbody>
                {sorted.rows.length === 0 ? <NoMatchRow colSpan={10} /> : null}
                {sorted.rows.map(({ car, net: n }) => {
                  return (
                    <tr key={car.vehicleId} data-testid="fixed-cost-car" data-goal={n.status} className="border-t border-[#F0F0F2]">
                      <td className="px-4 py-2">
                        <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">{car.renter ?? "-"}</td>
                      <td className="px-4 py-2 text-right tabular-nums" data-testid="fixed-cost-rent">
                        {car.expectedRevenue == null ? "-" : (
                          <span className="block whitespace-nowrap" title={car.rentSource === "monthly" ? `${money(car.expectedRevenue)} ${C.rentMonthly}` : `${money(car.expectedRevenue)} ${C.rentFromWeekly}`}>{wholeDollars(car.expectedRevenue)}{C.perMonth}</span>
                        )}
                        {car.rentSource === "monthly" ? (
                          car.weeklyRate != null ? (
                            <span className="block whitespace-nowrap text-[11px] text-[#55555E]" data-testid="fixed-cost-rent-weekly" title={money(car.weeklyRate)}>
                              {wholeDollars(car.weeklyRate)}{C.perWeek}
                              {waiverText(car.waiverWeekly) ? <span className="block whitespace-nowrap" data-testid="fixed-cost-rent-waiver">{waiverText(car.waiverWeekly)}</span> : null}
                            </span>
                          ) : null
                        ) : car.rentSource === "weekly" && car.weeklyRate != null ? (
                          <span className="block whitespace-nowrap text-[11px]" style={{ color: STATUS_TEXT.yellow }} data-testid="fixed-cost-rent-source" title={`${money(car.weeklyRate)} / wk, ${C.rentFromWeekly}`}>{C.fromWeekly} {wholeDollars(car.weeklyRate)}{C.perWeek}{waiverText(car.waiverWeekly) ? <span className="block whitespace-nowrap" data-testid="fixed-cost-rent-waiver">{waiverText(car.waiverWeekly)}</span> : null}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{car.gps == null ? "-" : car.gps === 0 ? C.noGps : money(car.gps)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{car.roamly == null ? "-" : money(car.roamly)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(car.renterPolicy)}</td>
                      <td className="px-4 py-2 text-right tabular-nums" data-testid="fixed-cost-reserve">
                        {money(n.reserveApplied)}
                        {n.reserveReduced ? <span className="block text-[12px] text-[#55555E]">{C.target} {money(n.reserveTarget)}</span> : null}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(n.cost)}{car.complete ? "" : "+"}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium" data-testid="fixed-cost-revenue"><Leftover value={car.expectedRevenue == null ? null : carLeftover(n)} /></td>
                      <td data-testid="fixed-cost-goal" className="px-4 py-2 whitespace-nowrap">
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <GoalPill row={car.expectedRevenue == null ? undefined : n} compact />
                          <button
                            type="button"
                            title={n.goalOverridden || car.reserveOverridden ? "Override Set" : "Set Override"}
                            onClick={() => setOv({ vehicleId: car.vehicleId, label: car.vehicle?.plate ?? "Vehicle", reserve: car.reserveOverridden ? String(car.reserve) : "", goal: car.goalOverride != null ? String(car.goalOverride) : "" })}
                            className={`h-6 shrink-0 rounded-full border px-2 text-[11px] font-medium ${n.goalOverridden || car.reserveOverridden ? "border-[#111114] bg-[#111114] text-white hover:bg-[#2A2A30]" : "border-[#E4E4E8] bg-white text-[#111114] hover:bg-[#F4F4F6]"}`}
                          >
                            {C.override}
                          </button>
                        </span>
                        {car.expectedRevenue != null && goalShortfall(n) != null ? (
                          <span className="mt-0.5 flex w-[58px] justify-center whitespace-nowrap text-[11px] tabular-nums" style={{ color: STATUS_TEXT.red }} data-testid="fixed-cost-goal-under" title={`${money(goalShortfall(n) as number)} ${C.goalBelowTip}`}>{wholeDollars(-(goalShortfall(n) as number))}</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] font-semibold" data-testid="fixed-cost-car-total">
                  <td className="px-4 py-2" colSpan={2}>{C.totalRow}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.rent)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.gps)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.commercial)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.renter)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.reserve)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.cost)}</td>
                  <td className="px-4 py-2 text-right tabular-nums" data-testid="fixed-cost-revenue-total"><Leftover value={budget.leftover} /></td>
                  <td className="px-4 py-2 tabular-nums">{budget.met} / {report.cars.length} {C.goalMet}</td>
                </tr>
                {summary.overhead.map((line) => (
                  <tr key={line.key} className="border-t border-[#F0F0F2] text-[#55555E]" data-testid="fixed-cost-overhead">
                    <td className="px-4 py-2" colSpan={2}>{withTrackerCount(line.label, line.trackerCount)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">-</td>
                    <td className="px-4 py-2 text-right tabular-nums">{line.gps ? money(line.gps) : "-"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{line.commercial ? money(line.commercial) : "-"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{line.renter ? money(line.renter) : "-"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">-</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(line.monthly)}</td>
                    <td className="px-4 py-2 text-right tabular-nums"><Leftover value={round2(-line.monthly)} /></td>
                    <td className="px-4 py-2">-</td>
                  </tr>
                ))}
                {summary.overhead.length ? (
                  <tr className="border-t border-[#EDEDF0] font-semibold" data-testid="fixed-cost-grand-total">
                    <td className="px-4 py-2" colSpan={2}>{C.grandTotalRow}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.rent)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.gps)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.commercial)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.renter)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.reserve)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(all.withReserve)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" data-testid="fixed-cost-revenue-grand-total"><Leftover value={all.leftover} /></td>
                    <td className="px-4 py-2" />
                  </tr>
                ) : null}
              </tfoot>
              </>
              )}
              </SortedRows>
            </table>
          </div>
        )}
      </section>
      ) : null}

      {section === "reserve" ? (
        <section className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-reserve">
          <header className="flex items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
            <h2 className="text-[15px] font-semibold">{C.reserveTotal}</h2>
            <span className="text-[13px] tabular-nums text-[#55555E]">{money(budget.reserve)} / mo</span>
          </header>
          <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.reserveHint}</p>
          <FilterNote shown={carHits.length} total={report.cars.length} query={query} />
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <SortedRows rows={carHits.map((i) => ({ car: report.cars[i], net: budget.rows[i] }))} columns={reserveCostColumns}>
              {(sorted) => (
              <>
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr>
                  <SortableColumnHeader label={C.vehicle} className="px-4 py-2 font-medium" {...sorted.header("vehicle")} />
                  <SortableColumnHeader label={C.renter} className="px-4 py-2 font-medium" {...sorted.header("renter")} />
                  <SortableColumnHeader label={C.target} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("target")} />
                  <SortableColumnHeader label={C.setAside} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("setAside")} />
                  <SortableColumnHeader label={C.status} className="px-4 py-2 font-medium" {...sorted.header("status")} />
                </tr>
              </thead>
              <tbody>
                {sorted.rows.length === 0 ? <NoMatchRow colSpan={5} /> : null}
                {sorted.rows.map(({ car, net: n }) => {
                  return (
                    <tr key={car.vehicleId} data-testid="fixed-cost-reserve-row" className="border-t border-[#F0F0F2]">
                      <td className="px-4 py-2">
                        <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">{car.renter ?? "-"}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(n.reserveTarget)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(n.reserveApplied)}</td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className="flex items-center gap-2">
                          <span className={`inline-flex min-w-[64px] justify-center rounded-full px-2 py-0.5 text-[12px] font-medium ${car.reserveOverridden ? "bg-[#111114] text-white" : ""}`} style={car.reserveOverridden ? undefined : n.reserveReduced ? STATUS_PILL.red : STATUS_PILL.green}>{car.reserveOverridden ? C.override : n.reserveReduced ? C.reduced : C.full}</span>
                          <button
                            type="button"
                            onClick={() => setOv({ vehicleId: car.vehicleId, label: car.vehicle?.plate ?? "Vehicle", reserve: car.reserveOverridden ? String(car.reserve) : "", goal: car.goalOverride != null ? String(car.goalOverride) : "" })}
                            className="h-6 shrink-0 rounded-full border border-[#E4E4E8] bg-white px-2 text-[11px] font-medium text-[#111114] hover:bg-[#F4F4F6]"
                          >
                            {C.override}
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#EDEDF0] font-semibold" data-testid="fixed-cost-reserve-total">
                  <td className="px-4 py-2" colSpan={2}>{C.totalRow}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(t.reserveMonthly)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(budget.reserve)}</td>
                  <td className="px-4 py-2" />
                </tr>
              </tfoot>
              </>
              )}
              </SortedRows>
            </table>
          </div>
        </section>
      ) : null}

      {groups.filter((g) => g.id === section).map(({ id, kind, title, rows }) => id === "commercial" ? (
        <section key={id} className="rounded-xl border border-[#EDEDF0] bg-white" data-testid="fixed-costs-commercial">
          <header className="flex items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <div className="flex items-center gap-3">
              <span className="text-[13px] tabular-nums text-[#55555E]">{money(t.roamlyMonthly)} / mo</span>
              <button
                type="button"
                disabled={setupNeeded}
                onClick={() => (rows[0] ? setDraft(draftFromRow(rows[0])) : setDraft(fleetDraft("insurance")))}
                className="h-8 rounded-full bg-[#D03020] px-3 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50"
              >
                {rows[0] ? C.editCost : C.addFleetLine}
              </button>
            </div>
          </header>
          <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.commercialHint}</p>
          <FilterNote shown={carHits.length} total={report.cars.length} query={query} />
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <SortedRows rows={carHits.map((i) => ({ car: report.cars[i], net: budget.rows[i] }))} columns={commercialCostColumns(rows[0]?.nextDueOn ?? null)}>
              {(sorted) => (
              <>
              <thead className="text-left text-[12px] text-[#55555E]">
                <tr>
                  <SortableColumnHeader label={C.vehicle} className="px-4 py-2 font-medium" {...sorted.header("vehicle")} />
                  <SortableColumnHeader label={C.renter} className="px-4 py-2 font-medium" {...sorted.header("renter")} />
                  <SortableColumnHeader label={C.monthly} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("monthly")} />
                  <SortableColumnHeader label={C.dueDate} className="px-4 py-2 font-medium" {...sorted.header("due")} />
                  <SortableColumnHeader label={C.status} className="px-4 py-2 font-medium" {...sorted.header("status")} />
                </tr>
              </thead>
              <tbody>
                {sorted.rows.length === 0 ? <NoMatchRow colSpan={5} /> : null}
                {sorted.rows.map(({ car }) => (
                  <tr
                    key={car.vehicleId}
                    {...(setupNeeded || !rows[0] ? {} : rowOpenProps(() => setDraft(draftFromRow(rows[0]))))}
                    data-testid="fixed-cost-commercial-row"
                    className={`border-t border-[#F0F0F2] ${setupNeeded || !rows[0] ? "" : "cursor-pointer hover:bg-[#FAFAFB]"}`}
                  >
                    <td className="px-4 py-2">
                      <LinkedVehicleCell vehicleId={car.vehicleId} size="sm" fallback={car.vehicle ? { year: car.vehicle.year, make: car.vehicle.make, model: car.vehicle.model, plate: car.vehicle.plate, vin: car.vehicle.vin } : undefined} />
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">{car.renter ?? "-"}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-medium">{money(car.roamly)}</td>
                    <td className="px-4 py-2 tabular-nums">{rows[0]?.nextDueOn ? formatDateUs(rows[0].nextDueOn) : "-"}</td>
                    <td className="px-4 py-2">{car.roamly == null ? <StatusPill status="missing" /> : <span className="inline-flex rounded-full bg-[#F0F0F2] px-2 py-0.5 text-[12px] font-medium text-[#55555E]">{C.split}</span>}</td>
                  </tr>
                ))}
              </tbody>
              </>
              )}
              </SortedRows>
            </table>
          </div>
        </section>
      ) : (
        <section key={id} className="rounded-xl border border-[#EDEDF0] bg-white" data-testid={`fixed-costs-${id === "gps" ? "gps" : "renter"}`}>
          <header className="flex items-center justify-between gap-2 border-b border-[#EDEDF0] px-4 py-3">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <div className="flex items-center gap-3">
              <span className="text-[13px] tabular-nums text-[#55555E]">{money(id === "gps" ? t.gpsMonthly : t.renterPolicyMonthly)} / mo</span>
              {(() => {
                const dk = id === "gps" ? "gps" as const : "insurance" as const;
                const d = report.defaults[dk];
                return (
                  <button
                    type="button"
                    disabled={setupNeeded}
                    data-testid={`fixed-costs-default-${dk}`}
                    title={dk === "gps" ? C.defaultGps : C.defaultInsurance}
                    onClick={() => setDraft(draftFromDefault(dk, d))}
                    className="h-8 rounded-full border border-[#E4E4E8] bg-white px-3 text-[13px] text-[#111114] hover:bg-[#F4F4F6] disabled:opacity-50"
                  >
                    {C.defaultShort}: {d ? `${money(d.amount)} ${FREQUENCY_LABELS[d.frequency]}` : C.notSet}
                  </button>
                );
              })()}
              {id === "gps" ? (
                <button
                  type="button"
                  disabled={setupNeeded}
                  onClick={() => setDraft(fleetDraft(kind))}
                  className="h-8 rounded-full bg-[#D03020] px-3 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50"
                >
                  {C.addFleetLine}
                </button>
              ) : null}
            </div>
          </header>
          {id === "gps" ? <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]">{C.gpsHint}</p> : null}
          {rows.length > 0 ? <FilterNote shown={rowHits(rows).length} total={rows.length} query={query} /> : null}
          {rows.length === 0 ? (
            <p className="px-4 py-4 text-[13px] text-[#55555E]">{id === "renter" ? C.noRenterPolicies : `No ${title} Rows`}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <SortedRows rows={rowHits(rows).map((row) => row)} columns={lineCostColumns}>
                {(sorted) => (
                <>
                <thead className="text-left text-[12px] text-[#55555E]">
                  <tr>
                    <SortableColumnHeader label={C.vehicle} className="px-4 py-2 font-medium" {...sorted.header("vehicle")} />
                    <SortableColumnHeader label={C.renter} className="px-4 py-2 font-medium" {...sorted.header("renter")} />
                    <SortableColumnHeader label={C.frequency} className="px-4 py-2 font-medium" {...sorted.header("frequency")} />
                    <SortableColumnHeader label={C.amount} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("amount")} />
                    <SortableColumnHeader label={C.monthly} align="right" className="px-4 py-2 text-right font-medium" {...sorted.header("monthly")} />
                    <SortableColumnHeader label={C.dueDate} className="px-4 py-2 font-medium" {...sorted.header("due")} />
                    <SortableColumnHeader label={C.status} className="px-4 py-2 font-medium" {...sorted.header("status")} />
                  </tr>
                </thead>
                <tbody>
                  {sorted.rows.length === 0 ? <NoMatchRow colSpan={7} /> : null}
                  {sorted.rows.map((row) => (
                    <tr
                      key={row.key}
                      {...(setupNeeded ? {} : rowOpenProps(() => setDraft(draftFromRow(row))))}
                      data-testid="fixed-cost-row"
                      data-status={row.status}
                      className={`border-t border-[#F0F0F2] ${setupNeeded ? "" : "cursor-pointer hover:bg-[#FAFAFB]"}`}
                    >
                      <td className="px-4 py-2">
                        {row.vehicleId ? (
                          <LinkedVehicleCell vehicleId={row.vehicleId} size="sm" fallback={row.vehicle ? { year: row.vehicle.year, make: row.vehicle.make, model: row.vehicle.model, plate: row.vehicle.plate, vin: row.vehicle.vin } : undefined} />
                        ) : (
                          <span className="font-medium">{withTrackerCount(fixedCostDisplayLabel(row, C.fleetLine), row.trackerCount)}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">{row.renter ?? (row.target.scope === "rental" ? C.unnamed : "-")}</td>
                      <td className="px-4 py-2">{row.frequency ? FREQUENCY_LABELS[row.frequency] : "-"}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(row.amount)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium">{money(row.monthly)}</td>
                      <td className="px-4 py-2 tabular-nums">{row.nextDueOn ? formatDateUs(row.nextDueOn) : "-"}</td>
                      <td className="px-4 py-2">
                        <span className="inline-flex flex-wrap items-center gap-1">
                          <StatusPill status={row.status} />
                          {row.checkPolicy ? <span data-testid="check-policy-pill" className="inline-flex rounded-full bg-[#FFF8E1] px-2 py-0.5 text-[12px] font-medium text-[#5C4A00]">{IC.checkPolicy}</span> : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                </>
                )}
                </SortedRows>
              </table>
            </div>
          )}
          {id === "renter" ? (
            <RenterInsuranceReminders
              items={checkHits.map((f) => ({ followUp: f, plate: report.rows.find((r) => r.target.rentalId === f.rentalId)?.vehicle?.plate ?? null }))}
              busy={busy}
              disabled={setupNeeded}
              onAdd={(f) => openRentalCost(f.rentalId, f.vehicleId)}
              onAct={(rentalId, action) => void reminderAction(rentalId, action)}
            />
          ) : null}
          {id === "renter" && noPolicyHits.length > 0 ? (
            <div className="border-t border-[#F0F0F2] px-4 py-3" data-testid="fixed-costs-no-policy">
              <p className="text-[12px] font-medium text-[#55555E]">{C.noPolicyYet} ({noPolicyHits.length})</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {noPolicyHits.map((r) => (
                  <li key={r.rentalId} className="inline-flex items-center gap-2 rounded-full border border-[#EDEDF0] px-3 py-1 text-[13px]">
                    <span>{r.renter ?? C.unnamed}{r.vehicle?.plate ? ` · ${r.vehicle.plate}` : ""}</span>
                    <button
                      type="button"
                      disabled={setupNeeded}
                      onClick={() => setDraft({ id: null, kind: "insurance", scope: "rental", vehicleId: r.vehicleId, rentalId: r.rentalId, title: C.addCost, label: "", provider: "", amount: "", frequency: "monthly", nextDueOn: "", notes: "" })}
                      className="h-6 rounded-full border border-[#E4E4E8] bg-white px-2 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50"
                    >
                      {C.add}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reminderAction(r.rentalId, "no_insurance")}
                      title="Stop Tracking Insurance For This Rental"
                      className="h-6 rounded-full border border-[#E4E4E8] bg-white px-2 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50"
                    >
                      {IC.noInsurance}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {id === "renter" && notTrackedHits.length > 0 ? (
            <div className="border-t border-[#F0F0F2] px-4 py-3" data-testid="fixed-costs-not-tracked">
              <p className="text-[12px] font-medium text-[#55555E]">{IC.notTracked} ({notTrackedHits.length})</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {notTrackedHits.map((r) => (
                  <li key={r.rentalId} className="inline-flex items-center gap-2 rounded-full border border-[#EDEDF0] px-3 py-1 text-[13px] text-[#55555E]">
                    <span>{r.renter ?? C.unnamed}{r.vehicle?.plate ? ` · ${r.vehicle.plate}` : ""}</span>
                    <button type="button" disabled={busy} onClick={() => void reminderAction(r.rentalId, "track")} className="h-6 rounded-full border border-[#E4E4E8] bg-white px-2 text-[12px] hover:bg-[#F4F4F6] disabled:opacity-50">{IC.track}</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ))}

      <Dialog open={!!ov} onOpenChange={(open) => { if (!open) setOv(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{C.override} · {ov?.label}</DialogTitle>
          </DialogHeader>
          {ov ? (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submitOverride(false); }}>
              <p className="text-[12px] text-[#55555E]">{C.overrideHint}</p>
              <Field label={C.overrideReserve}>
                <input className={inputCls} inputMode="decimal" value={ov.reserve} placeholder={`Rule: up to ${money(100)}`} onChange={(e) => setOv({ ...ov, reserve: e.target.value })} aria-label={C.overrideReserve} />
              </Field>
              <Field label={C.overrideGoal}>
                <input className={inputCls} inputMode="decimal" value={ov.goal} placeholder={`Default: ${money(fleetGoal)}`} onChange={(e) => setOv({ ...ov, goal: e.target.value })} aria-label={C.overrideGoal} />
              </Field>
              <div className="flex items-center justify-between gap-2 pt-2">
                <button type="button" disabled={busy} onClick={() => void submitOverride(true)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] text-[#D03020] hover:bg-[#FFF1EF] disabled:opacity-50">{C.clearOverride}</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setOv(null)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] hover:bg-[#F4F4F6]">{C.cancel}</button>
                  <button type="submit" disabled={busy} className="h-9 rounded-full bg-[#D03020] px-4 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{C.save}</button>
                </div>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!draft} onOpenChange={(open) => { if (!open) setDraft(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.title} · {draft ? KIND_LABELS[draft.kind] : ""}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <form
              className="space-y-3"
              onSubmit={(e) => { e.preventDefault(); void submit(); }}
            >
              {draft.scope === "fleet" || draft.scope === "default" ? (
                <Field label="Name">
                  <input className={inputCls} value={draft.label} maxLength={80} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                </Field>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Field label={C.amount}>
                  <input className={inputCls} inputMode="decimal" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} aria-label={C.amount} />
                </Field>
                <Field label={C.frequency}>
                  <AppSelect aria-label={C.frequency} value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as FixedCostFrequency })}>
                    {FIXED_COST_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
                  </AppSelect>
                </Field>
              </div>
              <Field label={C.dueDate}>
                <DatePickerInput type="date" className={inputCls} value={draft.nextDueOn} onChange={(e) => setDraft({ ...draft, nextDueOn: e.target.value })} aria-label={C.dueDate} />
              </Field>
              <Field label={C.provider}>
                <input className={inputCls} value={draft.provider} maxLength={120} onChange={(e) => setDraft({ ...draft, provider: e.target.value })} aria-label={C.provider} />
              </Field>
              <Field label={C.notes}>
                <input className={inputCls} value={draft.notes} maxLength={500} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} aria-label={C.notes} />
              </Field>
              <div className="flex items-center justify-between gap-2 pt-2">
                {draft.id ? (
                  <button type="button" disabled={busy} onClick={() => void endLine()} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] text-[#D03020] hover:bg-[#FFF1EF] disabled:opacity-50">
                    {C.endCost}
                  </button>
                ) : <span />}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setDraft(null)} className="h-9 rounded-full border border-[#E4E4E8] px-3 text-[13px] hover:bg-[#F4F4F6]">{C.cancel}</button>
                  <button type="submit" disabled={busy} className="h-9 rounded-full bg-[#D03020] px-4 text-[13px] font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50">{C.save}</button>
                </div>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const inputCls = "h-9 w-full rounded-lg border border-[#E4E4E8] bg-white px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#D03020]/30";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[12px] font-medium text-[#55555E]">{label}</span>
      {children}
    </label>
  );
}

function Total({ label, value, hint, strong = false, onClick, active = false, cars, tone = "red" }: { label: string; value: string; hint?: string; strong?: boolean; onClick?: () => void; active?: boolean; cars?: { n: number; help: string }; tone?: KpiCardTone }) {
  const icon = tone === "yellow" ? PiggyBank : label === C.gpsTotal ? Radio : label === C.roamlyTotal || label === C.renterTotal ? Shield : Wallet;
  return (
    <KpiCard
      title={label}
      titleExtra={cars ? <span className="ml-auto hidden @[250px]:inline-flex"><CarCountPill n={cars.n} help={cars.help} testId="fixed-costs-cars" /></span> : null}
      value={value}
      hint={hint}
      icon={icon}
      tone={tone}
      active={active || strong}
      onClick={onClick}
      footer={cars ? <div className="mt-1 @[250px]:hidden"><CarCountPill n={cars.n} help={cars.help} testId="fixed-costs-cars-line" /></div> : null}
      className="@container"
    />
  );
}

/** "Showing 3 Of 11" while a search is typed; the totals below stay full-fleet. */
function FilterNote({ shown, total, query }: { shown: number; total: number; query: string }) {
  if (!query.trim()) return null;
  return <p className="border-b border-[#F0F0F2] px-4 py-2 text-[12px] text-[#55555E]" data-testid="fixed-costs-filter-note">Showing {shown} Of {total}. {C.totalsAllVehicles}.</p>;
}

function NoMatchRow({ colSpan }: { colSpan: number }) {
  return (
    <tr className="border-t border-[#F0F0F2]" data-testid="fixed-costs-no-matches">
      <td className="px-4 py-4 text-[13px] text-[#55555E]" colSpan={colSpan}>{C.noMatches}</td>
    </tr>
  );
}

function StatusPill({ status }: { status: FixedCostRow["status"] }) {
  // Missing is red, an ended rental or archived car yellow, a default gray, a set cost green: the shared palette.
  const neutral = status === "default" || status === "fleet";
  const pill = status === "missing" ? STATUS_PILL.red : status === "rental_ended" || status === "archived" ? STATUS_PILL.yellow : STATUS_PILL.green;
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-medium ${neutral ? "bg-[#F0F0F2] text-[#55555E]" : ""}`} style={neutral ? undefined : pill}>{ROW_STATUS_LABELS[status]}</span>;
}

const GOAL_LABEL: Record<CarNetStatus, string> = { met: C.goalMet, below: C.goalBelow, unknown: C.goalUnknown, incomplete: C.goalIncomplete };

function Leftover({ value }: { value: number | null }) {
  if (value == null) return <span className="text-[#55555E]">-</span>;
  return <span style={value < 0 ? { color: STATUS_TEXT.red } : undefined}>{value < 0 ? "-" : ""}{money(Math.abs(value))}</span>;
}

function GoalPill({ row, compact = false }: { row: CarNetRow | undefined; compact?: boolean }) {
  const tone = !row || row.status === "met" || row.status === "below" ? "" : "bg-[#F0F0F2] text-[#55555E]";
  const pill = row?.status === "met" ? STATUS_PILL.green : row?.status === "below" ? STATUS_PILL.red : undefined;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className={`inline-flex min-w-[58px] justify-center rounded-full px-2 py-0.5 text-[12px] font-medium ${row ? tone : "text-[#55555E]"}`} style={pill}>{row ? GOAL_LABEL[row.status] : "-"}</span>
      {!compact ? <span className="inline-block w-[68px] text-right text-[12px] tabular-nums text-[#55555E]">{row?.gap != null ? `${row.gap >= 0 ? "+" : "-"}${money(Math.abs(row.gap))}` : ""}</span> : null}
    </span>
  );
}
