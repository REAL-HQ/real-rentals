import { rentalEndPastCap, RENTAL_END_PAST_CAP_ERROR } from "@/lib/agreement-dates";
import { contactPeopleShape } from "@/lib/application-contacts";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireStaff } from "@/lib/roles.server";
import { logAudit } from "@/lib/audit";
import {
  CLOSURE_REASON_KEYS,
  LIFECYCLE_STATUS_VALUES,
  canReopenClosedApplication,
  closureReasonLabel,
} from "@/lib/application-status";
import { appendNote } from "@/lib/blacklist";
import { declineProfileLine } from "@/lib/fleet-profile-note";
import { APPLICANT_CONTACT_NOTE_MAX } from "@/lib/applicant-contact-notes";

const text = z.string().max(2000).nullable();
// Applicant contact notes (applications.notes). The 2,000 cap made staff delete
// older lines to save a new one. 50,000 is a server safety cap. Other short
// fields that use `text` stay at 2,000. There is no database length check on this column.
const applicantNotes = z.string().max(APPLICANT_CONTACT_NOTE_MAX).nullable();
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();
// Never accept a Partial<Application> at this elevated boundary. Identity
// ownership, document pointers, review decisions and Contact Status are absent.
// Approved and Active are absent: approval is approveApplication, and Active
// is derived from rental, vehicle, payment and handover rows.
const patchSchema = z
  .object({
    status: z.enum(LIFECYCLE_STATUS_VALUES).optional(),
    closure_reason: z.enum(CLOSURE_REASON_KEYS).optional(),
    closure_notes: z.string().max(2000).nullable().optional(),
    /** Saved on Internal Notes when status is set to declined. Not a column. */
    decline_reason: z.string().trim().min(5).max(1000).optional(),
    contacted_at: z.string().datetime().optional(),
    phone: z.string().min(7).max(32).optional(),
    city: text.optional(),
    state: text.optional(),
    address: text.optional(),
    zip: text.optional(),
    notes: applicantNotes.optional(),
    background_check_status: z.enum(["pending", "passed", "failed"]).optional(),
    mvr_status: z.enum(["pending", "passed", "failed"]).optional(),
    incident_count: z.number().int().nonnegative().optional(),
    vehicle_id: z.string().uuid().nullable().optional(),
    deposit_amount: z.number().nonnegative().nullable().optional(),
    deposit_paid: z.number().nonnegative().nullable().optional(),
    weekly_rent: z.number().nonnegative().nullable().optional(),
    contract_start_date: date.optional(),
    contract_end_date: date.optional(),
    dob: date.optional(),
    license_number: text.optional(),
    license_state: text.optional(),
    license_expiration: date.optional(),
    years_licensed: z.number().int().nonnegative().max(100).nullable().optional(),
    platforms: z.array(z.string().trim().min(1).max(100)).max(20).nullable().optional(),
    weekly_hours: z.number().int().nonnegative().max(168).nullable().optional(),
    expected_duration: text.optional(),
    payment_method: text.optional(),
    // Optional reference + emergency contact (Manager and up, like the other driver details).
    ...contactPeopleShape,
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, "No changes supplied");

export type LifecyclePatch = z.infer<typeof patchSchema>;

export const updateApplicationLifecycle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), patch: patchSchema }).strict().parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await requireStaff(context.userId);
    const keys = Object.keys(data.patch);
    if (actor.tier === "coordinator") {
      const permitted = ["status", "contacted_at", "phone", "city", "state", "closure_reason", "closure_notes", "decline_reason"];
      if (keys.some((k) => !permitted.includes(k)) || data.patch.status === "suspended") {
        throw new Error("Forbidden: this change requires a Manager");
      }
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: before, error: readError } = await supabaseAdmin
      .from("applications")
      .select("id,status,contacted_at,notes,vehicle_id")
      .eq("id", data.id)
      .is("deleted_at", null)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!before) throw new Error("Application not found");
    // Section 2.2: a scheduled end can never be later than 11 months after the start. Checked on
    // the dates as they will be after this save (a new start can pull the limit earlier).
    if (data.patch.contract_start_date !== undefined || data.patch.contract_end_date !== undefined) {
      const { data: dates, error: datesError } = await supabaseAdmin
        .from("applications")
        .select("contract_start_date,contract_end_date")
        .eq("id", data.id)
        .maybeSingle();
      if (datesError) throw new Error(datesError.message);
      const start = data.patch.contract_start_date ?? dates?.contract_start_date ?? null;
      const end = data.patch.contract_end_date ?? dates?.contract_end_date ?? null;
      if (rentalEndPastCap(start, end)) throw new Error(RENTAL_END_PAST_CAP_ERROR);
      if (start) {
        const carId = (typeof data.patch.vehicle_id === "string" ? data.patch.vehicle_id : null) ?? ((before as { vehicle_id?: string | null }).vehicle_id ?? null);
        const { assertStartOnOrAfterAvailableFrom } = await import("@/lib/available-from.server");
        await assertStartOnOrAfterAvailableFrom(supabaseAdmin, carId, String(start).slice(0, 10));
      }
    }
    // Dated availability: assigning a car checks the Start Date already on file.
    if (typeof data.patch.vehicle_id === "string" && data.patch.vehicle_id !== (before as { vehicle_id?: string | null }).vehicle_id && data.patch.contract_start_date === undefined) {
      const { data: onFile } = await supabaseAdmin.from("applications").select("contract_start_date").eq("id", data.id).maybeSingle();
      const start = (onFile as { contract_start_date?: string | null } | null)?.contract_start_date ?? null;
      if (start) {
        const { assertStartOnOrAfterAvailableFrom } = await import("@/lib/available-from.server");
        await assertStartOnOrAfterAvailableFrom(supabaseAdmin, data.patch.vehicle_id, String(start).slice(0, 10));
      }
    }
    const closing = data.patch.status === "closed" && before.status !== "closed";
    const reopening = before.status === "closed" && !!data.patch.status && data.patch.status !== "closed";
    if (data.patch.status && data.patch.status !== before.status) {
      if (before.status === "active")
        throw new Error("End the rental through the rental workflow first");
      if (
        actor.tier === "coordinator" &&
        !["partial", "new", "reviewing", "waitlist", "declined", "closed"].includes(before.status)
      ) {
        throw new Error("Forbidden: changing a decided application requires a Manager");
      }
      if (reopening && !canReopenClosedApplication(actor.tier)) {
        throw new Error("Forbidden: reopening a Closed application requires a Manager");
      }
      const { data: rentals, error: rentalError } = await supabaseAdmin
        .from("rentals")
        .select("id")
        .eq("application_id", data.id)
        .eq("status", "active")
        .limit(1);
      if (rentalError) throw new Error(rentalError.message);
      if (!rentals || rentals.length)
        throw new Error("Cannot change lifecycle while an active rental exists");
      if (closing && !data.patch.closure_reason) {
        throw new Error("Closure reason is required");
      }
    }
    const { closure_reason: closureReason, closure_notes: rawNotes, decline_reason: declineReason, ...patch } = data.patch;
    const closureNotes = typeof rawNotes === "string" && rawNotes.trim() ? rawNotes.trim() : null;
    if (declineReason && patch.status !== "declined") {
      throw new Error("A decline reason is only saved when the status is set to Declined.");
    }
    if (declineReason) {
      const actorName = actor.email ?? "Staff";
      patch.notes = appendNote((before as { notes?: string | null }).notes, declineProfileLine(actorName, new Date(), declineReason));
    }
    if (Object.keys(patch).length === 0) throw new Error("No changes supplied");
    // Contacted means a real text, call or reply (Dolmar, t306s1653). A status
    // change (to Reviewing, Declined, Closed...) is not contact, so it never
    // fills contacted_at. Only an explicit "Mark Contacted" from staff (who
    // just called or texted) sets it here; the inbound-reply and FLEET YES/call
    // paths set it elsewhere. Time is authoritative on the server, and the
    // first contact is never overwritten.
    if (patch.contacted_at) {
      patch.contacted_at = before.contacted_at ?? new Date().toISOString();
    }
    // Multi-assign until paid (docs/first-to-pay.md): the same available car may
    // go to several approved applicants, but never one another renter already
    // paid to reserve or is renting. Checked live, only when the car changes.
    if (typeof patch.vehicle_id === "string" && patch.vehicle_id !== ((before as { vehicle_id?: string | null }).vehicle_id ?? null)) {
      const { assertVehicleAssignable } = await import("@/lib/rented-vehicle-agreements.server");
      await assertVehicleAssignable(supabaseAdmin, { applicationId: data.id, vehicleId: patch.vehicle_id });
    }
    let query = supabaseAdmin
      .from("applications")
      .update(patch)
      .eq("id", data.id)
      .is("deleted_at", null);
    query = before.status === null ? query.is("status", null) : query.eq("status", before.status);
    query =
      before.contacted_at === null
        ? query.is("contacted_at", null)
        : query.eq("contacted_at", before.contacted_at);
    // Return only fields this caller was allowed to write, never a full row.
    const columns = [...new Set(["id", "status", "contacted_at", ...Object.keys(patch)])].join(",");
    const { data: rows, error } = await query.select(columns);
    if (error) throw new Error(error.message);
    if (!rows || rows.length !== 1)
      throw new Error(
        "No application was updated. Refresh and retry; it may have changed or been removed.",
      );
    if (patch.status === "declined" || patch.status === "closed") {
      try {
        const { releasePendingReservation } = await import("@/lib/pending-reservation.server");
        await releasePendingReservation(supabaseAdmin, {
          applicationId: data.id,
          reason: patch.status === "declined" ? "application_declined" : "application_closed",
        });
      } catch (err) {
        console.error("[lifecycle] pending reservation release failed", err);
      }
      try {
        const { releaseApplicationHold } = await import("@/lib/fleet-capacity.server");
        await releaseApplicationHold(supabaseAdmin, data.id, actor.userId);
      } catch (err) {
        console.error("[capacity-waitlist] hold release failed", err);
      }
    }
    await logAudit(actor, {
      action: closing
        ? "application.closed"
        : reopening
          ? "application.reopened"
          : "application.lifecycle_updated",
      summary: closing
        ? `Closed application (${closureReasonLabel(closureReason)})`
        : reopening
          ? `Reopened application from Closed to ${patch.status}`
          : "Updated application lifecycle or profile",
      entityType: "application",
      entityId: data.id,
      metadata: {
        fields: Object.keys(patch),
        previous_status: before.status,
        status: patch.status ?? before.status,
        ...(closing ? { closure_reason: closureReason, closure_notes: closureNotes } : {}),
        ...(declineReason ? { decline_reason: declineReason } : {}),
        ...(reopening ? { reopened: true } : {}),
      },
    });
    return rows[0] as unknown as Record<string, string | number | null>;
  });
