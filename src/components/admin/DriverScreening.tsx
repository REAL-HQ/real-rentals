import { PhoneInput } from "@/components/ui/phone-input";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  ClipboardList,
  FileText,
  Loader2,
  PhoneCall,
  Upload,
  X,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  REQUIRED_DOC_TYPES,
  SCREENING_STATUSES,
  type Application,
  type DriverScreening,
  type RequiredDocType,
  type ScreeningStatus,
} from "./types";
import { PlatformLogo, platformLabel } from "./PlatformLogo";
import { computeReadiness, type ReadinessInput } from "@/lib/readiness";
import { VerificationRecording } from "./VerificationRecording";
import { fmtDateTime } from "@/lib/date-format";
import { useServerFn } from "@tanstack/react-start";
import { withoutInsuranceDecision } from "@/lib/insurance-verification";
import {
  getInsuranceVerificationActivity,
  requestInsuranceVerification,
  setInsuranceVerification,
  type InsuranceVerificationActivity,
} from "@/lib/insurance-verification.functions";
import { DANGER_BADGE } from "@/lib/badge-tone";
import { MIN_RENTER_AGE } from "@/lib/renter-age";
import { DatePickerInput } from "@/components/ui/date-picker-input";

/* ------------------------------------------------------------------ */
/* Disqualifier rules                                                  */
/* ------------------------------------------------------------------ */

/**
 * Hard eligibility problems found during the interview.
 *
 * This used to also return a 0–100 `score`, which is gone. That number was a
 * second, competing answer to "is this applicant any good", computed from a
 * different set of facts with different weights than everything else on the
 * screen — and it read a null accident count and a null licence-points count
 * as a clean record, paying fifteen points for two questions nobody had asked.
 *
 * It was not replaced by the same arithmetic with the nulls removed. That
 * would have swapped one lie for another: an unanswered question would then
 * have scored zero, and the strongest applicant in the pipeline would have
 * dropped from an amber 50 to a red 35 for facts we never collected. Strength
 * now comes from computeReadiness, which keeps unknowns out of the maths
 * entirely and reports separately how much has been asked.
 *
 * What survives is this list, because every rule in it already required an
 * explicit answer. `license_active === false` is a fact. `license_active ==
 * null` is silence, and silence disqualifies nobody.
 */
export function screeningConcerns(s: Partial<DriverScreening>): {
  disqualified: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (s.license_active === false) reasons.push("License Not Active");
  if (s.has_dui === true) reasons.push("DUI On Record");
  if (s.gig_account_status === "deactivated") reasons.push("Gig Account Deactivated");
  if (s.card_in_own_name === false) reasons.push("Payment Card Not In Driver's Name");
  if (s.has_personal_insurance === true && s.insurance_name_matches_license === false) {
    reasons.push("Insurance Name Does Not Match License");
  }
  if (s.driver_age != null && s.driver_age < MIN_RENTER_AGE) reasons.push(`Driver Under ${MIN_RENTER_AGE}`);

  return { disqualified: reasons.length > 0, reasons };
}

/* ------------------------------------------------------------------ */
/* Data hook                                                           */
/* ------------------------------------------------------------------ */

export function useDriverScreening(leadId: string) {
  const [screening, setScreening] = useState<DriverScreening | null>(null);
  const [loading, setLoading] = useState(true);

  // Documents are not loaded here any more. They live in the vault, and the
  // Documents tab owns fetching them. This hook used to pull `lead_documents`
  // alongside the screening row, which is how the same applicant could read
  // 4/4 on one tab and 0/4 on another.
  const load = useCallback(async () => {
    setLoading(true);
    const { data: s } = await supabase
      .from("driver_screenings")
      .select("*")
      .eq("lead_id", leadId)
      .maybeSingle();
    setScreening(s ?? null);
    setLoading(false);
  }, [leadId]);

  useEffect(() => {
    void load();
  }, [load]);

  return { screening, setScreening, loading, reload: load };
}

/* ------------------------------------------------------------------ */
/* Interview Tab                                                       */
/* ------------------------------------------------------------------ */

const GIG_APPS = ["uber", "lyft", "doordash", "instacart", "other"] as const;

export const INTERVIEW_STEPS = [
  "Opening",
  "Gig Qualification",
  "Vehicle Need",
  "License",
  "Insurance",
  "Driving History",
  "Notes",
] as const;

