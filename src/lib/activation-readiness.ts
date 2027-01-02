// Driver activation readiness: the rules that decide whether Activate Rental
// may start a rental, as pure functions shared by the server (rentals.functions.ts)
// and the screens that explain them (ActivateRentalDialog, the Rental tab).
//
// Client-safe: no server imports. The server gathers the facts and is the only
// authority; the browser only renders what the server returned. The proposed
// database wrapper (proposed/activation-insurance-setting) re-checks the hard
// driver requirements inside the activation transaction. That proposed SQL
// still treats insurance as a hard rule. This module does not: insurance is
// advisory, because Real Rentals sets the policy up after the contract is signed.
//
// Kinds of requirement:
//   hard        — never overridable. Activation refuses, with or without a reason.
//   acknowledge — kept for the old insurance exception. Nothing uses it now.
//   soft        — overridable only with a written reason (>= 5 characters), which
//                 is recorded with the blockers in the immutable audit_log
//                 (AGENTS.md "Rental activation overrides").
//   advisory    — shown as incomplete, never blocks (insurance, and the
//                 gig profile / gig platform status: drivers may rent before
//                 completing gig-platform registration).

import { REQUIRED_VAULT_CATEGORIES, requirementCategory } from "@/lib/required-docs";
import { insuranceDeclinedDetail } from "@/lib/insurance-decision";

/** Same-tab presentation refresh after a committed readiness-related change. */
export const ACTIVATION_READINESS_REFRESH_EVENT = "rr:activation-readiness-refresh";

export function notifyActivationReadinessRefresh({ applicationId }: { applicationId: string }) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(ACTIVATION_READINESS_REFRESH_EVENT, { detail: { applicationId } }),
  );
}

export type ActivationBlockerCode =
  | "no_vehicle"
  | "vehicle_busy"
  | "no_passed_inspection"
  | "no_email"
  | "not_approved"
  | "already_active"
  | "invalid_dates"
  /** Vehicle fails Rental Ready (or rate missing). Never overridable. */
  | "vehicle_not_ready"
  /** For Sale is not a rentable car. Never overridable. */
  | "vehicle_for_sale"
  /** The application's login belongs to a different identity. Never overridable. */
  | "account_conflict"
  /** Pickup mileage is materially below the vehicle's mileage history. */
  | "mileage_invalid"
  /** No signed, non-voided agreement for this application. Never overridable. */
  | "no_signed_agreement"
  /** A required identity document (licence front/back) is missing or rejected. Never overridable. */
  | "missing_documents"
  /** Insurance is not verified and the Owner exception is OFF (or unavailable). Never overridable. */
  | "insurance_not_verified"
  /** The Owner exception is ON but the insurance warning was not acknowledged. */
  | "insurance_ack_required"
  /** Interview not completed. Overridable with a written reason. */
  | "no_interview"
  /** License marked Not Collected by staff. Overridable by a Manager/Owner with a written reason. */
  | "license_not_collected"
  /** Agreement marked Not Collected by staff. Overridable by a Manager/Owner with a written reason. */
  | "agreement_not_collected"
  /** A soft blocker was acknowledged without a written reason. */
  | "override_reason_required"
  /** Another approval write held the lock; nothing was written. Safe to retry. */
  | "write_busy_retry";

export type ActivationBlocker = {
  code: ActivationBlockerCode;
  message: string;
};

export type RequirementEnforcement = "hard" | "acknowledge" | "soft" | "advisory";

export type ActivationRequirementKey =
  | "approved"
  | "signed_agreement"
  | "license_documents"
  | "insurance_verified"
  | "interview"
  | "inspection"
  | "insurance_document"
  | "gig_profile"
  | "income"
  | "insurance_quote"
  | "screening"
  | "gig_platform"
  /** Profile-only reservation payment display; never an activation blocker. */
  | "reservation_paid"
  /** Profile-only staff Move Forward row (staff-terms.ts); never an activation blocker. */
  | "terms_confirmed"
  | "pickup"
  | "rental_active";

export type ActivationRequirement = {
  key: ActivationRequirementKey;
  label: string;
  /** null when it cannot be judged yet (inspection before a vehicle is chosen). */
  met: boolean | null;
  enforcement: RequirementEnforcement;
  /** A short qualifier shown next to the label, e.g. the insurance status. */
  detail?: string;
};

