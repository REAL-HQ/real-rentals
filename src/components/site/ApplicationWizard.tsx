import { etToday } from "@/lib/money-rules";
import { useFileDrop } from "@/components/use-file-drop";
import { CheckboxInput } from "@/components/ui/checkbox-input";
import { inspectFiles } from "@/components/FileUploader";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Loader2,
  Mail,
  Upload,
  Car,
  CalendarCheck,
  ChevronRight,
  IdCard,
  Wallet,
  Smartphone,
  MapPin,
  ListChecks,
  ShieldCheck,
  Users,
} from "lucide-react";
import { CONTACT_PEOPLE_FIELDS, contactPeopleFromRow, contactPeopleSchema, hasAnyContactPeople, type ContactPeople } from "@/lib/application-contacts";
import { PhoneInput } from "@/components/ui/phone-input";
import { toast } from "sonner";
import { DocumentCapture } from "./DocumentCapture";
import { Logo } from "./Logo";
import { getApplicationForWizard, updateApplicationStep } from "@/lib/applications.functions";
import { saveApplicantAdditionalDrivers } from "@/lib/additional-drivers.functions";
import { AdditionalDriversQuestion } from "@/components/site/AdditionalDriversQuestion";
import type { AdditionalDriverInput } from "@/lib/additional-drivers";
import { INSURANCE_CONSENT_CHECKBOX_LABEL, INSURANCE_CONSENT_ITEMS } from "@/lib/insurance-consent";
import { APPLICANT_UPLOAD_ACCEPT, uploadApplicantFile, UploadTooLarge } from "@/lib/applicant-upload";
import { clearResumeToken } from "@/lib/resume-token";
import { forgetDeviceDraft, rememberDeviceDraft } from "@/lib/device-draft";
import { WelcomeBack } from "./WelcomeBack";
import { FadeUp } from "./FadeUp";
import { fmtDate as formatDate } from "@/lib/date-format";
import { APPLY_PROGRESS_ENABLED } from "@/lib/apply-progress";
import { UPLOAD_PRECHECK_ENABLED } from "@/lib/upload-precheck";
import { APPLY_VEHICLE_PREFILL_ENABLED, storedBookingVehicle } from "@/lib/apply-vehicle-prefill";
import { supabase } from "@/integrations/supabase/client";
import { earliestStartIso } from "@/lib/listing-availability";
import { APPLICATION_RESUME_ENABLED } from "@/lib/application-resume-flag";
import { APPLICATION_LOCKED_MESSAGE, APPLICATION_LOCKED_NEXT_STEP } from "@/lib/application-edit-status";
import { PROFILE_ALL_SET_BODY, PROFILE_ALL_SET_HEADING, PROFILE_CAR_HINT } from "@/lib/returning-applicant";
import {
  createSaveSequencer,
  isApplicationLockedError,
  isRetryableSaveError,
  retryDelayMs,
  SaveSuperseded,
  saveThenMark,
  UPLOAD_SAVE_FAILED_MESSAGE,
  type SaveStatus,
} from "@/lib/wizard-save";
import { DatePickerInput } from "@/components/ui/date-picker-input";

/*
 * ONE application, TWO parts.
 *
 * Part 1 — Quick Application is everything we need to pick the phone up and
 * call somebody: what they want to drive, when, for roughly how long, and what
 * their gig work looks like. Nine questions, no documents, no address, no
 * eligibility gate. Submitting it is the conversion: the application is real,
 * staff see it, readiness evaluates it.
 *
 * Part 2 — Complete Your Driver Profile is the paperwork: licence, gig
 * screenshots, trip history, address. Insurance is included and is not asked
 * for here. Part 2 is optional, resumable, and its
 * absence means "not finished yet", never "abandoned".
 *
 * There is one application row, one document vault and one wizard. Part 2 is a
 * later phase of this component, not a second system.
 */

type Phase = "rental" | "driving" | "submitted" | "documents" | "profile_complete";

const PART1_STEPS: Phase[] = ["rental", "driving"];

const PHASES: readonly Phase[] = [
  "rental",
  "driving",
  "submitted",
  "documents",
  "profile_complete",
];

/**
 * Where an application written by the old wizard picks up.
 *
 * The step names changed with the Part 1 / Part 2 split, and the column is
 * full of the old ones — every partial application in production sits on
 * `eligibility`. Casting the column straight to Phase rendered none of the
 * five branches: the applicant clicked the link in a recovery email and got a
 * logo and an empty page. Anything unrecognised starts at the beginning,
 * which is safe because every answer is prefilled from the row.
 */
const LEGACY_PHASES: Record<string, Phase> = {
  eligibility: "rental",
  rental: "rental",
  gig: "driving",
  driver: "driving",
  // Real historical values too — they appear in application-stage.ts and the
  // old scoring prompt. They sat after the gig step, so they resume there
  // rather than restarting at question one.
  vehicle: "driving",
  review: "submitted",
  complete: "submitted",
  confirmation: "submitted",
  done: "submitted",
};

function phaseFrom(stored: unknown): Phase {
  const raw = typeof stored === "string" ? stored.trim().toLowerCase() : "";
  if ((PHASES as readonly string[]).includes(raw)) return raw as Phase;
  return LEGACY_PHASES[raw] ?? "rental";
}

/**
 * The fields each step owns, so autosave writes exactly what is on screen.
 *
 * A step must not autosave a field it does not show — a half-filled later step
 * would otherwise overwrite good data with nulls.
 */
function fieldsFor(phase: Phase, s: WizardState): Record<string, unknown> {
  switch (phase) {
    case "rental":
      return {
        vehicle_size: s.vehicle_size,
        pickup_date: s.pickup_date,
        preferred_vehicle_id: storedBookingVehicle(),
        expected_duration: s.expected_duration,
        city: s.city,
        state: s.state,
      };
    case "driving":
      return {
        platforms: s.platforms,
        gig_status: s.gig_status,
        trips_completed: s.trips_completed,
        rating: s.rating,
        drive_type: s.drive_type,
      };
    default:
      return {};
  }
}

/**
 * Wizard writes ride a keepalive request, so one sent as the page is hidden
 * or closed still reaches the server. This goes through the normal server
 * function client (same serializer, validator and middleware) via its `fetch`
 * option. navigator.sendBeacon was considered: the endpoint would accept a
 * JSON POST, but a beacon cannot carry the server-function headers and would
 * mean hand-writing the framework's internal payload format.
 */
const keepaliveFetch: typeof fetch = (input, init) => fetch(input, { ...init, keepalive: true });

// ---------------------------------------------------------------- vocabulary

const VEHICLE_OPTS = ["Sedan", "SUV", "XL"] as const;

/**
 * Duration bands, not a return date.
 *
 * An applicant filling this in has not been quoted a rate and has not seen a
 * car. Asking them for an exact return date produced a contractual-looking
 * value that was really a guess, and it then flowed into the rental agreement.
 * The stored values are new; applications.return_date keeps its history and is
 * never reinterpreted as one of these.
 */
const DURATION_OPTS = [
  // Months, because that is how these rentals actually run. Deliberately not
  // phrased as a minimum anywhere an applicant can see: somebody who needs a
  // car for three weeks still applies, and the team decides. The old
  // week-scale values stay readable on historical applications — see
  // DURATION_LABEL in DriversPanel — they are just no longer offered.
  { value: "1_month", label: "1 Month" },
  { value: "2_months", label: "2 Months" },
  { value: "3_months", label: "3 Months" },
  { value: "4plus_months", label: "4+ Months" },
  { value: "not_sure", label: "Not Sure Yet" },
] as const;

/**
 * Stored verbatim, because the readiness model already understands these exact
 * strings. Only the question above them changed.
 */
const GIG_STATUS_OPTS = [
  { value: "Yes, already driving", label: "Yes, Already Driving" },
  { value: "Not yet, ready to start", label: "Not Yet — Ready To Start" },
  { value: "No", label: "No" },
] as const;

const DRIVE_TYPE_OPTS = [
  { value: "full_time", label: "Full-Time" },
  { value: "part_time", label: "Part-Time" },
] as const;

const PLATFORM_OPTS = [
  "Uber",
  "Lyft",
  "DoorDash",
  "Uber Eats",
  "Instacart",
  "GrubHub",
  "Amazon Flex",
  "Other",
];

type WizardState = {
  full_name: string;
  city: string | null;
  state: string | null;
  source: string | null;
  // Part 1
  vehicle_size: string | null;
  pickup_date: string | null;
  expected_duration: string | null;
  platforms: string[];
  gig_status: string | null;
  trips_completed: string | null;
  rating: number | null;
  drive_type: string | null;
  insurance_answer: string | null;
  // Part 2
  license_valid: boolean | null;
  insurance_carrier: string | null;
  insurance_expires_on: string | null;
  insurance_rideshare_endorsement: boolean | null;
  address: string | null;
  zip: string | null;
  // Optional reference + emergency contact.
  reference_name: ContactPeople["reference_name"];
  reference_phone: ContactPeople["reference_phone"];
  reference_relationship: ContactPeople["reference_relationship"];
  emergency_contact_name: ContactPeople["emergency_contact_name"];
  emergency_contact_phone: ContactPeople["emergency_contact_phone"];
  emergency_contact_relationship: ContactPeople["emergency_contact_relationship"];

  /*
   * Documents are tracked as presence, not paths.
   *
   * The server no longer returns storage paths to a resume-token bearer — a
   * path plus a bucket is the shape of an object, and a resume link is a
   * bearer credential that travels by email. The wizard only ever used the
   * path for truthiness anyway; the preview it shows is a local object URL of
   * the file the applicant just picked.
   *
   * `*_on_file` is what the server said. `*_added` is a path from an upload in
   * this session, which is the one case the browser legitimately holds one.
   */
  license_photo_on_file: boolean;
  insurance_doc_on_file: boolean;
  profile_screenshot_on_file: boolean;
  income_proof_on_file: boolean;
  /** Display names of the stored screenshots, in stored order. */
  trip_screenshot_names: string[];
  /** Filenames of the stored screenshots the applicant still wants. */
  trip_screenshots_keep: string[];
  /** Storage paths uploaded during this session only. */
  trip_screenshots_added: string[];

  /** The policy number is never returned in full; this is the last four. */
  insurance_policy_on_file: boolean;
  insurance_policy_last4: string | null;
  /** Set only when the applicant chooses to replace it. */
  insurance_policy_number: string | null;
};

