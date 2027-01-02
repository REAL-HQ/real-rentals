import { RECORD_RENTAL_CONTRACT_ENABLED } from "./record-rental-contract";
import { rentalEndPastCap, RENTAL_END_PAST_CAP_ERROR } from "@/lib/agreement-dates";
import { etToday } from "@/lib/money-rules";
import { END_RENTAL_SAFE_V1_ENABLED } from "./record-rental-live-path";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { notReadyMessage } from "@/lib/vehicle-readiness";
import { isForSaleVehicleStatus } from "@/lib/fleet-summary";
import {
  decideActivation,
  OWNER_APPROVED_RENTAL_REASON,
  isOwnerApprovedRentalPreset,
  driverRequirementBlockers,
  activationRequirements,
  businessToday,
  checkedTxBlocker,
  insuranceStatus,
  type ActivationBlocker,
  type ActivationReadiness,
  type DriverReadinessFacts,
  type InsuranceReadiness,
} from "@/lib/activation-readiness";

// Turning an approved applicant into a live renter.
//
// Until now nothing in the app created a `rentals` row — the admin could set
// applications.vehicle_id, but that is a note on the application, not a rental.
// Almost everything renter-facing keys off `rentals` (portal dashboard,
// condition photos, payments, autopay, maintenance visibility), and portal
// access additionally needs a `driver` role, so an approved applicant had no
// route into any of it.
//
// activateRental closes that gap in one action and enforces the two rules that
// matter with a small fleet and paid traffic: a vehicle cannot go out twice,
// and a vehicle cannot go out un-inspected.

// Delegates to the shared tier check rather than repeating the role list.
// Everything in this file is money, so the bar is Manager — a Coordinator is
// staff but is refused here, exactly as the RLS policies refuse them the
// underlying tables. Returns the actor so callers can attribute an audit entry
// without a second lookup.
async function assertStaff(_supabase: any, userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  return requireManager(userId);
}

// The readiness rules themselves (which blockers are hard, which need a
// written reason, the requirement checklist) live in activation-readiness.ts
// so the dialog and the Rental tab render exactly what this file enforces.
export type {
  ActivationBlocker,
  ActivationReadiness,
  ActivationRequirement,
} from "@/lib/activation-readiness";

/**
 * Everything that would stop this applicant being activated on this vehicle.
 *
 * Returned as a list rather than throwing on the first problem so the admin
 * sees all of it at once instead of fixing one thing, retrying, and hitting
 * the next.
 */