export type InsuranceStatus = "verified" | "unverified" | "missing" | "expired";

/** The recorded Insurance Declined decision (insurance-decision.ts), when one is in force. */
export type InsuranceDecisionFact = { decidedBy: "renter" | "company" } | null;

export type InsuranceReadiness = {
  status: InsuranceStatus;
  /** The Owner setting as read (missing or unreadable reads false). */
  exceptionAllowed: boolean;
  settingPresent: boolean;
  settingReadable: boolean;
};

export type ActivationReadiness = {
  ready: boolean;
  blockers: ActivationBlocker[];
  warnings: string[];
  /** Every readiness requirement with its state, for the dialog and the Rental tab. */
  requirements: ActivationRequirement[];
  /** Insurance verification state and whether the Owner exception applies. */
  insurance: InsuranceReadiness;
  /** A recorded "Insurance Declined" decision: the insurance steps are settled, never verified. */
  insuranceDecision?: InsuranceDecisionFact;
  vehicleId: string | null;
  /** vehicles.available_from of the chosen car, for the Start Date minimum. */
  availableFrom?: string | null;
  suggestedWeeklyRate: number | null;
  suggestedDeposit: number | null;
  /** Odometer from the latest passed pre-delivery inspection — prefills Pickup Mileage (same observation, never duplicated). */
  inspectionMileage: number | null;
  /** Newest valid reading in mileage history, for the "at least" hint. */
  currentMileage: number | null;
};

/**
 * The only blockers an operator may override, with a written reason.
 * Everything else — including any code added later — is hard: fail closed.
 */
export const SOFT_ACTIVATION_BLOCKERS: ReadonlySet<ActivationBlockerCode> =
  new Set<ActivationBlockerCode>(["no_passed_inspection", "no_interview", "license_not_collected", "agreement_not_collected"]);

export const MIN_OVERRIDE_REASON = 5;

/**
 * One-click override reason for Owner/Admin. Exact phrase stored in the audit
 * log. Managers and Coordinators cannot use this preset; they type their own.
 */
export const OWNER_APPROVED_RENTAL_REASON = "owner approved rental";

export function isOwnerApprovedRentalPreset(reason: string | null | undefined): boolean {
  return (reason ?? "").trim().toLowerCase() === OWNER_APPROVED_RENTAL_REASON;
}

/** Owner tier (database role `admin`) may apply the preset without typing. */
export function canUseOwnerActivatePreset(isOwner: boolean): boolean {
  return isOwner === true;
}

export function isHardBlocker(code: string): boolean {
  return !SOFT_ACTIVATION_BLOCKERS.has(code as ActivationBlockerCode);
}

/** Application statuses activate_rental_tx accepts. Mirrors the database check. */
export const ACTIVATABLE_STATUSES = ["approved", "active"] as const;

/** Licence front: required for every renter, never overridable. The back is optional. */
export const HARD_REQUIRED_CATEGORIES = ["license_front"] as const;

const DOC_LABEL: Record<string, string> = {
  license_front: "Driver's License (Front)",
  license_back: "Driver's License (Back)",
  insurance: "Insurance Card",
  gig_profile: "Gig Profile Screenshot",
};

export type VaultDocFact = {
  id?: string | null;
  category: string | null;
  is_current: boolean | null;
  review_status?: string | null;
  expires_at?: string | null;
  reviewed_at?: string | null;
  storage_path?: string | null;
};

/**
 * Required vault categories (REQUIRED_VAULT_CATEGORIES) with no current,
 * non-rejected document. One definition for the drawer count and the server.
 */
export function missingRequiredCategories(docs: readonly VaultDocFact[]): string[] {
  const present = new Set<string>();
  for (const d of docs) {
    if (d.is_current !== true || d.review_status === "rejected" || !d.category) continue;
    present.add(requirementCategory(d.category));
  }
  return REQUIRED_VAULT_CATEGORIES.filter((c) => !present.has(c));
}

/** Today's calendar date in America/New_York (the business day), as YYYY-MM-DD. */
export function businessToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Insurance status, the same precedence the database wrapper uses:
 * expired (application or current insurance document date before today) >
 * verified (driver_screenings.insurance_verified) > missing (no current,
 * non-rejected insurance document) > unverified. Never inferred as verified.
 */
