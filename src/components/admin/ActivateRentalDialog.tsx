import { etToday } from "@/lib/money-rules";
import { maxRentalEndIso } from "@/lib/agreement-dates";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, Check, Car, Loader2, ShieldAlert } from "lucide-react";
import {
  getActivationReadiness,
  activateRental,
  type ActivationReadiness,
} from "@/lib/rentals.functions";
import {
  ACTIVATION_READINESS_REFRESH_EVENT,
  insuranceExceptionWarning,
  isHardBlocker,
  OWNER_APPROVED_RENTAL_REASON,
  canUseOwnerActivatePreset,
  type ActivationRequirementKey,
} from "@/lib/activation-readiness";
import { MicroLabel } from "./ui";
import { ActivationRequirementList } from "./ActivationRequirementList";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { isForSaleVehicleStatus } from "@/lib/fleet-summary";
import { activationSubmitIssues } from "./activation-submit-issues";
import type { FixTarget } from "@/lib/next-step";
import { Button } from "@/components/ui/button";
import { CHECKLIST_EVIDENCE_ENABLED, type EvidencePresentationMap, type EvidenceProjection, type EvidenceField } from "@/lib/checklist-evidence";
import { ChecklistExceptionFields } from "./ChecklistExceptionFields";
import { defaultStartForVehicle } from "@/lib/future-assign";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type VehicleLite = {
  id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  trim?: string | null;
  unit_number?: string | null;
  license_plate?: string | null;
  vin?: string | null;
  status?: string | null;
  weekly_rate?: number | null;
  deposit?: number | null;
};