export async function evaluateReadiness(
  admin: any,
  applicationId: string,
  vehicleIdOverride?: string | null,
): Promise<ActivationReadiness> {
  const blockers: ActivationBlocker[] = [];
  const warnings: string[] = [];
  let inspectionMileage: number | null = null;
  let currentMileage: number | null = null;

  const { data: app } = await admin
    .from("applications")
    .select(
      "id,full_name,email,phone,status,vehicle_id,weekly_rent,user_id,insurance_status,insurance_expires_on,sms_consent",
    )
    .eq("id", applicationId)
    .maybeSingle();
  if (!app) throw new Error("Application not found");

  const vehicleId = vehicleIdOverride ?? (app.vehicle_id as string | null);

  if (!app.email) {
    blockers.push({
      code: "no_email",
      message: "No email on file — needed to create their portal login.",
    });
  }

  // Driver-side readiness, enforced here rather than only in the drawer:
  // approval, licence front/back and a signed agreement (hard) and the
  // interview (soft). Insurance is recorded for staff and does not block.
  // Same sources the drawer reads: the Document Vault
  // (documents.driver_id = application id), driver_screenings, agreements and
  // the audited paper-agreement verifications in audit_log.
  const [docsRead, screeningRead, agreementsRead, auditsRead, evidenceRead] = await Promise.all([
    admin
      .from("documents")
      .select("id,category,is_current,review_status,expires_at,reviewed_at,storage_path")
      .eq("driver_id", applicationId)
      .eq("is_current", true),
    admin
      .from("driver_screenings")
      .select("interview_completed_at,insurance_verified")
      .eq("lead_id", applicationId)
      .maybeSingle(),
    admin
      .from("agreements")
      .select("source,status,signed_at,voided_at,rental_id")
      .eq("application_id", applicationId)
      .eq("status", "signed"),
    admin
      .from("audit_log")
      .select("action,actor_role,metadata")
      .eq("action", "document.verified")
      .eq("entity_type", "application")
      .eq("entity_id", applicationId),
    // Saved staff check-offs (Upload Due / Not Collected); the newest per file wins.
    admin
      .from("checklist_evidence_events")
      .select("field,state,revision")
      .eq("application_id", applicationId)
      .in("field", ["license_front", "license_back", "agreement", "income", "insurance_quote", "screening"])
      .order("revision", { ascending: false }),
  ]);
  // A failed read must never read as "complete": refuse instead of guessing.
  const readError = docsRead.error ?? screeningRead.error ?? agreementsRead.error ?? auditsRead.error ?? evidenceRead.error;
  if (readError) throw new Error("Could not check activation readiness. Try again.");
  const docs = (docsRead.data ?? []) as DriverReadinessFacts["documents"];
  const screening = screeningRead.data;
  const agreements = agreementsRead.data;
  // The Owner exception. Missing or unreadable reads OFF; the activation
  // transaction re-reads it under a lock and decides for itself.
  const { loadRentalActivationSettings } = await import("@/lib/rental-activation-settings.server");
  const setting = await loadRentalActivationSettings(admin);
  const insurance: InsuranceReadiness = {
    status: insuranceStatus({
      verified: ((screening as any)?.insurance_verified as boolean | null) ?? null,
      documents: docs,
      applicationExpiresOn: ((app as any).insurance_expires_on as string | null) ?? null,
      today: businessToday(),
    }),
    exceptionAllowed: setting.allowWithoutInsuranceVerification,
    settingPresent: setting.present,
    settingReadable: setting.readable,
  };
  // Insurance Declined (renter or company decision, audited). A failed read
  // returns none, so the insurance rows keep asking.
  const insuranceDecision = await (await import("@/lib/insurance-decision.server")).loadInsuranceDecision(admin, applicationId);
  const facts: DriverReadinessFacts = {
    insuranceDecision: insuranceDecision ? { decidedBy: insuranceDecision.decidedBy } : null,
    status: (app.status as string | null) ?? null,
    agreements: (agreements ?? []) as DriverReadinessFacts["agreements"],
    documents: docs,
    paperAudits: (auditsRead.data ?? []) as DriverReadinessFacts["paperAudits"],
    interviewCompletedAt: ((screening as any)?.interview_completed_at as string | null) ?? null,
    insurance,
    hasPassedInspection: null,
    evidence: {},
  };
  for (const row of (evidenceRead.data ?? []) as { field: "license_front" | "license_back" | "agreement" | "income" | "insurance_quote" | "screening"; state: "collected" | "not_collected" }[]) {
    if (!facts.evidence![row.field]) facts.evidence![row.field] = row.state;
  }
  // An applicant already on an active rental should be edited, not re-activated.
  // Read before the driver rows are judged: starting a rental links the signed
  // agreement to it, so the agreement of a running rental must still read as signed.
  let alreadyActive = false;
  if (app.user_id) {
    const { data: existing } = await admin
      .from("rentals")
      .select("id")
      .eq("driver_id", app.user_id)
      .eq("status", "active")
      .limit(5);
    if (existing && existing.length) {
      facts.rentalActive = true;
      facts.activeRentalIds = (existing as { id: string }[]).map((r) => String(r.id));
      alreadyActive = true;
    }
  }
  blockers.push(...driverRequirementBlockers(facts));
  if (alreadyActive) {
    blockers.push({
      code: "already_active",
      message: "This driver already has an active rental.",
    });
  }

  let vehicle: any = null;
  if (!vehicleId) {
    blockers.push({ code: "no_vehicle", message: "No vehicle selected." });
  } else {
    const { data: v } = await admin
      .from("vehicles")
      .select(
        "id,year,make,model,status,weekly_rate,deposit,license_plate,registration_expires_on,insurance_expires_on,current_odometer",
      )
      .eq("id", vehicleId)
      .maybeSingle();
    vehicle = v;
    if (!v) {
      blockers.push({ code: "no_vehicle", message: "That vehicle no longer exists." });
    } else {
      if (isForSaleVehicleStatus(v.status)) {
        blockers.push({
          code: "vehicle_for_sale",
          message: "This vehicle is For Sale and cannot be rented.",
        });
      }
      // Double-booking guard. Checked against live rentals rather than
      // vehicles.status, because status is edited by hand and drifts.
      const { data: busy } = await admin
        .from("rentals")
        .select("id,driver_id")
        .eq("vehicle_id", vehicleId)
        .eq("status", "active")
        .limit(1);
      if (busy && busy.length) {
        blockers.push({
          code: "vehicle_busy",
          message: "That vehicle is already on an active rental with another driver.",
        });
      }

      // Rental Ready — the single DB definition (year/make/model/VIN/weekly
      // rate/photo). Never overridable; fleet-profile completeness is never checked.
      const { data: missing } = await (admin as any).rpc("vehicle_rental_ready_missing", { _vehicle_id: vehicleId });
      if (Array.isArray(missing) && missing.length) {
        blockers.push({
          code: "vehicle_not_ready",
          message: notReadyMessage(`vehicle_not_rental_ready:${missing.join(",")}`) ?? "Vehicle is not rental ready.",
        });
      }

      // A car must not leave the lot without a passed pre-delivery inspection.
      const { data: inspection } = await admin
        .from("inspections")
        .select("id,status,completed_at,odometer")
        .eq("vehicle_id", vehicleId)
        .eq("inspection_type", "pre_delivery")
        .eq("status", "passed")
        .order("completed_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      inspectionMileage = (inspection as any)?.odometer != null ? Number((inspection as any).odometer) : null;
      currentMileage = (v as any).current_odometer != null ? Number((v as any).current_odometer) : null;
      facts.hasPassedInspection = !!inspection;
      // Pickup photos on file (staff or FLEET, before or after pickup). Display
      // only: this never removes the passed-inspection check below.
      facts.pickupPhotosOnFile = await (await import("@/lib/pickup-photos.server")).pickupPhotosOnFile(admin, { applicationId, vehicleId });
      if (!inspection) {
        blockers.push({
          code: "no_passed_inspection",
          message: "No passed pre-delivery inspection for this vehicle. Run the checklist first.",
        });
      }

      const today = etToday();
      if (v.registration_expires_on && v.registration_expires_on < today) {
        warnings.push("Vehicle registration is expired.");
      }
      if (v.insurance_expires_on && v.insurance_expires_on < today) {
        warnings.push("Fleet insurance on this vehicle is expired.");
      }
      if (!v.license_plate) warnings.push("Vehicle has no license plate recorded.");
    }
  }

  if (!insuranceDecision && (app.insurance_status === "none" || app.insurance_status === "expired")) {
    warnings.push("No renter policy is recorded yet. Set it up after the contract is signed; it does not block this rental.");
  }
  if (!app.sms_consent) warnings.push("No SMS consent — they will only get email updates.");

  return {
    ready: blockers.length === 0,
    blockers,
    warnings,
    requirements: activationRequirements(facts),
    insurance,
    insuranceDecision: insuranceDecision ? { decidedBy: insuranceDecision.decidedBy } : null,
    vehicleId: vehicleId ?? null,
    suggestedWeeklyRate: await (async () => {
      const { weeklyRateForApplication } = await import("@/lib/agreement-weekly.server");
      return weeklyRateForApplication(admin, applicationId, vehicle?.weekly_rate);
    })(),
    suggestedDeposit: vehicle?.deposit != null ? Number(vehicle.deposit) : null,
    inspectionMileage,
    currentMileage,
  };
}

export const getActivationReadiness = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        applicationId: z.string().uuid(),
        vehicleId: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ActivationReadiness> => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return evaluateReadiness(supabaseAdmin, data.applicationId, data.vehicleId ?? undefined);
  });