export function insuranceStatus(input: {
  verified: boolean | null;
  documents: readonly VaultDocFact[];
  applicationExpiresOn: string | null;
  today: string;
}): InsuranceStatus {
  const docs = input.documents.filter(
    (d) => d.category === "insurance" && d.is_current === true && d.review_status !== "rejected",
  );
  const dateOnly = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null);
  const expired =
    (dateOnly(input.applicationExpiresOn) ?? "9999-12-31") < input.today ||
    docs.some((d) => (dateOnly(d.expires_at) ?? "9999-12-31") < input.today);
  if (expired) return "expired";
  if (input.verified === true) return "verified";
  if (docs.length === 0) return "missing";
  return "unverified";
}

const INSURANCE_STATUS_LABEL: Record<InsuranceStatus, string> = {
  verified: "Verified",
  unverified: "Not Verified",
  missing: "No Insurance Document",
  expired: "Expired",
};

export function insuranceStatusLabel(s: InsuranceStatus): string {
  return INSURANCE_STATUS_LABEL[s];
}

/** The warning the operator must acknowledge to use the Owner exception. */
export function insuranceExceptionWarning(s: InsuranceStatus): string {
  const what =
    s === "expired"
      ? "The driver's insurance on file is expired."
      : s === "missing"
        ? "There is no insurance document on file for this driver."
        : "The driver's insurance has not been verified.";
  return `${what} The Owner allows activation without insurance verification. Starting this rental does not mark insurance as verified, and you are recording that you understand the driver may be uninsured.`;
}

export type AgreementFact = {
  source?: string | null;
  status: string | null;
  signed_at: string | null;
  voided_at: string | null;
  rental_id?: string | null;
};

/**
 * A signed rental agreement that can paper this activation: an eSign rental
 * agreement for this application (esign.server.ts sets status 'signed' and
 * signed_at in one guarded write), not voided, and not already consumed by an
 * earlier rental (activate_rental_tx links agreements with rental_id NULL to
 * the rental it starts, so a linked one belongs to a previous rental).
 */
export function isUsableSignedAgreement(a: AgreementFact): boolean {
  if ((a.source ?? "rental") !== "rental") return false;
  if (a.status !== "signed" || !a.signed_at) return false;
  if (a.voided_at) return false;
  if (a.rental_id) return false;
  return true;
}

/** The audit_log row setDocumentReview writes when an Owner/Manager verifies a paper agreement. */
export type PaperVerificationAudit = {
  action: string | null;
  actor_role: string | null;
  metadata: Record<string, unknown> | null;
};

export const PAPER_VERIFIER_ROLES = ["admin", "team"] as const;

/** Milliseconds since epoch, floored — the binding between a document's reviewed_at and its audit row. */
export function reviewedAtMs(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.floor(t);
}

/**
 * A manually signed paper agreement counts only when the vault document is
 * current, archived (has a storage path), marked Verified AND there is the
 * audited verification of exactly that file by an Owner or Manager: the
 * document.verified audit row naming this document id, storage path and
 * reviewed_at. review_status alone is not enough — a Coordinator or a stale
 * client could set it, but only the server writes audit_log.
 */
export function isAuditedPaperAgreement(
  d: VaultDocFact,
  audits: readonly PaperVerificationAudit[],
): boolean {
  if (d.category !== "agreement" || d.is_current !== true || d.review_status !== "verified")
    return false;
  if (!d.id || !d.storage_path) return false;
  const ms = reviewedAtMs(d.reviewed_at);
  if (ms == null) return false;
  return audits.some((a) => {
    const m = a.metadata ?? {};
    return (
      a.action === "document.verified" &&
      (PAPER_VERIFIER_ROLES as readonly string[]).includes(String(a.actor_role)) &&
      m.paper_agreement === true &&
      m.documentId === d.id &&
      m.storage_path === d.storage_path &&
      String(m.reviewed_at_ms) === String(ms)
    );
  });
}

