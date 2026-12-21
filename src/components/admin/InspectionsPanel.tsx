import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { enumDisplayLabel, formatStatusLabel } from "@/lib/ui-display-labels";
import { rowOpenProps, ROW_OPEN_CLASS } from "@/lib/row-click";
import { AppSelect } from "@/components/ui/app-select";
import { useEffect, useMemo, useState } from "react";
import { LinkedVehicleCell } from "./VehicleCell";
import { useSearch } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { supabase } from "@/integrations/supabase/client";
import { TRIP_MEDIA_ACCEPT, TRIP_MEDIA_MAX_BYTES, tripMediaType } from "@/lib/trip-media";
import { toast } from "sonner";
import {
  Plus,
  X,
  ClipboardCheck,
  Check,
  Minus,
  AlertTriangle,
  Camera,
  Loader2,
  ArrowLeft,
  Car,
  Printer,
} from "lucide-react";
import { StatusPill, EmptyState, MicroLabel, countLabel } from "./ui";
import { FileUploader } from "@/components/FileUploader";
import {
  startInspection,
  getInspection,
  setInspectionItem,
  updateInspection,
  completeInspection,
  createConditionUploadUrl,
  confirmConditionUpload,
  CONDITION_ANGLES,
  type InspectionDetail,
} from "@/lib/inspections.functions";
import { inspectionReportHtml } from "@/lib/inspection-report";
import { fmtDateTime } from "@/lib/date-format";
import { roleLabel } from "@/lib/condition-photos";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { VEHICLE_COMBOBOX_SELECT, formatVehicleLabel } from "@/lib/vehicle-label";

type Row = {
  id: string;
  vehicle_id: string;
  inspection_type: string;
  status: string;
  odometer: number | null;
  inspector_name: string | null;
  started_at: string;
  completed_at: string | null;
};

type VehicleLite = {
  id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  unit_number?: string | null;
  license_plate: string | null;
  vin?: string | null;
  status?: string | null;
};
type Template = { id: string; name: string; inspection_type: string; is_active: boolean };

const FUEL_LEVELS = [
  { value: "empty", label: "E" },
  { value: "quarter", label: "1/4" },
  { value: "half", label: "1/2" },
  { value: "three_quarter", label: "3/4" },
  { value: "full", label: "F" },
];