export type ActivateResult = {
  ok: boolean;
  rentalId?: string;
  blockers?: ActivationBlocker[];
  accountCreated?: boolean;
  /** The Driver Portal welcome: "sent" now, or "pending" until the pickup payment (or another outcome). */
  portalWelcome?: string;
  /** Only on the non-atomic fallback (wrapper not installed): the required audit write failed. */
  auditError?: string;
};

const ActivateRentalInput = z
      .object({
        applicationId: z.string().uuid(),
        vehicleId: z.string().uuid(),
        weeklyRate: z.number().nonnegative().max(100000),
        depositAmount: z.number().nonnegative().max(100000).default(0),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        depositHeld: z.boolean().optional(),
        /** Set only when the operator has explicitly acknowledged the blockers. */
        overrideBlockers: z.boolean().optional(),
        /** Required whenever overrideBlockers is used; stored in the immutable audit log. */
        overrideReason: z.string().trim().max(500).optional(),
        /** Odometer at handover → one canonical mileage observation (source Rental Pickup). */
        pickupMileage: z.number().int().min(0).max(2_000_000).nullable().optional(),
        /**
         * The operator ticked the insurance warning. Only meaningful while the Owner
         * setting "Allow Activation Without Insurance Verification" is ON; separate
         * from overrideBlockers/overrideReason, which never satisfy insurance.
         */
        insuranceExceptionAck: z.boolean().optional(),
        /**
         * Owner only: record a rental that already started in the real world
         * without the welcome email/SMS. Changes nothing else (no billing, no
         * access change); recorded in the activation audit.
         */
        suppressWelcome: z.boolean().optional(),
      });
export type ActivateRentalInput = z.input<typeof ActivateRentalInput>;

export const activateRental = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ActivateRentalInput.parse(d))
  .handler(async ({ data, context }): Promise<ActivateResult> =>
    activateRentalCore(await assertStaff(context.supabase, context.userId), data),
  );

/**
 * The whole Activate Rental path (readiness, account, activate_rental_checked_tx,
 * welcome, Stripe link). The server function above and the pickup checklist
 * (pickup-handover.functions.ts) both call it, so there is one activation path.
 * `actor` must come from requireManager; the database checks it again.
 */