export type DriverReadinessFacts = {
  status: string | null;
  agreements: readonly AgreementFact[];
  documents: readonly VaultDocFact[];
  /** document.verified audit rows for this application (paper agreements). */
  paperAudits?: readonly PaperVerificationAudit[];
  interviewCompletedAt: string | null;
  insurance: InsuranceReadiness;
  /** null when no vehicle is chosen, so inspection cannot be judged. */
  hasPassedInspection: boolean | null;
  /** Latest saved staff check-off per file (checklist_evidence_events). */
  evidence?: Partial<Record<"license_front" | "license_back" | "agreement" | "income" | "insurance_quote" | "screening", "collected" | "not_collected">>;
  /** Pickup and Active come only from a real running rental, never a checkmark. */
  rentalActive?: boolean;
  /** A recorded "Insurance Declined" decision settles the insurance rows. It never verifies insurance. */
  insuranceDecision?: InsuranceDecisionFact;
  /**
   * The renter's own running rental(s). Starting a rental links the signed
   * agreement to it, so an agreement linked to one of these is the agreement
   * for the rental they are on now, not one from an earlier rental.
   */
  activeRentalIds?: readonly string[];
  /**
   * Pickup photos are on file for this renter's rental on this car (uploaded
   * by staff or FLEET, before or after pickup). Photos are a record that the
   * car's condition was captured; they are not a passed inspection.
   */
  pickupPhotosOnFile?: boolean;
};

export type FileCheck = "file" | "staff_confirmed" | "not_collected" | "missing";

/** Mirrors activate_rental_checked_tx: a file wins, then a saved check-off; Not Collected needs a reason. */
export function licenseCheck(f: DriverReadinessFacts): FileCheck {
  const missing = new Set(missingRequiredCategories(f.documents));
  const sides = HARD_REQUIRED_CATEGORIES.map((c) => (missing.has(c) ? f.evidence?.[c] ?? null : "file"));
  if (sides.every((s) => s === "file")) return "file";
  if (sides.every((s) => s === "file" || s === "collected")) return "staff_confirmed";
  if (sides.every((s) => s !== null)) return "not_collected";
  return "missing";
}

export function agreementCheck(f: DriverReadinessFacts): FileCheck {
  if (hasSignedAgreement(f)) return "file";
  const state = f.evidence?.agreement;
  return state === "collected" ? "staff_confirmed" : state === "not_collected" ? "not_collected" : "missing";
}

/** The signed eSign agreement of a rental this renter is on right now. */
export function isAgreementOfRunningRental(a: AgreementFact, activeRentalIds: readonly string[] | undefined): boolean {
  if (!a.rental_id || !activeRentalIds?.includes(a.rental_id)) return false;
  return isUsableSignedAgreement({ ...a, rental_id: null });
}

export function hasSignedAgreement(f: DriverReadinessFacts): boolean {
  return (
    f.agreements.some(isUsableSignedAgreement) ||
    f.agreements.some((a) => isAgreementOfRunningRental(a, f.activeRentalIds)) ||
    f.documents.some((d) => isAuditedPaperAgreement(d, f.paperAudits ?? []))
  );
}

/** The operational rows shown in the profile's Next Step card, in Dolmar's order. */
// Verification items first (Screening sits with them), then approval and the
// paperwork, then Reservation Paid, Insurance Quote -> Insurance Setup, and the
// pickup steps (Dolmar, t493u).
export const NEXT_STEP_REQUIREMENT_KEYS = [
  "interview", "license_documents", "gig_profile", "income", "screening",
  "approved", "terms_confirmed", "signed_agreement", "reservation_paid", "insurance_quote", "insurance_verified", "inspection", "pickup", "rental_active",
] as const satisfies readonly ActivationRequirementKey[];

/**
 * Lifecycle Screening: the Screening checklist row. The insurance quote is an
 * insurance step (it comes after Reservation Paid), so it no longer holds up
 * Screening.
 */
export function screeningRequirementsComplete(requirements: readonly ActivationRequirement[]): boolean {
  return requirements.some((requirement) => requirement.key === "screening" && requirement.met === true);
}

/** Inspection row detail when pickup photos are on file for the renter's rental. */
export const PICKUP_PHOTOS_ON_FILE_LABEL = "Photos On File";

/** Checklist labels for the Insurance Quote row (shared by server detail and profile). */
export const INSURANCE_QUOTE_LABEL = { onFile: "Quote On File", applied: "Applied · Awaiting Quote", notApplied: "Not Applied", conflict: "Needs Review" } as const;
/** Screening is complete through the approval decision; this never claims a background/MVR "pass". */
export const SCREENING_APPROVED_LABEL = "Approved";