export function InspectionsPanel() {
  // A readiness Fix arrives as /admin?tab=inspections&id=<vehicle>. Honour it:
  // without it this panel used to open Start Inspection on whichever vehicle
  // sorted first, which is how a pre-delivery inspection gets filed against
  // the wrong car. An id for a vehicle that is not in the list is ignored
  // rather than guessed at, and the server checks it again on submit.
  const search = useSearch({ strict: false }) as { id?: string };
  const fromVehicleId = typeof search?.id === "string" ? search.id : null;
  const [rows, setRows] = useState<Row[]>([]);
  const [vehicles, setVehicles] = useState<VehicleLite[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  // The open inspection (a saved record) survives refresh; the start form never does.
  const [openParam, setOpenParam] = useAdminSearchState<string>("inspection", "");
  const openId = openParam || null;
  const setOpenId = (id: string | null) => setOpenParam(id ?? "");
  /** Opened once per arrival, so closing the dialog does not reopen it. */
  const [autoOpened, setAutoOpened] = useState(false);

  async function load() {
    setLoading(true);
    const [i, v, t] = await Promise.all([
      supabase
        .from("inspections")
        .select(
          "id,vehicle_id,inspection_type,status,odometer,inspector_name,started_at,completed_at",
        )
        .order("started_at", { ascending: false })
        .limit(100),
      supabase.from("vehicles").select(VEHICLE_COMBOBOX_SELECT).order("make"),
      supabase
        .from("inspection_templates")
        .select("id,name,inspection_type,is_active")
        .eq("is_active", true)
        .order("name"),
    ]);
    if (i.error) toast.error(i.error.message);
    setRows((i.data as any) ?? []);
    setVehicles((v.data as any) ?? []);
    setTemplates((t.data as any) ?? []);
    setLoading(false);
  }
  useEffect(() => {
    load();
  }, []);

  const arrivedVehicle = fromVehicleId && vehicles.some((v) => v.id === fromVehicleId) ? fromVehicleId : null;
  useEffect(() => {
    if (arrivedVehicle && !autoOpened && !openId) {
      setAutoOpened(true);
      setStarting(true);
    }
  }, [arrivedVehicle, autoOpened, openId]);

  const vName = (id: string) => {
    const v = vehicles.find((x) => x.id === id);
    if (!v) return id.slice(0, 8);
    const base = [v.year, v.make, v.model].filter(Boolean).join(" ").trim();
    return formatVehicleLabel(v) || id.slice(0, 8);
  };

  if (openId) {
    return (
      <InspectionRunner
        id={openId}
        vehicleLabel={vName}
        onBack={() => {
          setOpenId(null);
          load();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="admin-sticky-bar flex items-center justify-between">
        <span className="text-sm text-muted-foreground">{countLabel(rows.length, "Inspection")}</span>
        <button
          onClick={() => setStarting(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium hover:opacity-90 transition-opacity duration-150"
        >
          <Plus className="w-4 h-4" /> Start Inspection
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="w-6 h-6" strokeWidth={1.75} />}
          title="No Inspections Yet"
          hint="Run a pre-delivery checklist before a vehicle goes out, and a return checklist when it comes back."
        />
      ) : (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white  overflow-hidden">
          <ul className="divide-y divide-[#EDEDF0]">
            {rows.map((r) => (
              <li key={r.id} className={`p-4 flex items-center justify-between gap-3 ${ROW_OPEN_CLASS}`} {...rowOpenProps(() => setOpenId(r.id))}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <LinkedVehicleCell vehicleId={r.vehicle_id} size="sm" fallback={(() => {
                      const v = vehicles.find((x) => x.id === r.vehicle_id);
                      return v
                        ? { year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin, unitNumber: v.unit_number, label: vName(r.vehicle_id) }
                        : { label: vName(r.vehicle_id) };
                    })()} />
                    <StatusPill
                      status={
                        r.status === "passed"
                          ? "active"
                          : r.status === "failed"
                            ? "overdue"
                            : "pending"
                      }
                    >
                      {r.status === "in_progress" ? "In progress" : r.status}
                    </StatusPill>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {enumDisplayLabel(r.inspection_type)}
                    {r.odometer ? ` · ${r.odometer.toLocaleString()} mi` : ""}
                    {r.inspector_name ? ` · ${r.inspector_name}` : ""} ·{" "}
                    {fmtDateTime(r.completed_at ?? r.started_at)}
                  </p>
                </div>
                <button
                  onClick={() => setOpenId(r.id)}
                  className="text-sm font-semibold text-[#D03020] shrink-0"
                >
                  {r.status === "in_progress" ? "Continue" : "View"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {starting ? (
        <StartForm
          vehicles={vehicles}
          templates={templates}
          initialVehicleId={arrivedVehicle}
          onClose={() => setStarting(false)}
          onStarted={(id) => {
            setStarting(false);
            setOpenId(id);
          }}
        />
      ) : null}
    </div>
  );
}

function StartForm({
  vehicles,
  templates,
  initialVehicleId,
  onClose,
  onStarted,
}: {
  vehicles: VehicleLite[];
  templates: Template[];
  /** The vehicle the operator came from, when a readiness Fix sent them here. */
  initialVehicleId?: string | null;
  onClose: () => void;
  onStarted: (id: string) => void;
}) {
  const start = useServerFn(startInspection);
  // Defaulting to vehicles[0] is only acceptable when nobody named a vehicle.
  const [vehicleId, setVehicleId] = useState(initialVehicleId ?? vehicles[0]?.id ?? "");
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [odometer, setOdometer] = useState("");
  const [busy, setBusy] = useState(false);

  async function go() {
    if (!vehicleId) return toast.error("Pick a vehicle.");
    if (!templateId) return toast.error("Pick a checklist.");
    setBusy(true);
    try {
      const odo = Number(odometer.replace(/[^\d]/g, ""));
      const res = await start({
        data: { vehicleId, templateId, odometer: odo > 0 ? odo : null },
      });
      toast.success("Inspection started");
      onStarted(res.id);
    } catch (e: any) {
      toast.error(e?.message ?? "Could not start inspection");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-[#EDEDF0]">
          <h3 className="font-semibold">Start Inspection</h3>
          <button onClick={onClose} className="text-[#55555E] hover:text-[#111114]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <MicroLabel>Vehicle</MicroLabel>
            <div className="mt-1.5">
              <VehicleCombobox
                vehicles={vehicles}
                value={vehicleId || null}
                onChange={(id) => setVehicleId(id ?? "")}
                allowNone={false}
                placeholder={vehicles.length ? "Select vehicle…" : "No vehicles"}
                disabled={vehicles.length === 0}
                aria-label="Vehicle"
              />
            </div>
          </div>
          <div>
            <MicroLabel>Checklist</MicroLabel>
            <AppSelect aria-label="Checklist"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm bg-white"
            >
              {templates.length === 0 ? <option value="">No Checklists</option> : null}
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </AppSelect>
          </div>
          <div>
            <MicroLabel>Odometer (Optional)</MicroLabel>
            <input
              value={odometer}
              onChange={(e) => setOdometer(e.target.value)}
              inputMode="numeric"
              placeholder="52,140"
              className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 p-4 border-t border-[#EDEDF0]">
          <button
            onClick={onClose}
            className="rounded-lg border border-[#EDEDF0] px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button
            onClick={go}
            disabled={busy}
            className="rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium disabled:opacity-40"
          >
            {busy ? "Starting…" : "Start"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Exported so a booking can run a handoff inspection without a second copy of
 * the checklist. Same component, same server functions — Bookings only brings
 * the rental and the vehicle with it.
 */
export function InspectionRunner({
  id,
  vehicleLabel,
  onBack,
}: {
  id: string;
  vehicleLabel: (vehicleId: string) => string;
  onBack: () => void;
}) {
  const fetchOne = useServerFn(getInspection);
  const setItem = useServerFn(setInspectionItem);
  const patch = useServerFn(updateInspection);
  const complete = useServerFn(completeInspection);

  const [data, setData] = useState<InspectionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await fetchOne({ data: { id } });
      setData(res);
    } catch (e: any) {
      toast.error(e?.message ?? "Could not load inspection");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [id]);

  const grouped = useMemo(() => {
    const map = new Map<string, InspectionDetail["items"]>();
    for (const it of data?.items ?? []) {
      const list = map.get(it.section) ?? [];
      list.push(it);
      map.set(it.section, list);
    }
    return Array.from(map.entries());
  }, [data]);

  const readOnly = data ? data.status !== "in_progress" : true;
  const pending = (data?.items ?? []).filter((i) => i.result === "pending").length;
  const failed = (data?.items ?? []).filter((i) => i.result === "fail");
  const criticalFails = failed.filter((i) => i.is_critical);

  async function mark(itemId: string, result: string) {
    if (readOnly) return;
    // Optimistic: the checklist has to feel instant on a phone in the lot.
    setData((p) =>
      p ? { ...p, items: p.items.map((i) => (i.id === itemId ? { ...i, result } : i)) } : p,
    );
    try {
      await setItem({ data: { itemId, result: result as any } });
    } catch (e: any) {
      toast.error(e?.message ?? "Could not save");
      load();
    }
  }

  async function finish() {
    setBusy(true);
    try {
      const res = await complete({ data: { id } });
      if (!res.ok) {
        toast.error(`${res.incomplete.length} item(s) still need a result.`);
      } else if (res.status === "failed") {
        toast.error(
          `Inspection failed: ${res.blockedBy.join(", ")}. Vehicle moved to maintenance.`,
        );
      } else {
        toast.success("Inspection passed — vehicle is cleared to go out.");
      }
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not complete inspection");
    } finally {
      setBusy(false);
    }
  }

  // The paper form of this same record: for a wet signature at the car, or a
  // copy that shows the renter's electronic sign-off. Nothing is saved.
  function printReport() {
    if (!data) return;
    const html = inspectionReportHtml(
      {
        inspectionType: data.inspection_type,
        status: data.status,
        vehicleLabel: vehicleLabel(data.vehicle_id),
        odometer: data.odometer,
        fuelLevel: data.fuel_level,
        exteriorNotes: data.exterior_notes,
        interiorNotes: data.interior_notes,
        notes: data.notes,
        inspectorName: data.inspector_name,
        startedAt: data.started_at,
        completedAt: data.completed_at,
        renterSignatureName: data.driver_signature_name,
        renterSignedAt: data.driver_signed_at,
        renterNotes: data.driver_notes,
        items: data.items,
        photoAngles: data.media.map((m) => m.angle),
        angles: CONDITION_ANGLES,
      },
      fmtDateTime,
    );
    const w = window.open("", "_blank");
    if (!w) return void toast.error("Allow pop-ups for this site to print the report.");
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    // Give the new document a moment to lay out before the print dialog opens.
    w.setTimeout(() => w.print(), 250);
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!data) return null;

  return (
    <div className="space-y-4">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm text-[#55555E] hover:text-[#111114]"
      >
        <ArrowLeft className="w-4 h-4" /> All Inspections
      </button>

      <div className="rounded-2xl border border-[#EDEDF0] bg-white  p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <Car className="w-4 h-4 text-[#55555E]" />
              <h2 className="font-semibold">{vehicleLabel(data.vehicle_id)}</h2>
              <StatusPill
                status={
                  data.status === "passed"
                    ? "active"
                    : data.status === "failed"
                      ? "overdue"
                      : "pending"
                }
              >
                {data.status === "in_progress" ? "In progress" : data.status}
              </StatusPill>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {enumDisplayLabel(data.inspection_type)} · started{" "}
              {fmtDateTime(data.started_at)}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={printReport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm font-medium text-[#111114] hover:border-[#111114]/40"
            >
              <Printer className="w-4 h-4" /> Print Inspection Report
            </button>
            {!readOnly ? (
              <button
                onClick={finish}
                disabled={busy}
                className="rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium disabled:opacity-40"
              >
                {busy ? "Finishing…" : "Complete Inspection"}
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <MicroLabel>Odometer</MicroLabel>
            <input
              defaultValue={data.odometer ?? ""}
              disabled={readOnly}
              inputMode="numeric"
              onBlur={async (e) => {
                const n = Number(e.target.value.replace(/[^\d]/g, ""));
                await patch({ data: { id, odometer: n > 0 ? n : null } });
              }}
              className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm disabled:bg-[#F6F6F8]"
            />
          </div>
          <div className="col-span-2">
            <MicroLabel>Fuel Level</MicroLabel>
            <div className="mt-1.5 flex gap-1">
              {FUEL_LEVELS.map((fl) => (
                <button
                  key={fl.value}
                  disabled={readOnly}
                  onClick={async () => {
                    setData((p) => (p ? { ...p, fuel_level: fl.value } : p));
                    await patch({ data: { id, fuelLevel: fl.value as any } });
                  }}
                  className={`flex-1 rounded-lg border px-2 py-2 text-xs font-medium disabled:opacity-50 ${
                    data.fuel_level === fl.value
                      ? "border-[#D03020] bg-[#D03020] text-white"
                      : "border-[#EDEDF0]"
                  }`}
                >
                  {fl.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <MicroLabel>Remaining</MicroLabel>
            <div className="mt-1.5 rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm">
              {pending} item{pending === 1 ? "" : "s"}
            </div>
          </div>
        </div>

        {criticalFails.length ? (
          <div className="mt-4 rounded-xl border border-[#F3C9C4] bg-[#FDF2F1] p-3 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D03020] shrink-0 mt-0.5" />
            <div className="text-sm">
              <div className="font-semibold text-[#8A1C10]">This vehicle should not go out</div>
              <p className="text-[#8A1C10]/80">{criticalFails.map((i) => i.label).join(" · ")}</p>
            </div>
          </div>
        ) : null}
      </div>

      {grouped.map(([section, items]) => (
        <div
          key={section}
          className="rounded-2xl border border-[#EDEDF0] bg-white  overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-[#EDEDF0] bg-[#FAFAFB]">
            <h3 className="text-xs font-semibold tracking-wide text-[#55555E]">
              {section}
            </h3>
          </div>
          <ul className="divide-y divide-[#EDEDF0]">
            {items.map((it) => (
              <li key={it.id} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm">
                    {it.label}
                    {it.is_critical ? (
                      <span className="ml-1.5 text-[10px] font-semibold text-[#D03020]">
                        critical
                      </span>
                    ) : null}
                  </div>
                  {it.requires_photo ? (
                    <div className="mt-0.5 text-[11px] text-muted-foreground flex items-center gap-1">
                      <Camera className="w-3 h-3" /> photo recommended
                    </div>
                  ) : null}
                </div>
                <div className="flex gap-1 shrink-0">
                  <ResultButton
                    active={it.result === "pass"}
                    tone="pass"
                    disabled={readOnly}
                    onClick={() => mark(it.id, "pass")}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </ResultButton>
                  <ResultButton
                    active={it.result === "fail"}
                    tone="fail"
                    disabled={readOnly}
                    onClick={() => mark(it.id, "fail")}
                  >
                    <X className="w-3.5 h-3.5" />
                  </ResultButton>
                  <ResultButton
                    active={it.result === "na"}
                    tone="na"
                    disabled={readOnly}
                    onClick={() => mark(it.id, "na")}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </ResultButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {data.inspection_type === "pre_delivery" && readOnly ? (
        <div
          className={`rounded-2xl border bg-white  p-4 ${
            data.driver_signed_at ? "border-[#CDE7D6]" : "border-[#F0DCBB]"
          }`}
        >
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-sm">Renter Sign-Off</h3>
            <StatusPill status={data.driver_signed_at ? "active" : "pending"}>
              {data.driver_signed_at ? "signed" : "awaiting signature"}
            </StatusPill>
          </div>
          {data.driver_signed_at ? (
            <p className="mt-1 text-sm text-[#55555E]">
              Signed by <strong>{data.driver_signature_name}</strong> on{" "}
              {fmtDateTime(data.driver_signed_at)}.
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              The renter has not yet agreed to this condition record. It appears in their portal
              under Pictures.
            </p>
          )}
          {data.driver_notes ? (
            <div className="mt-2 rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] p-3 text-sm">
              <span className="font-medium">Renter noted:</span> {data.driver_notes}
            </div>
          ) : null}
        </div>
      ) : null}

      <ConditionUploader
        vehicleId={data.vehicle_id}
        inspectionId={data.id}
        rentalId={data.rental_id}
        phase={data.inspection_type === "return" ? "checkin" : "checkout"}
        media={data.media}
        readOnly={readOnly}
        onChanged={load}
      />
    </div>
  );
}

function ResultButton({
  active,
  tone,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  tone: "pass" | "fail" | "na";
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const activeClass =
    tone === "pass"
      ? "border-[#1F8A4C] bg-[#1F8A4C] text-white"
      : tone === "fail"
        ? "border-[#D03020] bg-[#D03020] text-white"
        : "border-[#9A9AA3] bg-[#9A9AA3] text-white";
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors disabled:opacity-50 ${
        active ? activeClass : "border-[#EDEDF0] text-[#55555E] hover:border-[#D6D6DB]"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Shared before/after photo uploader. Used inside an inspection here, and by
 * the driver portal on its own.
 */
export function ConditionUploader({
  vehicleId,
  inspectionId,
  rentalId,
  phase,
  media,
  readOnly,
  onChanged,
  title = "Condition Photos",
  hint,
  defaultAngle,
}: {
  vehicleId: string;
  inspectionId?: string | null;
  rentalId?: string | null;
  phase: "checkout" | "checkin" | "damage" | "other";
  media: Array<{
    id: string;
    url: string | null;
    angle: string | null;
    phase: string;
    media_type: string;
    captured_by_role: string;
    created_at: string;
    taken_at?: string | null;
    taken_at_source?: string | null;
    missing_exif_time?: boolean;
  }>;
  readOnly?: boolean;
  onChanged: () => void;
  title?: string;
  /** Optional one-line help under the title. */
  hint?: string;
  defaultAngle?: string;
}) {
  // Portal uploads are View Only while staff View As a driver.
  const startUpload = useViewAsServerFn(createConditionUploadUrl);
  const confirm = useViewAsServerFn(confirmConditionUpload);
  const [angle, setAngle] = useState(defaultAngle ?? (phase === "damage" ? "damage" : "front"));

  async function uploadOne(file: File, onProgress: (pct: number) => void) {
    onProgress(10);
    const { path, token, bucket } = await startUpload({
      data: { vehicleId, fileName: file.name, mimeType: file.type || "application/octet-stream" },
    });
    onProgress(40);
    // Upload original bytes — EXIF is parsed server-side on these bytes.
    const { error } = await supabase.storage
      .from(bucket)
      .uploadToSignedUrl(path, token, file, { contentType: tripMediaType(file.name, file.type) ?? undefined });
    if (error) throw error;
    onProgress(80);
    const res = await confirm({
      data: {
        vehicleId,
        rentalId: rentalId ?? null,
        inspectionId: inspectionId ?? null,
        phase,
        angle: angle as any,
        path,
        fileName: file.name,
        mimeType: tripMediaType(file.name, file.type) ?? undefined,
        sizeBytes: file.size,
      },
    });
    if (res && typeof res === "object" && "missingExifTime" in res && (res as any).missingExifTime) {
      toast.message("Saved — no camera date on this file. Time shown is when you uploaded.");
    }
    onProgress(100);
  }

  const ANGLES = [
    ["front", "Front"],
    ["rear", "Rear"],
    ["driver_side", "Driver side"],
    ["passenger_side", "Passenger side"],
    ["interior_front", "Interior front"],
    ["interior_rear", "Interior rear"],
    ["odometer", "Odometer"],
    ["fuel", "Fuel"],
    ["damage", "Damage"],
    ["other", "Other"],
  ];

  return (
    <div className="rounded-2xl border border-[#EDEDF0] bg-white  p-4">
      <h3 className="font-semibold text-sm">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        {hint ??
          "Photos and video are timestamped proof of condition. Prefer the camera so date and time stay on the file."}
      </p>

      {!readOnly ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {ANGLES.map(([value, label]) => (
              <button
                key={value}
                onClick={() => setAngle(value)}
                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  angle === value
                    ? "border-[#D03020] bg-[#D03020] text-white"
                    : "border-[#EDEDF0] text-[#55555E] hover:border-[#D6D6DB]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <FileUploader
            variant="zone"
            title={`Drop ${ANGLES.find((a) => a[0] === angle)?.[1]} Photos Or Video Here`}
            label={`Add ${ANGLES.find((a) => a[0] === angle)?.[1]} Photo Or Video`}
            context={`${phase} · ${ANGLES.find((a) => a[0] === angle)?.[1]}`}
            accept={TRIP_MEDIA_ACCEPT}
            maxBytes={TRIP_MEDIA_MAX_BYTES}
            hint="Drop several at once. JPEG, PNG, WebP, HEIC, MP4 or MOV · up to 50 MB each"
            multiple
            camera
            upload={(file, { onProgress }) => uploadOne(file, onProgress)}
            onSettled={onChanged}
          />
        </div>
      ) : null}

      {media.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No photos yet.</p>
      ) : (
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {media.map((m) => {
            const when = m.taken_at ?? m.created_at;
            const missing = m.missing_exif_time ?? m.taken_at_source !== "exif";
            return (
              <a
                key={m.id}
                href={m.url ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="group block overflow-hidden rounded-xl border border-[#EDEDF0]"
              >
                {m.media_type === "video" && m.url ? (
                  <video src={m.url} controls preload="metadata" className="h-28 w-full bg-black object-contain" />
                ) : m.url && (m as { mime_type?: string | null }).mime_type === "image/heic" ? (
                  <div className="h-28 w-full bg-[#F6F6F8] flex items-center justify-center px-2 text-center text-xs text-muted-foreground">
                    HEIC photo · tap to open
                  </div>
                ) : !m.url ? (
                  <div className="h-28 w-full bg-[#F6F6F8] flex items-center justify-center px-2 text-center text-xs text-muted-foreground">
                    {m.media_type === "video" ? "Video saved" : "Photo saved"} · team can view; no location-safe preview for this type
                  </div>
                ) : (
                  <img
                    src={m.url ?? ""}
                    alt={m.angle ?? "condition photo"}
                    loading="lazy"
                    className="h-28 w-full object-cover transition-transform group-hover:scale-[1.03]"
                  />
                )}
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground truncate">
                  {formatStatusLabel(m.angle ?? "photo")} · {roleLabel(m.captured_by_role)}
                </div>
                <div className="px-2 pb-1.5 text-[10px] text-muted-foreground truncate">
                  {fmtDateTime(when)}
                  {missing ? " · upload time" : ""}
                </div>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