export async function activateRentalCore(
  actor: Awaited<ReturnType<typeof assertStaff>>,
  input: ActivateRentalInput,
): Promise<ActivateResult> {
    const data = ActivateRentalInput.parse(input);
    // Section 2.2: no rental runs past 11 months after its start. Not overridable.
    if (rentalEndPastCap(data.startDate, data.endDate))
      return { ok: false, blockers: [{ code: "end_date_past_cap", message: RENTAL_END_PAST_CAP_ERROR } as any] };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // A start before the car's available_from is refused. Not overridable.
    {
      const { availableFromStartRefusal } = await import("@/lib/available-from.server");
      const refusal = await availableFromStartRefusal(supabaseAdmin, data.vehicleId, data.startDate);
      if (refusal)
        return { ok: false, blockers: [{ code: "start_before_available_from", message: `Start Date is before ${refusal}.` } as any] };
    }

    const readiness = await evaluateReadiness(supabaseAdmin, data.applicationId, data.vehicleId);

    // Hard blockers (double-booking, no email, already active, vehicle not
    // Rental Ready, not approved, missing licence, no signed agreement, and
    // any code not explicitly listed as soft) refuse even with an override and
    // a reason. Only the soft ones (no passed inspection, interview not
    // complete) may be overridden, and only with a written reason that goes
    // into the immutable audit log below. The identity check that needs the
    // provisioned login is returned directly from the handler further down.
    const decision = decideActivation(readiness, {
      overrideBlockers: data.overrideBlockers,
      overrideReason: data.overrideReason,
      insuranceExceptionAck: data.insuranceExceptionAck,
      actorIsOwner: actor.tier === "owner",
    });
    if (!decision.ok) return { ok: false, blockers: decision.blockers };
    // Blacklisted (or an uncleared blacklist match): never overridable.
    // rentals_blacklist_guard refuses the activation in the database as well.
    {
      const { checkBlacklist } = await import("@/lib/blacklist.server");
      let refusal: string | null = null;
      try {
        refusal = (await checkBlacklist(supabaseAdmin, data.applicationId)).message;
      } catch (e) {
        refusal = e instanceof Error ? e.message : "Could Not Check The Blacklist. Try Again.";
      }
      if (refusal) return { ok: false, blockers: [{ code: "blacklisted", message: refusal } as any] };
    }
    if (data.suppressWelcome === true && actor.tier !== "owner") {
      return { ok: false, blockers: [{ code: "override_reason_required", message: "Only an Admin can activate without the welcome email and text." } as any] };
    }
    const sendWelcome = data.suppressWelcome !== true;
    const overridden = decision.overridden;

    const { data: app } = await supabaseAdmin
      .from("applications")
      .select("id,full_name,email,phone,user_id")
      .eq("id", data.applicationId)
      .maybeSingle();
    if (!app?.email)
      return { ok: false, blockers: [{ code: "no_email", message: "No email on file." }] };

    // 1. Auth account, driver role, application link. Normally already done
    //    at Reserved — this is the repair path for an older reservation or
    //    one whose provisioning failed at the time.
    const { provisionDriverAccount } = await import("@/lib/driver-account.server");
    const {
      userId,
      created,
      conflict,
    } = await provisionDriverAccount(supabaseAdmin, {
      applicationId: data.applicationId,
      email: app.email as string,
      fullName: (app.full_name as string | null) ?? null,
    });
    // Never overridable. Handing somebody a car under an application whose
    // login belongs to a different person produces a rental the driver cannot
    // see and a portal showing somebody else's paperwork.
    if (conflict) {
      return {
        ok: false,
        blockers: [
          {
            code: "account_conflict",
            message:
              "This application is linked to a login whose email no longer matches the one on file. Resolve the identity before activating.",
          },
        ],
      };
    }

    // 4–6. The authoritative state transition, as ONE database transaction
    //      (activate_rental_tx): rental row, vehicle → rented, application →
    //      active + vehicle, agreement → rental link. It row-locks the vehicle,
    //      so of two simultaneous activations exactly one wins; any failure
    //      rolls every write back. Never re-split this into separate updates.
    //
    //      It is called through activate_rental_checked_tx (proposed SQL,
    //      proposed/activation-insurance-setting), which in the SAME transaction
    //      checks the actor is a Manager/Owner, locks and re-reads the Owner
    //      setting, the insurance state, the licence documents, the signed
    //      agreement, the interview and the passed inspection (only those two
    //      may be overridden, with a reason), then calls activate_rental_tx
    //      unchanged and writes the required rental.activated audit entry, so
    //      the activation and its audit evidence commit together or not at all.
    const { data: vehicle } = await supabaseAdmin
      .from("vehicles")
      .select("year,make,model,license_plate")
      .eq("id", data.vehicleId)
      .maybeSingle();
    const vehicleLabel =
      [vehicle?.year, vehicle?.make, vehicle?.model].filter(Boolean).join(" ") || "your vehicle";
    const summary = `Activated ${vehicleLabel} for ${app.full_name ?? app.email}`;
    const auditReason = isOwnerApprovedRentalPreset(data.overrideReason)
      ? OWNER_APPROVED_RENTAL_REASON
      : (data.overrideReason ?? null);
    const overridePayload = overridden.length
      ? {
          blockers: overridden.map((b) => ({ code: b.code, message: b.message })),
          reason: auditReason,
          by: actor.userId,
          at: new Date().toISOString(),
        }
      : null;
    const { requestNetworkMetadata } = await import("@/lib/audit.server");
    const requestMeta = await requestNetworkMetadata();
    const txArgs = {
      _application_id: data.applicationId,
      _vehicle_id: data.vehicleId,
      _driver_id: userId,
      _weekly_rate: data.weeklyRate,
      _deposit: data.depositAmount,
      _deposit_held: data.depositHeld ?? false,
      _start: data.startDate,
      _end: data.endDate ?? null,
      _pickup_miles: data.pickupMileage ?? null,
      _actor: actor.userId,
    };
    // Insurance does not block activation. If activate_rental_checked_tx is
    // already installed, it still applies the old insurance rule unless the
    // Owner exception is on. Sending the acknowledgement whenever the policy
    // is not verified lets that installed exception proceed without a checkbox.
    const ackSent = readiness.insurance.status !== "verified";
    let rentalId: string | null = null;
    let auditError: string | null = null;
    const first = await (supabaseAdmin as any).rpc("activate_rental_checked_tx", {
      ...txArgs,
      _insurance_exception_ack: ackSent,
      _audit: {
        actor_email: actor.email ?? null,
        actor_role: actor.role,
        summary,
        account_created: created,
        welcome_suppressed: !sendWelcome,
        overrides: overridePayload,
        ...requestMeta,
      },
    });
    let txErr = first.error as { code?: string; message?: string } | null;
    if (txErr?.code === "PGRST202") {
      // The wrapper is not installed. activate_rental_tx does not check
      // insurance, so a rental can start without a verified policy. Overrides
      // are still refused (their audit must commit with the rental). The
      // audit entry is written right after the rental — not atomically. A
      // failed audit write is returned to the operator (auditError).
      if (overridden.length) {
        return {
          ok: false,
          blockers: [
            {
              code: "override_reason_required",
              message:
                "Overrides need the activation database update, so the override and its reason are recorded together with the rental. Resolve the item instead, or wait for the update.",
            },
          ],
        };
      }
      const legacy = await (supabaseAdmin as any).rpc("activate_rental_tx", txArgs);
      txErr = legacy.error;
      rentalId = (legacy.data as string | null) ?? null;
      if (!txErr && rentalId) {
        const { error: auditErr } = await (supabaseAdmin as any).from("audit_log").insert({
          actor_user_id: actor.userId,
          actor_email: actor.email ?? null,
          actor_role: actor.role,
          action: "rental.activated",
          entity_type: "rental",
          entity_id: rentalId,
          summary,
          ip: requestMeta.ip,
          user_agent: requestMeta.user_agent,
          metadata: {
            vehicle_id: data.vehicleId,
            application_id: data.applicationId,
            account_created: created,
            driver_id: userId,
            overrides: null,
            insurance: {
              acting_user_id: actor.userId,
              at: new Date().toISOString(),
              status: readiness.insurance.status,
              exception_used: false,
              setting_allow_without_verification: false,
              setting_present: readiness.insurance.settingPresent,
              setting_source: "wrapper_not_installed_treated_as_off",
              acknowledged: false,
              checked_in_transaction: false,
            },
            source: "server_fallback_non_atomic",
          },
        });
        if (auditErr) {
          auditError =
            "The rental started, but its audit entry could not be written. Tell an Admin so it can be recorded.";
          console.error("[activate] REQUIRED AUDIT WRITE FAILED", { rentalId, error: auditErr });
        }
      }
    } else if (!txErr) {
      rentalId = ((first.data ?? {}) as { rental_id?: string }).rental_id ?? null;
    }
    if (txErr) {
      const msg = String(txErr.message);
      if (/actor_not_manager/.test(msg)) throw new Error("Forbidden");
      const blacklisted = (await import("@/lib/blacklist.server")).blacklistRefusalFromDbError(msg);
      if (blacklisted) return { ok: false, blockers: [{ code: "blacklisted", message: blacklisted } as any] };
      const blocker = checkedTxBlocker(msg) ?? activationTxBlocker(msg);
      if (blocker) return { ok: false, blockers: [blocker] };
      throw new Error(msg);
    }
    if (!rentalId) throw new Error("The rental could not be confirmed. Check Bookings before retrying.");
    const rental = { id: rentalId };
    // Agreement signed (and fee paid) before this rental existed: tie them to it.
    await import("@/lib/booking-links.server").then((m) => m.linkOrphansToRental(supabaseAdmin, rentalId as string)).catch(() => {});
    // Keep the renter insurance fixed cost on this rental when a rate is already known.
    try {
      const { syncRenterInsuranceCostSafe } = await import("@/lib/insurance-cost-sync.server");
      await syncRenterInsuranceCostSafe(supabaseAdmin as unknown as { from: (t: string) => any }, {
        rentalId: rental.id as string,
        applicationId: data.applicationId,
        vehicleId: data.vehicleId,
        actorUserId: actor.userId,
      });
    } catch (e) {
      console.error("[activate] insurance cost sync failed", e);
    }
    if (process.env.RENTER_LIFECYCLE_NOTICES_ENABLED === "true") await import("@/lib/renter-lifecycle-notices.server").then((m) => m.enrollRenterLifecycleNotice({ event: "rental_started", applicationId: data.applicationId, rentalId: rental.id })).catch((e) => console.error("[renter-lifecycle] rental_started", e));

    // 7. Tell the driver the rental is active. No login details here
    //    (t463u / t466u): the one Driver Portal login email is the pickup
    //    welcome (step 9), sent only once the pickup payment is paid.
    const firstName =
      String(app.full_name ?? "there")
        .trim()
        .split(/\s+/)[0] || "there";

    if (sendWelcome) try {
      const { sendSms } = await import("@/lib/sms.server");
      const { sendRenterSms } = await import("@/lib/driver-contacts.server");
      const { supabaseAdmin: welcomeSmsAdmin } = await import("@/integrations/supabase/client.server");
      await sendRenterSms({
        admin: welcomeSmsAdmin,
        applicationId: data.applicationId,
        body: `REAL RENTALS: Hi ${firstName}, your ${vehicleLabel} rental is live. Enjoy! Your driver portal login comes by email once your rental is paid. Reply STOP to opt out.`,
        kind: "rental_activated",
        rentalId: rental.id as string,
        vehicleId: data.vehicleId,
        sendSms,
        app,
      });
    } catch (e) {
      console.error("[activate] welcome sms failed", e);
    }

    await supabaseAdmin.from("notifications").insert({
      driver_id: userId,
      kind: "rental_started",
      title: "Your rental is active",
      body: `${vehicleLabel} — $${data.weeklyRate.toFixed(2)}/week.`,
      channels: ["in_app", "email"],
    });

    // Link the renter's Stripe customer/subscription and record anything they
    // already paid (first week paid before activation). Never blocks activation.
    try {
      const { linkRentalOnActivation, stripeForLinking } = await import("@/lib/stripe-link.server");
      const stripe = await stripeForLinking();
      if (stripe) await linkRentalOnActivation(supabaseAdmin, stripe, rental.id as string);
    } catch (e) {
      console.error("[activate] stripe link failed", e);
    }
    // A paid $50 Reservation Fee is credited to week 1 (Dolmar, t299s1618).
    // Switch reservation_fee_auto, OFF by default. Never blocks activation.
    try {
      const { applyReservationFeeCredit } = await import("@/lib/reservation-fee-core.server");
      await applyReservationFeeCredit(supabaseAdmin, rental.id as string);
    } catch (e) {
      console.error("[activate] reservation fee credit failed", e);
    }
    // Competing unsigned rental agreements on this car expire once it is rented.
    try {
      const vehicleId = (rental as any).vehicle_id ?? data.vehicleId ?? null;
      if (vehicleId) {
        const { expireCompetingUnsignedAgreements } = await import("@/lib/rented-vehicle-agreements.server");
        await expireCompetingUnsignedAgreements(supabaseAdmin, {
          vehicleId: String(vehicleId),
          keepApplicationId: data.applicationId,
          reason: "vehicle became actively rented",
        });
      }
    } catch (e) {
      console.error("[activate] competing agreement expiry failed", e);
    }
    // Partner-owned car: tell the owner it went out on rent (no renter details).
    // Switch partner_rental_notice, OFF by default. Never blocks activation.
    await import("@/lib/partner-notices.server")
      .then((m) => m.sendPartnerRentalNotice(supabaseAdmin, rental.id as string))
      .catch((e) => console.error("[activate] owner rental notice failed", e));

    // 9. The one Driver Portal welcome (portal-welcome.server.ts). Runs after
    //    the Stripe link above, which records rent paid before activation.
    //    Paid now: sent now. Not paid yet: the payments webhook sends it when
    //    the pickup payment lands. Never for the Reservation Fee alone. An
    //    Owner's "Don't Send Welcome" (a rental recorded after the fact) skips
    //    it entirely, as it always skipped the activation welcome.
    let portalWelcome: string = "suppressed";
    if (sendWelcome) try {
      const { welcomeOrDeferAtActivation } = await import("@/lib/portal-welcome.server");
      portalWelcome = await welcomeOrDeferAtActivation(supabaseAdmin, { applicationId: data.applicationId, rentalId: rental.id as string });
    } catch (e) {
      console.error("[activate] portal welcome failed", e);
    }

    // rental.activated was written inside activate_rental_checked_tx (or, without
    // the wrapper, immediately after activate_rental_tx with any failure returned).
    // Take this applicant off the capacity waitlist. The count is read after
    // the car is rented, so +1 only avoids a false "a car opened" alert.
    // Never blocks activation.
    // The hold release is awaited inside the request; the rest runs via keepAlive.
    try {
      const { releaseActivatedRenterHold } = await import("@/lib/fleet-capacity.server");
      const { keepAlive } = await import("@/lib/after-response.server");
      await releaseActivatedRenterHold(supabaseAdmin, {
        applicationId: data.applicationId,
        vehicleId: data.vehicleId ?? null,
        removedBy: actor.userId,
        keepAlive: (work) => keepAlive(work, { maxWaitMs: 4000 }),
      });
    } catch (e) {
      console.error("[capacity-waitlist] activate hook failed", (e as Error)?.message ?? e);
    }
    try {
      const { syncContractStartDate } = await import("@/lib/rental-start-date.server");
      await syncContractStartDate(supabaseAdmin, data.applicationId, data.startDate);
    } catch (e) {
      console.error("[activate] start date sync failed", e);
    }
    return { ok: true, rentalId: rental.id as string, accountCreated: created, portalWelcome, ...(auditError ? { auditError } : {}) };
}