/** The readiness checklist, in the order the work is done. */
export function activationRequirements(f: DriverReadinessFacts): ActivationRequirement[] {
  const missing = new Set(missingRequiredCategories(f.documents));
  const ins = f.insurance;
  const license = licenseCheck(f);
  const agreement = agreementCheck(f);
  const gigOnFile = !missing.has("gig_profile");
  const currentFile = (category: "income" | "insurance_quote" | "screening") => f.documents.some(
    (d) => (category === "income" ? requirementCategory(d.category) === "income" : d.category === category) && d.is_current === true && d.review_status !== "rejected" && !!d.id && !!d.storage_path,
  );
  const incomeOnFile = currentFile("income");
  const checkedFile = (field: "insurance_quote" | "screening") => currentFile(field) && f.evidence?.[field] === "collected";
  const rentalActive = f.rentalActive === true;
  const isApproved = (ACTIVATABLE_STATUSES as readonly string[]).includes(String(f.status ?? "").toLowerCase());
  // Insurance Quote: a saved "Mark Applied" check-off is Applied (yellow); the
  // quote file on record completes it. A check-off alone never completes it.
  const quoteOnFile = currentFile("insurance_quote");
  const quoteApplied = f.evidence?.insurance_quote === "collected";
  // Screening: the approval decision (staff, or FLEET after its RentID
  // screening) is the screening outcome. Before approval it still needs the
  // screening file and a check-off. Shown as "Approved", never as a pass.
  const screeningByApproval = isApproved && !checkedFile("screening");
  // Insurance Declined (renter or company decision, audited): the insurance
  // rows read as a deliberate choice, not as missing. Nothing is verified.
  const declined = f.insuranceDecision ? insuranceDeclinedDetail(f.insuranceDecision) : null;
  return [
    {
      key: "interview",
      label: "Interview Complete",
      met: !!f.interviewCompletedAt,
      enforcement: "soft",
    },
    {
      key: "license_documents",
      label: "Driver's License Verified",
      met: license === "file" || license === "staff_confirmed",
      enforcement: license === "not_collected" ? "soft" : "hard",
      ...(license === "staff_confirmed" ? { detail: "Upload Due" } : license === "not_collected" ? { detail: "Not Collected" } : {}),
    },
    {
      key: "gig_profile",
      label: "Gig Profile Verified",
      met: gigOnFile,
      enforcement: "advisory",
      detail: "Screenshot Review Only · Platform Not Verified",
    },
    {
      key: "income",
      label: "Income Verified",
      met: incomeOnFile || f.evidence?.income === "collected",
      enforcement: "advisory",
      ...(!incomeOnFile && f.evidence?.income === "collected" ? { detail: "Upload Due" } : {}),
    },
    {
      key: "insurance_verified",
      label: declined && ins.status !== "verified" ? `Insurance: ${declined}` : "Insurance Verified",
      met: ins.status === "verified" || !!declined,
      enforcement: "advisory",
      detail: declined && ins.status !== "verified" ? declined : insuranceStatusLabel(ins.status),
    },
    {
      key: "insurance_quote",
      label: "Insurance Quote",
      met: quoteOnFile || !!declined,
      enforcement: "advisory",
      // Shown inline only while unmet; the profile row shows Applied / Not Applied itself.
      ...(quoteOnFile ? {} : declined ? { detail: declined } : { detail: quoteApplied ? "Upload The Quote When It Arrives" : "Mark Applied Once Insurance Is Applied For" }),
    },
    {
      key: "screening",
      label: "Screening",
      met: checkedFile("screening") || isApproved,
      enforcement: "advisory",
      detail: screeningByApproval ? SCREENING_APPROVED_LABEL : "Saved Check-Off And File Required",
    },
    {
      key: "approved",
      label: "Application Approved",
      met: isApproved,
      enforcement: "hard",
    },
    {
      key: "signed_agreement",
      label: "Rental Agreement Signed",
      met: agreement === "file" || agreement === "staff_confirmed",
      enforcement: agreement === "not_collected" ? "soft" : "hard",
      ...(agreement === "staff_confirmed" ? { detail: "Upload Due" } : agreement === "not_collected" ? { detail: "Not Collected" } : {}),
    },
    {
      key: "inspection",
      label: "Pre-Inspection Passed",
      met: f.hasPassedInspection,
      enforcement: "soft",
      // Photos never pass an inspection; the row says they are on file so the
      // checklist and the lifecycle rail can show the step as done.
      ...(f.pickupPhotosOnFile === true ? { detail: PICKUP_PHOTOS_ON_FILE_LABEL } : {}),
    },
    { key: "pickup", label: "Pickup Complete", met: rentalActive, enforcement: "advisory" },
    { key: "rental_active", label: "Rental Active", met: rentalActive, enforcement: "advisory" },
    {
      key: "insurance_document",
      label: "Insurance Card On File",
      met: !!declined || f.documents.some(
        (d) => d.category === "insurance" && d.is_current === true && d.review_status !== "rejected",
      ),
      enforcement: "advisory",
      ...(declined ? { detail: declined } : {}),
    },
    // No integration verifies a driver with Uber, Lyft or any platform, so this
    // is never shown as met. Drivers may rent before gig-platform registration.
    {
      key: "gig_platform",
      label: "Gig Platform: Not Verified",
      met: false,
      enforcement: "advisory",
    },
  ];
}

