import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { AppSelect } from "@/components/ui/app-select";
import { rowOpenProps, ROW_OPEN_CLASS } from "@/lib/row-click";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Plus, ShieldAlert } from "lucide-react";
import { EmptyState } from "./ui";
import { createIncidentBoard, listIncidentBoard, setIncidentBoardStatus } from "@/lib/incident-board.functions";
import {
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
  formatCents,
  incidentMoneyText,
  incidentStatusLabel,
  incidentTypeLabel,
  type IncidentBoardRow,
  type IncidentClaimPhoto,
  type IncidentClaimTotal,
  type IncidentStatus,
  type IncidentType,
} from "@/lib/incident-board";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { LinkedVehicleCell } from "./VehicleCell";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { VEHICLE_COMBOBOX_SELECT } from "@/lib/vehicle-label";

type VehicleChoice = { id: string; label: string };

export function IncidentBoard() {
  const fetchList = useServerFn(listIncidentBoard);
  const create = useServerFn(createIncidentBoard);
  const saveStatus = useServerFn(setIncidentBoardStatus);
  const [rows, setRows] = useState<IncidentBoardRow[]>([]);
  const [claimsParam, setClaimsParam] = useAdminSearchState<"" | "1">("claims", "", ["", "1"]);
  const claimsVisible = claimsParam === "1";
  const setClaimsVisible = (on: boolean | ((v: boolean) => boolean)) => setClaimsParam((typeof on === "function" ? on(claimsVisible) : on) ? "1" : "");
  const [recoveryInstalled, setRecoveryInstalled] = useState<boolean | null>(null);
  const [vehicleTotals, setVehicleTotals] = useState<IncidentClaimTotal[] | null>(null);
  const [driverTotals, setDriverTotals] = useState<IncidentClaimTotal[] | null>(null);
  const [totalsLabel, setTotalsLabel] = useState<string | null>(null);
  const [totalsReason, setTotalsReason] = useState<"page_cap" | "overflow" | null>(null);
  const [claimsReason, setClaimsReason] = useState<string | null>(null);
  const [labelsReason, setLabelsReason] = useState<string | null>(null);
  const [openTruncated, setOpenTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  // The open saved incident survives refresh; the Log Incident form never does.
  const [selParam, setSelParam] = useAdminSearchState<string>("sel", "");
  const openId = selParam || null;
  const setOpenId = (id: string | null | ((cur: string | null) => string | null)) => setSelParam((typeof id === "function" ? id(openId) : id) ?? "");
  const [logging, setLogging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [vehicles, setVehicles] = useState<VehicleChoice[]>([]);
  const [vehicleId, setVehicleId] = useState("");
  const [incidentType, setIncidentType] = useState<IncidentType>("accident");
  const [occurredAt, setOccurredAt] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetchList();
      setRows(res.rows);
      setClaimsVisible(res.claimsVisible);
      setRecoveryInstalled(res.recoveryInstalled);
      setVehicleTotals(res.vehicleTotals);
      setDriverTotals(res.driverTotals);
      setTotalsLabel(res.totalsLabel);
      setTotalsReason(res.totalsReason);
      setClaimsReason(res.claimsReason);
      setLabelsReason(res.labelsReason);
      setOpenTruncated(res.openTruncated);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the Incident Board");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!logging) return;
    void supabase
      .from("vehicles")
      .select(VEHICLE_COMBOBOX_SELECT)
      .is("archived_at", null)
      .order("unit_number")
      .then(({ data, error }) => {
        if (error) {
          toast.error(error.message);
          return;
        }
        setVehicles((data as any) ?? []);
      });
  }, [logging]);

  const open = rows.find((row) => row.id === openId) ?? null;
  const sorted = useTableSort(rows, {
    vehicle: { kind: "text", get: (row) => vehicleSortText({ label: row.vehicle === "Unknown" ? null : row.vehicle }) },
    driver: { kind: "text", get: (row) => (row.driver === "Unknown" ? null : row.driver) },
    type: { kind: "status", get: (row) => (row.typeLabel === "Unknown" ? null : row.typeLabel) },
    date: { kind: "date", get: (row) => incidentSortDate(row.occurredEt) },
    status: { kind: "status", get: (row) => (row.statusLabel === "Unknown" ? null : row.statusLabel) },
    roadside: { kind: "text", get: (row) => (row.roadside === "Unknown" ? null : row.roadside) },
    claim: { kind: "text", get: (row) => row.claims?.claimNumber ?? null },
    estimated: { kind: "number", get: (row) => row.claims?.estimatedCostCents ?? null, firstDir: "desc" },
    actual: { kind: "number", get: (row) => row.claims?.actualCostCents ?? null, firstDir: "desc" },
  });

  async function submit() {
    setBusy(true);
    try {
      await create({
        data: {
          vehicleId,
          incidentType,
          occurredAt: new Date(occurredAt).toISOString(),
          location,
          description,
        },
      });
      toast.success("Incident logged");
      setLogging(false);
      setVehicleId("");
      setLocation("");
      setDescription("");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not log the incident");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(row: IncidentBoardRow, status: IncidentStatus) {
    if (status === row.status) return;
    setBusy(true);
    try {
      await saveStatus({ data: { id: row.id, status } });
      toast.success(`Marked ${incidentStatusLabel(status)}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the status");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="admin-sticky-bar flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{rows.length} open</p>
        <button
          type="button"
          onClick={() => setLogging((value) => !value)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium hover:opacity-90"
        >
          <Plus className="w-4 h-4" /> Log Incident
        </button>
      </div>

      {logging && (
        <form
          className="rounded-xl border border-[#EDEDF0] bg-white p-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 className="text-sm font-semibold">Log Incident</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Vehicle</span>
              <VehicleCombobox
                vehicles={vehicles}
                value={vehicleId || null}
                onChange={(id) => setVehicleId(id ?? "")}
                placeholder="Choose a Vehicle"
                allowNone={false}
                aria-label="Vehicle"
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Type</span>
              <AppSelect aria-label="Type" value={incidentType} onChange={(event) => setIncidentType(event.target.value as IncidentType)} className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm">
                {INCIDENT_TYPES.map((type) => (
                  <option key={type} value={type}>{incidentTypeLabel(type)}</option>
                ))}
              </AppSelect>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">When</span>
              <input type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm" required />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Location</span>
              <input value={location} onChange={(event) => setLocation(event.target.value)} className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm" />
            </label>
          </div>
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">Description</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-sm" />
          </label>
          <button type="submit" disabled={busy} className="rounded-md bg-black px-3 py-1.5 text-sm text-white disabled:opacity-40">Save Incident</button>
        </form>
      )}

      {claimsReason ? <p className="text-sm text-muted-foreground">{claimsReason}</p> : null}
      {labelsReason ? <p className="text-sm text-muted-foreground">{labelsReason}</p> : null}
      {openTruncated ? <p className="text-sm text-muted-foreground">Showing the latest 200 open incidents.</p> : null}
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={<ShieldAlert className="w-6 h-6" strokeWidth={1.75} />} title="No Open Incidents" hint="Log an accident, damage, or breakdown. Closed and Written Off incidents stay off this board." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-[#FAFAFB] text-left text-xs text-muted-foreground">
              <tr>
                <SortableColumnHeader label="Vehicle" className="px-3 py-2 font-medium" {...sorted.header("vehicle")} />
                <SortableColumnHeader label="Driver" className="px-3 py-2 font-medium" {...sorted.header("driver")} />
                <SortableColumnHeader label="Type" className="px-3 py-2 font-medium" {...sorted.header("type")} />
                <SortableColumnHeader label="Date" className="px-3 py-2 font-medium" {...sorted.header("date")} />
                <SortableColumnHeader label="Status" className="px-3 py-2 font-medium" {...sorted.header("status")} />
                <SortableColumnHeader label="Roadside" className="px-3 py-2 font-medium" {...sorted.header("roadside")} />
                {claimsVisible && <SortableColumnHeader label="Claim Number" className="px-3 py-2 font-medium" {...sorted.header("claim")} />}
                {claimsVisible && <SortableColumnHeader label="Estimated Cost" className="px-3 py-2 font-medium" {...sorted.header("estimated")} />}
                {claimsVisible && <SortableColumnHeader label="Actual Cost" className="px-3 py-2 font-medium" {...sorted.header("actual")} />}
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row) => (
                <tr
                  key={row.id}
                  aria-expanded={row.id === openId}
                  className={`border-t border-border ${ROW_OPEN_CLASS} ${row.id === openId ? "bg-[#FAFAFB]" : ""}`}
                  {...rowOpenProps(() => setOpenId(row.id === openId ? null : row.id))}
                >
                  <td className="min-w-0 max-w-[16rem] px-3 py-2">{row.vehicleId ? <LinkedVehicleCell vehicleId={row.vehicleId} fallback={{ label: row.vehicle }} /> : (row.vehicle || "No Vehicle")}</td>
                  <td className="px-3 py-2">{row.driver}</td>
                  <td className="px-3 py-2">{row.typeLabel}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{row.occurredEt}</td>
                  <td className="px-3 py-2">{row.statusLabel}</td>
                  <td className="px-3 py-2">{row.roadside}</td>
                  {claimsVisible && <td className="px-3 py-2">{row.claims?.claimNumber ?? "No Claim Number"}</td>}
                  {claimsVisible && <td className="px-3 py-2 whitespace-nowrap">{formatCents(row.claims?.estimatedCostCents ?? null)}</td>}
                  {claimsVisible && <td className="px-3 py-2 whitespace-nowrap">{formatCents(row.claims?.actualCostCents ?? null)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <section className="rounded-xl border border-[#EDEDF0] bg-white p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-sm font-semibold">{open.typeLabel} · {open.vehicle}</h2>
            <button type="button" onClick={() => setOpenId(null)} className="shrink-0 text-xs font-semibold text-[#D03020]">Close</button>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2 text-sm">
            <Fact label="Driver" value={open.driver} />
            <Fact label="Rental" value={open.rental} href={open.rentalHref} />
            <Fact label="Date" value={open.occurredEt} />
            <Fact label="Reported" value={open.reportedEt} />
            <Fact label="Status" value={open.statusLabel} />
            <Fact label="Roadside" value={open.roadside} />
            <Fact label="Location" value={open.location} />
            <Fact label="Severity" value={open.severity} />
            <Fact label="Fault" value={open.fault} />
            <Fact label="Injuries" value={open.injuries} />
            <Fact label="Drivable" value={open.drivable} />
            <Fact label="Police Report" value={open.policeReport} />
            <Fact label="Other Party" value={open.otherParty} />
          </dl>
          <Fact label="Description" value={open.description} />
          <Fact label="Notes" value={open.notes} />
          {open.claims && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Amount Recovered is a recorded number. It does not create a charge or deduct a deposit.</p>
              <dl className="grid gap-2 sm:grid-cols-2 text-sm">
                <Fact label="Claim Number" value={open.claims.claimNumber ?? "No Claim Number"} />
                <Fact label="Estimated Cost" value={formatCents(open.claims.estimatedCostCents)} />
                <Fact label="Actual Cost" value={formatCents(open.claims.actualCostCents)} />
                <Fact label="Amount Recovered" value={recoveryInstalled ? formatCents(open.claims.amountRecoveredCents) : "Not Recorded"} />
              </dl>
              <PhotoLinks photos={open.claims.photos} />
            </div>
          )}
          <label className="block text-sm max-w-xs">
            <span className="mb-1 block text-xs text-muted-foreground">Status</span>
            <AppSelect aria-label="Status"
              value={open.status}
              disabled={busy}
              onChange={(event) => void changeStatus(open, event.target.value as IncidentStatus)}
              className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm"
            >
              {INCIDENT_STATUSES.map((status) => (
                <option key={status} value={status}>{incidentStatusLabel(status)}</option>
              ))}
            </AppSelect>
          </label>
        </section>
      )}

      {claimsVisible && vehicleTotals && driverTotals && (
        <div className="space-y-4">
          <h2 className="text-sm font-semibold">{totalsLabel ?? "All Incidents"}</h2>
          {totalsReason === "page_cap" ? <p className="text-sm text-muted-foreground">The full incident list is past the page cap.</p> : null}
          {totalsReason === "overflow" ? <p className="text-sm text-muted-foreground">A cent total could not be added. These totals are the latest 200 open incidents.</p> : null}
          <ClaimTotals title="Vehicle Totals" rows={vehicleTotals} recoveryInstalled={recoveryInstalled === true} />
          <ClaimTotals title="Driver Totals" rows={driverTotals} recoveryInstalled={recoveryInstalled === true} />
        </div>
      )}
    </div>
  );
}

function incidentSortDate(value: string): string | null {
  if (!value || value === "Unknown") return null;
  const stripped = value.replace(/ ET$/, "");
  return Number.isNaN(Date.parse(stripped)) ? null : stripped;
}

function PhotoLinks({ photos }: { photos: IncidentClaimPhoto[] | null }) {
  if (photos == null) return <p className="text-sm text-muted-foreground">Photo Links Not Installed</p>;
  if (photos.length === 0) return <p className="text-sm text-muted-foreground">No Photo Links</p>;
  return (
    <ul className="space-y-1 text-sm">
      {photos.map((photo) => (
        <li key={photo.id}>
          {photo.href ? (
            <a href={photo.href} className="underline">
              {photo.kind === "document" ? "Document" : "Inspection"}: {photo.label}
            </a>
          ) : (
            <span>
              {photo.kind === "document" ? "Document" : "Inspection"}: {photo.label}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function ClaimTotals({ title, rows, recoveryInstalled }: { title: string; rows: IncidentClaimTotal[]; recoveryInstalled: boolean }) {
  return (
    <section className="rounded-xl border border-[#EDEDF0] bg-white p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">None</p>
      ) : (
        <ul className="mt-2 space-y-2 text-sm">
          {rows.map((row) => (
            <li key={row.id}>
              {row.label} · {row.incidents} {row.incidents === 1 ? "Incident" : "Incidents"} · Estimated {incidentMoneyText(row.estimatedCostCents, row.estimatedUnknown)} · Actual {incidentMoneyText(row.actualCostCents, row.actualUnknown)} · Recovered {recoveredText(row, recoveryInstalled)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function recoveredText(total: IncidentClaimTotal, installed: boolean): string {
  if (!installed || total.recoveredCostCents == null) return "Not Recorded";
  if (total.recoveredUnknown === 0) return formatCents(total.recoveredCostCents);
  return `${formatCents(total.recoveredCostCents)} · ${total.recoveredUnknown} Not Recorded`;
}

function Fact({ label, value, href }: { label: string; value: string; href?: string | null }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{href ? <a href={href} className="underline">{value}</a> : value}</dd>
    </div>
  );
}
