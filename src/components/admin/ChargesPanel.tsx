import { VehicleOrLabel } from "./VehicleCell";
import { STATUS_COLORS } from "@/lib/status-colors";
import { chargeTypeLabel, formatStatusLabel } from "@/lib/ui-display-labels";
import { AppSelect } from "@/components/ui/app-select";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Plus, X, Receipt, Upload, AlertTriangle, Loader2, Trash2, Send } from "lucide-react";
import { StatusPill, EmptyState, MicroLabel, countLabel } from "./ui";
import { WaivedTag, isWaivedCharge } from "./WaivedTag";
import { ConfirmDialog, ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton } from "./modal";
import {
  listTollCharges,
  createTollCharge,
  previewTollFeeTerms,
  type TollFeePreview,
  importTollStatement,
  rebillCharges,
  reattributeCharge,
  updateChargeStatus,
  updateChargeDates,
  setChargeEscalation,
  deleteCharge,
  CHARGE_TYPES,
  type TollCharge,
  type ImportOutcome,
} from "@/lib/charges.functions";
import {
  PAY_BY_LEAD_DAYS,
  businessToday,
  chargeDeadlineFlags,
  defaultRenterPayBy,
} from "@/lib/toll-charge-deadlines";
import { fmtDate, fmtDateTime } from "@/lib/date-format";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { VEHICLE_COMBOBOX_SELECT } from "@/lib/vehicle-label";
import { invalidateLedger } from "@/lib/ledger-refresh";
import { MAX_TOLLS_PER_ENTRY, TOLL_PROCESSING_FEE_CENTS } from "@/lib/toll-processing-fee";
import { agencyFeeLabel } from "@/lib/pass-through";
import { DatePickerInput } from "@/components/ui/date-picker-input";

/** Plain-words line under the Toll Processing Fee checkbox. */
function tollFeeHint(p: TollFeePreview | null): string {
  if (!p) return "Checking the renter's agreement…";
  if (!p.attributed) return "Nobody had this car at that time, so there is no agreement to check. The fee is off unless you turn it on.";
  if (p.applies && p.model === "per_day") return `The renter signed Agreement v${p.version}, which includes the daily toll fee. It is on by default.`;
  if (p.applies) return `The renter signed Agreement v${p.version}, which includes the fee. It is on by default.`;
  if (p.reason === "older_agreement") return `The renter signed Agreement v${p.version}, which bills tolls at cost with no fee. It is off by default.`;
  if (p.reason === "unknown_version") return "The signed agreement version could not be read. The fee is off unless you turn it on.";
  return "No signed e-sign agreement is on file for this renter. The fee is off unless you turn it on.";
}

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

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "past_due", label: "Past Due" },
  { value: "new", label: "Unassigned" },
  { value: "assigned", label: "Ready To Bill" },
  { value: "rebilled", label: "Billed" },
  { value: "paid", label: "Paid" },
  { value: "disputed", label: "Disputed" },
  { value: "written_off", label: "Written Off" },
];