/**
 * Blockers for the driver-side requirements. The vehicle-side ones
 * (no_vehicle, vehicle_busy, vehicle_not_ready, no_passed_inspection) are
 * produced next to the vehicle reads in evaluateReadiness.
 */
export function driverRequirementBlockers(f: DriverReadinessFacts): ActivationBlocker[] {
  const out: ActivationBlocker[] = [];
  const req = activationRequirements(f);
  const unmet = (k: ActivationRequirementKey) => req.find((r) => r.key === k)?.met === false;
  if (unmet("approved")) {
    out.push({
      code: "not_approved",
      message: `Application is "${f.status}". Approve it before activating.`,
    });
  }
  const license = licenseCheck(f);
  if (license === "not_collected") {
    out.push({ code: "license_not_collected", message: "Driver's license marked Not Collected. A Manager or Admin can activate with a written reason." });
  } else if (unmet("license_documents")) {
    const missing = missingRequiredCategories(f.documents).filter((c) =>
      (HARD_REQUIRED_CATEGORIES as readonly string[]).includes(c),
    );
    out.push({
      code: "missing_documents",
      message: `Missing required documents: ${missing.map((c) => DOC_LABEL[c] ?? c).join(", ")}. Upload or replace them in Documents.`,
    });
  }
  if (agreementCheck(f) === "not_collected") {
    out.push({ code: "agreement_not_collected", message: "Rental agreement marked Not Collected. A Manager or Admin can activate with a written reason." });
  } else if (unmet("signed_agreement")) {
    out.push({
      code: "no_signed_agreement",
      message:
        "No signed rental agreement for this application. Send the agreement for eSignature, or upload the signed paper agreement to Documents and have an Admin or Manager verify it.",
    });
  }
  if (unmet("interview")) {
    out.push({ code: "no_interview", message: "The interview has not been completed." });
  }
  return out;
}

export type ActivationDecision =
  | { ok: true; overridden: ActivationBlocker[]; insuranceExceptionUsed: boolean }
  | { ok: false; blockers: ActivationBlocker[] };

/**
 * The server's decision on an activation attempt.
 *  1. Hard blockers refuse even with an override and a reason.
 *  2. Soft blockers need an explicit override and a written reason of at
 *     least MIN_OVERRIDE_REASON characters.
 * Insurance is not a blocker. insuranceExceptionUsed stays true when the
 * policy is not verified so an already-installed activation wrapper can
 * receive the old acknowledgement and proceed when its Owner setting is on.
 */
export function decideActivation(
  readiness: { blockers: readonly ActivationBlocker[]; insurance: InsuranceReadiness },
  input: {
    overrideBlockers?: boolean;
    overrideReason?: string | null;
    insuranceExceptionAck?: boolean;
    /** True when the actor is Owner/Admin (tier owner). Required for the preset reason. */
    actorIsOwner?: boolean;
  },
): ActivationDecision {
  const { blockers, insurance } = readiness;
  const hard = blockers.filter((b) => isHardBlocker(b.code));
  if (hard.length) return { ok: false, blockers: hard };
  const insuranceExceptionUsed = insurance.status !== "verified";
  if (blockers.length === 0) return { ok: true, overridden: [], insuranceExceptionUsed };
  if (!input.overrideBlockers) return { ok: false, blockers: [...blockers] };
  const reason = (input.overrideReason ?? "").trim();
  if (isOwnerApprovedRentalPreset(reason)) {
    if (!canUseOwnerActivatePreset(input.actorIsOwner === true)) {
      return {
        ok: false,
        blockers: [
          {
            code: "override_reason_required",
            message: "Only an Admin can use \"owner approved rental\". Enter your own reason.",
          },
        ],
      };
    }
  } else if (reason.length < MIN_OVERRIDE_REASON) {
    return {
      ok: false,
      blockers: [{ code: "override_reason_required", message: "Enter a reason for the override." }],
    };
  }
  return { ok: true, overridden: [...blockers], insuranceExceptionUsed };
}

