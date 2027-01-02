import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { LinkedVehicleCell } from "./VehicleCell";
import { etToday, monthRange as monthRange_, previousMonthRange } from "@/lib/money-rules";
import { readFor, readKey, type KeyedRead } from "@/lib/keyed-read";
import { searchCars, sortVehiclePl, type VehiclePlSort } from "@/lib/accounting-overview";
import { SortTh } from "./accounting/TableBits";
import { formatStatusLabel } from "@/lib/ui-display-labels";
import { useNavigate } from "@tanstack/react-router";
import { rowNav } from "@/lib/row-click";
import { AppSelect } from "@/components/ui/app-select";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  Plus,
  X,
  Receipt,
  Trash2,
  Pencil,
  Paperclip,
  TrendingUp,
  TrendingDown,
  Loader2,
} from "lucide-react";
import { AdminTableScroll } from "./AdminTableScroll";
import { EmptyState, MicroLabel } from "./ui";
import { FileUploader } from "@/components/FileUploader";
import {
  listExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
  getVehiclePL,
  EXPENSE_CATEGORIES,
  type Expense,
  type VehiclePL,
} from "@/lib/expenses.functions";
import { fmtDate } from "@/lib/date-format";
import { EXPENSE_RECEIPT_GAPS_ENABLED } from "@/lib/expense-receipt-gaps-flag";
import { listExpenseReceiptGaps, type ExpenseReceiptGapsResult } from "@/lib/expense-receipt-gaps.functions";
import {
  MISSING_RECEIPTS_UNREAD,
  easternGapWindow,
  easternLedgerRange,
  monthLabel,
} from "@/lib/expense-receipt-gaps";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { VEHICLE_COMBOBOX_SELECT, formatVehicleLabel } from "@/lib/vehicle-label";
import { EXPENSES_CHANGED_EVENT, EXPENSE_RECEIPT_BUCKET, expenseReceiptPath, isImageReceipt, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { STATUS_TEXT } from "@/lib/status-colors";
import { expenseDescriptionDisplay, expenseInsuranceText, expenseVendorDisplay } from "@/lib/insurance-labels";
import { DatePickerInput } from "@/components/ui/date-picker-input";

function ExpenseReceiptThumb({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Paperclip className="w-3.5 h-3.5" data-testid="expense-receipt-fallback" />;
  return <img src={url} alt="" className="h-8 w-8 rounded border border-border object-cover" loading="lazy" onError={() => setFailed(true)} />;
}

// Expenses and per-vehicle P&L.
//
// Two views of the same money: the ledger (what was spent, on what, with the
// receipt attached) and the P&L (whether each car is actually earning). The
// P&L is the one that answers "should I keep this car?", which is why it leads.

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
function money2(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

type VehicleOption = { id: string; label: string };

/**
 * Eastern Time calendar months (money-rules.ts): the current ET month and the
 * `monthsBack` before it, first day through the last day of this month.
 */
function monthRange(monthsBack: number): { from: string; to: string } {
  const today = etToday();
  let from = monthRange_(today).from;
  for (let i = 0; i < monthsBack; i++) from = previousMonthRange(from).from;
  return { from, to: monthRange_(today).through };
}

/** The old Expenses period ids. Accounting passes its own range; this maps it for the receipt-gap windows. */
export const LEDGER_PERIODS = [
  { id: "1", label: "This Month", months: 0 },
  { id: "3", label: "Last 3 Months", months: 2 },
  { id: "12", label: "Last 12 Months", months: 11 },
  { id: "all", label: "All Time", months: -1 },
] as const;

/** Kept for callers that still want a browser-local month range. */
export function ledgerMonthRange(monthsBack: number): { from: string; to: string } {
  return monthRange(monthsBack);
}

export type { VehicleOption as ExpenseVehicleOption };

/**
 * Vehicles for the expense pickers (VehicleCombobox). One read, shared by the
 * Ledger filter, Add Expense and the bulk receipt matcher.
 */
export function useExpenseVehicles(): VehicleOption[] {
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  useEffect(() => {
    supabase
      .from("vehicles")
      .select(VEHICLE_COMBOBOX_SELECT)
      .order("make")
      .then(({ data }) => {
        setVehicles((data as any) ?? []);
      });
  }, []);
  return vehicles;
}

// Expenses moved into Accounting (t870u). Accounting > Overview shows the
// vehicle P&L below for Managers, Accounting > Expenses > Ledger shows the
// ledger, and Add Expense opens one modal with the form and receipt upload.
// The old always-on upload zone is gone; BulkReceiptUpload now lives in that
// modal. Renter Reimbursements is its own Expenses subtab.

// ------------------------------------------------------------------- P&L

export type VehiclePlTotals = { revenue: number; expenses: number; maintenance: number; net: number; days_on_rent: number };
export type VehiclePlData = { rows: VehiclePL[]; totals: VehiclePlTotals; loading: boolean; problem?: string | null; retry?: () => void };

/**
 * The Manager P&L read (vehicle_pl through getVehiclePL). Accounting reads it
 * ONCE and hands the same result to the KPI cards and the table, so the cards
 * can never disagree with the rows under them.
 */
const EMPTY_PL_ROWS: VehiclePL[] = [];
const EMPTY_PL_TOTALS: VehiclePlTotals = { revenue: 0, expenses: 0, maintenance: 0, net: 0, days_on_rent: 0 };

export function useVehiclePl(from: string | null, to: string | null, enabled = true): VehiclePlData {
  const load = useServerFn(getVehiclePL);
  // Rows and totals are tagged with the range they were read for (keyed-read.ts):
  // a new period shows Loading, never the last period's rows or cards.
  const key = readKey({ from, to });
  const [stored, setStored] = useState<KeyedRead<{ rows: VehiclePL[]; totals: VehiclePlTotals }> | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  // Retry reuses the refresh tick, so a retry is just another refresh.
  const retry = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    setProblem(null);
    load({ data: { from, to } })
      .then((res) => {
        if (cancelled) return;
        setStored({ key, value: { rows: res.rows, totals: res.totals } });
      })
      .catch(() => {
        if (cancelled) return;
        setProblem("Could Not Load The P&L.");
        toast.error("Could not load the P&L.");
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // key is derived from from and to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, from, to, tick, enabled]);
  const fresh = readFor(stored, key);
  return {
    rows: fresh?.rows ?? EMPTY_PL_ROWS,
    totals: fresh?.totals ?? EMPTY_PL_TOTALS,
    loading: loading || (enabled && !fresh && !problem),
    problem,
    retry,
  };
}

export function ProfitAndLoss({ data, q = "", vehicleText, sort = "profit", dir = "desc", onSort }: {
  data: VehiclePlData;
  /** Accounting toolbar search and sort (t873u). Totals and cards are never narrowed by search. */
  q?: string;
  vehicleText?: Map<string, string>;
  sort?: VehiclePlSort;
  dir?: "asc" | "desc";
  onSort?: (id: string) => void;
}) {
  const navigate = useNavigate();
  const { totals, loading } = data;
  const all = data.rows;
  const rows = useMemo(() => sortVehiclePl(searchCars(all.map((r) => ({ ...r, id: r.vehicle_id })), q, vehicleText), sort, dir), [all, q, vehicleText, sort, dir]);
  const head = (label: string, id: VehiclePlSort, right = true) => onSort
    ? <SortTh key={id} label={label} id={id} sort={sort} dir={dir} onSort={onSort} align={right ? "right" : "left"} />
    : <th key={id} className={`px-4 py-2.5 font-medium ${right ? "text-right" : ""}`}>{label}</th>;

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (!all.length) {
    return (
      <EmptyState
        icon={<TrendingUp className="w-6 h-6" strokeWidth={1.75} />}
        title="No Vehicles Yet"
        hint="Add your vehicles, and this will show what each one earns against what it costs."
      />
    );
  }

  // Revenue, Costs and Net are the Accounting KPI cards above this table (same read).
  return (
    <div className="space-y-4 max-lg:min-w-0">
      <AdminTableScroll className="max-lg:min-w-0 rounded-xl border border-border">
        <table className="w-full text-sm max-lg:min-w-[48rem]">
          <thead className="bg-[#FAFAFB] text-left">
            <tr>
              {head("Vehicle", "vehicle", false)}
              {head("Revenue", "revenue")}
              {head("Expenses", "expenses")}
              {head("Maintenance", "maintenance")}
              {head("Profit", "profit")}
              {head("Days Rented", "days")}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.vehicle_id} {...rowNav(navigate, r.vehicle_id ? { tab: "vehicles", id: r.vehicle_id } : null, "border-t border-border")}>
                <td className="min-w-0 max-w-[16rem] px-4 py-3">
                  <LinkedVehicleCell vehicleId={r.vehicle_id} fallback={{ label: r.label, year: r.year, make: r.make, model: r.model, plate: r.license_plate }} />
                  {r.status && (
                    <span className="block text-xs text-muted-foreground">{formatStatusLabel(r.status)}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{money2(r.revenue)}</td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                  {money2(r.expenses)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                  {money2(r.maintenance)}
                </td>
                <td
                  className="px-4 py-3 text-right tabular-nums font-semibold"
                  style={{ color: r.net >= 0 ? STATUS_TEXT.green : STATUS_TEXT.red }}
                >
                  {money2(r.net)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                  {r.days_on_rent}
                  {r.utilization != null && (
                    <span className="block text-xs">{Math.round(r.utilization * 100)}%</span>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">No Matches</td></tr>
            )}
          </tbody>
        </table>
      </AdminTableScroll>

      <p className="text-xs text-muted-foreground" data-testid="vehicle-basis-note">
        Vehicle Basis. Excludes Owner-Only Items: Stripe Fees, Refunds And Fixed Costs.
        Revenue counts money actually paid (rent, fees, tolls and Reservation Fees) for each vehicle. Held funds are excluded, since they are held rather than earned.
        Maintenance counts the company's share only, and service already recorded as a linked expense is counted once, under Expenses.
        Renter reimbursements are included in Expenses and in Profit.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- ledger

export function Ledger({
  vehicles,
  period,
  from,
  to,
  receiptGaps,
}: {
  vehicles: VehicleOption[];
  /** LEDGER_PERIODS id, for the receipt-gap windows only. */
  period: string;
  from: string | null;
  to: string | null;
  receiptGaps: boolean;
}) {
  const navigate = useNavigate();
  const load = useServerFn(listExpenses);
  const loadGaps = useServerFn(listExpenseReceiptGaps);
  const del = useServerFn(deleteExpense);
  const [rows, setRows] = useState<Expense[]>([]);
  const [gaps, setGaps] = useState<ExpenseReceiptGapsResult | null>(null);
  const [gapError, setGapError] = useState<string | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [missingOnly, setMissingOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [vehicleFilter, setVehicleFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const showGaps = receiptGaps && missingOnly;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (showGaps) {
        const window = easternGapWindow(gapPeriod(period), new Date());
        if (!window) {
          setGapError(MISSING_RECEIPTS_UNREAD);
          setLedgerError(null);
          setGaps(null);
          setRows([]);
          toast.error(MISSING_RECEIPTS_UNREAD);
          return;
        }
        const res = await loadGaps({
          data: {
            category: categoryFilter,
            vehicleId: vehicleFilter === "all" ? undefined : vehicleFilter,
            from: window.from ?? undefined,
            to: window.to ?? undefined,
          },
        });
        setGapError(null);
        setLedgerError(null);
        setGaps(res);
        setRows([]);
      } else if (receiptGaps) {
        const bounds = easternLedgerRange(gapPeriod(period), new Date());
        if (!bounds) {
          setLedgerError("Could not load expenses.");
          setGapError(null);
          setGaps(null);
          setRows([]);
          toast.error("Could not load expenses.");
          return;
        }
        const res = await load({
          data: {
            vehicleId: vehicleFilter === "all" ? undefined : vehicleFilter,
            category: categoryFilter,
            from: bounds.from ?? undefined,
            to: bounds.to ?? undefined,
          },
        });
        setLedgerError(null);
        setGapError(null);
        setGaps(null);
        setRows(res);
      } else {
        const res = await load({
          data: {
            vehicleId: vehicleFilter === "all" ? undefined : vehicleFilter,
            category: categoryFilter,
            from: from ?? undefined,
            to: to ?? undefined,
          },
        });
        setRows(res);
      }
    } catch {
      if (showGaps) {
        setGapError(MISSING_RECEIPTS_UNREAD);
        setLedgerError(null);
        setGaps(null);
        setRows([]);
        toast.error(MISSING_RECEIPTS_UNREAD);
      } else if (receiptGaps) {
        setLedgerError("Could not load expenses.");
        setGapError(null);
        setGaps(null);
        setRows([]);
        toast.error("Could not load expenses.");
      } else {
        toast.error("Could not load expenses.");
      }
    } finally {
      setLoading(false);
    }
  }, [load, loadGaps, showGaps, receiptGaps, period, vehicleFilter, categoryFilter, from, to]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const onChange = () => void refresh();
    window.addEventListener(EXPENSES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(EXPENSES_CHANGED_EVENT, onChange);
  }, [refresh]);

  const total = rows.reduce((s, r) => s + r.amount, 0);
  const gapRows = gaps?.status === "ready" ? gaps.rows : [];
  const gapSort = useTableSort(gapRows, {
    date: { kind: "date", get: (row) => row.incurredOn },
    vehicle: { kind: "text", get: (row) => vehicleSortText({ label: row.vehicleLabel }) },
    category: { kind: "text", get: (row) => categoryLabel(row.category) },
    description: { kind: "text", get: (row) => row.description },
    amount: { kind: "number", firstDir: "desc", get: (row) => row.amountText },
  });
  const ledgerSort = useTableSort(rows, {
    date: { kind: "date", get: (r) => r.incurred_on },
    vehicle: { kind: "text", get: (r) => vehicleSortText({ label: r.vehicle_label, plate: r.vehicle_plate, vin: r.vehicle_vin }) },
    category: { kind: "text", get: (r) => EXPENSE_CATEGORIES.find((c) => c.value === r.category)?.label ?? categoryLabel(r.category) },
    description: { kind: "text", get: (r) => r.description },
    amount: { kind: "number", firstDir: "desc", get: (r) => r.amount },
  });

  async function onDelete(r: Expense) {
    if (!confirm(`Delete this ${r.category} expense of ${money2(r.amount)}?\n\n${expenseDescriptionDisplay(r)}`)) return;
    await del({ data: { id: r.id } });
    toast.success("Deleted");
    notifyExpensesChanged(r.id);
  }

  return (
    <div className="space-y-4 max-lg:min-w-0">
      <div className="flex items-center gap-2 flex-wrap max-lg:flex-col max-lg:items-stretch">
        <div className="min-w-[14rem] max-lg:w-full">
          <VehicleCombobox
            vehicles={vehicles}
            value={vehicleFilter === "all" ? null : vehicleFilter}
            onChange={(id) => setVehicleFilter(id ?? "all")}
            placeholder="All Vehicles"
            noneLabel="All Vehicles"
            aria-label="Filter By Vehicle"
          />
        </div>
        <AppSelect aria-label="Category Filter"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-border bg-white px-3 py-2 text-sm max-lg:w-full max-lg:min-w-0"
        >
          <option value="all">All Categories</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </AppSelect>
        {receiptGaps && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={missingOnly}
              onChange={(event) => setMissingOnly(event.target.checked)}
            />
            Missing Receipt
          </label>
        )}
        {gapError || ledgerError ? null : (
          <span className="text-sm text-muted-foreground">
            {showGaps && gaps?.status === "ready"
              ? `${gaps.total} Missing ${gaps.total === 1 ? "Receipt" : "Receipts"}`
              : `${rows.length} item(s) · ${money2(total)}`}
          </span>
        )}
      </div>

      {showGaps && gaps?.status === "ready" && gaps.counts.length > 0 && (
        <ul className="text-sm text-muted-foreground">
          {gaps.counts.map((count) => (
            <li key={`${count.month}-${count.category}`}>
              {monthLabel(count.month)} · {categoryLabel(count.category)} · {count.count}
            </li>
          ))}
        </ul>
      )}
      {showGaps && gaps?.status === "capped" && (
        <p className="text-sm text-muted-foreground">{gaps.reason}</p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : showGaps && gapError ? (
        <p className="text-sm text-muted-foreground">{gapError}</p>
      ) : showGaps && gaps?.status === "ready" && gaps.rows.length > 0 ? (
        <AdminTableScroll className="rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-[#FAFAFB] text-left">
              <tr>
                <SortableColumnHeader label="Date" className="px-4 py-2.5 font-medium" {...gapSort.header("date")} />
                <SortableColumnHeader label="Vehicle" className="px-4 py-2.5 font-medium" {...gapSort.header("vehicle")} />
                <SortableColumnHeader label="Category" className="px-4 py-2.5 font-medium" {...gapSort.header("category")} />
                <SortableColumnHeader label="Description" className="px-4 py-2.5 font-medium" {...gapSort.header("description")} />
                <SortableColumnHeader label="Amount" align="right" className="px-4 py-2.5 font-medium text-right" {...gapSort.header("amount")} />
                <th className="px-4 py-2.5 font-medium">Receipt</th>
              </tr>
            </thead>
            <tbody>
              {gapSort.rows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {/^\d{4}-\d{2}-\d{2}$/.test(row.incurredOn) ? fmtDate(row.incurredOn + "T00:00:00") : "Unknown"}
                  </td>
                  <td className="px-4 py-3">{row.vehicleId ? <LinkedVehicleCell vehicleId={row.vehicleId} fallback={{ label: row.vehicleLabel }} /> : row.vehicleLabel}</td>
                  <td className="px-4 py-3">{categoryLabel(row.category)}</td>
                  <td className="px-4 py-3">{expenseDescriptionDisplay(row)}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{row.amountText}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">Missing</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminTableScroll>
      ) : showGaps && gaps?.status === "capped" ? null : showGaps && gaps?.status === "ready" && gaps.rows.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6" strokeWidth={1.75} />}
          title="No Missing Receipts"
          hint="Every expense in this period has a receipt on file."
        />
      ) : showGaps ? (
        <p className="text-sm text-muted-foreground">{MISSING_RECEIPTS_UNREAD}</p>
      ) : ledgerError ? (
        <p className="text-sm text-muted-foreground">{ledgerError}</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6" strokeWidth={1.75} />}
          title="No Expenses Recorded"
          hint="Log registration, insurance, repairs, cleaning and anything else a car costs — attach the receipt while you have it."
        />
      ) : (
        <AdminTableScroll className="max-lg:min-w-0 rounded-xl border border-border">
          <table className="w-full text-sm max-lg:min-w-[56rem]">
            <thead className="bg-[#FAFAFB] text-left">
              <tr>
                <SortableColumnHeader label="Date" className="px-4 py-2.5 font-medium" {...ledgerSort.header("date")} />
                <SortableColumnHeader label="Vehicle" className="px-4 py-2.5 font-medium" {...ledgerSort.header("vehicle")} />
                <SortableColumnHeader label="Category" className="px-4 py-2.5 font-medium" {...ledgerSort.header("category")} />
                <SortableColumnHeader label="Description" className="px-4 py-2.5 font-medium" {...ledgerSort.header("description")} />
                <SortableColumnHeader label="Amount" align="right" className="px-4 py-2.5 font-medium text-right" {...ledgerSort.header("amount")} />
                <th className="px-4 py-2.5 font-medium">Receipt</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {ledgerSort.rows.map((r) => (
                <tr key={r.id} {...rowNav(navigate, r.vehicle_id ? { tab: "vehicles", id: r.vehicle_id } : null, "border-t border-border")}>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {fmtDate(r.incurred_on + "T00:00:00")}
                  </td>
                  <td className="px-4 py-3"><LinkedVehicleCell vehicleId={r.vehicle_id} fallback={{ label: r.vehicle_label, plate: r.vehicle_plate, vin: r.vehicle_vin }} /></td>
                  <td className="px-4 py-3 max-lg:whitespace-nowrap">
                    {EXPENSE_CATEGORIES.find((c) => c.value === r.category)?.label ?? categoryLabel(r.category)}
                  </td>
                  <td className="px-4 py-3">
                    {expenseDescriptionDisplay(r)}
                    {r.vendor_name && (
                      <span className="block text-xs text-muted-foreground">{expenseVendorDisplay(r, r.vendor_name)}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{money2(r.amount)}</td>
                  <td className="px-4 py-3">
                    {r.receipt_url ? (
                      <a
                        href={r.receipt_url}
                        target="_blank"
                        rel="noreferrer"
                        title={expenseInsuranceText(r, r.receipt_name) ?? "Receipt"}
                        data-testid="expense-receipt-link"
                        className="inline-flex items-center gap-1.5 text-xs text-[#D03020] underline"
                      >
                        {isImageReceipt(r.receipt_mime, r.receipt_name) ? (
                          <ExpenseReceiptThumb url={r.receipt_url} />
                        ) : (
                          <Paperclip className="w-3.5 h-3.5" />
                        )}
                        View
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button type="button" onClick={() => setEditing(r)} aria-label="Edit Expense" title="Edit" data-testid="expense-edit" className="mr-3 text-muted-foreground hover:text-[#111114]">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => onDelete(r)} aria-label="Delete Expense" title="Delete" className="text-muted-foreground hover:text-[#D03020]">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </AdminTableScroll>
      )}

      {editing && (
        <ExpenseForm
          key={editing.id}
          vehicles={vehicles}
          expense={editing}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)}
        />
      )}
    </div>
  );
}


export function gapPeriod(id: string): "this_month" | "last_3" | "last_12" | "all" {
  if (id === "1") return "this_month";
  if (id === "12") return "last_12";
  if (id === "all") return "all";
  return "last_3";
}

function categoryLabel(value: string): string {
  return EXPENSE_CATEGORIES.find((item) => item.value === value)?.label ?? formatStatusLabel(value.replace(/_/g, " "));
}

// ------------------------------------------------------------------ form

export function ExpenseForm({
  vehicles,
  expense,
  onClose,
  onSaved,
  embedded = false,
}: {
  vehicles: VehicleOption[];
  /** Set to edit an existing row; omit to record a new one. */
  expense?: Expense | null;
  onClose: () => void;
  onSaved: () => void;
  /** Render inside another modal (Accounting > Add Expense) instead of its own overlay. */
  embedded?: boolean;
}) {
  const save = useServerFn(createExpense);
  const update = useServerFn(updateExpense);
  const editing = !!expense;
  const [vehicleId, setVehicleId] = useState(expense?.vehicle_id ?? vehicles[0]?.id ?? "");
  const [category, setCategory] = useState(expense?.category ?? "maintenance");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "");
  const [incurredOn, setIncurredOn] = useState(() => expense?.incurred_on ?? etToday());
  const [reference, setReference] = useState(expense?.reference ?? "");
  const [paymentMethod, setPaymentMethod] = useState(expense?.payment_method ?? "");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [isRecurring, setIsRecurring] = useState(expense?.is_recurring ?? false);

  // The receipt on file when editing; a new upload or Remove replaces it on save.
  const [receipt, setReceipt] = useState<{ path: string; name: string; mime: string } | null>(
    expense?.receipt_path ? { path: expense.receipt_path, name: expense.receipt_name ?? "Receipt", mime: expense.receipt_mime ?? "" } : null,
  );
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleReceipt(file: File, onProgress: (pct: number) => void) {
    setUploading(true);
    try {
      onProgress(10);
      // Same shape as every other upload in the app: unique key, never an
      // overwrite, so two receipts in the same second cannot collide.
      const path = expenseReceiptPath(vehicleId, file.name);
      const { error } = await supabase.storage
        .from(EXPENSE_RECEIPT_BUCKET)
        .upload(path, file, { contentType: file.type || undefined });
      if (error) throw error;
      onProgress(90);
      setReceipt({ path, name: file.name, mime: file.type || "application/octet-stream" });
      setUploaded((xs) => [...xs, path]);
      toast.success("Receipt attached");
    } catch (e: any) {
      console.error("[receipt] upload failed", e);
      toast.error("Could not upload that receipt. Check you have Manager access.");
      throw e;
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(amount);
    if (!vehicleId) return toast.error("Pick a vehicle");
    if (!description.trim()) return toast.error("Add a description");
    if (!Number.isFinite(amt) || amt < 0) return toast.error("Enter a valid amount");

    setSaving(true);
    try {
      if (expense) {
        const receiptChanged = (receipt?.path ?? null) !== (expense.receipt_path ?? null);
        const res = await update({
          data: {
            id: expense.id,
            category: category as any,
            description: description.trim(),
            amount: amt,
            incurredOn,
            reference: reference.trim() || null,
            paymentMethod: paymentMethod.trim() || null,
            notes: notes.trim() || null,
            isRecurring,
            ...(receiptChanged ? { receiptPath: receipt?.path ?? null, receiptName: receipt?.name ?? null, receiptMime: receipt?.mime ?? null } : {}),
          },
        });
        if (!res.ok) return toast.error(res.error);
        // Uploads replaced before saving point at nothing; clear them.
        const orphans = uploaded.filter((p) => p !== receipt?.path);
        if (orphans.length) void supabase.storage.from(EXPENSE_RECEIPT_BUCKET).remove(orphans);
        toast.success("Expense Updated");
        notifyExpensesChanged(expense.id);
        onSaved();
        return;
      }
      const res = await save({
        data: {
          vehicleId,
          category: category as any,
          description: description.trim(),
          amount: amt,
          incurredOn,
          reference: reference.trim() || null,
          paymentMethod: paymentMethod.trim() || null,
          notes: notes.trim() || null,
          isRecurring,
          receiptPath: receipt?.path ?? null,
          receiptName: receipt?.name ?? null,
          receiptMime: receipt?.mime ?? null,
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success("Expense recorded");
      notifyExpensesChanged();
      onSaved();
    } catch (e: any) {
      toast.error(e?.message === "Forbidden" ? "Expenses are Manager-only." : "Could not save the expense.");
    } finally {
      setSaving(false);
    }
  }

  const body = (
      <form onSubmit={submit} className={embedded ? "space-y-3" : "bg-white rounded-xl p-6 max-w-lg w-full space-y-3 my-8 max-lg:min-w-0"}>
        {embedded ? null : (
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{editing ? "Edit Expense" : "Add Expense"}</h3>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        )}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 max-lg:min-w-0">
          <Field label="Vehicle" full>
            {editing ? (
              <div className="rounded-lg border border-border bg-[#FAFAFB] px-3 py-2" data-testid="expense-edit-vehicle">
                <LinkedVehicleCell vehicleId={vehicleId} size="sm" fallback={{ label: expense?.vehicle_label ?? null, plate: expense?.vehicle_plate, vin: expense?.vehicle_vin }} />
              </div>
            ) : (
              <VehicleCombobox
                vehicles={vehicles}
                value={vehicleId || null}
                onChange={(id) => setVehicleId(id ?? "")}
                allowNone={false}
                aria-label="Vehicle"
              />
            )}
          </Field>

          <Field label="Category">
            <AppSelect aria-label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm max-lg:min-w-0"
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </AppSelect>
          </Field>

          <Field label="Amount ($)">
            <input
              type="number"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>

          <Field label="Description" full>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Annual tag renewal"
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>

          <Field label="Date">
            <DatePickerInput
              type="date"
              value={incurredOn}
              onChange={(e) => setIncurredOn(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>

          <Field label="Invoice / Reference">
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>

          <Field label="Paid With">
            <input
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              placeholder="Card, ACH, cash…"
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>

          <Field label="Notes" full>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-border px-3 py-2 text-sm max-lg:min-w-0"
            />
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} />
          This Repeats (Insurance, Finance Payment)
        </label>

        <div>
          <MicroLabel>Receipt</MicroLabel>
          {receipt ? (
            <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm" data-testid="expense-receipt-current">
              <span className="inline-flex min-w-0 items-center gap-2">
                <Paperclip className="w-3.5 h-3.5 shrink-0" />
                {expense?.receipt_url && receipt.path === expense.receipt_path ? (
                  <a href={expense.receipt_url} target="_blank" rel="noreferrer" className="truncate text-[#D03020] underline">{receipt.name}</a>
                ) : (
                  <span className="truncate">{receipt.name}</span>
                )}
              </span>
              <button type="button" onClick={() => setReceipt(null)} disabled={saving || uploading} className="shrink-0 text-xs text-muted-foreground hover:text-[#D03020]">
                Remove
              </button>
            </div>
          ) : null}
          <FileUploader
            className="mt-1"
            variant="zone"
            title="Drop The Receipt Here"
            label={receipt ? "Replace Receipt" : "Attach Receipt"}
            hint="Photo or PDF, up to 10 MB"
            context={`${vehicles.find((v) => v.id === vehicleId)?.label ?? "Expense"} · Receipt`}
            accept="image/*,application/pdf"
            maxBytes={10 * 1024 * 1024}
            camera
            disabled={saving}
            upload={(file, { onProgress }) => handleReceipt(file, onProgress)}
          />
        </div>

        <button
          disabled={saving || uploading}
          className="w-full rounded-lg bg-real-red text-white py-2.5 text-sm font-medium disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
  );
  if (embedded) return body;
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
      {body}
    </div>
  );
}

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <div className={full ? "lg:col-span-2 max-lg:min-w-0" : "max-lg:min-w-0"}>
      <label className="block text-xs font-medium text-muted-foreground mb-1">{label}</label>
      {children}
    </div>
  );
}
