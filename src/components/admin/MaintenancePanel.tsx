import { AppSelect } from "@/components/ui/app-select";
import { STATUS_TEXT } from "@/lib/status-colors";
import { useNavigate } from "@tanstack/react-router";
import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { rowNav } from "@/lib/row-click";
import { useEffect, useState } from "react";
import { LinkedVehicleCell } from "./VehicleCell";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { FleetServiceCenter } from "./FleetServiceCenter";
import { OilChangePhotoReminders } from "./OilChangePhotoNotice";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Wrench, Plus, X, AlertTriangle, Clock, Gauge, Check } from "lucide-react";
import { AdminTableScroll } from "./AdminTableScroll";
import { StatusPill, EmptyState, SegmentedTabs, segmentedTabClass } from "./ui";
import { fmtDate } from "@/lib/date-format";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type Row = {
  id: string;
  vehicle_id: string;
  item: string;
  category: string;
  status: string;
  due_date: string | null;
  total_cost: number;
  notes: string | null;
  created_at: string;
};

type VehicleLite = {
  id: string;
  unit_number?: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  license_plate?: string | null;
  vin?: string | null;
  status: string | null;
  current_odometer: number | null;
  last_oil_change_miles: number | null;
  oil_interval_miles: number | null;
  last_tire_date: string | null;
  last_brake_inspection_date: string | null;
};

function monthsSince(iso: string | null): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / (1000 * 60 * 60 * 24 * 30.44);
}

export function computeDueReasons(v: VehicleLite): string[] {
  const reasons: string[] = [];
  const cur = v.current_odometer ?? null;
  const last = v.last_oil_change_miles ?? null;
  const interval = v.oil_interval_miles ?? 5000;
  // Guardrail: only count as Due when real interval data exists.
  if (cur != null && cur > 0 && last != null && cur - last >= interval) {
    reasons.push(`Oil Change (+${(cur - last).toLocaleString()} mi)`);
  }
  if (v.last_tire_date) {
    const tireMonths = monthsSince(v.last_tire_date);
    if (tireMonths != null && tireMonths >= 12) reasons.push("Tires 12+ Mo");
  }
  if (v.last_brake_inspection_date) {
    const brakeMonths = monthsSince(v.last_brake_inspection_date);
    if (brakeMonths != null && brakeMonths >= 12) reasons.push("Brake Inspection 12+ Mo");
  }
  return reasons;
}

export function needsOdometer(v: VehicleLite): boolean {
  return v.current_odometer == null || v.current_odometer <= 0;
}

export function recordCount(n: number): string {
  return n === 1 ? "1 Record" : `${n} Records`;
}

/** A recorded cost, or an em dash when nothing was entered. */
export function serviceCost(amount: number | null | undefined): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n === 0) return "—";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const CATEGORY_LABEL: Record<string, string> = {
  routine: "Routine",
  repair: "Repair",
  recall: "Recall",
  inspection: "Inspection",
};

const SERVICE_STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  in_progress: "In Progress",
  completed: "Completed",
};

function categoryLabel(category: string | null | undefined): string {
  if (!category) return "—";
  return CATEGORY_LABEL[category] ?? category;
}