/** Activate Rental entry on the Rental tab: who sees what. */
export type ActivationEntryState = "enabled" | "manager_only" | "rental_active";

export function activationEntryState(input: {
  isManager: boolean;
  rentalActive: boolean;
}): ActivationEntryState {
  if (input.rentalActive) return "rental_active";
  return input.isManager ? "enabled" : "manager_only";
}

export type PrimaryStep =
  "interview" | "documents" | "insurance" | "approve" | "activate" | "view_rental";

/**
 * The drawer header's single next step. Unchanged order; a Coordinator, whom
 * the server refuses, is sent to the Rental tab instead of being offered
 * Activate Rental. insuranceOk is ignored: insurance does not gate the next step.
 */
export function primaryStep(input: {
  screeningDone: boolean;
  docsComplete: boolean;
  insuranceOk: boolean;
  approved: boolean;
  rentalActive: boolean;
  isManager: boolean;
}): PrimaryStep {
  void input.insuranceOk;
  // Once approved, the next real work is the agreement and the rental, not
  // the interview (FLEET approves before any call; Dolmar, t306s1653). An
  // unlogged interview stays a soft, overridable item in the checklist.
  if (input.approved && !input.rentalActive) return input.isManager ? "activate" : "view_rental";
  if (!input.screeningDone) return "interview";
  if (!input.docsComplete) return "documents";
  if (!input.approved) return "approve";
  if (!input.rentalActive) return input.isManager ? "activate" : "view_rental";
  return "view_rental";
}

/** Maps a refusal raised inside activate_rental_checked_tx to a blocker. */
export function checkedTxBlocker(msg: string): ActivationBlocker | null {
  const status = (prefix: string) => {
    const s = msg.split(prefix)[1]?.match(/^[a-z]+/)?.[0] as InsuranceStatus | undefined;
    return s && s in INSURANCE_STATUS_LABEL ? s : "unverified";
  };
  if (msg.includes("insurance_not_verified:"))
    return {
      code: "insurance_not_verified",
      message: `Insurance must be verified before activation (${insuranceStatusLabel(status("insurance_not_verified:"))}). The Owner exception was off when the rental was started.`,
    };
  if (msg.includes("insurance_ack_required:"))
    return {
      code: "insurance_ack_required",
      message: insuranceExceptionWarning(status("insurance_ack_required:")),
    };
  if (msg.includes("no_signed_agreement"))
    return {
      code: "no_signed_agreement",
      message: "No signed rental agreement for this application.",
    };
  if (msg.includes("missing_documents"))
    return {
      code: "missing_documents",
      message: "The driver's license (front) is missing or was rejected.",
    };
  if (msg.includes("application_not_found"))
    return { code: "not_approved", message: "Application not found." };
  if (msg.includes("override_required:no_interview"))
    return {
      code: "no_interview",
      message:
        "The interview is not complete. Re-check readiness and override it with a written reason, or complete it.",
    };
  if (msg.includes("override_required:no_passed_inspection"))
    return {
      code: "no_passed_inspection",
      message:
        "No passed pre-delivery inspection. Re-check readiness and override it with a written reason, or run the checklist.",
    };
  if (msg.includes("override_required:license_not_collected"))
    return { code: "license_not_collected", message: "Driver's license is marked Not Collected. Re-check readiness and override it with a written reason." };
  if (msg.includes("override_required:agreement_not_collected"))
    return { code: "agreement_not_collected", message: "Rental agreement is marked Not Collected. Re-check readiness and override it with a written reason." };
  if (msg.includes("override_not_allowed") || msg.includes("override_payload_invalid"))
    return {
      code: "override_reason_required",
      message: "Only the interview, the pre-delivery inspection and Not Collected files can be overridden.",
    };
  if (msg.includes("override_reason_required"))
    return { code: "override_reason_required", message: "Enter a reason for the override." };
  return null;
}