function money(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function ChargesPanel() {
  const fetchCharges = useServerFn(listTollCharges);
  const rebill = useServerFn(rebillCharges);
  const reattribute = useServerFn(reattributeCharge);
  const setStatus = useServerFn(updateChargeStatus);
  const saveDates = useServerFn(updateChargeDates);
  const escalate = useServerFn(setChargeEscalation);
  const remove = useServerFn(deleteCharge);

  const [rows, setRows] = useState<TollCharge[]>([]);
  const [vehicles, setVehicles] = useState<VehicleLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingEscalation, setPendingEscalation] = useState<null | {
    id: string;
    escalation: "disputed" | "affidavit_filed";
  }>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const today = businessToday();

  async function load() {
    setLoading(true);
    setSelected(new Set());
    try {
      const [charges, v] = await Promise.all([
        fetchCharges({ data: { status: filter } }),
        supabase.from("vehicles").select(VEHICLE_COMBOBOX_SELECT).order("make"),
      ]);
      setRows(charges);
      setVehicles((v.data as any) ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load charges");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const detail = rows.find((row) => row.id === detailId) ?? null;
  const unassigned = useMemo(() => rows.filter((r) => !r.rental_id).length, [rows]);
  const billable = useMemo(
    () => rows.filter((r) => r.rental_id && (r.status === "assigned" || r.status === "new")),
    [rows],
  );
  const selectedTotal = useMemo(
    () => rows.filter((r) => selected.has(r.id)).reduce((s, r) => s + r.amount + r.admin_fee, 0),
    [rows, selected],
  );

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveChargeDates(
    row: TollCharge,
    patch: { agencyDueDate?: string | null; renterPayBy?: string | null },
  ) {
    const next = { ...patch };
    if (next.agencyDueDate && !row.renter_pay_by && next.renterPayBy === undefined) {
      next.renterPayBy = defaultRenterPayBy(next.agencyDueDate);
    }
    try {
      await saveDates({ data: { id: row.id, ...next } });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save dates");
    }
  }

  async function confirmEscalation() {
    if (!pendingEscalation) return;
    setBusy(true);
    try {
      await escalate({ data: pendingEscalation });
      toast.success(pendingEscalation.escalation === "disputed" ? "Marked Disputed" : "Affidavit Filed");
      invalidateLedger();
      setPendingEscalation(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the charge");
    } finally {
      setBusy(false);
    }
  }

  async function doRebill() {
    if (selected.size === 0) return;
    if (
      !confirm(
        `Bill ${selected.size} charge(s) totalling ${money(selectedTotal)} to their renters?`,
      )
    )
      return;
    setBusy(true);
    try {
      const res = await rebill({ data: { chargeIds: Array.from(selected) } });
      if (res.billed > 0) {
        toast.success(
          `Billed ${res.billed} charge(s) — ${money(res.totalAmount)}. Renters notified.`,
        );
      }
      if (res.skipped.length) {
        toast.error(`${res.skipped.length} skipped: ${res.skipped[0].reason}`);
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not rebill");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* data-admin-flow disables the sticky bar's -16px margin, which was
          painting over the filter chips sitting in the next row (t375u).
          Chips live inside the bar so they stay fully visible and can wrap. */}
      <div data-admin-flow data-testid="charges-toolbar" className="admin-sticky-bar flex flex-col gap-2 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>{countLabel(rows.length, "charge")}</span>
            {unassigned > 0 ? <StatusPill tone="amber">{unassigned} Unassigned</StatusPill> : null}
            {billable.length > 0 ? (
              <StatusPill tone="green">{billable.length} Ready To Bill</StatusPill>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm font-medium hover:border-[#D6D6DB]"
            >
              <Upload className="w-4 h-4" /> Import Statement
            </button>
            <button
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium hover:opacity-90"
            >
              <Plus className="w-4 h-4" /> Add Charge
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" data-testid="charges-status-filters">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                filter === f.value
                  ? "border-[#D03020] bg-[#D03020] text-white"
                  : "border-[#EDEDF0] text-[#55555E] hover:border-[#D6D6DB]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="rounded-xl border border-[#EDEDF0] bg-[#FAFAFB] p-3 flex items-center justify-between gap-3 flex-wrap">
          <span className="text-sm">
            {selected.size} selected · <strong>{money(selectedTotal)}</strong>
          </span>
          <div className="flex gap-2">
            <button onClick={() => setSelected(new Set())} className="text-xs text-[#55555E] px-2">
              Clear
            </button>
            <button
              onClick={doRebill}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D03020] text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Bill To Renters
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6" strokeWidth={1.75} />}
          title="No Charges"
          hint="Import a toll statement or add a citation to start tracking what needs rebilling."
        />
      ) : (
        <div className="rounded-2xl border border-[#EDEDF0] bg-white shadow-sm overflow-hidden">
          <ul className="divide-y divide-[#EDEDF0]">
            {rows.map((r) => {
              const total = r.amount + r.admin_fee;
              const canBill = !!r.rental_id && (r.status === "assigned" || r.status === "new");
              const flags = chargeDeadlineFlags(r, today);
              const open = r.status !== "paid" && r.status !== "written_off";
              return (
                <li key={r.id} className="space-y-3 p-3">
                  <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selected.has(r.id)}
                    disabled={!canBill}
                    onChange={() => toggle(r.id)}
                    className="mt-1 disabled:opacity-30"
                    title={canBill ? "Select to bill" : "Not billable"}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm ">
                        {chargeTypeLabel(r.charge_type)}
                      </span>
                      <WaivedTag show={r.status === "waived" || r.status === "written_off" || isWaivedCharge({ status: (r as { payment_status?: string | null }).payment_status, notes: (r as { payment_notes?: string | null }).payment_notes })} />
                      <StatusPill
                        status={
                          r.status === "paid"
                            ? "active"
                            : r.status === "rebilled" || r.status === "billed"
                              ? "pending"
                              : r.status === "new"
                                ? "overdue"
                                : "pending"
                        }
                      >
                        {r.status === "new" ? "Unassigned" : r.status === "billed" ? "Billed" : formatStatusLabel(r.status)}
                      </StatusPill>
                      {r.source === "import" ? (
                        <span className="text-[10px] tracking-wide text-[#9A9AA3]">
                          Imported
                        </span>
                      ) : null}
                      {flags.overdue ? <SolidPill label="Overdue" bg={STATUS_COLORS.red} fg="#FFFFFF" /> : null}
                      {flags.agencyDueSoon ? (
                        <SolidPill label="Agency Due Soon" bg={STATUS_COLORS.yellow} fg="#111114" />
                      ) : null}
                      {r.escalation === "affidavit_filed" ? (
                        <SolidPill label="Affidavit Filed" bg="#55555E" fg="#FFFFFF" />
                      ) : null}
                      {r.escalation === "transferred" ? (
                        <SolidPill label="Transferred" bg="#55555E" fg="#FFFFFF" />
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                      <span>{fmtDateTime(r.occurred_at)}</span>
                      <span>·</span>
                      <VehicleOrLabel vehicleId={r.vehicle_id} label={r.vehicle_label ?? "unknown vehicle"} size="sm" />
                      {r.location ? <span>· {r.location}</span> : null}
                      {r.agency ? <span>· {r.agency}</span> : null}
                    </div>
                    <p className="mt-0.5 text-xs">
                      {r.driver_name ? (
                        <span className="text-[#111114]">Billed to {r.driver_name}</span>
                      ) : (
                        <span className="text-[#8A5A00]">
                          Nobody had this car at that time — check the dates
                        </span>
                      )}
                      {r.reference_number ? (
                        <span className="text-[#9A9AA3]"> · ref {r.reference_number}</span>
                      ) : null}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold tabular-nums">{money(total)}</div>
                    {r.admin_fee > 0 ? (
                      <div className="text-[11px] text-[#9A9AA3]">
                        {r.agency_fee ? agencyFeeLabel(r.admin_fee, r.agency_fee) : `incl. ${money(r.admin_fee)} fee`}
                      </div>
                    ) : null}
                  </div>
                  </div>
                  <DeadlinePair
                    testId="charge-deadlines"
                    agencyDue={r.agency_due_date}
                    payBy={r.renter_pay_by}
                    onAgencyDue={(value) => saveChargeDates(r, { agencyDueDate: value })}
                    onPayBy={(value) => saveChargeDates(r, { renterPayBy: value })}
                  />
                  <div className="flex flex-col gap-1.5 text-[#111114] sm:flex-row sm:flex-wrap sm:items-center" data-testid="charge-actions">
                    {!r.rental_id ? (
                      <button
                        onClick={async () => {
                          try {
                            const res = await reattribute({ data: { id: r.id } });
                            toast[res.attributed ? "success" : "error"](
                              res.attributed
                                ? "Matched to a renter"
                                : "Still no rental covers that time",
                            );
                            load();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Retry failed");
                          }
                        }}
                        className={actionClass + " text-[#D03020]"}
                      >
                        Retry Match
                      </button>
                    ) : null}
                    {open && r.escalation !== "disputed" && r.status !== "disputed" ? (
                      <button
                        type="button"
                        onClick={() => setPendingEscalation({ id: r.id, escalation: "disputed" })}
                        className={actionClass}
                      >
                        Mark Disputed
                      </button>
                    ) : null}
                    {open && r.escalation !== "affidavit_filed" ? (
                      <button
                        type="button"
                        onClick={() => setPendingEscalation({ id: r.id, escalation: "affidavit_filed" })}
                        className={actionClass}
                      >
                        File Affidavit (Transfer To Renter)
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDetailId(r.id)}
                      className={actionClass}
                    >
                      Details
                    </button>
                    {r.status !== "rebilled" && r.status !== "paid" ? (
                      <>
                        <button
                          onClick={async () => {
                            await setStatus({ data: { id: r.id, status: "written_off" } });
                            toast.success("Written off");
                            invalidateLedger();
                            load();
                          }}
                          className={actionClass}
                        >
                          Write Off
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm("Delete this charge?")) return;
                            try {
                              await remove({ data: { id: r.id } });
                              load();
                            } catch (e) {
                              toast.error(e instanceof Error ? e.message : "Could not delete");
                            }
                          }}
                          className={actionClass + " gap-1.5"}
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showAdd ? (
        <AddChargeForm
          vehicles={vehicles}
          onClose={() => setShowAdd(false)}
          onSaved={() => {
            setShowAdd(false);
            load();
          }}
        />
      ) : null}
      {showImport ? (
        <ImportForm
          onClose={() => setShowImport(false)}
          onDone={() => {
            setShowImport(false);
            load();
          }}
        />
      ) : null}
      {detail ? (
        <ModalShell onClose={() => setDetailId(null)} size="md" label="Charge Detail">
          <ModalHeader title="Charge Detail" onClose={() => setDetailId(null)} subtitle={chargeTypeLabel(detail.charge_type)} />
          <ModalBody>
            <DeadlinePair
              testId="charge-detail-deadlines"
              agencyDue={detail.agency_due_date}
              payBy={detail.renter_pay_by}
              onAgencyDue={(value) => saveChargeDates(detail, { agencyDueDate: value })}
              onPayBy={(value) => saveChargeDates(detail, { renterPayBy: value })}
            />
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">Amount</dt>
                <dd className="mt-1 font-medium">{money(detail.amount + detail.admin_fee)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">Status</dt>
                <dd className="mt-1">{detail.status === "new" ? "Unassigned" : formatStatusLabel(detail.status)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">When It Happened</dt>
                <dd className="mt-1">{fmtDateTime(detail.occurred_at) || "Not Set"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">Reference</dt>
                <dd className="mt-1">{detail.reference_number || "Not Set"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">Agency</dt>
                <dd className="mt-1">{detail.agency || "Not Set"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">Renter</dt>
                <dd className="mt-1">{detail.driver_name || "Unassigned"}</dd>
              </div>
            </dl>
          </ModalBody>
          <ModalFooter>
            <ModalButton onClick={() => setDetailId(null)}>Close</ModalButton>
          </ModalFooter>
        </ModalShell>
      ) : null}
      {pendingEscalation ? (
        <ConfirmDialog
          title={pendingEscalation.escalation === "disputed" ? "Mark Disputed" : "File Affidavit"}
          confirmLabel={pendingEscalation.escalation === "disputed" ? "Mark Disputed" : "File Affidavit"}
          onCancel={() => setPendingEscalation(null)}
          onConfirm={confirmEscalation}
          busy={busy}
        >
          <p className="text-sm text-[#55555E]">
            {pendingEscalation.escalation === "disputed"
              ? "Record this charge as disputed? The time is saved with the charge, and it will not be billed while it is disputed."
              : "File the affidavit and transfer this citation to the renter? The time is saved with the charge."}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

const actionClass =
  "inline-flex min-h-8 w-full items-center justify-center rounded-md border border-[#EDEDF0] bg-white px-2.5 py-1 text-center text-[11px] font-semibold leading-tight sm:w-auto";

function SolidPill({ label, bg, fg }: { label: string; bg: string; fg: string }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium"
      style={{ backgroundColor: bg, color: fg }}
    >
      {label}
    </span>
  );
}

function DeadlinePair({
  agencyDue,
  payBy,
  onAgencyDue,
  onPayBy,
  testId,
}: {
  agencyDue: string | null | undefined;
  payBy: string | null | undefined;
  onAgencyDue: (value: string | null) => void;
  onPayBy: (value: string | null) => void;
  testId: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" data-testid={testId}>
      <DeadlineColumn label="Agency Deadline" value={agencyDue} onChange={onAgencyDue} />
      <DeadlineColumn label="Pay By" value={payBy} onChange={onPayBy} />
    </div>
  );
}

function DeadlineColumn({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const shown = value ? fmtDate(value) : "Not Set";
  return (
    <div className="min-w-0">
      <span className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">{label}</span>
      {editing ? (
        <DatePickerInput
          type="date"
          aria-label={label}
          autoFocus
          value={(value ?? "").slice(0, 10)}
          onChange={(e) => {
            onChange(e.target.value || null);
            setEditing(false);
          }}
          onBlur={() => setEditing(false)}
          className="mt-1 w-full min-w-0 rounded-md border border-[#EDEDF0] bg-white px-2 py-1 text-xs text-[#111114]"
        />
      ) : (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={`text-sm font-medium ${value ? "text-[#111114]" : "text-[#55555E]"}`}>{shown}</span>
          <button type="button" onClick={() => setEditing(true)} className="text-[11px] font-semibold text-[#111114]">
            Edit
          </button>
        </div>
      )}
    </div>
  );
}

function Modal({
  title,
  children,
  onClose,
  wide,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={`bg-white rounded-2xl w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[92vh] overflow-y-auto shadow-xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-[#EDEDF0]">
          <h3 className="font-semibold">{title}</h3>
          <button onClick={onClose} className="text-[#55555E] hover:text-[#111114]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-4">{children}</div>
      </div>
    </div>
  );
}

function AddChargeForm({
  vehicles,
  onClose,
  onSaved,
}: {
  vehicles: VehicleLite[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const create = useServerFn(createTollCharge);
  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [chargeType, setChargeType] = useState("toll");
  const [occurredAt, setOccurredAt] = useState(new Date().toISOString().slice(0, 16));
  const [amount, setAmount] = useState("");
  const [adminFee, setAdminFee] = useState("");
  const [agency, setAgency] = useState("");
  const [location, setLocation] = useState("");
  const [reference, setReference] = useState("");
  const [agencyDue, setAgencyDue] = useState("");
  const [payBy, setPayBy] = useState("");
  const [payByTouched, setPayByTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = useServerFn(previewTollFeeTerms);
  const [tollCount, setTollCount] = useState("1");
  const [feeChoice, setFeeChoice] = useState<boolean | null>(null);
  const [feeTerms, setFeeTerms] = useState<TollFeePreview | null>(null);
  const tollCountNum = Math.max(0, Math.min(MAX_TOLLS_PER_ENTRY, Math.floor(Number(tollCount) || 0)));
  const feeOn = feeChoice ?? feeTerms?.applies ?? false;

  useEffect(() => {
    if (chargeType !== "toll" || !vehicleId || !occurredAt) return;
    const at = new Date(occurredAt);
    if (Number.isNaN(at.getTime())) return;
    let live = true;
    setFeeTerms(null);
    preview({ data: { vehicleId, occurredAt: at.toISOString(), tollCount: Math.max(1, tollCountNum) } })
      .then((p) => { if (live) setFeeTerms(p); })
      .catch(() => { if (live) setFeeTerms({ applies: false, version: null, reason: "paper_or_missing", attributed: false, model: "none", defaultAmount: 0 }); });
    return () => { live = false; };
  }, [chargeType, vehicleId, occurredAt, preview, tollCountNum]);

  async function save() {
    const amt = Number(amount.replace(/[^\d.]/g, ""));
    if (!vehicleId) return toast.error("Pick a vehicle.");
    if (!Number.isFinite(amt) || amt <= 0) return toast.error("Enter an amount.");
    if (chargeType === "toll" && tollCountNum < 1) return toast.error("Enter how many tolls this covers.");
    setBusy(true);
    try {
      const res = await create({
        data: {
          vehicleId,
          chargeType,
          occurredAt: new Date(occurredAt).toISOString(),
          amount: amt,
          adminFee: Number(adminFee.replace(/[^\d.]/g, "")) || 0,
          agency: agency.trim() || null,
          location: location.trim() || null,
          referenceNumber: reference.trim() || null,
          agencyDueDate: agencyDue || null,
          renterPayBy: payBy || null,
          ...(chargeType === "toll"
            ? { tollCount: tollCountNum, addProcessingFee: feeChoice }
            : {}),
        },
      });
      if (res.processingFeeError) {
        toast.error(`Charge saved, but the Toll Processing Fee was not: ${res.processingFeeError}`);
      } else if (res.processingFee > 0) {
        toast.success(`Toll Processing Fee added: $${res.processingFee.toFixed(2)}`);
      }
      if (res.deadlinesSaved === false && (agencyDue || payBy)) {
        toast.warning("Charge saved. Agency due and pay-by dates need the database update before they can be stored.");
      }
      toast[res.attributed ? "success" : "warning"](
        res.attributed
          ? "Charge recorded and matched to the renter"
          : "Charge recorded — no rental covered that time, so it is unassigned",
      );
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add Charge" onClose={onClose}>
      <div>
        <MicroLabel>Vehicle</MicroLabel>
        <div className="mt-1.5">
          <VehicleCombobox
            vehicles={vehicles}
            value={vehicleId || null}
            onChange={(id) => setVehicleId(id ?? "")}
            allowNone={false}
            placeholder="Select vehicle…"
            aria-label="Vehicle"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <MicroLabel>Type</MicroLabel>
          <AppSelect aria-label="Type"
            value={chargeType}
            onChange={(e) => setChargeType(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm bg-white"
          >
            {CHARGE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </AppSelect>
        </div>
        <div>
          <MicroLabel>When It Happened</MicroLabel>
          <input
            type="datetime-local"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <MicroLabel>Amount $</MicroLabel>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <MicroLabel>Admin Fee $</MicroLabel>
          <input
            value={adminFee}
            onChange={(e) => setAdminFee(e.target.value)}
            inputMode="decimal"
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground -mt-1">
        The time decides who gets billed — whoever had the car then.
      </p>
      {chargeType === "toll" ? (
        <div className="rounded-xl border border-[#EDEDF0] p-3 space-y-2" data-testid="toll-processing-fee">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <MicroLabel>Number Of Tolls</MicroLabel>
              <input
                aria-label="Number Of Tolls"
                value={tollCount}
                onChange={(e) => setTollCount(e.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                aria-label="Add Toll Processing Fee"
                checked={feeOn}
                onChange={(e) => setFeeChoice(e.target.checked)}
              />
              <span>Add Toll Processing Fee</span>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {feeOn && tollCountNum > 0
              ? feeTerms?.model === "per_day" || (!feeTerms?.applies && feeChoice === true)
                ? (feeTerms?.defaultAmount ?? 0) > 0
                  ? `Adds its own line: $${(feeTerms?.defaultAmount ?? 0).toFixed(2)} for this toll day. `
                  : "No processing fee line is added for this toll day. "
                : `Adds its own line: ${tollCountNum} x $${(TOLL_PROCESSING_FEE_CENTS / 100).toFixed(2)} = $${((tollCountNum * TOLL_PROCESSING_FEE_CENTS) / 100).toFixed(2)}. `
              : "No processing fee line is added. "}
            {tollFeeHint(feeTerms)}
            {feeChoice !== null && feeChoice !== (feeTerms?.applies ?? false) ? " You changed the default." : ""}
          </p>
          <p className="text-xs text-muted-foreground">Amount above is the total for all of these tolls, at cost. Leave Admin Fee blank for tolls, because the Toll Processing Fee is its own line.</p>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <MicroLabel>Agency</MicroLabel>
          <input
            value={agency}
            onChange={(e) => setAgency(e.target.value)}
            placeholder="SunPass"
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <MicroLabel>Reference #</MicroLabel>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
          />
        </div>
      </div>
      <div>
        <MicroLabel>Location</MicroLabel>
        <input
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <MicroLabel>Agency Deadline</MicroLabel>
          <DatePickerInput
            type="date"
            aria-label="Agency Deadline"
            value={agencyDue}
            onChange={(e) => {
              const next = e.target.value;
              setAgencyDue(next);
              if (!payByTouched) setPayBy(defaultRenterPayBy(next) ?? "");
            }}
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm"
          />
        </div>
        <div>
          <MicroLabel>Pay By</MicroLabel>
          <DatePickerInput
            type="date"
            aria-label="Pay By"
            value={payBy}
            onChange={(e) => {
              setPayByTouched(true);
              setPayBy(e.target.value);
            }}
            className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground -mt-1">
        Pay By defaults to {PAY_BY_LEAD_DAYS} days before the agency deadline. The agency deadline stays on the charge so staff can see the notice date. Change Pay By on this charge if the renter needs a different date.
      </p>
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className="rounded-lg border border-[#EDEDF0] px-4 py-2 text-sm">
          Cancel
        </button>
        <button
          onClick={save}
          disabled={busy}
          className="rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}

function ImportForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const doImport = useServerFn(importTollStatement);
  const [text, setText] = useState("");
  const [chargeType, setChargeType] = useState("toll");
  const [agency, setAgency] = useState("");
  const [adminFee, setAdminFee] = useState("");
  const [processingFee, setProcessingFee] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportOutcome | null>(null);

  async function run() {
    if (text.trim().length < 10) return toast.error("Paste the statement first.");
    setBusy(true);
    try {
      const res = await doImport({
        data: {
          text,
          chargeType,
          agency: agency.trim() || null,
          adminFeePerCharge: Number(adminFee.replace(/[^\d.]/g, "")) || 0,
          // On follows each renter's signed agreement. Off adds no processing fees to this import.
          ...(processingFee ? {} : { addProcessingFee: false }),
        },
      });
      setResult(res);
      if (res.imported > 0) toast.success(`Imported ${res.imported} charge(s)`);
      else toast.error("Nothing imported — see the summary");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Import Toll Statement" onClose={onClose} wide>
      {result ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Imported" value={result.imported} tone="green" />
            <Stat label="Duplicates Skipped" value={result.duplicates} tone="muted" />
            <Stat
              label="Could Not Read"
              value={result.failed.length}
              tone={result.failed.length ? "red" : "muted"}
            />
          </div>
          {result.processingFees > 0 || result.processingFeeFailed > 0 ? (
            <div className="rounded-xl border border-[#EDEDF0] p-3 text-sm text-[#55555E]">
              {result.processingFees} Toll Processing Fee line(s) added for renters on the new agreement.
              {result.processingFeeFailed > 0 ? ` ${result.processingFeeFailed} could not be saved.` : ""}
            </div>
          ) : null}
          {result.unattributed > 0 ? (
            <div className="rounded-xl border border-[#F0DCBB] bg-[#FDF8EF] p-3 text-sm text-[#8A5A00]">
              {result.unattributed} charge(s) imported with nobody assigned — no rental covered
              those times. They are filtered under &ldquo;Unassigned&rdquo;.
            </div>
          ) : null}
          {result.unknownPlates.length ? (
            <div className="rounded-xl border border-[#F3C9C4] bg-[#FDF2F1] p-3 text-sm text-[#8A1C10]">
              <div className="font-semibold">Plates not in your fleet</div>
              <div className="mt-1">{result.unknownPlates.join(", ")}</div>
              <div className="mt-1 text-xs">
                Add the plate to the vehicle record, then re-import — duplicates are skipped
                automatically.
              </div>
            </div>
          ) : null}
          {result.deadlinesDeferred > 0 ? (
            <div className="rounded-xl border border-[#F0DCBB] bg-[#FDF8EF] p-3 text-sm text-[#8A5A00]">
              {result.deadlinesDeferred} charge(s) were imported without an agency due date. Those columns are not on the database yet.
            </div>
          ) : null}
          {result.unmappedHeaders.length ? (
            <div className="text-xs text-muted-foreground">
              Columns ignored: {result.unmappedHeaders.join(", ")}
            </div>
          ) : null}
          {result.failed.length ? (
            <div className="rounded-xl border border-[#EDEDF0] p-3 max-h-40 overflow-y-auto">
              <div className="text-xs font-semibold tracking-wide text-[#55555E]">
                Rows not imported
              </div>
              <ul className="mt-1.5 space-y-0.5 text-xs text-[#55555E]">
                {result.failed.slice(0, 40).map((f) => (
                  <li key={f.row}>
                    Line {f.row}: {f.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => {
                setResult(null);
                setText("");
              }}
              className="rounded-lg border border-[#EDEDF0] px-4 py-2 text-sm"
            >
              Import Another
            </button>
            <button
              onClick={onDone}
              className="rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Paste the CSV straight from your toll or citation portal. Columns are matched by name,
            vehicles by license plate, and each charge is billed to whoever had the car at that
            moment. A due-date column is the agency deadline. Pay By is {PAY_BY_LEAD_DAYS} days
            before that. Re-importing an overlapping statement is safe — anything already on file is
            skipped.
          </p>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <MicroLabel>Charge Type</MicroLabel>
              <AppSelect aria-label="Charge Type"
                value={chargeType}
                onChange={(e) => setChargeType(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm bg-white"
              >
                {CHARGE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </AppSelect>
            </div>
            <div>
              <MicroLabel>Agency (Fallback)</MicroLabel>
              <input
                value={agency}
                onChange={(e) => setAgency(e.target.value)}
                placeholder="SunPass"
                className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <MicroLabel>Admin Fee Each $</MicroLabel>
              <input
                value={adminFee}
                onChange={(e) => setAdminFee(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                className="mt-1.5 w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm"
              />
            </div>
          </div>
          {chargeType === "toll" ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                aria-label="Add Toll Processing Fee"
                checked={processingFee}
                onChange={(e) => setProcessingFee(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Add Toll Processing Fee
                <span className="block text-xs text-muted-foreground">
                  Fee lines follow each renter's signed agreement. Daily-fee agreements add one fee per toll day.
                </span>
              </span>
            </label>
          ) : null}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            placeholder={
              "License Plate,Transaction Date,Amount,Plaza,Transaction ID\nABC1234,01/05/2026 8:15 AM,$1.75,Veterans Expy,SP-100"
            }
            className="w-full rounded-lg border border-[#EDEDF0] px-3 py-2 text-xs font-mono"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-[#EDEDF0] px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              onClick={run}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D03020] text-white px-4 py-2 text-sm font-medium disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {busy ? "Importing…" : "Import"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "green" | "red" | "muted";
}) {
  const cls =
    tone === "green"
      ? "border-[#CDE7D6] bg-[#F2FAF5] text-[#1F8A4C]"
      : tone === "red"
        ? "border-[#F3C9C4] bg-[#FDF2F1] text-[#8A1C10]"
        : "border-[#EDEDF0] bg-[#FAFAFB] text-[#55555E]";
  return (
    <div className={`rounded-xl border p-5 ${cls}`}>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-[11px]">{label}</div>
    </div>
  );
}