export function InterviewTab({
  driver,
  screening,
  onSaved,
  stepped = false,
}: {
  driver: Application;
  screening: DriverScreening | null;
  onSaved: (next: DriverScreening) => void;
  stepped?: boolean;
}) {
  const [s, setS] = useState<Partial<DriverScreening>>(
    () =>
      screening ?? {
        lead_id: driver.id,
        gig_apps: [],
        license_state: "FL",
      },
  );
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(1);
  const total = INTERVIEW_STEPS.length;
  const show = (n: number) => !stepped || step === n;
  const isLast = step === total;

  useEffect(() => {
    if (screening) setS(screening);
  }, [screening]);

  function up<K extends keyof DriverScreening>(k: K, v: DriverScreening[K] | null) {
    setS((prev) => ({ ...prev, [k]: v }));
  }
  function toggleApp(app: string) {
    const cur = new Set(s.gig_apps ?? []);
    if (cur.has(app)) cur.delete(app);
    else cur.add(app);
    up("gig_apps" as any, Array.from(cur) as any);
  }

  async function completeInterview() {
    setSaving(true);
    try {
      const { disqualified, reasons } = screeningConcerns(s);
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const nowIso = new Date().toISOString();
      const nextStatus: ScreeningStatus = disqualified ? "disqualified" : "docs_pending";
      // qualification_score is deliberately not written. Existing values stay
      // in the column as history; nothing recomputes them and nothing displays
      // them as a current signal. Completing an interview now saves the
      // answers, and coverage rises because the answers exist.
      // The insurance decision columns are never written from the browser.
      const patch: Partial<DriverScreening> = {
        ...withoutInsuranceDecision(s as Record<string, unknown>),
        lead_id: driver.id,
        disqualified,
        disqualification_reason: disqualified ? reasons.join(", ") : null,
        interview_completed_at: nowIso,
        interviewed_by: user?.email ?? user?.id ?? "back-office",
        status: nextStatus,
      };
      const { data, error } = await supabase
        .from("driver_screenings")
        .upsert(patch as any, { onConflict: "lead_id" })
        .select("*")
        .single();
      if (error) throw error;
      onSaved(data as DriverScreening);
      toast.success(
        disqualified
          ? `Interview Saved — Driver Disqualified (${reasons.length} rule${reasons.length === 1 ? "" : "s"})`
          : "Interview Complete. Advanced To Docs Pending.",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save interview");
    } finally {
      setSaving(false);
    }
  }

  const insuranceProvided = s.has_personal_insurance === true;
  // Live readiness over the interview draft. The old readout was a "Preview
  // Score N/100" from the retired screening arithmetic; this shows the
  // interviewer the two things that actually move as they work — how much of
  // the picture is now filled in, and how what they have heard so far reads.
  const preview = computeReadiness({}, s as ReadinessInput);
  const concerns = screeningConcerns(s);

  return (
    <div className="space-y-4">
      {stepped && (
        <div className="sticky top-0 z-10 -mx-6 mb-1 border-b border-[#EDEDF0] bg-white/95 px-6 py-3 backdrop-blur">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-semibold tracking-wider text-[#9A9AA3]">
              Step {step} Of {total}
            </div>
            <div className="text-[13px] font-semibold text-[#111114]">
              {INTERVIEW_STEPS[step - 1]}
            </div>
          </div>
          <div className="mt-2 flex gap-1">
            {INTERVIEW_STEPS.map((label, i) => (
              <button
                key={label}
                type="button"
                title={label}
                aria-label={`Go To Step ${i + 1}: ${label}`}
                onClick={() => setStep(i + 1)}
                className={`h-1.5 flex-1 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/30 ${
                  i + 1 <= step ? "bg-[#D03020]" : "bg-[#EDEDF0] hover:bg-[#DCDCE1]"
                }`}
              />
            ))}
          </div>
        </div>
      )}
      {show(1) && (
        <ScriptCard title="1. Opening">
          <Script>
            "Hey {driver.full_name?.split(/\s+/)[0] ?? "there"}, this is [You] with REAL RENTALS.
            You requested info about renting a car for rideshare. Got a couple minutes so I can get
            you set up?"
          </Script>
        </ScriptCard>
      )}

      {show(2) && (
        <ScriptCard title="2. Gig Qualification">
          <Script>
            "Which apps do you drive on, how long have you been on them, and what does your account
            look like right now?"
          </Script>
          <Field label="Gig Apps">
            <div className="flex flex-wrap gap-1.5">
              {GIG_APPS.map((a) => {
                const on = (s.gig_apps ?? []).includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleApp(a)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                      on
                        ? "border-real-red bg-[rgba(255,59,48,0.10)] text-[#D70015]"
                        : "border-border bg-white hover:bg-soft"
                    }`}
                  >
                    <PlatformLogo platform={a} size={14} />
                    <span>{platformLabel(a)}</span>
                    {on && <CheckCircle2 className="h-3 w-3" />}
                  </button>
                );
              })}
            </div>
          </Field>
          <Row cols={2}>
            <Field label="Gig Account Status (Team Noted)">
              <SelectInput
                value={s.gig_account_status ?? ""}
                onChange={(v) => up("gig_account_status" as any, (v || null) as any)}
                options={[
                  { v: "active", l: "Active" },
                  { v: "pending", l: "Pending" },
                  { v: "deactivated", l: "Deactivated" },
                ]}
              />
            </Field>
            <Field label="Months On Platform">
              <NumInput
                value={s.months_on_platform}
                onChange={(v) => up("months_on_platform" as any, v as any)}
              />
            </Field>
            <Field label="Trip Count">
              <NumInput value={s.trip_count} onChange={(v) => up("trip_count" as any, v as any)} />
            </Field>
            <Field label="Driver Rating">
              <NumInput
                value={s.driver_rating as any}
                step="0.01"
                onChange={(v) => up("driver_rating" as any, v as any)}
              />
            </Field>
          </Row>
          <Field label="Drive Type">
            <Toggle
              options={[
                { v: "full_time", l: "Full Time" },
                { v: "part_time", l: "Part Time" },
              ]}
              value={s.drive_type ?? null}
              onChange={(v) => up("drive_type" as any, v as any)}
            />
          </Field>
        </ScriptCard>
      )}

      {show(3) && (
        <ScriptCard title="3. Vehicle Need And Timing">
          <Script>
            "Do you have a car right now, or is this replacing one? When do you need to be behind
            the wheel? Just to confirm — the rate is $350 a week, weekly in advance, no deposit, on
            a card in your own name. That work?"
          </Script>
          <Row cols={2}>
            <Field label="Has Current Vehicle">
              <BoolToggle
                value={s.has_current_vehicle}
                onChange={(v) => up("has_current_vehicle" as any, v as any)}
              />
            </Field>
            <Field label="Needed By Date">
              <DatePickerInput
                type="date"
                value={s.needed_by_date ?? ""}
                onChange={(e) => up("needed_by_date" as any, (e.target.value || null) as any)}
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm"
              />
            </Field>
            <Field label="Confirmed $350/Week, No Deposit, Card On File">
              <BoolToggle
                value={s.rate_confirmed}
                onChange={(v) => up("rate_confirmed" as any, v as any)}
              />
            </Field>
            <Field label="Card In Own Name">
              <BoolToggle
                value={s.card_in_own_name}
                onChange={(v) => up("card_in_own_name" as any, v as any)}
              />
            </Field>
          </Row>
        </ScriptCard>
      )}

      {show(4) && (
        <ScriptCard title="4. License Verification">
          <Script>
            "What state issued your license, how old are you, and how long have you been licensed?"
          </Script>
          <Row cols={2}>
            <Field label="License State">
              <input
                value={s.license_state ?? ""}
                maxLength={2}
                onChange={(e) =>
                  up("license_state" as any, (e.target.value.toUpperCase() || null) as any)
                }
                className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm "
              />
            </Field>
            <Field label="License Active">
              <BoolToggle
                value={s.license_active}
                onChange={(v) => up("license_active" as any, v as any)}
              />
            </Field>
            <Field label="Driver Age">
              <NumInput value={s.driver_age} onChange={(v) => up("driver_age" as any, v as any)} />
            </Field>
            <Field label="Years Licensed">
              <NumInput
                value={s.license_years}
                onChange={(v) => up("license_years" as any, v as any)}
              />
            </Field>
          </Row>
        </ScriptCard>
      )}

      {show(5) && (
        <ScriptCard title="5. Insurance">
          <Script>
            "Insurance is included, with the policy in your name. One less bill to worry about. I do not need a card from you to finish this call."
          </Script>
          <p className="text-xs text-muted-foreground">
            Optional. Record the policy here after it is issued. These answers are not required to
            finish the interview, send the contract, or hand over the car.
          </p>
          <Field label="Has Personal Insurance">
            <BoolToggle
              value={s.has_personal_insurance}
              onChange={(v) => up("has_personal_insurance" as any, v as any)}
            />
          </Field>
          {insuranceProvided && (
            <Row cols={2}>
              <Field label="Insurance Carrier">
                <input
                  value={s.insurance_carrier ?? ""}
                  onChange={(e) => up("insurance_carrier" as any, (e.target.value || null) as any)}
                  className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm"
                />
              </Field>
              <Field label="Policy Number">
                <input
                  value={s.insurance_policy_number ?? ""}
                  onChange={(e) =>
                    up("insurance_policy_number" as any, (e.target.value || null) as any)
                  }
                  className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm"
                />
              </Field>
              <Field label="Carrier Phone">
                <PhoneInput
                  value={s.insurance_carrier_phone ?? ""}
                  onValueChange={(v) =>
                    up("insurance_carrier_phone" as any, (v || null) as any)
                  }
                  className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm"
                />
              </Field>
              <Field label="Policy Active">
                <BoolToggle
                  value={s.policy_active}
                  onChange={(v) => up("policy_active" as any, v as any)}
                />
              </Field>
              <Field label="Rideshare Endorsement">
                <BoolToggle
                  value={s.rideshare_endorsement}
                  onChange={(v) => up("rideshare_endorsement" as any, v as any)}
                />
              </Field>
              <Field label="Insured Name Matches License">
                <BoolToggle
                  value={s.insurance_name_matches_license}
                  onChange={(v) => up("insurance_name_matches_license" as any, v as any)}
                />
              </Field>
            </Row>
          )}
          {s.has_personal_insurance === false && (
            <div className="flex items-start gap-2 rounded-md border border-[rgba(255,204,51,0.40)] bg-[rgba(255,204,51,0.20)] px-3 py-2 text-sm text-[#946800]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Driver Must Obtain A Policy Before Vehicle Release.
            </div>
          )}
        </ScriptCard>
      )}

      {show(6) && (
        <ScriptCard title="6. Driving History">
          <Script>
            "In the last three years, any accidents at fault? Any DUIs — ever? Any major violations
            like reckless or suspension? How many points on your license right now? And can we pull
            your MVR?"
          </Script>
          <Row cols={2}>
            <Field label="Accidents Last 3 Yr">
              <NumInput
                value={s.accidents_last_3yr}
                onChange={(v) => up("accidents_last_3yr" as any, v as any)}
              />
            </Field>
            <Field label="Has DUI">
              <BoolToggle value={s.has_dui} onChange={(v) => up("has_dui" as any, v as any)} />
            </Field>
            <Field label="Major Violations">
              <BoolToggle
                value={s.major_violations}
                onChange={(v) => up("major_violations" as any, v as any)}
              />
            </Field>
            <Field label="License Points">
              <NumInput
                value={s.license_points}
                onChange={(v) => up("license_points" as any, v as any)}
              />
            </Field>
            <Field label="MVR Authorized">
              <BoolToggle
                value={s.mvr_authorized}
                onChange={(v) => up("mvr_authorized" as any, v as any)}
              />
            </Field>
          </Row>
        </ScriptCard>
      )}

      {show(7) && (
        <ScriptCard title="7. Notes">
          <Script>"Anything else I should know before I lock in your reservation?"</Script>
          <Field label="Interview Notes">
            <textarea
              rows={4}
              value={s.interview_notes ?? ""}
              onChange={(e) => up("interview_notes" as any, (e.target.value || null) as any)}
              className="w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            />
          </Field>
        </ScriptCard>
      )}

      <div className="sticky bottom-0 flex items-center justify-between gap-3 rounded-xl border border-border bg-white p-4 shadow-lg">
        <div className="text-xs min-w-0">
          <div className="text-muted-foreground">From This Interview</div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-lg font-semibold tabular-nums">
              {preview.coverage}% <span className="text-xs font-normal">answered</span>
            </span>
            {preview.qualification !== null && (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                Qualification {preview.qualification} of what is answered
              </span>
            )}
            {concerns.disqualified && (
              <span className={`rounded ${DANGER_BADGE} px-1.5 py-0.5 text-[10px] font-semibold`}>
                Will Disqualify: {concerns.reasons.join(", ")}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {stepped && (
            <button
              type="button"
              onClick={() => setStep((n) => Math.max(1, n - 1))}
              disabled={step === 1}
              className="rounded-md border border-border bg-white px-3 py-2 text-sm font-medium text-[#55555E] hover:bg-soft disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/30"
            >
              Back
            </button>
          )}
          {stepped && !isLast ? (
            <button
              type="button"
              onClick={() => setStep((n) => Math.min(total, n + 1))}
              className="inline-flex items-center gap-2 rounded-md bg-[#111114] px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#111114]/30"
            >
              Next: {INTERVIEW_STEPS[step]}
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={completeInterview}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-md bg-real-red px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D03020]/30"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ClipboardList className="h-4 w-4" />
              )}
              Complete Interview
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Insurance Verification card                                         */
/* ------------------------------------------------------------------ */

const VERIFICATION_SCRIPT = `Hi, I'm calling from REAL RENTALS, a rental car agency in Tampa, Florida. I have your insured, [Name], policy number [X], looking to rent a vehicle starting [date]. Please confirm: policy is active; collision and physical damage coverage extends to a rental vehicle in the insured's care and custody; theft and vandalism are covered; the policy includes Rental Expense Coverage or Loss Of Use; and whether commercial or rideshare use is excluded or endorsed.`;

export function InsuranceVerificationCard({
  leadId,
  screening,
  isOwner,
  canDecide = false,
  onScreening,
  onRecordingChange,
}: {
  leadId: string;
  screening: DriverScreening | null;
  /** Manager or Owner. Only they make the verification decision; the server and database enforce it. */
  canDecide?: boolean;
  /** Recordings are Owner-only; see VerificationRecording. */
  isOwner: boolean;
  onScreening: (next: DriverScreening) => void;
  onRecordingChange?: (hasCurrent: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save(patch: Partial<DriverScreening>) {
    setSaving(true);
    try {
      // The insurance decision columns are never written from the browser.
      const merged = withoutInsuranceDecision({
        lead_id: leadId,
        ...(screening ?? {}),
        ...patch,
      } as Record<string, unknown>);
      const { data, error } = await supabase
        .from("driver_screenings")
        .upsert(merged as any, { onConflict: "lead_id" })
        .select("*")
        .single();
      if (error) throw error;
      onScreening(data as DriverScreening);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  const decide = useServerFn(setInsuranceVerification);
  const request = useServerFn(requestInsuranceVerification);
  const loadActivity = useServerFn(getInsuranceVerificationActivity);
  const [activity, setActivity] = useState<InsuranceVerificationActivity | null>(null);
  const refreshActivity = useCallback(() => {
    loadActivity({ data: { applicationId: leadId } })
      .then(setActivity)
      .catch(() => setActivity(null));
  }, [leadId, loadActivity]);
  useEffect(() => {
    refreshActivity();
  }, [refreshActivity]);

  // Verify or revoke: Manager/Owner only, through the audited server path. Re-reads the row after.
  async function toggleVerified(v: boolean) {
    if (!canDecide) return;
    if (!v && !window.confirm("Revoke insurance verification? This is recorded against your account.")) return;
    setSaving(true);
    try {
      await decide({ data: { applicationId: leadId, verified: v } });
      const { data } = await supabase.from("driver_screenings").select("*").eq("lead_id", leadId).maybeSingle();
      if (data) onScreening(data as DriverScreening);
      toast.success(v ? "Insurance Verified" : "Insurance Verification Revoked");
      refreshActivity();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the insurance decision");
    } finally {
      setSaving(false);
    }
  }

  async function requestVerification() {
    setSaving(true);
    try {
      await request({ data: { applicationId: leadId } });
      toast.success("Verification Requested");
      refreshActivity();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not request verification");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-white">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <PhoneCall className="h-4 w-4 text-muted-foreground" />
        <div className="text-sm font-semibold">Insurance Verification Call</div>
        {screening?.insurance_verified && (
          <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-[rgba(76,217,100,0.30)] bg-[rgba(76,217,100,0.14)] px-2 py-0.5 text-[10px] font-semibold text-[#1F7F36]">
            <CheckCircle2 className="h-3 w-3" /> Verified
          </span>
        )}
      </div>
      <div className="space-y-3 p-4">
        <button
          type="button"
          onClick={() => setExpanded((x) => !x)}
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          Call Script
        </button>
        {expanded && (
          <div className="rounded-md border border-border bg-soft/50 p-3 text-sm italic leading-relaxed text-muted-foreground">
            {VERIFICATION_SCRIPT}
          </div>
        )}
        <Row cols={2}>
          <Field label="Insurance Verified">
            {canDecide ? (
              <BoolToggle value={screening?.insurance_verified ?? null} onChange={toggleVerified} />
            ) : (
              <div className="space-y-1.5">
                <div className="rounded-md bg-soft px-2 py-1.5 text-sm">
                  {screening?.insurance_verified ? "Yes" : "No"}
                </div>
                {!screening?.insurance_verified ? (
                  <button
                    type="button"
                    onClick={() => void requestVerification()}
                    disabled={saving}
                    className="text-xs font-medium text-[#D03020] hover:underline disabled:opacity-50"
                  >
                    Request Verification
                  </button>
                ) : null}
                <p className="text-[11px] text-muted-foreground">Only A Manager Or Admin Can Verify Or Revoke.</p>
              </div>
            )}
          </Field>
          <Field label="Verified By">
            <div className="rounded-md bg-soft px-2 py-1.5 text-sm">
              {screening?.insurance_verified_by ?? "—"}
            </div>
          </Field>
          <Field label="Verified At">
            <div className="rounded-md bg-soft px-2 py-1.5 text-sm">
              {screening?.insurance_verified_at
                ? fmtDateTime(screening.insurance_verified_at)
                : "—"}
            </div>
          </Field>
        </Row>
        {activity?.lastRequest ? (
          <p className="text-[11px] text-[#8A5A00]">
            Verification Requested {fmtDateTime(activity.lastRequest.at)}
            {activity.lastRequest.by ? ` By ${activity.lastRequest.by}` : ""}
          </p>
        ) : null}
        <div>
          <VerificationRecording
            applicationId={leadId}
            canAccess={isOwner}
            onChange={onRecordingChange}
          />
        </div>
        {saving && (
          <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" /> Saving…
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small UI primitives                                                 */
/* ------------------------------------------------------------------ */

function ScriptCard({ title, children }: { title: string; children: React.ReactNode }) {
  // Extract leading "N." from titles like "1. Opening"
  const m = title.match(/^(\d+)\.\s*(.+)$/);
  const step = m ? m[1] : null;
  const label = m ? m[2] : title;
  return (
    <details
      open
      className="group rounded-xl border border-border bg-white overflow-hidden shadow-[0_1px_0_rgba(0,0,0,0.02)]"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 border-b border-transparent px-4 py-3 hover:bg-soft/40 group-open:border-border">
        {step && (
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-black text-[11px] font-semibold text-white">
            {step}
          </span>
        )}
        <div className="text-sm font-semibold">{label}</div>
        <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open:rotate-90" />
      </summary>
      <div className="space-y-3 p-4">{children}</div>
    </details>
  );
}
function Script({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-[#EDEDF0] bg-white">
      <div className="flex items-center gap-2 px-3 pt-2 text-[12px] font-medium text-[#55555E]">
        <PhoneCall className="h-3.5 w-3.5 shrink-0 text-[#55555E]" />
        Suggested Script
      </div>
      <p className="px-3 pb-2.5 pt-1 text-sm italic leading-relaxed text-foreground/80">{children}</p>
    </div>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[10px] font-semibold tracking-wider text-muted-foreground">
        {label}
      </div>
      {children}
    </div>
  );
}
function Row({ cols, children }: { cols: 2 | 3; children: React.ReactNode }) {
  return (
    <div className={`grid grid-cols-1 gap-3 ${cols === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
      {children}
    </div>
  );
}
function NumInput({
  value,
  onChange,
  step,
}: {
  value: number | string | null | undefined;
  onChange: (v: number | null) => void;
  step?: string;
}) {
  return (
    <input
      type="number"
      step={step}
      value={value == null || value === ("" as any) ? "" : String(value)}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm"
    />
  );
}
function SelectInput({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { v: string; l: string }[];
}) {
  return (
    <Select value={value || undefined} onValueChange={(v) => onChange(v)}>
      <SelectTrigger className="h-8 bg-white text-sm">
        <SelectValue placeholder="Select…" />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.v} value={o.v}>
            {o.l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Toggle<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T | null;
  onChange: (v: T) => void;
  options: { v: T; l: string }[];
}) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-border">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          className={`px-3 py-1.5 text-xs font-medium ${
            value === o.v ? "bg-black text-white" : "bg-white text-foreground hover:bg-soft"
          }`}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}
function BoolToggle({
  value,
  onChange,
}: {
  value: boolean | null | undefined;
  onChange: (v: boolean) => void;
}) {
  return (
    <Toggle<"yes" | "no">
      value={value == null ? null : value ? "yes" : "no"}
      onChange={(v) => onChange(v === "yes")}
      options={[
        { v: "yes", l: "Yes" },
        { v: "no", l: "No" },
      ]}
    />
  );
}

// Keep unused import references from tree-shaking accidentally breaking the tsc
// (no-op re-export to satisfy potential future imports)
export { SCREENING_STATUSES };