// ------------------------------------------------------------- progress bar

const PHASE_LABELS: Record<string, string> = {
  your_info: "Your Info",
  rental: "Rental",
  driving: "Driving",
  submitted: "Done",
};

/**
 * Progress segments, driven by entry path. Homepage users completed the
 * contact step in /apply before the wizard mounted, so it is the first
 * segment. City-page users gave their contact details in the hero form.
 */
export function getBarSegments(source: string | null | undefined): {
  key: string;
  label: string;
}[] {
  const core = [...PART1_STEPS, "submitted"].map((k) => ({ key: k, label: PHASE_LABELS[k] }));
  if (source === "homepage") return [{ key: "your_info", label: "Your Info" }, ...core];
  return core;
}

export function ProgressBar({
  current,
  source,
}: {
  current: string;
  source: string | null | undefined;
}) {
  const segments = getBarSegments(source);
  const currentIdx = segments.findIndex((s) => s.key === current);
  return (
    <div className="flex items-center gap-1.5 md:gap-2">
      {segments.map((s, i) => {
        const done = i < currentIdx;
        const active = i === currentIdx;
        return (
          <div key={s.key} className="flex-1">
            <div
              className={`h-1.5 rounded-full transition-colors ${done || active ? "bg-real-red" : "bg-border"}`}
            />
            <div
              className={`mt-1.5 text-xs tracking-wide text-center ${active ? "text-real-red font-semibold" : "text-muted-foreground"}`}
            >
              {s.label}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Panel loads only when APPLY_PROGRESS_ENABLED is exactly true. */
export function ApplyProgressSlot({
  stepKey,
  showNeeded,
  className = "",
}: {
  stepKey: string;
  showNeeded: boolean;
  className?: string;
}) {
  const [View, setView] = useState<
    null | ((props: { stepKey: string; showNeeded: boolean; className?: string }) => React.ReactNode)
  >(null);
  useEffect(() => {
    if (APPLY_PROGRESS_ENABLED !== true) return;
    let live = true;
    void import("@/components/site/ApplyProgress").then((mod) => {
      if (live) setView(() => mod.ApplyProgress);
    });
    return () => {
      live = false;
    };
  }, []);
  if (APPLY_PROGRESS_ENABLED !== true || View == null) return null;
  return <View stepKey={stepKey} showNeeded={showNeeded} className={className} />;
}

// ------------------------------------------------------------------ wizard

export function ApplicationWizard({ token }: { token: string }) {
  const fetchApp = useServerFn(getApplicationForWizard);
  const updateStep = useServerFn(updateApplicationStep);
  const [state, setState] = useState<WizardState | null>(null);
  const [phase, setPhase] = useState<Phase>("rental");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A decided application is shown, not edited. The server refuses the write
  // either way; this keeps the applicant from filling in a form that cannot save.
  const [locked, setLocked] = useState(false);
  // Read by the save paths (which run outside render) so nothing is sent once locked.
  const lockedRef = useRef(false);
  lockedRef.current = locked;

  // Autosave. Answers used to live only in React state until the applicant
  // pressed Next, so closing the tab on the last question of a step threw the
  // whole step away. This writes a couple of seconds after typing stops, and
  // saves fields only — the phase moves when somebody presses a button.
  const latest = useRef<WizardState | null>(null);
  const dirty = useRef(false);
  latest.current = state;
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;

  // Every write goes through one queue (see wizard-save.ts): an autosave on
  // the wire finishes before a step change is sent, and an autosave that has
  // not started is dropped once the step changes, so current_step can never
  // be walked backwards by a slow autosave.
  const seqRef = useRef<ReturnType<typeof createSaveSequencer> | null>(null);
  if (!seqRef.current) seqRef.current = createSaveSequencer();
  const seq = seqRef.current;
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failedRounds = useRef(0);

  const update = <K extends keyof WizardState>(k: K, v: WizardState[K]) => {
    dirty.current = true;
    setState((p) => (p ? { ...p, [k]: v } : p));
  };

  const clearRetry = () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  };

  /** A decided application: stop every save and show the read-only screen. */
  const lockNow = () => {
    lockedRef.current = true;
    dirty.current = false;
    clearRetry();
    setLocked(true);
    forgetDeviceDraft(token);
  };

  /**
   * Save the fields on screen now. `flush` is the page going away (tab
   * hidden, page hidden, unmount): it uses the same keepalive request but
   * does not wait behind a write already on the wire, because a hidden page
   * may be frozen before that write answers.
   */
  const autosaveNow = (reason: "debounce" | "retry" | "flush") => {
    const snapshot = latest.current;
    const p = phaseRef.current;
    if (!snapshot || !dirty.current || lockedRef.current) return;
    if (p !== "rental" && p !== "driving") return;
    dirty.current = false;
    clearRetry();
    setSaveStatus("saving");
    const startedIn = seq.epoch;
    const write = () =>
      updateStep({
        data: { token, step: p, ...fieldsFor(p, snapshot) } as never,
        fetch: keepaliveFetch,
      });
    const job =
      reason === "flush" && seq.busy
        ? write()
        : seq.autosave(write);
    job
      .then(() => {
        failedRounds.current = 0;
        setSavedAt(Date.now());
        rememberDeviceDraft(token);
        if (!dirty.current) setSaveStatus("saved");
      })
      .catch((err: unknown) => {
        // Decided application: terminal. No retry, no "Couldn't Save" — the
        // read-only screen replaces the form.
        if (isApplicationLockedError(err)) {
          lockNow();
          return;
        }
        // Overtaken by Next/Submit, which wrote these same fields itself.
        if (err instanceof SaveSuperseded || seq.epoch !== startedIn) return;
        dirty.current = true;
        setSaveStatus("error");
        // The queue already retried quickly. Keep trying in the background,
        // further apart, rather than waiting for the next keystroke — but
        // only for failures a retry can fix (not an expired link).
        if (isRetryableSaveError(err) && failedRounds.current < 6) {
          failedRounds.current += 1;
          clearRetry();
          retryTimer.current = setTimeout(
            () => autosaveRef.current("retry"),
            retryDelayMs(failedRounds.current, { baseMs: 5000, maxMs: 60000 }),
          );
        }
      });
  };
  const autosaveRef = useRef(autosaveNow);
  autosaveRef.current = autosaveNow;

  useEffect(() => {
    if (!state || !dirty.current || locked) return;
    if (phase !== "rental" && phase !== "driving") return;
    const t = setTimeout(() => autosaveRef.current("debounce"), 1500);
    return () => clearTimeout(t);
  }, [state, phase, locked]);

  // Leaving the page must not lose the last few seconds of typing: flush on
  // tab hide, page hide (iOS Safari fires pagehide, not unload) and unmount.
  // Coming back online retries a save that failed while offline.
  useEffect(() => {
    const flush = () => autosaveRef.current("flush");
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const onOnline = () => {
      if (dirty.current) autosaveRef.current("retry");
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      clearRetry();
      flush();
    };
  }, []);

  useEffect(() => {
    fetchApp({ data: { token } })
      .then(async (row) => {
        if (row.editable === false) setLocked(true);
        let phase = phaseFrom(row.current_step);
        let earlierStepOpen = false;
        if (APPLICATION_RESUME_ENABLED === true) {
          const mod = await import("@/lib/application-resume");
          const progress = mod.progressFromWizard(row);
          if (progress.phase) phase = progress.phase;
          earlierStepOpen = progress.phase === "rental" || progress.phase === "driving";
        }
        // A submitted applicant who still owes us something (the missing-items
        // message links here) lands straight on the upload step.
        const stored = phaseFrom(row.current_step);
        const owesItems =
          !row.license_photo_on_file || !row.profile_screenshot_on_file || !row.income_proof_on_file;
        if (owesItems && !earlierStepOpen && (stored === "submitted" || stored === "documents" || stored === "profile_complete")) {
          phase = "documents";
        }
        setState({
          full_name: row.full_name ?? "",
          city: row.city,
          state: row.state,
          source: (row as { source?: string | null }).source ?? null,
          vehicle_size: row.vehicle_size,
          pickup_date: row.pickup_date,
          expected_duration: row.expected_duration,
          platforms: row.platforms ?? [],
          gig_status: row.gig_status,
          trips_completed: row.trips_completed ?? null,
          rating: row.rating ?? null,
          drive_type: row.drive_type,
          insurance_answer: row.insurance_answer,
          license_valid: row.license_valid,
          insurance_carrier: row.insurance_carrier ?? null,
          insurance_expires_on: row.insurance_expires_on ?? null,
          insurance_rideshare_endorsement: row.insurance_rideshare_endorsement ?? null,
          address: row.address,
          zip: row.zip,
          ...contactPeopleFromRow(row as unknown as Record<string, unknown>),
          license_photo_on_file: row.license_photo_on_file,
          insurance_doc_on_file: row.insurance_doc_on_file,
          profile_screenshot_on_file: row.profile_screenshot_on_file,
          income_proof_on_file: Boolean(row.income_proof_on_file),
          trip_screenshot_names: row.trip_screenshot_names,
          trip_screenshots_keep: [...row.trip_screenshot_names],
          trip_screenshots_added: [],
          insurance_policy_on_file: row.insurance_policy_on_file,
          insurance_policy_last4: row.insurance_policy_last4,
          insurance_policy_number: null,
        });
        setPhase(phase);
        // Keep this draft on this device so a discarded tab or an app switch
        // reopens it instead of asking for a secure link (src/lib/device-draft.ts).
        if (row.editable === false) forgetDeviceDraft(token);
        else rememberDeviceDraft(token);
      })
      .catch((e) => {
        // Only a dead link is forgotten; a network blip keeps the draft.
        if (/no longer valid/i.test(String(e?.message ?? ""))) forgetDeviceDraft(token);
        setLoadError(e?.message ?? "Could not load your application.");
      });
  }, [token, fetchApp]);

  if (loadError) return <LinkExpired message={loadError} />;
  if (locked) return <ApplicationLocked />;

  if (!state) {
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  const go = async (next: Phase, payload: Record<string, unknown>) => {
    // Stand the autosave down before the explicit write, not after it. The
    // debounced timer used to be cancelled only when setPhase re-ran the
    // effect, which happens after the await — so on a slow connection a stale
    // step:"rental" write could land behind step:"submitted" and rewind
    // current_step, which in turn made the recovery cron think this applicant
    // had not finished and email them to say so.
    //
    // The write is also sequenced: seq.stepChange waits for any autosave
    // already on the wire, and drops any not yet started, so nothing older
    // can land after it. Serialization conflicts and network drops are
    // retried with backoff; every field here is an absolute value.
    dirty.current = false;
    clearRetry();
    setSaving(true);
    setSaveStatus("saving");
    try {
      await seq.stepChange(() =>
        updateStep({ data: { token, step: next, ...payload } as never, fetch: keepaliveFetch }),
      );
      dirty.current = false;
      failedRounds.current = 0;
      setSavedAt(Date.now());
      rememberDeviceDraft(token);
      setSaveStatus("saved");
      setPhase(next);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e: unknown) {
      // Decided application: terminal, never retried. Show the read-only screen.
      if (isApplicationLockedError(e)) {
        lockNow();
        return;
      }
      // The step did not move, and neither did these answers: let autosave
      // (and the Retry in the status line) pick them up again.
      if (Object.keys(payload).length) dirty.current = true;
      setSaveStatus("error");
      toast.error(e instanceof Error ? e.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const inPart1 = phase === "rental" || phase === "driving";
  const wizardSteps = (
    <WizardSteps
      phase={phase}
      state={state}
      update={update}
      saving={saving}
      savedAt={savedAt}
      saveStatus={saveStatus}
      onLocked={lockNow}
      onRetrySave={() => {
        dirty.current = true;
        failedRounds.current = 0;
        autosaveRef.current("retry");
      }}
      inPart1={inPart1}
      token={token}
      go={go}
      setPhase={setPhase}
    />
  );

  return (
    <div className="min-h-screen w-full">
      {/* grid-cols-1 is load-bearing, not tidiness. Without it the single
          mobile track is `auto`, which sizes to the widest child's content —
          Part 2's section rows have a long no-wrap blurb — and the whole page
          scrolled sideways at 375px. min-w-0 stops the track from being
          widened by an overflowing descendant. */}
      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] lg:min-h-screen bg-soft min-w-0">
        <SideRail phase={phase} source={state.source} />
        {APPLY_PROGRESS_ENABLED ? (
          <div className="min-w-0">
            <ApplyProgressSlot
              stepKey={phase}
              showNeeded={phase === "rental" && state.source !== "homepage"}
              className="px-5 pt-4 md:px-8"
            />
            <FadeUp delay={50} className="min-w-0">
              <div className="p-5 md:p-8 min-w-0">{wizardSteps}</div>
            </FadeUp>
          </div>
        ) : (
        <FadeUp delay={50} className="min-w-0">
          <div className="p-5 md:p-8 min-w-0">{wizardSteps}</div>
        </FadeUp>
        )}
      </div>
    </div>
  );
}

function WizardSteps({
  phase,
  state,
  update,
  saving,
  savedAt,
  saveStatus,
  onLocked,
  onRetrySave,
  inPart1,
  token,
  go,
  setPhase,
}: {
  phase: Phase;
  state: WizardState;
  update: <K extends keyof WizardState>(k: K, v: WizardState[K]) => void;
  saving: boolean;
  savedAt: number | null;
  saveStatus: SaveStatus;
  onLocked: () => void;
  onRetrySave: () => void;
  inPart1: boolean;
  token: string;
  go: (next: Phase, payload: Record<string, unknown>) => void;
  setPhase: (phase: Phase) => void;
}) {
  return (
    <>
      {/* The side rail is desktop-only, so on mobile it would otherwise
          carry no branding at all once the site nav was removed. One mark,
          either way — never both on screen at once. */}
      <div className="lg:hidden mb-6">
        <div className="mb-5">
          <Logo width={84} offset={false} href={false} />
        </div>
        {inPart1 && (
          <>
            <ProgressBar current={phase} source={state.source} />
            <SavedIndicator savedAt={savedAt} saving={saving} status={saveStatus} onRetry={onRetrySave} />
          </>
        )}
      </div>
      {/* The mobile header above is lg:hidden; desktop gets the same status line. */}
      {inPart1 && (
        <div className="hidden lg:flex justify-end -mt-1 mb-2">
          <SavedIndicator savedAt={savedAt} saving={saving} status={saveStatus} onRetry={onRetrySave} />
        </div>
      )}

      {phase === "rental" && (
        <RentalStep
          state={state}
          update={update}
          saving={saving}
          onNext={() => go("driving", fieldsFor("rental", state))}
        />
      )}
      {phase === "driving" && (
        <DrivingStep
          token={token}
          state={state}
          update={update}
          saving={saving}
          onBack={() => setPhase("rental")}
          // Submit is only reachable with the Insurance Authorization ticked.
          onSubmit={() => go("submitted", { ...fieldsFor("driving", state), insurance_consent: true })}
        />
      )}
      {phase === "submitted" && (
        <ApplicationReceived
          state={state}
          onContinue={() => go("documents", {})}
          saving={saving}
        />
      )}
      {(phase === "documents" || phase === "profile_complete") && (
        <DriverProfile
          token={token}
          onLocked={onLocked}
          state={state}
          update={update}
          phase={phase}
          onFinish={async () => {
            await go("profile_complete", {});
            // Done for now: stop this tab holding a credential for a
            // flow nobody is in any more. The emailed link still works.
            clearResumeToken();
            forgetDeviceDraft();
          }}
          saving={saving}
        />
      )}

      {inPart1 && (
        <p className="mt-6 text-center text-[11px] text-muted-foreground lg:hidden">
          No documents needed to apply · No payment required.
        </p>
      )}
    </>
  );
}

function LinkExpired({ message }: { message: string }) {
  return (
    <div className="mx-auto max-w-lg px-6 py-24 text-center">
      <h1 className="text-2xl font-semibold">We Couldn't Open That Link</h1>
      <p className="mt-3 text-sm text-muted-foreground leading-relaxed">{message}</p>
      <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Enter your email and we'll send a fresh link to the address on your application.</p>
      <div className="mt-6 text-left">
        <WelcomeBack expired />
      </div>
      <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
        <a
          href="mailto:team@drivereal.com"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-real-red px-6 py-3 text-sm font-semibold text-white hover:opacity-90"
        >
          <Mail className="h-4 w-4" /> Ask Us For A New Link
        </a>
        <Link
          to="/apply"
          className="inline-flex items-center justify-center rounded-lg border border-border bg-white px-6 py-3 text-sm font-medium hover:border-foreground/40"
        >
          Start A New Application
        </Link>
      </div>
    </div>
  );
}

/**
 * Read-only state for a decided application. Deliberately the same words for
 * every decision: the link does not say whether somebody was approved or not.
 */
function ApplicationLocked() {
  return (
    <div className="mx-auto max-w-lg px-6 py-24 text-center" data-application-locked>
      <h1 className="text-2xl font-semibold">Your Application Is Already Submitted</h1>
      <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
        {APPLICATION_LOCKED_MESSAGE}
      </p>
      <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{APPLICATION_LOCKED_NEXT_STEP}</p>
      <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
        <Link
          to="/apply"
          className="inline-flex items-center justify-center rounded-lg bg-real-red px-6 py-3 text-sm font-semibold text-white hover:opacity-90"
        >
          Start A New Application
        </Link>
        <a
          href="mailto:team@drivereal.com"
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-white px-6 py-3 text-sm font-medium hover:border-foreground/40"
        >
          <Mail className="h-4 w-4" /> Contact Us
        </a>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Already approved?{" "}
        <Link to="/login" className="underline underline-offset-4">
          Sign In To Your Account
        </Link>{" "}
        · Call (888) 833-8280
      </p>
    </div>
  );
}

function SideRail({ phase, source }: { phase: Phase; source: string | null | undefined }) {
  const inPart1 = phase === "rental" || phase === "driving";
  const segments = getBarSegments(source);
  const currentIdx = segments.findIndex((s) => s.key === phase);
  return (
    <aside className="hidden lg:flex flex-col bg-[#141416] text-white p-8">
      <div>
        {/* The same mark the rest of the site uses, not a second treatment of
            it. This rail used to draw its own: a red "REAL" pill beside spaced
            "RENTALS" text, which is not the logo — the logo is a red block
            with a white inner rule and the two words stacked inside it. Not a
            link, because an applicant mid-form should not lose their place by
            tapping the branding. */}
        <Logo width={104} offset={false} href={false} />
        <h2 className="mt-8 text-2xl font-semibold leading-snug">
          {inPart1 ? "Quick Application" : "Your Application Is In"}
        </h2>
        <p className="mt-3 text-sm text-white/60 leading-relaxed">
          {inPart1
            ? "A handful of questions about what you drive and what you need. No documents, no uploads."
            : "Everything below is optional. Photos save as soon as they upload; press Save under anything you type."}
        </p>
        {inPart1 && (
          <ol className="mt-10 space-y-1">
            {segments.map((s, i) => {
              const done = i < currentIdx;
              const active = i === currentIdx;
              return (
                <li
                  key={s.key}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${active ? "bg-white/10" : ""}`}
                >
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                      done
                        ? "bg-real-red text-white"
                        : active
                          ? "border border-real-red text-real-red"
                          : "border border-white/20 text-white/40"
                    }`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span
                    className={`text-sm ${active ? "font-semibold text-white" : done ? "text-white/80" : "text-white/40"}`}
                  >
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <p className="mt-auto pt-10 text-[11px] text-white/40">No payment required to apply.</p>
    </aside>
  );
}

// ------------------------------------------------------------- shared bits

function StepHeader({ eyebrow, title, sub }: { eyebrow: string; title: string; sub?: string }) {
  return (
    <div className="mb-5">
      <div className="text-xs tracking-wide font-semibold text-real-red">
        {eyebrow}
      </div>
      <h2 className="mt-1.5 text-xl md:text-2xl font-semibold">{title}</h2>
      {sub && <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{sub}</p>}
    </div>
  );
}

function Choice<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <div className="text-xs tracking-wide text-muted-foreground font-semibold">
        {label}
      </div>
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(o.value)}
              className={`rounded-lg border px-4 min-h-11 text-sm transition ${active ? "border-real-red bg-real-red text-white" : "border-border bg-white text-foreground hover:border-foreground/40"}`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function YesNo({
  label,
  value,
  onChange,
  yesLabel = "Yes",
  noLabel = "No",
}: {
  label: string;
  value: boolean | null;
  onChange: (v: boolean) => void;
  yesLabel?: string;
  noLabel?: string;
}) {
  return (
    <div>
      <div className="text-xs tracking-wide text-muted-foreground font-semibold">
        {label}
      </div>
      <div className="mt-2 flex gap-2">
        {[true, false].map((v) => {
          const active = value === v;
          return (
            <button
              key={String(v)}
              type="button"
              onClick={() => onChange(v)}
              className={`rounded-lg border px-5 min-h-11 text-sm transition ${active ? "border-real-red bg-real-red text-white" : "border-border bg-white text-foreground hover:border-foreground/40"}`}
            >
              {v ? yesLabel : noLabel}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * "Saved" — so leaving the page does not feel like losing the work.
 *
 * It says Saved only after a write has actually returned. Claiming otherwise
 * would be worse than saying nothing, because an applicant who believes their
 * answers are safe will close the tab.
 *
 * Non-blocking status: Saving… / Saved / Couldn't Save — Retry. A failed save
 * says so (it used to fail silently until the next keystroke) and offers a
 * Retry, in a polite live region so a screen reader hears it without losing
 * focus.
 */
function SavedIndicator({
  savedAt,
  saving,
  status = "idle",
  onRetry,
}: {
  savedAt: number | null;
  saving: boolean;
  status?: SaveStatus;
  onRetry?: () => void;
}) {
  const base = "mt-2 flex items-center gap-1.5 text-[11px]";
  if (status === "error" && !saving) {
    return (
      <div role="status" aria-live="polite" className={`${base} text-real-red`}>
        <span>Couldn't Save</span>
        {onRetry && (
          <>
            <span aria-hidden>—</span>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-6 items-center font-semibold underline underline-offset-2"
            >
              Retry
            </button>
          </>
        )}
      </div>
    );
  }
  if (saving || status === "saving") {
    return (
      <div role="status" aria-live="polite" className={`${base} text-muted-foreground`}>
        <Loader2 className="h-3 w-3 animate-spin" /> Saving…
      </div>
    );
  }
  if (!savedAt) return null;
  return (
    <div role="status" aria-live="polite" className={`${base} text-muted-foreground`}>
      <Check className="h-3 w-3 text-[#1F7F36]" strokeWidth={3} /> Saved
    </div>
  );
}

function NavRow({
  onBack,
  onNext,
  saving,
  nextLabel = "Next",
  canNext = true,
}: {
  onBack?: () => void;
  onNext: () => void;
  saving: boolean;
  nextLabel?: string;
  canNext?: boolean;
}) {
  // Sticky on phones, inline on desktop. A long step used to scroll its own
  // Submit button off the bottom of the screen, so the applicant reached the
  // end of the questions and found nothing to press.
  return (
    <div
      className="mt-6 sticky bottom-0 -mx-5 md:mx-0 md:static border-t border-border md:border-0 bg-white/95 backdrop-blur md:bg-transparent md:backdrop-blur-none px-5 md:px-0 pt-3 md:pt-0 flex items-center justify-between gap-3"
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 min-h-[48px] text-sm font-medium text-foreground hover:border-foreground/40"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
      ) : (
        <div />
      )}
      <button
        type="button"
        onClick={onNext}
        disabled={saving || !canNext}
        className="inline-flex flex-1 md:flex-none items-center justify-center gap-2 rounded-lg bg-real-red px-6 min-h-[48px] text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {nextLabel} <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
  inputMode,
  name,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** HTML autocomplete token, e.g. address-line1, postal-code. */
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  name?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs tracking-wide text-muted-foreground font-semibold">
        {label}
      </span>
      <input
        type="text"
        name={name}
        autoComplete={autoComplete}
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full min-h-11 scroll-mb-28 rounded-lg border border-border bg-white px-3 text-base"
      />
    </label>
  );
}

type StepProps = {
  state: WizardState;
  update: <K extends keyof WizardState>(k: K, v: WizardState[K]) => void;
  saving: boolean;
};

// ------------------------------------------------------- Part 1, step one

function RentalStep({ state, update, saving, onNext }: StepProps & { onNext: () => void }) {
  const [editingPlace, setEditingPlace] = useState(false);
  // Whatever the date box held when this step first mounted came from the lead
  // form, not from this screen. Captured once so the note does not linger after
  // they have picked a new date themselves.
  const [carriedDate] = useState(() => Boolean(state.pickup_date));
  const today = etToday();
  // Dated availability: when the applicant came from a car's "Book This Car",
  // days before that car's available_from cannot be picked.
  const [carAvailableFrom, setCarAvailableFrom] = useState<string | null>(null);
  useEffect(() => {
    const carId = storedBookingVehicle();
    if (!carId) return;
    let active = true;
    supabase
      .from("vehicles_public")
      .select("available_from")
      .eq("id", carId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active || error || !data) return;
        setCarAvailableFrom(earliestStartIso(data as { available_from?: string | null }));
      });
    return () => {
      active = false;
    };
  }, []);
  const pickupMin = carAvailableFrom && carAvailableFrom > today ? carAvailableFrom : today;
  const pickupTooEarly = Boolean(carAvailableFrom && state.pickup_date && state.pickup_date < carAvailableFrom);
  const canNext = !!state.vehicle_size && !!state.pickup_date && !!state.expected_duration && !pickupTooEarly;
  const place = [state.city, state.state].filter(Boolean).join(", ");

  return (
    <div>
      <StepHeader
        eyebrow="Quick Application · Step 1 Of 2"
        title="What Do You Need?"
        sub="Three questions. No documents and no payment to apply."
      />
      <div className="space-y-5">
        <ApplyVehiclePrefillSlot />
        {/* Carried forward from the form they already filled in. Shown, not
            re-asked — but editable, because a wrong city silently attached to
            an application is worse than one extra tap. */}
        {place && !editingPlace && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <MapPin className="h-4 w-4 text-real-red shrink-0" />
              <div className="min-w-0">
                <div className="text-xs tracking-wide text-muted-foreground font-semibold">
                  Picking Up In
                </div>
                <div className="text-sm font-medium truncate">{place}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setEditingPlace(true)}
              className="shrink-0 inline-flex items-center justify-center min-h-[44px] px-3 -mr-3 text-[11px] font-semibold text-real-red hover:underline"
            >
              Change
            </button>
          </div>
        )}
        {(editingPlace || !place) && (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label="City"
              name="city"
              autoComplete="address-level2"
              value={state.city ?? ""}
              onChange={(v) => update("city", v || null)}
            />
            <TextField
              label="State"
              name="state"
              autoComplete="address-level1"
              value={state.state ?? ""}
              onChange={(v) => update("state", v || null)}
            />
          </div>
        )}

        <Choice
          label="What Kind Of Vehicle Do You Want?"
          value={state.vehicle_size as (typeof VEHICLE_OPTS)[number] | null}
          options={VEHICLE_OPTS.map((v) => ({ value: v, label: v === "XL" ? "Minivan" : v }))}
          onChange={(v) => update("vehicle_size", v)}
        />

        <label className="block max-w-xs">
          <span className="text-xs tracking-wide text-muted-foreground font-semibold">
            When Do You Need The Vehicle?
          </span>
          <DatePickerInput
            type="date"
            min={pickupMin}
            data-booking-min={pickupMin}
            value={state.pickup_date ?? ""}
            onChange={(e) => update("pickup_date", e.target.value || null)}
            className="mt-1.5 w-full min-h-11 scroll-mb-28 rounded-lg border border-border bg-white px-3 text-base"
          />
          {/* Prefilled, and said out loud. A date box that silently arrives
              filled in reads as a default; saying where it came from makes it
              theirs, and makes changing it feel invited rather than risky. */}
          {carriedDate && (
            <span className="mt-1.5 block text-[11px] text-muted-foreground">
              We carried over the date you selected earlier. Update it if anything changed.
            </span>
          )}
        </label>

        <Choice
          label="How Long Do You Expect To Need The Vehicle?"
          hint="An estimate is fine — nothing here is binding."
          value={state.expected_duration as (typeof DURATION_OPTS)[number]["value"] | null}
          options={DURATION_OPTS}
          onChange={(v) => update("expected_duration", v)}
        />
      </div>
      <NavRow onNext={onNext} saving={saving} canNext={canNext} />
    </div>
  );
}

// ------------------------------------------------------- Part 1, step two

function DrivingStep({
  token,
  state,
  update,
  saving,
  onBack,
  onSubmit,
}: StepProps & { token: string; onBack: () => void; onSubmit: () => void }) {
  // Everything that establishes eligibility is answered here; trips, rating
  // and platforms are genuinely optional. A blank trip count means we do not
  // know it, and a driver who has not counted their trips is not turned away
  // at the door for it.
  // Unchecked by default, and never restored from a previous visit: the
  // authorization is an act the applicant performs when they submit.
  const [insuranceConsent, setInsuranceConsent] = useState(false);
  const [extraDrivers, setExtraDrivers] = useState<AdditionalDriverInput[]>([]);
  const saveDrivers = useServerFn(saveApplicantAdditionalDrivers);
  const canSubmit = !!state.gig_status && !!state.drive_type && insuranceConsent;
  const toggle = (p: string) => {
    update(
      "platforms",
      state.platforms.includes(p)
        ? state.platforms.filter((x) => x !== p)
        : [...state.platforms, p],
    );
  };

  return (
    <div>
      <StepHeader
        eyebrow="Quick Application · Step 2 Of 2"
        title="About Your Driving"
        sub="Answer what you know. Anything you're unsure about, leave it — we'll cover it on the call."
      />
      <div className="space-y-5">
        <div>
          <div className="text-xs tracking-wide text-muted-foreground font-semibold">
            Which Gig Apps Do You Use?
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {PLATFORM_OPTS.map((p) => {
              const active = state.platforms.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => toggle(p)}
                  className={`rounded-lg border px-4 min-h-[44px] text-sm transition ${active ? "border-real-red bg-real-red text-white" : "border-border bg-white text-foreground hover:border-foreground/40"}`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>

        <Choice
          label="Are You Currently Active On A Gig App?"
          value={state.gig_status as (typeof GIG_STATUS_OPTS)[number]["value"] | null}
          options={GIG_STATUS_OPTS}
          onChange={(v) => update("gig_status", v)}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-xs tracking-wide text-muted-foreground font-semibold">
              Roughly How Many Trips Have You Completed?
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="e.g. 850"
              value={state.trips_completed ?? ""}
              onChange={(e) => update("trips_completed", e.target.value || null)}
              className="mt-1.5 w-full min-h-11 scroll-mb-28 rounded-lg border border-border bg-white px-3 text-base"
            />
            <span className="mt-1 block text-[11px] text-muted-foreground">
              A rough number across all apps is fine. Leave blank if you're not sure.
            </span>
          </label>
          <label className="block">
            <span className="text-xs tracking-wide text-muted-foreground font-semibold">
              Driver Rating, If You Know It
            </span>
            <input
              type="number"
              step="0.01"
              min={1}
              max={5}
              placeholder="e.g. 4.92"
              value={state.rating ?? ""}
              onChange={(e) => {
                // min/max on a number input are not enforced as you type, and
                // the server schema is. An out-of-range rating used to fail
                // every save silently and then throw raw validation JSON at
                // the applicant from the Submit button, with nothing pointing
                // at this field. Clamped here instead.
                const raw = e.target.value;
                if (raw === "") return update("rating", null);
                const n = Number(raw);
                if (!Number.isFinite(n)) return;
                update("rating", Math.min(5, Math.max(1, n)));
              }}
              className="mt-1.5 w-full min-h-11 scroll-mb-28 rounded-lg border border-border bg-white px-3 text-base"
            />
            <span className="mt-1 block text-[11px] text-muted-foreground">
              Out of 5. Leave blank if you're not sure.
            </span>
          </label>
        </div>

        <Choice
          label="How Do You Plan To Drive?"
          value={state.drive_type as (typeof DRIVE_TYPE_OPTS)[number]["value"] | null}
          options={DRIVE_TYPE_OPTS}
          onChange={(v) => update("drive_type", v)}
        />

        <AdditionalDriversQuestion token={token} onDrivers={setExtraDrivers} />

        <div className="rounded-xl border border-border bg-soft p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="h-5 w-5 text-real-red shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">Insurance Authorization</div>
              <p className="mt-1 text-sm text-muted-foreground">
                Insurance is included, with the policy in your name. One less bill to worry about. You do not need to upload proof of insurance.
              </p>
            </div>
          </div>
          <ol className="mt-3 space-y-2 text-[13px] leading-relaxed text-muted-foreground list-decimal pl-5">
            {INSURANCE_CONSENT_ITEMS.map((item) => (
              <li key={item.title}>
                <span className="font-semibold text-foreground">{item.title}.</span> {item.text}
              </li>
            ))}
          </ol>
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-white p-3 min-h-[44px]">
            <CheckboxInput
              checked={insuranceConsent}
              onChange={(e) => setInsuranceConsent(e.target.checked)}
              boxClassName="mt-px"
              aria-describedby="insurance-consent-required"
            />
            <span className="text-sm font-medium text-foreground">{INSURANCE_CONSENT_CHECKBOX_LABEL}</span>
          </label>
          {!insuranceConsent && (
            <p id="insurance-consent-required" className="mt-2 text-[12px] text-muted-foreground">
              Check the box to submit your application.
            </p>
          )}
        </div>
      </div>
      <NavRow
        onBack={onBack}
        onNext={() => {
          void (async () => {
            if (extraDrivers.length) {
              const saved = await saveDrivers({ data: { token, drivers: extraDrivers } });
              if (!saved.ok) {
                toast.error(saved.error);
                return;
              }
            }
            onSubmit();
          })();
        }}
        saving={saving}
        canNext={canSubmit}
        nextLabel="Submit Application"
      />
    </div>
  );
}

// ----------------------------------------------------------- the handover

function ApplicationReceived({
  state,
  onContinue,
  saving,
}: {
  state: WizardState;
  onContinue: () => void;
  saving: boolean;
}) {
  const firstName = (state.full_name || "").trim().split(/\s+/)[0] || "there";
  const chips = [
    state.city ? { icon: <MapPin className="h-3.5 w-3.5" />, label: state.city } : null,
    state.vehicle_size
      ? { icon: <Car className="h-3.5 w-3.5" />, label: state.vehicle_size === "XL" ? "Minivan" : state.vehicle_size }
      : null,
    state.pickup_date
      ? { icon: <CalendarCheck className="h-3.5 w-3.5" />, label: fmtDate(state.pickup_date) }
      : null,
  ].filter(Boolean) as { icon: React.ReactNode; label: string }[];

  return (
    <div className="py-2">
      <div className="flex flex-col items-center text-center">
        <div className="inline-flex items-center justify-center h-16 w-16 rounded-full bg-[#FCEBEB] text-real-red">
          <Check className="h-8 w-8" strokeWidth={2.5} />
        </div>
        <h2 className="mt-6 text-2xl md:text-3xl font-semibold tracking-tight">
          Application Received
        </h2>
        <p className="mt-3 text-sm md:text-base text-muted-foreground max-w-xl leading-snug">
          Thanks, {firstName}. Your application is with our team — nothing else is required from you
          for us to review it and get in touch.
        </p>
      </div>

      {chips.length > 0 && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {chips.map((c, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1.5 rounded-full bg-white border border-border px-3 py-1.5 text-xs text-foreground"
            >
              {c.icon}
              {c.label}
            </span>
          ))}
        </div>
      )}

      <div className="mt-8 rounded-2xl border border-border bg-white p-5 md:p-6">
        <div className="flex items-start gap-3">
          <ListChecks className="h-5 w-5 text-real-red shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-base font-semibold">Complete Your Driver Profile</h3>
            <p className="mt-1 text-sm text-muted-foreground leading-relaxed">
              Your licence and gig screenshots help us get you into a car. Insurance is included, with the policy in your name. One less bill to worry about. Doing this now is optional, it
              saves as you go, and this link brings you back to it.
            </p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onContinue}
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-real-red px-6 min-h-[48px] text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Continue With Documents <ArrowRight className="h-4 w-4" />
          </button>
          <Link
            to="/fleet"
            className="inline-flex items-center justify-center rounded-lg border border-border bg-white px-6 min-h-[48px] text-sm font-medium hover:border-foreground/40"
          >
            I'll Do This Later
          </Link>
        </div>
      </div>

      <div className="mt-6 rounded-xl bg-white border border-border p-4">
        <div className="text-xs tracking-wide font-semibold text-muted-foreground mb-2">
          Questions Now?
        </div>
        {/*
          py/-my rather than a taller row: this is the only way to reach a
          human from the handover screen, and at 20px tall it sat under the
          24px WCAG 2.5.8 floor, which only exempts targets inside a sentence.
          The padding grows the touch area to 40px without moving anything.
        */}
        <a
          href="mailto:team@drivereal.com"
          className="inline-flex items-center gap-2 py-2.5 -my-2.5 text-sm font-semibold text-foreground hover:text-real-red break-all"
        >
          <Mail className="h-4 w-4 text-real-red" /> team@drivereal.com
        </a>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Part 2

type Section = {
  key: string;
  title: string;
  blurb: string;
  icon: React.ReactNode;
  done: boolean;
  /** Optional sections are shown but never counted toward "X Of N Done". */
  optional?: boolean;
};

function DriverProfile({
  token,
  state,
  update,
  phase,
  onFinish,
  saving,
  onLocked,
}: StepProps & { token: string; phase: Phase; onFinish: () => void; onLocked: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const updateStep = useServerFn(updateApplicationStep);
  // Upload saves are serialized (two quick trip uploads must land in order)
  // and retried on conflicts and network drops.
  const uploadSeq = useRef<ReturnType<typeof createSaveSequencer> | null>(null);
  if (!uploadSeq.current) uploadSeq.current = createSaveSequencer();
  // Trip screenshots that uploaded but whose save to the application failed.
  const [tripsUnsaved, setTripsUnsaved] = useState(false);
  const [tripSaveBusy, setTripSaveBusy] = useState(false);
  const latestTrips = useRef<{ added: string[]; keep: string[] }>({
    added: state.trip_screenshots_added,
    keep: state.trip_screenshots_keep,
  });

  /**
   * Each section writes on its own, so a half-finished profile is never lost
   * and one failed save does not take the others with it.
   *
   * `step` stays on whatever phase the application is already in. It used to
   * be hardcoded to "documents", so saving one section on a finished profile
   * walked current_step backwards from profile_complete.
   */
  const saveSection = async (key: string, payload: Record<string, unknown>): Promise<boolean> => {
    setSavingSection(key);
    try {
      await uploadSeq.current!.serial(() =>
        updateStep({ data: { token, step: phase, ...payload } as never, fetch: keepaliveFetch }),
      );
      toast.success("Saved");
      setOpen(null);
      return true;
    } catch (e: unknown) {
      // Decided application: terminal, never retried — the read-only screen takes over.
      if (isApplicationLockedError(e)) {
        onLocked();
        return false;
      }
      toast.error(e instanceof Error ? e.message : "Could not save. Please try again.");
      return false;
    } finally {
      setSavingSection(null);
    }
  };

  /** One row write for an upload, sequenced and retried. Throws if it still fails. */
  const saveUploadRow = (payload: Record<string, unknown>) =>
    uploadSeq.current!.serial(() =>
      updateStep({ data: { token, step: phase, ...payload } as never, fetch: keepaliveFetch }),
    );

  /**
   * A file that reached storage but whose path never reached the row is a file
   * nobody can find: the object exists, no column points at it, and the vault
   * sync never sees it. Part 2 does not autosave, so an applicant who
   * photographs their licence, sees the tick and closes the tab used to lose
   * it. The path is written the moment the upload returns.
   *
   * "On file" is set only once that write succeeds. It used to be set first
   * and the write's failure swallowed, so the screen said Uploaded for a file
   * the application did not point at. Now a failed write rejects, and the
   * uploader shows the error with its own Retry (which re-sends the save for
   * the same file without uploading it again — see DocumentCapture).
   */
  const persistUpload = async (
    column: "license_photo_url" | "insurance_doc_url" | "profile_screenshot_url" | "income_proof_url",
    presence: "license_photo_on_file" | "insurance_doc_on_file" | "profile_screenshot_on_file" | "income_proof_on_file",
    path: string | null,
  ): Promise<void> =>
    saveThenMark(
      () => saveUploadRow({ [column]: path }),
      () => update(presence, Boolean(path)),
      (e) => {
        if (isApplicationLockedError(e)) return onLocked();
        console.error("[upload] row save failed", e);
        toast.error(UPLOAD_SAVE_FAILED_MESSAGE);
      },
    );

  /**
   * Trip screenshots: the session's new paths, plus which stored ones survive.
   * The list updates at once (the rows are what the applicant is managing),
   * but the section only counts as done once the save lands; a failed save
   * shows an alert with Retry instead of disappearing.
   */
  const saveTrips = async () => {
    const { added, keep } = latestTrips.current;
    setTripSaveBusy(true);
    try {
      await saveUploadRow({ trip_screenshots: added, trip_screenshots_keep: keep });
      // A newer change may have been queued meanwhile; only clear if this was the latest.
      if (latestTrips.current.added === added && latestTrips.current.keep === keep) {
        setTripsUnsaved(false);
      }
    } catch (e) {
      if (isApplicationLockedError(e)) return onLocked();
      console.error("[upload] trip screenshot save failed", e);
      setTripsUnsaved(true);
      toast.error(UPLOAD_SAVE_FAILED_MESSAGE);
    } finally {
      setTripSaveBusy(false);
    }
  };

  const persistTripScreenshots = (added: string[], keep: string[]) => {
    latestTrips.current = { added, keep };
    update("trip_screenshots_added", added);
    update("trip_screenshots_keep", keep);
    void saveTrips();
  };

  const sections: Section[] = useMemo(
    () => [
      {
        key: "license",
        title: "Driver's Licence",
        blurb: "A photo of the front, and confirmation it's current.",
        icon: <IdCard className="h-5 w-5" />,
        done: state.license_photo_on_file && state.license_valid === true,
      },
      {
        key: "gig_profile",
        title: "Gig Profile",
        blurb: "A screenshot of your driver profile showing your rating.",
        icon: <Smartphone className="h-5 w-5" />,
        done: state.profile_screenshot_on_file,
      },
      {
        key: "income",
        title: "Proof Of Income",
        blurb: "From gig work or any other source: a recent earnings summary, pay stub, or bank statement.",
        icon: <Wallet className="h-5 w-5" />,
        done: state.income_proof_on_file,
      },
      {
        key: "trips",
        title: "Trip History",
        blurb: "A screenshot of your lifetime trip or delivery count.",
        icon: <ListChecks className="h-5 w-5" />,
        done:
          !tripsUnsaved &&
          state.trip_screenshots_keep.length + state.trip_screenshots_added.length > 0,
      },
      {
        key: "address",
        title: "Your Address",
        blurb: "Where you live — needed on the rental agreement.",
        icon: <MapPin className="h-5 w-5" />,
        done: Boolean(state.address && state.zip),
      },
      {
        key: "contacts",
        title: "Reference And Emergency Contact (Optional)",
        blurb: "Someone who knows you, and who to call in an emergency.",
        icon: <Users className="h-5 w-5" />,
        done: hasAnyContactPeople(state),
        optional: true,
      },
    ],
    [state, tripsUnsaved],
  );

  // Optional sections never count toward "X Of N Done".
  const required = sections.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;

  return (
    <div>
      <StepHeader
        eyebrow="Complete Your Driver Profile"
        title={`${doneCount} Of ${required.length} Done`}
        sub="Photos upload and save straight away. For the typed details, press Save in each section — then you can close the page and come back with the same link."
      />

      {(phase === "profile_complete" || doneCount === required.length) && (
        <div
          role="status"
          data-profile-all-set
          className="mb-4 rounded-2xl border border-[rgba(76,217,100,0.30)] bg-[rgba(76,217,100,0.14)] p-4 text-[13px] leading-relaxed text-[#1F7F36]"
        >
          <div className="text-[15px] font-semibold">{PROFILE_ALL_SET_HEADING}</div>
          <p className="mt-1">{PROFILE_ALL_SET_BODY}</p>
        </div>
      )}

      {/* Deliberately no qualification score, coverage percentage, readiness
          state or Hot Prospect anything. Those are internal triage tools; an
          applicant seeing a percentage against their name would read it as a
          verdict, and it is not one. */}

      <div className="space-y-3">
        {sections.map((s) => {
          const isOpen = open === s.key;
          return (
            <div key={s.key} className="rounded-2xl border border-border bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : s.key)}
                className="w-full flex items-center gap-3 p-4 text-left hover:bg-soft/60 transition"
              >
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${s.done ? "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]" : "bg-soft text-muted-foreground"}`}
                >
                  {s.done ? <Check className="h-5 w-5" strokeWidth={3} /> : s.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{s.title}</span>
                  <span className="block text-[13px] text-muted-foreground truncate">
                    {s.blurb}
                  </span>
                </span>
                <ChevronRight
                  className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`}
                />
              </button>

              {isOpen && (
                <div className="border-t border-border p-4 space-y-4">
                  {s.key === "license" && (
                    <>
                      <DocumentCapture
                        title="Driver's Licence"
                        hint="Take a photo of the front of your licence."
                        tips={[
                          "All four corners in the frame",
                          "No glare across the text",
                          "Close enough to read your name and the expiry date",
                        ]}
                        kind="license"
                        token={token}
                        onFile={state.license_photo_on_file}
                        onChange={(v) =>
                          persistUpload("license_photo_url", "license_photo_on_file", v)
                        }
                      />
                      <YesNo
                        label="Is Your Licence Current And Valid?"
                        value={state.license_valid}
                        onChange={(v) => update("license_valid", v)}
                      />
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() =>
                          saveSection(s.key, {
                            license_valid: state.license_valid,
                          })
                        }
                      />
                    </>
                  )}

                  {s.key === "gig_profile" && (
                    <>
                      <DocumentCapture
                        title="Gig Driver Profile"
                        hint="A screenshot of your profile screen showing your name and rating."
                        tips={["Your rating should be readable", "Any app is fine"]}
                        kind="gig_profile"
                        allowMore
                        token={token}
                        onFile={state.profile_screenshot_on_file}
                        onChange={(v) =>
                          persistUpload("profile_screenshot_url", "profile_screenshot_on_file", v)
                        }
                      />
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() =>
                          saveSection(s.key, {})
                        }
                      />
                    </>
                  )}

                  {s.key === "income" && (
                    <>
                      <DocumentCapture
                        title="Proof Of Income"
                        hint="A screenshot of a recent weekly earnings summary from your gig app, or a pay stub."
                        tips={["Your name and the dates should be readable", "Any app is fine"]}
                        kind="income"
                        allowMore
                        token={token}
                        onFile={state.income_proof_on_file}
                        onChange={(v) =>
                          persistUpload("income_proof_url", "income_proof_on_file", v)
                        }
                      />
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() => saveSection(s.key, {})}
                      />
                    </>
                  )}

                  {s.key === "trips" && (
                    <>
                      <MultiFileUpload
                        label="Trip / Delivery Totals"
                        disabled={tripSaveBusy || savingSection === "trips"}
                        hint="A screenshot showing your lifetime trips or deliveries from any app. One per app is best."
                        token={token}
                        storedNames={state.trip_screenshot_names}
                        keep={state.trip_screenshots_keep}
                        added={state.trip_screenshots_added}
                        onChange={persistTripScreenshots}
                      />
                      {tripsUnsaved && (
                        <UploadSaveAlert busy={tripSaveBusy} onRetry={() => void saveTrips()} />
                      )}
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() =>
                          // Carries the screenshot list too, so Save is also a
                          // retry for an upload whose save failed. Idempotent:
                          // the server resolves names, not positions.
                          saveSection(s.key, {
                            trip_screenshots: state.trip_screenshots_added,
                            trip_screenshots_keep: state.trip_screenshots_keep,
                          }).then((ok) => {
                            if (ok) setTripsUnsaved(false);
                          })
                        }
                      />
                    </>
                  )}

                  {s.key === "address" && (
                    <>
                      <p className="text-[13px] text-muted-foreground leading-relaxed">
                        This goes on your rental agreement, so it needs to match the address on your
                        licence.
                      </p>
                      <TextField
                        label="Street Address"
                        name="address"
                        autoComplete="street-address"
                        value={state.address ?? ""}
                        onChange={(v) => update("address", v || null)}
                      />
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <TextField
                          label="City"
                          name="city"
                          autoComplete="address-level2"
                          value={state.city ?? ""}
                          onChange={(v) => update("city", v || null)}
                        />
                        <TextField
                          label="State"
                          name="state"
                          autoComplete="address-level1"
                          value={state.state ?? ""}
                          onChange={(v) => update("state", v || null)}
                        />
                        <TextField
                          label="ZIP"
                          name="postal-code"
                          autoComplete="postal-code"
                          value={state.zip ?? ""}
                          onChange={(v) => update("zip", v || null)}
                        />
                      </div>
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() =>
                          saveSection(s.key, {
                            address: state.address,
                            city: state.city,
                            state: state.state,
                            zip: state.zip,
                          })
                        }
                      />
                    </>
                  )}
                  {s.key === "contacts" && (
                    <>
                      <p className="text-[13px] text-muted-foreground leading-relaxed">
                        Optional. A reference is someone who knows you well. An
                        emergency contact is who we call if something happens to you while driving.
                      </p>
                      {(
                        [
                          ["reference", "Reference", "reference_name", "reference_phone", "reference_relationship"],
                          ["emergency", "Emergency Contact", "emergency_contact_name", "emergency_contact_phone", "emergency_contact_relationship"],
                        ] as const
                      ).map(([id, heading, nameKey, phoneKey, relKey]) => (
                        <div key={id} className="space-y-3">
                          <div className="text-[12px] font-semibold text-foreground">{heading}</div>
                          <TextField
                            label="Full Name"
                            name={`${id}-name`}
                            autoComplete="off"
                            value={state[nameKey] ?? ""}
                            onChange={(v) => update(nameKey, v || null)}
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="text-xs tracking-wide text-muted-foreground font-semibold">Phone</span>
                              <PhoneInput
                                mode="us"
                                name={`${id}-phone`}
                                autoComplete="off"
                                placeholder="Phone Number"
                                value={state[phoneKey] ?? ""}
                                onValueChange={(v) => update(phoneKey, v || null)}
                                className="mt-1.5 w-full min-h-11 scroll-mb-28 rounded-lg border border-border bg-white px-3 text-base"
                              />
                            </label>
                            <TextField
                              label="Relationship"
                              name={`${id}-relationship`}
                              autoComplete="off"
                              placeholder="Friend, Coworker, Sister"
                              value={state[relKey] ?? ""}
                              onChange={(v) => update(relKey, v || null)}
                            />
                          </div>
                        </div>
                      ))}
                      <SectionSave
                        busy={savingSection === s.key}
                        onSave={() => {
                          const raw = Object.fromEntries(CONTACT_PEOPLE_FIELDS.map((k) => [k, state[k] ?? null]));
                          const parsed = contactPeopleSchema.safeParse(raw);
                          if (!parsed.success) {
                            toast.error(parsed.error.issues[0]?.message ?? "Check The Contact Fields.");
                            return;
                          }
                          void saveSection(s.key, parsed.data);
                        }}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={onFinish}
          disabled={saving}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-real-red px-6 min-h-[48px] text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {phase === "profile_complete" ? "Profile Submitted" : "I'm Done For Now"}
        </button>
        <Link
          to="/fleet"
          className="inline-flex flex-1 items-center justify-center rounded-lg border border-border bg-white px-6 min-h-[48px] text-sm font-medium hover:border-foreground/40"
        >
          Browse Vehicles
        </Link>
      </div>

      <p className="mt-5 text-center text-[11px] text-muted-foreground">
        Your application is already with our team. Nothing above is required for us to call you.
      </p>
      <p className="mt-2 text-center text-[11px] text-muted-foreground" data-profile-car-hint>
        {PROFILE_CAR_HINT}
      </p>
    </div>
  );
}

/**
 * A file reached storage but the application does not point at it yet.
 * Stays until a save lands; Retry re-sends the save only (no re-upload).
 */
function UploadSaveAlert({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-lg border border-real-red/30 bg-[rgba(255,59,48,0.10)] px-3 py-2"
    >
      <span className="text-[12px] leading-relaxed text-real-red">{UPLOAD_SAVE_FAILED_MESSAGE}</span>
      <button
        type="button"
        onClick={onRetry}
        disabled={busy}
        className="shrink-0 inline-flex min-h-[36px] items-center gap-1 rounded-md border border-real-red/40 bg-white px-3 text-[12px] font-semibold text-real-red disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
        Retry
      </button>
    </div>
  );
}

function SectionSave({ busy, onSave }: { busy: boolean; onSave: () => void }) {
  return (
    <button
      type="button"
      onClick={onSave}
      disabled={busy}
      className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#111114] px-5 min-h-[44px] text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      Save
    </button>
  );
}
/**
 * Trip screenshots, without the browser ever holding a storage path it did
 * not create.
 *
 * Files already on the record arrive as display names only. Removing one is
 * expressed as "keep these indices", which the server resolves against the
 * stored array — so the applicant can delete a wrong screenshot without us
 * handing back the paths of the right ones.
 */
type PrecheckView = { warnings: { code: string; message: string }[]; tips: string[] };

function MultiFileUpload({
  label,
  hint,
  token,
  storedNames,
  keep,
  added,
  onChange,
  disabled = false,
}: {
  label: string;
  disabled?: boolean;
  hint?: string;
  token: string;
  storedNames: string[];
  /** Filenames, not positions. Positions drift when the array is rewritten. */
  keep: string[];
  added: string[];
  onChange: (added: string[], keep: string[]) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const uploadLock = useRef(false);
  const permitted = useRef(!disabled); permitted.current = !disabled;
  useEffect(() => { permitted.current = !disabled; return () => { permitted.current = false; }; }, [disabled]);
  const [dropIssues, setDropIssues] = useState<string[]>([]);
  const off = disabled || uploading;
  const cameraInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const overrideWait = useRef<((ok: boolean) => void) | null>(null);
  const [precheck, setPrecheck] = useState<PrecheckView | null>(null);
  const [PrecheckNotice, setPrecheckNotice] = useState<
    null | ((props: PrecheckView & { onUpload: () => void; onRetake: () => void }) => React.ReactNode)
  >(null);

  async function askOverride(result: PrecheckView): Promise<boolean> {
    if (UPLOAD_PRECHECK_ENABLED !== true) return true;
    const mod = await import("@/components/site/UploadPrecheckNotice");
    setPrecheckNotice(() => mod.UploadPrecheckNotice);
    return new Promise((resolve) => {
      overrideWait.current = (ok: boolean) => {
        overrideWait.current = null;
        setPrecheck(null);
        resolve(ok);
      };
      setPrecheck(result);
    });
  }
  /** The screenshot a retake is about to stand in for, if any. */
  const [replacing, setReplacing] = useState<
    { name: string; stored: boolean; path?: string } | null
  >(null);

  /**
   * One entry point for both inputs, and for both a fresh upload and a
   * retake. A replacement runs the identical pipeline — optimize, size,
   * MIME, signed upload — and only then retires the file it stands in for,
   * so a failed retake leaves the original in place.
   */
  async function receive(files: FileList | File[]) {
    if (off || uploadLock.current) return;
    const target = replacing;
    const selection = inspectFiles(Array.from(files), {
      accept: APPLICANT_UPLOAD_ACCEPT, multiple: !target,
      maxFiles: target ? 1 : Math.max(0, 10 - keep.length - added.length),
    });
    setDropIssues(selection.issues);
    selection.issues.forEach((message) => toast.error(message));
    if (!selection.files.length) return;
    uploadLock.current = true;
    try {
      if (!target) return await handleFiles(selection.files);
      const before = added;
      let replaced = false;
      await handleFiles(selection.files, (uploaded) => {
        if (!uploaded.length) return null;
        replaced = true;
        return {
          added: target.stored ? [...before, ...uploaded] : [...before.filter((path) => path !== target.path), ...uploaded],
          keep: target.stored ? keep.filter((name) => name !== target.name) : keep,
        };
      });
      if (replaced) setReplacing(null);
    } finally { uploadLock.current = false; }
  }
  const { over, dropProps } = useFileDrop(receive, off);

  async function handleFiles(
    files: FileList | File[],
    resolve?: (uploaded: string[]) => { added: string[]; keep: string[] } | null,
  ) {
    // Only ten are kept, so only ten are uploaded. Slicing after the loop
    // meant selecting thirty screenshots uploaded thirty files, threw away
    // twenty, and spent thirty of the hour's forty signed-URL grants doing
    // it — on the one screen where a slow connection already makes retries
    // likely.
    const room = resolve ? 1 : Math.max(0, 10 - (keep.length + added.length));
    const chosen = Array.from(files);
    if (chosen.length > room) {
      const message = room === 0 ? "You Already Have Ten Screenshots. Remove One To Add Another." : `Choose Up To ${room} Files. No Files Were Uploaded.`;
      setDropIssues([message]);
      toast.error(message);
      return;
    }
    if (!chosen.length) return;
    setUploading(true);
    const uploaded: string[] = [];
    try {
      for (const file of chosen) {
        if (!permitted.current) {
          setDropIssues(["Upload Paused. Remaining Files Were Not Uploaded. Choose Them Again When Available."]);
          break;
        }
        try {
          if (UPLOAD_PRECHECK_ENABLED === true) {
            const { reviewUpload } = await import("@/lib/upload-precheck");
            const result = await reviewUpload(file);
            if (result.blocked) {
              toast.error(`${file.name}: ${result.blockMessage ?? "This file can't be uploaded."}`);
              continue;
            }
            if (result.warnings.length && !(await askOverride(result))) {
              toast.message("Choose another photo and try again.");
              continue;
            }
          }
          const { path } = await uploadApplicantFile({ token, kind: "trip_history", file });
          uploaded.push(path);
        } catch (e) {
          console.error("[upload] failed", e);
          setDropIssues((issues) => [...issues, e instanceof UploadTooLarge ? `${file.name}: ${e.message}` : `${file.name}: File Could Not Be Uploaded. Try Again.`]);
          toast.error(
            e instanceof UploadTooLarge
              ? `${file.name}: ${e.message}`
              : "We couldn't upload that file. Please try again — or email it to team@drivereal.com and we'll attach it for you.",
          );
        }
      }
      if (uploaded.length) {
        const next = resolve?.(uploaded);
        if (next) {
          onChange(next.added.slice(0, 10), next.keep);
          toast.success("Replaced");
        } else {
          onChange([...added, ...uploaded].slice(0, 10), keep);
          toast.success(`Uploaded ${uploaded.length}`);
        }
      }
    } finally {
      setUploading(false);
    }
  }

  const rows = [
    ...storedNames.map((name) => ({ name, stored: true as const })),
    ...added.map((path) => ({
      name: path.split("/").pop() ?? path,
      stored: false as const,
      path,
    })),
  ].filter((r) => (r.stored ? keep.includes(r.name) : true));

  return (
    <div {...dropProps} role="group" aria-label={label} aria-busy={uploading} aria-disabled={off} className={over ? "rounded-lg ring-2 ring-brand" : undefined}>
      <div className="text-xs tracking-wide text-muted-foreground font-semibold">
        {label}
      </div>
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
      {/* Take Photo and Choose File, on the first upload and on every retake.
          This step used to offer a bare file input, so an applicant on a
          phone who wanted to re-shoot a trip screenshot was sent to their
          photo library instead of the camera — the one screen where the
          thing they are photographing is on the device in their hand. Both
          inputs feed the same handler, so orientation, optimization, size
          and MIME validation and the signed upload are identical either
          way. */}
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        multiple={!replacing}
        disabled={off}
        data-file-drop="managed"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void receive(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept={APPLICANT_UPLOAD_ACCEPT}
        multiple={!replacing}
        disabled={off}
        data-file-drop="managed"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void receive(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={off}
          onClick={() => cameraInput.current?.click()}
          className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-xl bg-[#111114] text-white text-[14px] font-semibold disabled:opacity-50 active:scale-[0.99] transition-transform"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Camera className="h-4 w-4" />
          )}
          {replacing ? "Retake Photo" : "Take Photo"}
        </button>
        <button
          type="button"
          disabled={off}
          onClick={() => fileInput.current?.click()}
          className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-xl border border-border bg-white text-[#111114] text-[14px] font-semibold disabled:opacity-50 active:scale-[0.99] transition-transform"
        >
          <Upload className="h-4 w-4" />
          {replacing ? "Choose Different File" : "Choose File"}
        </button>
      </div>
      <p role="status" className="mt-2 text-xs text-muted-foreground">{off ? "Upload Unavailable While Disabled Or Busy." : over ? (replacing ? "Release To Replace One File" : "Release To Add Files") : replacing ? "Drop One Replacement File Here Or Use The Chooser." : "Drop Screenshots Here Or Use The File Chooser. Up To Ten Total."}</p>
      {dropIssues.length > 0 && <ul role="alert" className="mt-2 text-xs text-destructive">{dropIssues.map((message, i) => <li key={i}>{message}</li>)}</ul>}
      {replacing && (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-[rgba(255,204,51,0.20)] border border-[rgba(255,204,51,0.40)] px-3 py-2">
          <span className="text-[12px] text-[#946800] truncate">
            Replacing {replacing.name}
          </span>
          <button
            type="button"
            disabled={off}
            onClick={() => setReplacing(null)}
            className="shrink-0 text-[12px] font-semibold text-[#946800] underline"
          >
            Cancel
          </button>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li
              key={`${r.stored ? "s" : "a"}-${r.stored ? r.name : (r as { path: string }).path}`}
              className="flex items-center justify-between gap-3 rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <span className="truncate text-muted-foreground">
                {r.name}
                {r.stored && (
                  <span className="ml-2 text-[11px] text-muted-foreground/70">On File</span>
                )}
              </span>
              <span className="shrink-0 flex items-center gap-1">
                {/* Retake arms the replacement, then the same two buttons
                    above do the capture — one implementation, whether this
                    is the first screenshot or the third attempt at it. */}
                <button
                  type="button"
                  disabled={off}
                  onClick={() => {
                    if (off || uploadLock.current) return;
                    setReplacing({
                      name: r.name,
                      stored: r.stored,
                      path: r.stored ? undefined : (r as { path: string }).path,
                    });
                    cameraInput.current?.click();
                  }}
                  className="inline-flex items-center gap-1 min-h-[44px] px-2 text-[11px] font-semibold text-[#55555E] hover:underline"
                >
                  <Camera className="h-3 w-3" /> Retake
                </button>
                <button
                  type="button"
                  disabled={off}
                  onClick={() =>
                    r.stored
                      ? onChange(
                          added,
                          keep.filter((n) => n !== r.name),
                        )
                      : onChange(
                          added.filter((p) => p !== (r as { path: string }).path),
                          keep,
                        )
                  }
                  className="inline-flex items-center min-h-[44px] px-2 -mr-2 text-[11px] font-semibold text-real-red hover:underline"
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {UPLOAD_PRECHECK_ENABLED && PrecheckNotice && precheck ? (
        <PrecheckNotice
          warnings={precheck.warnings}
          tips={precheck.tips}
          onUpload={() => overrideWait.current?.(true)}
          onRetake={() => overrideWait.current?.(false)}
        />
      ) : null}
    </div>
  );
}

function fmtDate(s: string) {
  // Date-only strings stay calendar dates (no UTC shift); formatDate handles both.
  return formatDate(s) || s;
}

/** Panel loads only when APPLY_VEHICLE_PREFILL_ENABLED is exactly true. */
function ApplyVehiclePrefillSlot() {
  const [Panel, setPanel] = useState<ComponentType<{ source: "session" }> | null>(null);
  useEffect(() => {
    if (APPLY_VEHICLE_PREFILL_ENABLED !== true) return;
    let cancelled = false;
    import("@/components/site/ApplyVehiclePrefill").then((mod) => {
      if (!cancelled) setPanel(() => mod.ApplyVehiclePrefill);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (APPLY_VEHICLE_PREFILL_ENABLED !== true || !Panel) return null;
  return <Panel source="session" />;
}