export function MaintenancePanel({
  autoOpenAdd = false,
  preview,
}: {
  autoOpenAdd?: boolean;
  /** Skip the server read and render these rows. The layout test uses this. */
  preview?: { rows: Row[]; vehicles: VehicleLite[] };
} = {}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>(preview?.rows ?? []);
  const [vehicles, setVehicles] = useState<VehicleLite[]>(preview?.vehicles ?? []);
  const [loading, setLoading] = useState(!preview);
  const [statusFilter, setStatusFilter] = useAdminSearchState<string>("filter", "all");
  const [showForm, setShowForm] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [odoDrafts, setOdoDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    const [m, v] = await Promise.all([
      supabase.from("maintenance_records").select("*").order("created_at", { ascending: false }),
      supabase
        .from("vehicles")
        .select(
          "id, unit_number, year, make, model, license_plate, vin, status, current_odometer, last_oil_change_miles, oil_interval_miles, last_tire_date, last_brake_inspection_date",
        )
        .order("created_at", { ascending: false }),
    ]);
    if (m.error) toast.error(m.error.message);
    setRows((m.data as any) ?? []);
    setVehicles(((v.data as any) ?? []).filter((row: { status?: string | null }) => String(row.status ?? "").toLowerCase() !== "retired" && String(row.status ?? "").toLowerCase() !== "archived"));
    setLoading(false);
  }
  useEffect(() => {
    if (!preview) load();
  }, []);

  const downVehicles = vehicles.filter((v) => v.status === "maintenance");
  const dueVehicles = vehicles
    .filter((v) => v.status !== "maintenance")
    .map((v) => ({ v, reasons: computeDueReasons(v) }))
    .filter((x) => x.reasons.length > 0);
  const needsOdoVehicles = vehicles.filter((v) => v.status !== "maintenance" && needsOdometer(v));

  let filtered = rows;
  if (statusFilter === "scheduled") filtered = rows.filter((r) => r.status === "scheduled");
  else if (statusFilter === "in_shop") filtered = rows.filter((r) => r.status === "in_progress");
  else if (statusFilter === "down" || statusFilter === "due" || statusFilter === "needs_odo")
    filtered = [];
  const vehicleFallback = (v: VehicleLite) => ({
    year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin, unitNumber: v.unit_number,
  });
  const sortedRecords = useTableSort(filtered, {
    vehicle: {
      kind: "text",
      get: (row) => {
        const vehicle = vehicles.find((item) => item.id === row.vehicle_id);
        return vehicle
          ? vehicleSortText({ year: vehicle.year, make: vehicle.make, model: vehicle.model, plate: vehicle.license_plate, vin: vehicle.vin, unitNumber: vehicle.unit_number })
          : "";
      },
    },
    status: { kind: "status", get: (row) => SERVICE_STATUS_LABEL[row.status] ?? row.status },
    item: { kind: "text", get: (row) => row.item },
    category: { kind: "status", get: (row) => (row.category ? CATEGORY_LABEL[row.category] ?? row.category : null) },
    due: { kind: "date", get: (row) => row.due_date },
    cost: {
      kind: "number",
      firstDir: "desc",
      get: (row) => {
        const amount = Number(row.total_cost);
        return Number.isFinite(amount) && amount !== 0 ? amount : null;
      },
    },
    notes: { kind: "text", get: (row) => row.notes },
  });

  async function updateStatus(id: string, status: string) {
    const { error } = await supabase.from("maintenance_records").update({ status }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Updated");
    load();
  }

  async function saveOdometer(vehicleId: string) {
    const raw = odoDrafts[vehicleId];
    const val = Number(String(raw ?? "").replace(/[^\d]/g, ""));
    if (!val || val <= 0) return toast.error("Enter a valid odometer");
    setSavingId(vehicleId);
    const { error } = await supabase
      .from("vehicles")
      .update({ current_odometer: val })
      .eq("id", vehicleId);
    setSavingId(null);
    if (error) return toast.error(error.message);
    toast.success("Odometer saved");
    setOdoDrafts((d) => {
      const n = { ...d };
      delete n[vehicleId];
      return n;
    });
    load();
  }

  return (
    <div className="space-y-6">
      <FleetServiceCenter autoOpenAdd={autoOpenAdd} />

      <div className="admin-sticky-bar flex flex-wrap items-center gap-2 pb-2">
        <SegmentedTabs label="Service Status">
          {[
            {
              id: "all",
              label: "All",
              count: rows.length + downVehicles.length + dueVehicles.length,
            },
            { id: "down", label: "Down", count: downVehicles.length },
            { id: "due", label: "Due", count: dueVehicles.length },
            { id: "needs_odo", label: "Needs Odometer", count: needsOdoVehicles.length },
            {
              id: "scheduled",
              label: "Scheduled",
              count: rows.filter((r) => r.status === "scheduled").length,
            },
            {
              id: "in_shop",
              label: "In Shop",
              count: rows.filter((r) => r.status === "in_progress").length,
            },
          ].map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={statusFilter === s.id}
              onClick={() => setStatusFilter(s.id)}
              className={segmentedTabClass(statusFilter === s.id)}
            >
              {s.label} <span className="tabular-nums text-[#9A9AA3]">({s.count})</span>
            </button>
          ))}
        </SegmentedTabs>
        <button
          type="button"
          onClick={() => setBulkMode((b) => !b)}
          className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium ${
            bulkMode
              ? "border-[#111114] bg-[#111114] text-white"
              : "border-[#EDEDF0] bg-white text-[#55555E] hover:border-[#D6D6DB]"
          }`}
        >
          <Gauge className="w-3.5 h-3.5" /> {bulkMode ? "Done" : "Log Odometer"}
        </button>
      </div>

      {bulkMode && (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white">
          <header className="px-5 py-3 border-b border-[#EDEDF0] flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#111114]" />
            <div className="text-[13px] font-semibold text-[#111114]">Bulk Odometer Entry</div>
            <div className="text-[11px] text-[#9A9AA3]">
              Type mileage per vehicle and press Save
            </div>
          </header>
          <ul className="divide-y divide-[#F4F4F6] max-h-[520px] overflow-auto">
            {vehicles.map((v) => (
              <li key={v.id} {...rowNav(navigate, { tab: "vehicles", id: v.id }, "px-5 py-2.5 flex items-center gap-3")}>
                <div className="text-[13px] text-[#111114] flex-1 truncate">
                  {`${v.year ?? ""} ${v.make ?? ""} ${v.model ?? ""}`.trim() || v.id.slice(0, 8)}
                </div>
                <div className="text-[11px] text-[#9A9AA3] tabular-nums w-24 text-right">
                  {v.current_odometer ? `${v.current_odometer.toLocaleString()} mi` : "—"}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="New Reading"
                  value={odoDrafts[v.id] ?? ""}
                  onChange={(e) => setOdoDrafts((d) => ({ ...d, [v.id]: e.target.value }))}
                  className="w-32 rounded-md border border-[#EDEDF0] px-2 py-1 text-[12px] tabular-nums focus:outline-none focus:border-[#111114]"
                />
                <button
                  onClick={() => saveOdometer(v.id)}
                  disabled={savingId === v.id || !odoDrafts[v.id]}
                  className="inline-flex items-center gap-1 rounded-md bg-[#111114] text-white px-2.5 py-1 text-[11px] font-medium hover:opacity-90 disabled:opacity-40"
                >
                  <Check className="w-3 h-3" /> {savingId === v.id ? "…" : "Save"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(statusFilter === "all" || statusFilter === "down") && downVehicles.length > 0 && (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white">
          <header className="px-5 py-3 border-b border-[#EDEDF0] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D03020]" />
            <div className="text-[13px] font-semibold text-[#111114]">
              Down ({downVehicles.length})
            </div>
            <div className="text-[11px] text-[#9A9AA3]">Currently Out Of Service</div>
          </header>
          <ul className="divide-y divide-[#F4F4F6]">
            {downVehicles.map((v) => (
              <li key={v.id} {...rowNav(navigate, { tab: "vehicles", id: v.id }, "px-5 py-2.5 flex items-center gap-3")}>
                <div className="min-w-0 flex-1">
                  <LinkedVehicleCell vehicleId={v.id} size="sm" fallback={vehicleFallback(v)} />
                </div>
                <StatusPill tone="red">Maintenance</StatusPill>
                <div className="text-[11px] text-[#9A9AA3] tabular-nums">
                  {v.current_odometer?.toLocaleString() ?? "—"} mi
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(statusFilter === "all" || statusFilter === "due") && dueVehicles.length > 0 && (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white">
          <header className="px-5 py-3 border-b border-[#EDEDF0] flex items-center gap-2">
            <Clock className="w-4 h-4" style={{ color: STATUS_TEXT.yellow }} />
            <div className="text-[13px] font-semibold text-[#111114]">
              Due ({dueVehicles.length})
            </div>
            <div className="text-[11px] text-[#9A9AA3]">Routine Service Overdue</div>
          </header>
          <ul className="divide-y divide-[#F4F4F6]">
            {dueVehicles.map(({ v, reasons }) => (
              <li key={v.id} {...rowNav(navigate, { tab: "vehicles", id: v.id }, "px-5 py-2.5 flex items-center gap-3 flex-wrap")}>
                <div className="min-w-0 flex-1 sm:min-w-[180px]">
                  <LinkedVehicleCell vehicleId={v.id} size="sm" fallback={vehicleFallback(v)} />
                </div>
                {reasons.map((r) => (
                  <StatusPill key={r} tone="amber">
                    {r}
                  </StatusPill>
                ))}
                <div className="text-[11px] text-[#9A9AA3] tabular-nums">
                  {v.current_odometer?.toLocaleString() ?? "—"} mi
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(statusFilter === "all" || statusFilter === "needs_odo") && needsOdoVehicles.length > 0 && (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white">
          <header className="px-5 py-3 border-b border-[#EDEDF0] flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#9A9AA3]" />
            <div className="text-[13px] font-semibold text-[#111114]">
              Needs Odometer ({needsOdoVehicles.length})
            </div>
            <div className="text-[11px] text-[#9A9AA3]">
              Missing Reading — Not Counted Toward Due
            </div>
          </header>
          <ul className="divide-y divide-[#F4F4F6]">
            {needsOdoVehicles.map((v) => (
              <li key={v.id} {...rowNav(navigate, { tab: "vehicles", id: v.id }, "px-5 py-2.5 flex items-center gap-3")}>
                <div className="min-w-0 flex-1">
                  <LinkedVehicleCell vehicleId={v.id} size="sm" fallback={vehicleFallback(v)} />
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Log Reading"
                  value={odoDrafts[v.id] ?? ""}
                  onChange={(e) => setOdoDrafts((d) => ({ ...d, [v.id]: e.target.value }))}
                  className="w-32 rounded-md border border-[#EDEDF0] px-2 py-1 text-[12px] tabular-nums focus:outline-none focus:border-[#111114]"
                />
                <button
                  onClick={() => saveOdometer(v.id)}
                  disabled={savingId === v.id || !odoDrafts[v.id]}
                  className="inline-flex items-center gap-1 rounded-md bg-[#111114] text-white px-2.5 py-1 text-[11px] font-medium hover:opacity-90 disabled:opacity-40"
                >
                  <Check className="w-3 h-3" /> Save
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {statusFilter === "needs_odo" && <OilChangePhotoReminders />}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="text-sm text-muted-foreground">{recordCount(filtered.length)}</div>
        <button
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#EDEDF0] bg-white px-4 py-2 text-sm font-medium text-[#111114] hover:bg-[#FAFAFB]"
        >
          <Plus className="w-4 h-4" /> New Record
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Wrench className="w-6 h-6" strokeWidth={1.75} />}
          title="No Service Records Yet"
          hint="Log a service item or odometer reading to start tracking vehicle upkeep."
        />
      ) : (
        <AdminTableScroll className="rounded-2xl border border-[#EDEDF0] bg-white">
          <table className="w-full table-fixed text-left text-sm" data-testid="service-records-table">
            <thead className="bg-[#FAFAFB] text-[11px] font-semibold text-[#55555E]">
              <tr>
                <SortableColumnHeader label="Vehicle" className="w-[22%] px-3 py-2" {...sortedRecords.header("vehicle")} />
                <SortableColumnHeader label="Status" className="w-[16%] px-3 py-2" {...sortedRecords.header("status")} />
                <SortableColumnHeader label="Item" className="w-[14%] px-3 py-2" {...sortedRecords.header("item")} />
                <SortableColumnHeader label="Category" className="w-[12%] px-3 py-2" {...sortedRecords.header("category")} />
                <SortableColumnHeader label="Due" className="w-[12%] px-3 py-2" {...sortedRecords.header("due")} />
                <SortableColumnHeader label="Cost" className="w-[10%] px-3 py-2" {...sortedRecords.header("cost")} />
                <SortableColumnHeader label="Notes" className="w-[14%] px-3 py-2" {...sortedRecords.header("notes")} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedRecords.rows.map((r) => (
                <tr key={r.id} {...rowNav(navigate, r.vehicle_id ? { tab: "vehicles", id: r.vehicle_id } : null)}>
                  <td className="px-3 py-2">
                    {(() => {
                      const v = vehicles.find((x) => x.id === r.vehicle_id);
                      return <LinkedVehicleCell vehicleId={r.vehicle_id} size="sm" fallback={v ? vehicleFallback(v) : undefined} />;
                    })()}
                  </td>
                  <td className="min-w-0 px-3 py-2">
                    <AppSelect aria-label="Maintenance Status"
                      value={r.status}
                      onChange={(e) => updateStatus(r.id, e.target.value)}
                      className="h-8 w-full max-w-full rounded border border-border bg-white px-2 py-1 text-xs"
                    >
                      <option value="scheduled">Scheduled</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                    </AppSelect>
                  </td>
                  <td className="px-3 py-2"><span className="block truncate">{r.item}</span></td>
                  <td className="px-3 py-2">{categoryLabel(r.category)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.due_date ? fmtDate(r.due_date) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{serviceCost(r.total_cost)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground"><span className="block break-words">{r.notes}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminTableScroll>
      )}

      {showForm && (
        <NewMaintenanceForm
          vehicles={vehicles}
          onClose={() => setShowForm(false)}
          onCreated={() => {
            setShowForm(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function NewMaintenanceForm({
  vehicles,
  onClose,
  onCreated,
}: {
  vehicles: any[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [item, setItem] = useState("");
  const [category, setCategory] = useState("routine");
  const [dueDate, setDueDate] = useState("");
  const [cost, setCost] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicleId || !item) return toast.error("Vehicle and item are required");
    setSaving(true);
    const { error } = await supabase.from("maintenance_records").insert({
      vehicle_id: vehicleId,
      item,
      category,
      status: "scheduled",
      due_date: dueDate || null,
      total_cost: cost ? Number(cost) : 0,
      notes: notes || null,
    } as any);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success("Created");
    onCreated();
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-xl p-6 max-w-md w-full space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">New Maintenance Record</h3>
          <button type="button" onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <VehicleCombobox
          vehicles={vehicles as any}
          value={vehicleId || null}
          onChange={(id) => setVehicleId(id ?? "")}
          allowNone={false}
          aria-label="Vehicle"
        />
        <input
          value={item}
          onChange={(e) => setItem(e.target.value)}
          placeholder="Item (e.g. Oil Change)"
          className="w-full rounded border border-border px-3 py-2 text-sm"
        />
        <AppSelect aria-label="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full rounded border border-border bg-white px-3 py-2 text-sm"
        >
          <option value="routine">Routine</option>
          <option value="repair">Repair</option>
          <option value="recall">Recall</option>
          <option value="inspection">Inspection</option>
        </AppSelect>
        <DatePickerInput
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="w-full rounded border border-border px-3 py-2 text-sm"
        />
        <input
          type="number"
          step="0.01"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          placeholder="Cost ($)"
          className="w-full rounded border border-border px-3 py-2 text-sm"
        />
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notes"
          rows={2}
          className="w-full rounded border border-border px-3 py-2 text-sm"
        />
        <button
          disabled={saving}
          className="w-full rounded-lg bg-real-red text-white py-2 text-sm font-medium"
        >
          {saving ? "Saving…" : "Create"}
        </button>
      </form>
    </div>
  );
}