export const endRental = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        rentalId: z.string().uuid(),
        // Ledger-backed rentals require a stable operation ID and observed effective instant.
        // Persist this request until reconciliation; never regenerate on timeout/reload.
        closeoutV2: z.object({
          operationId: z.string().uuid(),
          expectedActorId: z.string().uuid().optional(),
          endedAt: z.string().datetime({ offset: true }),
        }).strict().optional(),
        endDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        /** Where the vehicle goes next: straight back out, or into the shop. */
        vehicleStatus: z.enum(["available", "maintenance"]).default("available"),
        reason: z.string().max(500).optional(),
        /** Odometer at return → one canonical mileage observation (source Rental Return). */
        returnMileage: z.number().int().min(0).max(2_000_000).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    if (data.closeoutV2) {
      if (!RECORD_RENTAL_CONTRACT_ENABLED) throw new Error("Versioned closeout is disabled pending installation and acceptance");
      if (data.closeoutV2.expectedActorId && data.closeoutV2.expectedActorId !== context.userId) throw new Error("Session changed; use the original staff account");
      if (!data.reason || data.reason.trim().length < 5) throw new Error("A closeout reason is required");
      // Authenticated RLS-bound RPC; no admin/service-role fallback and no actor parameter.
      // A transport error is UNKNOWN, not rollback confirmation. Reconcile using the exact
      // same operation/payload. No automatic retry and no external side effects.
      const { data: result, error } = await (context.supabase as any).rpc("close_recorded_rental_v2", {
        _operation_id: data.closeoutV2.operationId,
        _rental_id: data.rentalId,
        _ended_at: data.closeoutV2.endedAt,
        _vehicle_status: data.vehicleStatus,
        _return_miles: data.returnMileage ?? null,
        _reason: data.reason,
      });
      if (error) throw new Error(error.message);
      const parsed = z.object({
        contract: z.literal("record-close-v2"), rentalId: z.string().uuid(),
        operationId: z.string().uuid(), assignmentId: z.string().uuid(),
        vehicleStatus: z.enum(["available", "maintenance"]), releaseReasons: z.array(z.string()),
        recovered: z.boolean(), billing: z.literal("unchanged"),
      }).strict().parse(result);
      if (parsed.rentalId !== data.rentalId || parsed.operationId !== data.closeoutV2.operationId)
        throw new Error("Closeout response binding mismatch; reconcile the original operation");
      if (process.env.RENTER_LIFECYCLE_NOTICES_ENABLED === "true") await import("@/lib/renter-lifecycle-notices.server").then((m) => m.enrollRenterLifecycleNotice({ event: "rental_ended", rentalId: data.rentalId, fresh: !parsed.recovered })).catch((e) => console.error("[renter-lifecycle] rental_ended", e));
      // Rental Ended notice (D14). Its own Automations switch, OFF by default.
      if (!parsed.recovered) { const { supabaseAdmin: sa } = await import("@/integrations/supabase/client.server"); await import("@/lib/rental-ended-notice.server").then((m) => m.sendRentalEndedNotice(sa, data.rentalId)).catch((e) => console.error("[rental-ended]", e)); }
      return { ok: true, alreadyClosed: parsed.recovered, closeout: parsed };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: rental } = await supabaseAdmin
      .from("rentals")
      .select("id,vehicle_id,driver_id,application_id,status,stripe_subscription_id,autopay_active")
      .eq("id", data.rentalId)
      .maybeSingle();
    if (!rental) throw new Error("Rental not found");
    if (rental.status !== "active") return { ok: true, alreadyClosed: true };
    // Ending a rental never touches Stripe (end_rental_tx only clears autopay_active), so a
    // weekly subscription would keep charging the driver after return. The subscription is
    // cancelled in the Stripe Dashboard; the customer.subscription.deleted webhook then
    // clears it here. The back office has no Stop Autopay control.
    if (rental.stripe_subscription_id || rental.autopay_active)
      return { ok: false as const, error: "This rental still has a weekly Stripe subscription, so ending it now would keep charging the driver. Cancel the subscription in the Stripe Dashboard (the app clears it once Stripe confirms), then end the rental. Record the return inspection now if the car is back." };

    const endDate = data.endDate ?? etToday();

    const mileageError = (error: { message?: string }) => {
      const m = String(error.message);
      const n = (s: string) => Number(m.split(s + ":")[1]?.match(/\d+/)?.[0] ?? 0).toLocaleString("en-US");
      if (m.includes("return_below_pickup")) return { ok: false as const, error: `Return mileage can't be lower than pickup mileage (${n("return_below_pickup")} mi).` };
      if (m.includes("return_below_history")) return { ok: false as const, error: `Return mileage is far below this car's mileage history (${n("return_below_history")} mi). Check the odometer.` };
      return null;
    };
    const safeLifecycle = z.discriminatedUnion("alreadyClosed", [
      z.object({ contract: z.literal("safe-release-v1"), alreadyClosed: z.literal(true) }).strict(),
      z.object({
        contract: z.literal("safe-release-v1"), alreadyClosed: z.literal(false),
        vehicleStatus: z.enum(["available", "maintenance"]), releaseReasons: z.array(z.string()),
        billing: z.literal("unchanged_unverified"),
      }).strict(),
    ]);

    // end_rental_safe_v1 does not exist until 020-safe-release-compatible-v1.sql.
    // While the flag is false, the published end_rental_tx path is unchanged.
    if (END_RENTAL_SAFE_V1_ENABLED) {
      const { data: outcome, error } = await (supabaseAdmin as any).rpc("end_rental_safe_v1", {
        _rental_id: data.rentalId,
        _end: endDate,
        _vehicle_status: data.vehicleStatus,
        _return_miles: data.returnMileage ?? null,
        _actor: actor.userId,
        _release_contract: "safe-release-v1",
      });
      if (error) {
        const mapped = mileageError(error);
        if (mapped) return mapped;
        throw new Error(error.message);
      }
      const lifecycle = safeLifecycle.parse(outcome);
      if (lifecycle.alreadyClosed) return { ok: true, alreadyClosed: true };
      // The safe-release transaction owns its atomic audit; no second client audit.
    try {
      const { readFleetCapacity, scheduleCapacitySideEffects } = await import("@/lib/fleet-capacity.server");
      const before = await readFleetCapacity(supabaseAdmin);
      const capacityBefore = before == null ? null : (data.vehicleStatus === "available" ? Math.max(0, before - 1) : before);
      scheduleCapacitySideEffects(supabaseAdmin, {
        vehicleId: rental.vehicle_id ?? null,
        capacityBefore,
      });
    } catch (e) {
      console.error("[capacity-waitlist] end-rental hook failed", (e as Error)?.message ?? e);
    }
      return { ok: true, alreadyClosed: false, lifecycle };
    }

    // One transaction (end_rental_tx): rental closed, vehicle released,
    // application closed, automations stopped — all or nothing.
    const { data: outcome, error } = await (supabaseAdmin as any).rpc("end_rental_tx", {
      _rental_id: data.rentalId,
      _end: endDate,
      _vehicle_status: data.vehicleStatus,
      _return_miles: data.returnMileage ?? null,
      _actor: actor.userId,
      ...(RECORD_RENTAL_CONTRACT_ENABLED ? { _release_contract: "safe-release-v1" } : {}),
    });
    if (error) {
      const mapped = mileageError(error);
      if (mapped) return mapped;
      throw new Error(error.message);
    }
    if (!RECORD_RENTAL_CONTRACT_ENABLED && outcome === "already_closed") return { ok: true, alreadyClosed: true };
    const lifecycle = RECORD_RENTAL_CONTRACT_ENABLED ? safeLifecycle.parse(outcome) : null;
    if (lifecycle?.alreadyClosed) return { ok: true, alreadyClosed: true };

    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "rental.ended",
      summary: `Ended rental ${rental.id}`,
      entityType: "rental",
      entityId: String(rental.id),
      metadata: { vehicle_id: rental.vehicle_id, driver_id: rental.driver_id },
    });
    if (process.env.RENTER_LIFECYCLE_NOTICES_ENABLED === "true") await import("@/lib/renter-lifecycle-notices.server").then((m) => m.enrollRenterLifecycleNotice({ event: "rental_ended", applicationId: rental.application_id, rentalId: data.rentalId })).catch((e) => console.error("[renter-lifecycle] rental_ended", e));
    // Rental Ended notice (D14). Its own Automations switch, OFF by default.
    await import("@/lib/rental-ended-notice.server").then((m) => m.sendRentalEndedNotice(supabaseAdmin, data.rentalId)).catch((e) => console.error("[rental-ended]", e));

    try {
      const { readFleetCapacity, scheduleCapacitySideEffects } = await import("@/lib/fleet-capacity.server");
      const before = await readFleetCapacity(supabaseAdmin);
      const capacityBefore = before == null ? null : (data.vehicleStatus === "available" ? Math.max(0, before - 1) : before);
      scheduleCapacitySideEffects(supabaseAdmin, {
        vehicleId: rental.vehicle_id ?? null,
        capacityBefore,
      });
    } catch (e) {
      console.error("[capacity-waitlist] end-rental hook failed", (e as Error)?.message ?? e);
    }
    return { ok: true, alreadyClosed: false, lifecycle };
  });