export function ActivateRentalDialog({
  driver,
  vehicles,
  onClose,
  onActivated,
  isOwner = false,
  onRun,
  renderEvidence,
  evidence,
  evidenceItems,
}: {
  driver: { id: string; full_name?: string | null; vehicle_id?: string | null };
  vehicles: VehicleLite[];
  onClose: () => void;
  onActivated: () => void;
  /** Owner/Admin may apply the preset override reason without typing. */
  isOwner?: boolean;
  onRun?: (target: FixTarget) => void;
  renderEvidence?: (key: ActivationRequirementKey) => ReactNode;
  evidence?: EvidencePresentationMap;
  evidenceItems?: EvidenceProjection[];
}) {
  const check = useServerFn(getActivationReadiness);
  const activate = useServerFn(activateRental);

  const [vehicleId, setVehicleId] = useState<string>(driver.vehicle_id ?? "");
  const [readiness, setReadiness] = useState<ActivationReadiness | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  // Separate from the soft-blocker override: only the Owner exception's
  // insurance warning. A reason typed above never satisfies it.
  const [insuranceAck, setInsuranceAck] = useState(false);

  const [weeklyRate, setWeeklyRate] = useState("");
  const [deposit, setDeposit] = useState("");
  const [startDate, setStartDate] = useState(() => {
    const raw = (driver as { contract_start_date?: string | null }).contract_start_date;
    return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : etToday();
  });
  const [endDate, setEndDate] = useState("");
  const [depositHeld, setDepositHeld] = useState(false);
  const [pickupMiles, setPickupMiles] = useState("");
  const [suppressWelcome, setSuppressWelcome] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [selectedEvidence, setSelectedEvidence] = useState<EvidenceField[]>([]);
  const [evidenceReason, setEvidenceReason] = useState("");

  useEffect(() => {
    const onReadinessChanged = (event: Event) => {
      const changedId = (event as CustomEvent<{ applicationId?: string }>).detail?.applicationId;
      if (changedId === driver.id) setRefreshNonce((n) => n + 1);
    };
    const onFocus = () => setRefreshNonce((n) => n + 1);
    window.addEventListener(ACTIVATION_READINESS_REFRESH_EVENT, onReadinessChanged);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener(ACTIVATION_READINESS_REFRESH_EVENT, onReadinessChanged);
      window.removeEventListener("focus", onFocus);
    };
  }, [driver.id]);

  // Re-check for a new vehicle, a committed requirement change, or a return
  // to this tab — showing stale blockers would be worse than showing none.
  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    setAcknowledged(false);
    setInsuranceAck(false);
    check({ data: { applicationId: driver.id, vehicleId: vehicleId || null } })
      .then((r) => {
        if (cancelled) return;
        setReadiness(r);
        if (r.suggestedWeeklyRate != null && !weeklyRate)
          setWeeklyRate(String(r.suggestedWeeklyRate));
        if (r.suggestedDeposit != null && !deposit) setDeposit(String(r.suggestedDeposit));
        // Same observation as the pre-delivery inspection — prefilled, never re-entered.
        setPickupMiles(r.inspectionMileage != null ? String(r.inspectionMileage) : "");
      })
      .catch((e) => !cancelled && toast.error(e?.message ?? "Could not check readiness"))
      .finally(() => !cancelled && setChecking(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driver.id, vehicleId, refreshNonce]);

  const hardBlockers = useMemo(
    () => (readiness?.blockers ?? []).filter((b) => isHardBlocker(b.code)),
    [readiness],
  );
  const softBlockers = useMemo(
    () => (readiness?.blockers ?? []).filter((b) => !isHardBlocker(b.code)),
    [readiness],
  );

  const insuranceNeedsAck = false;

  const rateNum = Number(weeklyRate.replace(/[^\d.]/g, ""));
  const depositNum = Number(deposit.replace(/[^\d.]/g, "")) || 0;
  const pickupNum = pickupMiles.trim() ? Number(pickupMiles.replace(/[^\d]/g, "")) : null;

  const submitIssues = activationSubmitIssues({ readiness, checking, vehicleId, rate: rateNum, pickupMileage: pickupNum, startDate, acknowledged, overrideReason, insuranceAcknowledged: insuranceAck });
  const canSubmit = !busy && submitIssues.length === 0;

  async function submit() {
    if (!canSubmit) return; // disabled and programmatic paths use the same visible gates
    setBusy(true);
    try {
      const res = await activate({
        data: {
          applicationId: driver.id,
          vehicleId,
          weeklyRate: rateNum,
          depositAmount: depositNum,
          startDate,
          endDate: endDate || null,
          depositHeld,
          pickupMileage: pickupNum,
          overrideBlockers: softBlockers.length > 0 && acknowledged,
          overrideReason: softBlockers.length > 0 && acknowledged ? overrideReason.trim() : undefined,
          insuranceExceptionAck: insuranceNeedsAck && insuranceAck,
          suppressWelcome: isOwner && suppressWelcome,
        },
      });
      if (!res.ok) {
        const msg = (res.blockers ?? []).map((b) => b.message).join(" ");
        toast.error(msg || "Could not activate this rental");
        // Re-check so the dialog reflects whatever changed underneath us.
        const fresh = await check({ data: { applicationId: driver.id, vehicleId } });
        setReadiness(fresh);
        return;
      }
      if (res.auditError) toast.error(res.auditError, { duration: Infinity });
      toast.success(
        res.portalWelcome === "sent"
          ? "Rental Active — Driver Portal Welcome Sent"
          : res.portalWelcome === "suppressed"
            ? "Rental Active — No Welcome Sent"
            : "Rental Active — Driver Portal Welcome Sends Once The Pickup Payment Is Paid",
      );
      onActivated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not activate this rental");
    } finally {
      setBusy(false);
    }
  }

  const selectable = vehicles.filter((v) => v.status !== "retired" && !isForSaleVehicleStatus(v.status));

  return (
    <ModalShell onClose={onClose} size="md" label="Activate Rental">
      <ModalHeader title="Activate Rental"
        subtitle={<>Starts {driver.full_name || "this driver"}&rsquo;s rental, creates their portal login and notifies them.</>}
        onClose={onClose} />
        <ModalBody className="space-y-5">
          <div>
            <MicroLabel>Vehicle</MicroLabel>
            <div className="mt-1.5">
              <VehicleCombobox
                vehicles={selectable as any}
                value={vehicleId || null}
                onChange={(id) => {
                  setVehicleId(id ?? "");
                  // Dated availability: default the Start Date to the car's Available From day.
                  const v = id ? (selectable as Array<{ id: string; status?: string | null; available_from?: string | null }>).find((x) => x.id === id) : null;
                  if (v) setStartDate((cur: string) => defaultStartForVehicle(v, cur) || cur);
                }}
                placeholder="Select A Vehicle…"
                allowNone={false}
                aria-label="Vehicle"
              />
            </div>
          </div>

          {checking ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Checking…
            </div>
          ) : null}

          {readiness?.requirements?.length ? (
            <ActivationRequirementList requirements={readiness.requirements} evidence={evidence} onRun={onRun} renderEvidence={renderEvidence} />
          ) : null}
          {/* Not Collected files are overridden with the same written reason below (server-checked). */}

          {hardBlockers.length > 0 ? (
            <div className="rounded-xl border border-[#F3C9C4] bg-[#FDF2F1] p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#8A1C10]">
                <ShieldAlert className="w-4 h-4" /> Cannot Activate
              </div>
              <ul className="mt-1.5 space-y-1 text-sm text-[#8A1C10]/90">
                {hardBlockers.map((b) => (
                  <li key={b.code}>• {b.message}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {insuranceNeedsAck && readiness ? (
            <div className="rounded-xl border border-[#F3C9C4] bg-[#FDF2F1] p-3" aria-label="Insurance Warning">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#8A1C10]">
                <ShieldAlert className="w-4 h-4" /> Insurance Not Verified
              </div>
              <p className="mt-1.5 text-sm text-[#8A1C10]/90">
                {insuranceExceptionWarning(readiness.insurance.status)}
              </p>
              <label className="mt-2.5 flex items-start gap-2 text-xs text-[#8A1C10]">
                <input
                  type="checkbox"
                  checked={insuranceAck}
                  onChange={(e) => setInsuranceAck(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I acknowledge this insurance warning. This is recorded against my account with the
                  insurance status and the Owner setting.
                </span>
              </label>
            </div>
          ) : null}

          {softBlockers.length > 0 ? (
            <div className="rounded-xl border border-[#F0DCBB] bg-[#FDF8EF] p-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#8A5A00]">
                <AlertTriangle className="w-4 h-4" /> Needs A Written Reason
              </div>
              <ul className="mt-1.5 space-y-1 text-sm text-[#8A5A00]/90">
                {softBlockers.map((b) => (
                  <li key={b.code}>• {b.message}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-warning-foreground">A Written Reason Covers Only The Interview And Pre-Delivery Inspection. Required License Files And Signed Agreement Review Still Apply.</p>
              <label className="mt-2.5 flex items-start gap-2 text-xs text-[#8A5A00]">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I understand and am activating anyway. This is recorded against my account.
                </span>
              </label>
              {acknowledged && (
                <div className="mt-2 space-y-2">
                  {canUseOwnerActivatePreset(isOwner) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => setOverrideReason(OWNER_APPROVED_RENTAL_REASON)}
                      className="text-xs"
                    >
                      Use “owner approved rental”
                    </Button>
                  ) : (
                    <p className="text-[11px] text-[#8A5A00]/80">
                      Admins can apply a preset reason. Enter your own reason below.
                    </p>
                  )}
                  <textarea
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason For Override (Required)"
                    rows={2}
                    aria-label="Reason For Override"
                    className="w-full rounded-md border border-[#F6E7B8] bg-white px-2 py-1.5 text-xs text-[#111114]"
                  />
                </div>
              )}
            </div>
          ) : null}

          {readiness?.warnings?.length ? (
            <div className="rounded-xl border border-[#EDEDF0] bg-[#FAFAFB] p-3">
              <div className="text-xs font-semibold tracking-wide text-[#55555E]">
                Worth Knowing
              </div>
              <ul className="mt-1.5 space-y-1 text-sm text-[#55555E]">
                {readiness.warnings.map((w) => (
                  <li key={w}>• {w}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <MicroLabel>Weekly Rate $</MicroLabel>
              <input
                value={weeklyRate}
                onChange={(e) => setWeeklyRate(e.target.value)}
                inputMode="decimal"
                placeholder="325"
                className={`${inputCls} mt-1.5`}
              />
            </div>
            <div>
              <MicroLabel>Deposit $</MicroLabel>
              <input
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
                inputMode="decimal"
                placeholder="249"
                className={`${inputCls} mt-1.5`}
              />
            </div>
            <div>
              <MicroLabel>Start Date</MicroLabel>
              <DatePickerInput
                type="date"
                min={readiness?.availableFrom ?? undefined}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={`${inputCls} mt-1.5`}
              />
            </div>
            <div>
              <MicroLabel>End Date (Optional)</MicroLabel>
              <DatePickerInput
                type="date"
                value={endDate}
                max={maxRentalEndIso(startDate) ?? undefined}
                onChange={(e) => setEndDate(e.target.value)}
                className={`${inputCls} mt-1.5`}
              />
            </div>
          </div>

          {isOwner && (
            <label className="flex items-start gap-2 text-[13px] text-[#111114]">
              <input type="checkbox" checked={suppressWelcome} onChange={(e) => setSuppressWelcome(e.target.checked)} aria-label="Don't Send Welcome" className="mt-0.5" />
              <span>No Welcome <span className="block text-[11px] text-[#55555E]">Skips The Welcome Email And Text For A Rental Already Underway. Recorded In The Audit Log.</span></span>
            </label>
          )}

          <div>
            <MicroLabel>Pickup Mileage</MicroLabel>
            <input
              value={pickupMiles}
              onChange={(e) => setPickupMiles(e.target.value)}
              inputMode="numeric"
              placeholder="Odometer At Handover"
              aria-label="Pickup Mileage"
              className={`${inputCls} mt-1.5`}
            />
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#55555E]">
              <span>
                {readiness?.inspectionMileage != null && String(readiness.inspectionMileage) === pickupMiles.replace(/[^\d]/g, "")
                  ? "From The Pre-Delivery Inspection — Recorded Once."
                  : readiness?.currentMileage != null
                    ? `Last Reading: ${readiness.currentMileage.toLocaleString("en-US")} mi.`
                    : "No Mileage On File Yet."}
              </span>
              {readiness?.currentMileage != null && !pickupMiles.trim() ? (
                <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => setPickupMiles(String(readiness.currentMileage))}>
                  Use {readiness.currentMileage.toLocaleString("en-US")}
                </Button>
              ) : null}
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={depositHeld}
              onChange={(e) => setDepositHeld(e.target.checked)}
            />
            Deposit Already Collected
          </label>
        </ModalBody>

        <ModalFooter left={submitIssues.length ? <div className="min-w-0 max-w-sm text-xs text-muted-foreground" role="status" aria-label="Activation Still Blocked">
          <span className="font-semibold text-destructive">Activation Still Blocked</span>
          <p className="mt-1">{hardBlockers.length > 0 ? `${hardBlockers.length} Required Item${hardBlockers.length === 1 ? "" : "s"} Still Incomplete. Review The Checklist Above.` : submitIssues[0]?.message}</p>
        </div> : null}>
          <ModalButton onClick={onClose}>Cancel</ModalButton>
          <ModalButton variant="primary" onClick={submit} disabled={!canSubmit}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {busy ? "Activating…" : "Activate Rental"}
          </ModalButton>
        </ModalFooter>
    </ModalShell>
  );
}