/** Truthful messages for the reasons activate_rental_tx refuses. */
export function activationTxBlocker(msg: string): ActivationBlocker | null {
  // M2 approval_serialize (proposed) raises SQLSTATE 40001 when another
  // approval write holds its lock. The whole activate_rental_tx rolled back,
  // so nothing was written and pressing Activate Rental again is safe.
  if (msg.includes("approval_write_busy_retry"))
    return { code: "write_busy_retry", message: "Another approval was being saved at the same moment. Nothing was changed — try Activate Rental again." };
  if (msg.includes("vehicle_busy"))
    return { code: "vehicle_busy", message: "That vehicle was just activated on another rental. Pick a different one." };
  // One holding rental per car (rentals_one_holding_per_vehicle_idx). With the
  // start-in-place database update (proposed/start-reservation-in-place-v1.sql)
  // the renter's own reservation becomes the rental, so "vehicle_held" means
  // somebody else holds the car. Without it, the old insert is refused by the
  // index name and nothing was changed.
  if (msg.includes("vehicle_held"))
    return { code: "vehicle_busy", message: "That vehicle is held by another reservation or is On Hold. Resume or release that reservation first. Nothing was changed." };
  if (msg.includes("rentals_one_holding_per_vehicle_idx"))
    return { code: "vehicle_busy", message: "This car is held by a reservation. To start this renter's own reservation as the rental, the Start Reservation In Place database update must be applied first. Nothing was changed, and no rental or charge was created." };
  if (msg.includes("already_active"))
    return { code: "already_active", message: "This driver already has an active rental." };
  if (msg.includes("account_conflict"))
    return { code: "account_conflict", message: "This application's login does not match the driver account. Resolve the identity before activating." };
  if (msg.includes("not_approved"))
    return { code: "not_approved", message: "Application is not approved. Approve it before activating." };
  if (msg.includes("vehicle_unavailable") || msg.includes("vehicle_not_found"))
    return { code: "no_vehicle", message: "That vehicle is no longer in the working fleet." };
  const nr = notReadyMessage(msg);
  if (nr) return { code: "vehicle_not_ready", message: nr };
  if (msg.includes("no_weekly_rate"))
    return { code: "vehicle_not_ready", message: "A weekly rate above $0 is required to start a rental." };
  if (msg.includes("pickup_below_history")) {
    const n = Number(msg.split("pickup_below_history:")[1]?.match(/\d+/)?.[0] ?? 0).toLocaleString("en-US");
    return { code: "mileage_invalid", message: `Pickup mileage is far below this car's mileage history (${n} mi). Check the odometer.` };
  }
  if (msg.includes("invalid_mileage")) return { code: "mileage_invalid", message: "Enter a valid odometer reading." };
  if (msg.includes("invalid_dates"))
    return { code: "no_vehicle", message: "The end date must be after the start date." };
  return null;
}

