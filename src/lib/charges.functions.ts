import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { parseTollStatement, normalizePlate } from "@/lib/toll-import";
import { fmtDate } from "@/lib/date-format";
import { addDays, etToday } from "@/lib/money-rules";
import { isMissingColumnError } from "@/lib/db-errors";
import {
  businessToday,
  omitDeadlineColumns,
  resolveChargeDeadlines,
  TOLL_CHARGE_DEADLINE_COLUMNS,
} from "@/lib/toll-charge-deadlines";
import {
  dailyTollFeeWindowStart,
  decideTollFee,
  MAX_TOLLS_PER_ENTRY,
  tollFeeDay,
  tollFeeNote,
  tollFeeReference,
  tollFeeTermsFor,
  TOLL_PROCESSING_FEE_CHARGE_TYPE,
  type DailyTollFeePrior,
  type TollFeeModel,
  type TollFeeTerms,
} from "@/lib/toll-processing-fee";
import { agreementFactFromRow, type AgreementFact } from "@/lib/florida-addendum-need";

const previewInput = (d: unknown): { previewDriverId?: string } => {
  const id = (d as any)?.previewDriverId;
  if (id == null || id === "") return {};
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid driver");
  return { previewDriverId: id };
};


// Tolls, citations and the rebilling of them.
//
// Attribution is the whole job: a toll is charged to the registered owner, so
// it lands on the company and has to be traced back to whoever actually had
// the car at that moment. rental_at_time() in the database is the single
// definition of that, and anything it cannot attribute stays unassigned for
// review rather than being billed to a guess.

// Delegates to the shared tier check rather than repeating the role list.
// Everything in this file is money, so the bar is Manager — a Coordinator is
// staff but is refused here, exactly as the RLS policies refuse them the
// underlying tables. Returns the actor so callers can attribute an audit entry
// without a second lookup.
async function assertStaff(_supabase: any, userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  return requireManager(userId);
}

export const CHARGE_TYPES = [
  { value: "toll", label: "Toll" },
  { value: "citation", label: "Citation" },
  { value: "red_light", label: "Red Light Camera" },
  { value: "speeding", label: "Speeding" },
  { value: "parking", label: "Parking" },
  { value: "impound", label: "Impound" },
  { value: "admin_fee", label: "Admin Fee" },
  { value: TOLL_PROCESSING_FEE_CHARGE_TYPE, label: "Toll Processing Fee" },
  { value: "other", label: "Other" },
] as const;

export type TollCharge = {
  id: string;
  vehicle_id: string;
  rental_id: string | null;
  application_id: string | null;
  charge_type: string;
  occurred_at: string;
  amount: number;
  admin_fee: number;
  agency: string | null;
  location: string | null;
  reference_number: string | null;
  status: string;
  source: string;
  payment_id: string | null;
  notes: string | null;
  created_at: string;
  agency_due_date?: string | null;
  renter_pay_by?: string | null;
  escalation?: string | null;
  escalated_at?: string | null;
  stripe_payment_link_id?: string | null;
  driver_name?: string | null;
  vehicle_label?: string | null;
  /** "FDOT" (or "agency") when admin_fee is the toll agency's own fee, not ours (pass-through.ts agencyFeeNamed). */
  agency_fee?: string | null;
  payment_status?: string | null;
  payment_notes?: string | null;
};

/**
 * Work out who had the car when a charge happened and stamp it on the row.
 * Returns the rental and application, or nulls when it cannot be attributed
 * (the car was between rentals, or on the lot).
 */
async function attribute(
  admin: any,
  vehicleId: string,
  occurredAt: string,
): Promise<{ rentalId: string | null; applicationId: string | null }> {
  const { data: rentalId, error } = await admin.rpc("rental_at_time", {
    _vehicle_id: vehicleId,
    _at: occurredAt,
  });
  if (error || !rentalId) return { rentalId: null, applicationId: null };

  const { data: rental } = await admin
    .from("rentals")
    .select("id,application_id")
    .eq("id", rentalId)
    .maybeSingle();
  return {
    rentalId: (rental?.id as string) ?? null,
    applicationId: (rental?.application_id as string) ?? null,
  };
}


/** A renter's agreements, as the facts the toll fee rule reads. Null when the read fails (fails safe to no fee). */
async function loadAgreementFacts(admin: any, applicationId: string | null): Promise<AgreementFact[] | null> {
  if (!applicationId) return null;
  const { data, error } = await admin
    .from("agreements")
    .select("status,signed_at,voided_at,created_at,source,title,metadata,body")
    .eq("application_id", applicationId);
  if (error) return null;
  return ((data ?? []) as Parameters<typeof agreementFactFromRow>[0][]).map(agreementFactFromRow);
}

/**
 * Which toll terms the renter signed, as of the day the toll happened. A toll
 * with no renter, no signed e-sign agreement, a paper agreement, or an older
 * agreement (v1.20 and before) is at cost with no processing fee by default.
 */
async function tollFeeTermsAt(admin: any, applicationId: string | null, occurredAt: string): Promise<TollFeeTerms> {
  return tollFeeTermsFor(await loadAgreementFacts(admin, applicationId), occurredAt);
}

const FEE_OPEN_STATUSES = ["new", "assigned", "rebilled", "paid"] as const;

/**
 * Daily-fee history for this renter (or this car, when no rental is known)
 * in the 30-day window that ends on the toll day. Read only. Historical
 * payment rows are not changed.
 */
async function loadDailyFeePrior(
  admin: any,
  input: { rentalId: string | null; applicationId: string | null; vehicleId: string; occurredAt: string },
): Promise<DailyTollFeePrior> {
  const day = tollFeeDay(input.occurredAt);
  if (!day) return { chargedDays: [], windowFeeCents: 0 };
  const from = dailyTollFeeWindowStart(day);
  let q = admin
    .from("toll_charges")
    .select("occurred_at,amount,status,rental_id,application_id,vehicle_id")
    .eq("charge_type", TOLL_PROCESSING_FEE_CHARGE_TYPE)
    .in("status", [...FEE_OPEN_STATUSES]);
  if (input.rentalId) q = q.eq("rental_id", input.rentalId);
  else if (input.applicationId) q = q.eq("application_id", input.applicationId);
  else q = q.eq("vehicle_id", input.vehicleId);
  const { data, error } = await q;
  if (error) return { chargedDays: [], windowFeeCents: 0 };
  const chargedDays: string[] = [];
  let windowFeeCents = 0;
  for (const row of data ?? []) {
    const feeDay = tollFeeDay(row.occurred_at as string);
    if (!feeDay || feeDay < from || feeDay > day) continue;
    chargedDays.push(feeDay);
    windowFeeCents += Math.round(Math.max(0, Number(row.amount) || 0) * 100);
  }
  return { chargedDays, windowFeeCents };
}

/** Insert the separate Toll Processing Fee line item for one toll entry. */
async function insertTollFeeRow(
  admin: any,
  base: { tollId: string; vehicleId: string; rentalId: string | null; applicationId: string | null; occurredAt: string; userId: string; status: string },
  tollCount: number,
  amount: number,
  note: string,
  deadlines: Record<string, unknown> | null,
) {
  return insertTollChargeRow(admin, {
    vehicle_id: base.vehicleId,
    rental_id: base.rentalId,
    application_id: base.applicationId,
    charge_type: TOLL_PROCESSING_FEE_CHARGE_TYPE,
    occurred_at: base.occurredAt,
    amount,
    admin_fee: 0,
    reference_number: tollFeeReference(base.tollId),
    notes: note,
    status: base.status,
    source: "manual",
    created_by: base.userId,
    ...(deadlines ?? {}),
  });
}

function chargeWriteError(error: { message?: string }): string {
  if (String(error.message).includes("toll_charges_reference_idx")) {
    return "A charge with that reference number is already recorded.";
  }
  return error.message || "Could not save the charge";
}

/**
 * Insert a charge. When the deadline columns are not installed yet, retry
 * without them so Add Charge and Import keep working before the migration.
 */
async function insertTollChargeRow(admin: any, row: Record<string, unknown>) {
  const run = (payload: Record<string, unknown>) =>
    admin.from("toll_charges").insert(payload).select("id").single();
  const first = await run(row);
  const namedDeadline = TOLL_CHARGE_DEADLINE_COLUMNS.some((key) =>
    Object.prototype.hasOwnProperty.call(row, key),
  );
  if (first.error && namedDeadline && isMissingColumnError(first.error)) {
    const retry = await run(omitDeadlineColumns(row));
    return { data: retry.data, error: retry.error, droppedDeadlines: !retry.error };
  }
  return { data: first.data, error: first.error, droppedDeadlines: false };
}

export const listTollCharges = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        status: z.string().optional(),
        unassignedOnly: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<TollCharge[]> => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("toll_charges")
      .select("*")
      .order("occurred_at", { ascending: false })
      .limit(data.limit ?? 200);
    if (data.status === "past_due") {
      // Pay By has passed and the charge is still unpaid. The column is
      // absent until the migration is applied; that returns an empty list.
      const today = businessToday();
      q = q.lt("renter_pay_by", today).neq("status", "paid").neq("status", "written_off");
    } else if (data.status === "rebilled") {
      // Older rows were stored as billed. The Billed filter includes both.
      q = q.in("status", ["rebilled", "billed"]);
    } else if (data.status && data.status !== "all") {
      q = q.eq("status", data.status);
    }
    if (data.unassignedOnly) q = q.is("rental_id", null);

    const { data: rows, error } = await q;
    if (error && data.status === "past_due") {
      if (isMissingColumnError(error)) return [];
      throw new Error(error.message);
    }
    if (!rows?.length) return [];

    // Decorate with names so the table is readable without another round trip.
    const appIds = Array.from(new Set(rows.map((r: any) => r.application_id).filter(Boolean)));
    const vehIds = Array.from(new Set(rows.map((r: any) => r.vehicle_id).filter(Boolean)));
    const [{ data: apps }, { data: vehicles }] = await Promise.all([
      appIds.length
        ? supabaseAdmin.from("applications").select("id,full_name").in("id", appIds)
        : Promise.resolve({ data: [] as any[] }),
      vehIds.length
        ? supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate").in("id", vehIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    // The agency's fee is named in the toll row's notes or in the notes of the payment it is billed on.
    const payIds = Array.from(new Set(rows.map((r: any) => r.payment_id).filter(Boolean)));
    const { data: payNoteRows } = payIds.length
      ? await supabaseAdmin.from("payments").select("id,notes,status").in("id", payIds)
      : { data: [] as any[] };
    const payNotes = new Map((payNoteRows ?? []).map((p: any) => [p.id, p.notes ?? null]));
    const payStatus = new Map((payNoteRows ?? []).map((p: any) => [p.id, p.status ?? null]));
    const { agencyFeeNamed } = await import("@/lib/pass-through");
    const appById = new Map((apps ?? []).map((a: any) => [a.id, a.full_name]));
    const vehById = new Map(
      (vehicles ?? []).map((v: any) => [
        v.id,
        [[v.year, v.make, v.model].filter(Boolean).join(" "), v.license_plate]
          .filter(Boolean)
          .join(" · "),
      ]),
    );

    return rows.map((r: any) => ({
      ...r,
      amount: Number(r.amount ?? 0),
      admin_fee: Number(r.admin_fee ?? 0),
      agency_due_date: r.agency_due_date ?? null,
      renter_pay_by: r.renter_pay_by ?? null,
      escalation: r.escalation ?? "none",
      escalated_at: r.escalated_at ?? null,
      stripe_payment_link_id: r.stripe_payment_link_id ?? null,
      driver_name: r.application_id ? (appById.get(r.application_id) ?? null) : null,
      vehicle_label: vehById.get(r.vehicle_id) ?? null,
      agency_fee: agencyFeeNamed(r.notes, r.payment_id ? (payNotes.get(r.payment_id) as string | null) ?? null : null),
      payment_status: r.payment_id ? (payStatus.get(r.payment_id) as string | null) ?? null : null,
      payment_notes: r.payment_id ? (payNotes.get(r.payment_id) as string | null) ?? null : null,
    }));
  });

export const createTollCharge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        vehicleId: z.string().uuid(),
        chargeType: z.string().max(40).default("toll"),
        occurredAt: z.string().min(10),
        amount: z.number().min(0).max(100000),
        adminFee: z.number().min(0).max(10000).optional(),
        agency: z.string().max(120).nullable().optional(),
        location: z.string().max(240).nullable().optional(),
        referenceNumber: z.string().max(120).nullable().optional(),
        notes: z.string().max(1000).nullable().optional(),
        agencyDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        renterPayBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        // How many tolls the Amount covers. Per-toll agreements add N fees; daily agreements add one day.
        tollCount: z.number().int().min(1).max(MAX_TOLLS_PER_ENTRY).default(1),
        // Staff override of the Toll Processing Fee. Omit to follow the renter's agreement.
        addProcessingFee: z.boolean().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { rentalId, applicationId } = await attribute(
      supabaseAdmin,
      data.vehicleId,
      data.occurredAt,
    );

    const deadlines = resolveChargeDeadlines({
      agencyDueDate: data.agencyDueDate,
      renterPayBy: data.renterPayBy,
    });
    const inserted = await insertTollChargeRow(supabaseAdmin, {
      vehicle_id: data.vehicleId,
      rental_id: rentalId,
      application_id: applicationId,
      charge_type: data.chargeType,
      occurred_at: data.occurredAt,
      amount: data.amount,
      admin_fee: data.adminFee ?? 0,
      agency: data.agency ?? null,
      location: data.location ?? null,
      reference_number: data.referenceNumber || null,
      notes: data.notes ?? null,
      status: rentalId ? "assigned" : "new",
      source: "manual",
      created_by: context.userId,
      ...(deadlines ?? {}),
    });
    if (inserted.error || !inserted.data?.id) throw new Error(chargeWriteError(inserted.error ?? {}));
    const tollId = inserted.data.id as string;

    // Toll Processing Fee: its own line item. v1.21 and v1.22 stay N tolls x
    // $2.50. v1.23 and later are $4.95 per day, capped at $35 per 30-day
    // period. Default follows the agreement the renter signed; staff can
    // override either way. Already-recorded fees are left as they are.
    const terms = await tollFeeTermsAt(supabaseAdmin, applicationId, data.occurredAt);
    const priorDailyFees = await loadDailyFeePrior(supabaseAdmin, {
      rentalId, applicationId, vehicleId: data.vehicleId, occurredAt: data.occurredAt,
    });
    const fee = decideTollFee({
      chargeType: data.chargeType,
      tollCount: data.tollCount,
      terms,
      staffChoice: data.addProcessingFee,
      occurredAt: data.occurredAt,
      priorDailyFees,
    });
    let feeAmount = 0;
    let feeError: string | null = null;
    if (fee.add) {
      const feeRow = await insertTollFeeRow(
        supabaseAdmin,
        { tollId, vehicleId: data.vehicleId, rentalId, applicationId, occurredAt: data.occurredAt, userId: context.userId, status: rentalId ? "assigned" : "new" },
        data.tollCount,
        fee.amount,
        tollFeeNote(data.tollCount, fee.overridden, terms, fee.model, Math.round(fee.amount * 100)),
        deadlines,
      );
      if (feeRow.error) {
        feeError = chargeWriteError(feeRow.error);
      } else {
        feeAmount = fee.amount;
      }
    }
    if (fee.overridden || feeError) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "charge.toll_fee_override",
        summary: feeError
          ? `Toll Processing Fee could not be saved for charge ${tollId}`
          : `Toll Processing Fee added to an older agreement (${terms.version ? `v${terms.version}` : "no e-sign agreement"})`,
        entityType: "toll_charge",
        entityId: tollId,
        metadata: { toll_count: data.tollCount, amount: fee.amount, agreement_version: terms.version, reason: terms.reason, error: feeError },
      });
    }
    return {
      id: tollId,
      attributed: !!rentalId,
      deadlinesSaved: !deadlines || !inserted.droppedDeadlines,
      processingFee: feeAmount,
      processingFeeError: feeError,
    };
  });

export type TollFeePreview = {
  /** True when the renter's signed agreement prints the toll processing fee. */
  applies: boolean;
  /** Display version of the agreement the renter signed, such as "1.20". Null when none. */
  version: string | null;
  reason: TollFeeTerms["reason"];
  /** False when no rental covered that time, so no renter is known yet. */
  attributed: boolean;
  /** per_toll on v1.21 and v1.22, per_day on v1.23 and later, none otherwise. */
  model: TollFeeModel;
  /** Default fee in dollars for this entry, before a staff override. */
  defaultAmount: number;
};

/** What the Add Charge form defaults the Toll Processing Fee to, for this car and time. Read only. */
export const previewTollFeeTerms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      vehicleId: z.string().uuid(),
      occurredAt: z.string().min(10),
      tollCount: z.number().int().min(1).max(MAX_TOLLS_PER_ENTRY).optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }): Promise<TollFeePreview> => {
    await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { rentalId, applicationId } = await attribute(supabaseAdmin, data.vehicleId, data.occurredAt);
    const terms = await tollFeeTermsAt(supabaseAdmin, applicationId, data.occurredAt);
    const priorDailyFees = await loadDailyFeePrior(supabaseAdmin, {
      rentalId, applicationId, vehicleId: data.vehicleId, occurredAt: data.occurredAt,
    });
    const fee = decideTollFee({
      chargeType: "toll",
      tollCount: data.tollCount ?? 1,
      terms,
      // Show the amount staff would add if they turn the fee on.
      staffChoice: terms.applies ? null : true,
      occurredAt: data.occurredAt,
      priorDailyFees,
    });
    return {
      applies: terms.applies,
      version: terms.version,
      reason: terms.reason,
      attributed: !!rentalId,
      model: terms.applies ? terms.model : "per_day",
      defaultAmount: fee.amount,
    };
  });

export type ImportOutcome = {
  imported: number;
  duplicates: number;
  unattributed: number;
  failed: Array<{ row: number; reason: string }>;
  unknownPlates: string[];
  unmappedHeaders: string[];
  /** Rows saved without a due date because those columns are not installed yet. */
  deadlinesDeferred: number;
  /** Toll Processing Fee line items added, and how many tolls were left at cost. */
  processingFees: number;
  processingFeeFailed: number;
};

/**
 * Import a toll statement pasted straight out of the agency's portal.
 *
 * Rows are matched to vehicles by plate, attributed by time, and skipped when
 * the agency reference is already on file — re-importing an overlapping
 * statement is normal and must not double-bill anyone.
 */
export const importTollStatement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        text: z.string().min(10).max(2_000_000),
        chargeType: z.string().max(40).default("toll"),
        agency: z.string().max(120).nullable().optional(),
        adminFeePerCharge: z.number().min(0).max(1000).optional(),
        // Toll Processing Fee for imported tolls. Omit to follow each renter's agreement; false turns it off for this import.
        addProcessingFee: z.boolean().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ImportOutcome> => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const parsed = parseTollStatement(data.text);
    const outcome: ImportOutcome = {
      imported: 0,
      duplicates: 0,
      unattributed: 0,
      failed: [],
      unknownPlates: [],
      unmappedHeaders: parsed.unmappedHeaders,
      deadlinesDeferred: 0,
      processingFees: 0,
      processingFeeFailed: 0,
    };
    // Each renter's agreements, read once per import.
    const factsByApp = new Map<string, AgreementFact[] | null>();

    // Plate -> vehicle, normalised the same way on both sides.
    const { data: vehicles } = await supabaseAdmin
      .from("vehicles")
      .select("id,license_plate")
      .not("license_plate", "is", null);
    const byPlate = new Map<string, string>();
    for (const v of vehicles ?? []) {
      const key = normalizePlate(v.license_plate as string);
      if (key) byPlate.set(key, v.id as string);
    }

    const unknown = new Set<string>();

    for (const r of parsed.rows) {
      if (r.errors.length || r.occurredAt == null || r.amount == null || r.plate == null) {
        outcome.failed.push({
          row: r.row,
          reason: r.errors.join(", ") || "incomplete row",
        });
        continue;
      }
      const vehicleId = byPlate.get(r.plate);
      if (!vehicleId) {
        unknown.add(r.plate);
        outcome.failed.push({ row: r.row, reason: `no vehicle with plate ${r.plate}` });
        continue;
      }

      // The errors guard above already proved these are present; naming them
      // here is what lets the compiler agree.
      const occurredAt: string = r.occurredAt;
      const amount: number = r.amount;

      const { rentalId, applicationId } = await attribute(supabaseAdmin, vehicleId, occurredAt);
      const deadlines = r.agencyDueDate
        ? resolveChargeDeadlines({ agencyDueDate: r.agencyDueDate })
        : null;

      const inserted = await insertTollChargeRow(supabaseAdmin, {
        vehicle_id: vehicleId,
        rental_id: rentalId,
        application_id: applicationId,
        charge_type: data.chargeType,
        occurred_at: occurredAt,
        amount: Math.abs(amount),
        admin_fee: data.adminFeePerCharge ?? 0,
        agency: r.agency || data.agency || null,
        location: r.location,
        reference_number: r.reference || null,
        status: rentalId ? "assigned" : "new",
        source: "import",
        created_by: context.userId,
        ...(deadlines ?? {}),
      });

      if (inserted.error) {
        if (String(inserted.error.message).includes("toll_charges_reference_idx")) {
          outcome.duplicates++;
        } else {
          outcome.failed.push({ row: r.row, reason: inserted.error.message });
        }
        continue;
      }

      // Toll Processing Fee: one line item per imported toll, only when that
      // renter signed the new terms (or staff turned it on for this import).
      if (data.chargeType === "toll" && inserted.data?.id) {
        let facts: AgreementFact[] | null = null;
        if (applicationId) {
          if (!factsByApp.has(applicationId)) factsByApp.set(applicationId, await loadAgreementFacts(supabaseAdmin, applicationId));
          facts = factsByApp.get(applicationId) ?? null;
        }
        const terms = tollFeeTermsFor(facts, occurredAt);
        const priorDailyFees = await loadDailyFeePrior(supabaseAdmin, {
          rentalId, applicationId, vehicleId, occurredAt,
        });
        const fee = decideTollFee({
          chargeType: data.chargeType,
          tollCount: 1,
          terms,
          staffChoice: data.addProcessingFee,
          occurredAt,
          priorDailyFees,
        });
        if (fee.add) {
          const feeRow = await insertTollFeeRow(
            supabaseAdmin,
            { tollId: inserted.data.id as string, vehicleId, rentalId, applicationId, occurredAt, userId: context.userId, status: rentalId ? "assigned" : "new" },
            1,
            fee.amount,
            tollFeeNote(1, fee.overridden, terms, fee.model, Math.round(fee.amount * 100)),
            deadlines,
          );
          if (feeRow.error) outcome.processingFeeFailed++;
          else outcome.processingFees++;
        }
      }

      outcome.imported++;
      if (inserted.droppedDeadlines) outcome.deadlinesDeferred++;
      if (!rentalId) outcome.unattributed++;
    }

    outcome.unknownPlates = Array.from(unknown);
    return outcome;
  });

/** Re-run attribution, e.g. after a rental's dates were corrected. */
export const reattributeCharge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        // An explicit override wins over the time-based lookup.
        rentalId: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: charge } = await supabaseAdmin
      .from("toll_charges")
      .select("id,vehicle_id,occurred_at,status")
      .eq("id", data.id)
      .maybeSingle();
    if (!charge) throw new Error("Charge not found");
    if (charge.status === "rebilled" || charge.status === "paid") {
      throw new Error("This charge has already been rebilled — void the payment first.");
    }

    let rentalId: string | null;
    let applicationId: string | null;
    if (data.rentalId !== undefined && data.rentalId !== null) {
      const { data: rental } = await supabaseAdmin
        .from("rentals")
        .select("id,application_id")
        .eq("id", data.rentalId)
        .maybeSingle();
      if (!rental) throw new Error("Rental not found");
      rentalId = rental.id as string;
      applicationId = (rental.application_id as string) ?? null;
    } else {
      const res = await attribute(supabaseAdmin, charge.vehicle_id, charge.occurred_at);
      rentalId = res.rentalId;
      applicationId = res.applicationId;
    }

    const { error } = await supabaseAdmin
      .from("toll_charges")
      .update({
        rental_id: rentalId,
        application_id: applicationId,
        status: rentalId ? "assigned" : "new",
      })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    // The Toll Processing Fee line item follows its toll to the same renter.
    // Not rebilled yet, or it would be stuck on the old renter.
    await supabaseAdmin
      .from("toll_charges")
      .update({
        rental_id: rentalId,
        application_id: applicationId,
        status: rentalId ? "assigned" : "new",
      })
      .eq("reference_number", tollFeeReference(data.id))
      .eq("charge_type", TOLL_PROCESSING_FEE_CHARGE_TYPE)
      .in("status", ["new", "assigned"]);
    return { ok: true, attributed: !!rentalId };
  });

export type RebillResult = {
  ok: boolean;
  billed: number;
  totalAmount: number;
  skipped: Array<{ id: string; reason: string }>;
};

/**
 * Raise one payment per driver covering their outstanding charges.
 *
 * Grouped per driver rather than per charge so a renter gets a single line to
 * settle instead of fourteen $1.75 ones.
 */
export const rebillCharges = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        chargeIds: z.array(z.string().uuid()).min(1).max(500),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<RebillResult> => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: charges } = await supabaseAdmin
      .from("toll_charges")
      .select(
        "id,application_id,rental_id,vehicle_id,amount,admin_fee,status,charge_type,occurred_at",
      )
      .in("id", data.chargeIds);

    const result: RebillResult = { ok: true, billed: 0, totalAmount: 0, skipped: [] };
    const byDriver = new Map<string, any[]>();

    for (const c of charges ?? []) {
      if (!c.application_id) {
        result.skipped.push({ id: c.id, reason: "not attributed to a renter" });
        continue;
      }
      if (c.status === "rebilled" || c.status === "paid") {
        result.skipped.push({ id: c.id, reason: "already rebilled" });
        continue;
      }
      if (c.status === "disputed" || c.status === "written_off") {
        result.skipped.push({ id: c.id, reason: `charge is ${c.status}` });
        continue;
      }
      const list = byDriver.get(c.application_id) ?? [];
      list.push(c);
      byDriver.set(c.application_id, list);
    }

    const due = data.dueDate ?? addDays(etToday(), 7);

    for (const [applicationId, list] of byDriver) {
      const total = list.reduce(
        (sum, c) => sum + Number(c.amount ?? 0) + Number(c.admin_fee ?? 0),
        0,
      );
      if (total <= 0) {
        for (const c of list) result.skipped.push({ id: c.id, reason: "zero amount" });
        continue;
      }

      const kinds = Array.from(new Set(list.map((c) => c.charge_type)));
      const principal = list.reduce((sum, c) => sum + Number(c.amount ?? 0), 0);
      const ourFee = list.reduce((sum, c) => sum + Number(c.admin_fee ?? 0), 0);
      const feeNote = `Pass-through $${principal.toFixed(2)} + fee $${ourFee.toFixed(2)}`;
      const { applyWaiverToNewCharge } = await import("@/lib/fee-waiver.server");
      const waivedBill = await applyWaiverToNewCharge(supabaseAdmin, {
        rentalId: list[0].rental_id ?? null,
        today: etToday(),
        amount: total,
        type: "toll",
        reason: `${list.length} ${kinds.join("/")} charge${list.length === 1 ? "" : "s"}`,
        notes: feeNote,
        dueDate: due,
        vehicleId: list[0].vehicle_id ?? null,
      });
      const { data: payment, error } = await supabaseAdmin
        .from("payments")
        .insert({
          driver_id: applicationId,
          rental_id: list[0].rental_id ?? null,
          vehicle_id: list[0].vehicle_id ?? null,
          amount: waivedBill.amount,
          balance_due: waivedBill.status === "waived" ? 0 : waivedBill.amount,
          type: "toll",
          reason: `${list.length} ${kinds.join("/")} charge${list.length === 1 ? "" : "s"}`,
          notes: waivedBill.notes,
          // Owed, not "pending": pending means a Stripe attempt is in flight (payment-collection).
          status: waivedBill.status === "waived" ? "waived" : "current",
          due_date: due,
        })
        .select("id")
        .single();
      if (error) {
        for (const c of list) result.skipped.push({ id: c.id, reason: error.message });
        continue;
      }

      await supabaseAdmin
        .from("toll_charges")
        .update({ status: "rebilled", payment_id: payment.id })
        .in(
          "id",
          list.map((c) => c.id),
        );

      result.billed += list.length;
      result.totalAmount += total;

      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "charge.rebilled",
        summary: `Rebilled $${total.toFixed(2)} across ${list.length} charge${list.length === 1 ? "" : "s"}`,
        entityType: "payment",
        entityId: String(payment.id),
        metadata: { application_id: applicationId, charge_ids: list.map((c) => c.id), amount: total },
      });

      // Tell the renter what they are being charged for, and why.
      try {
        const { data: app } = await supabaseAdmin
          .from("applications")
          .select("full_name,email,phone")
          .eq("id", applicationId)
          .maybeSingle();
        if (app?.email) {
          const { sendEmail } = await import("@/lib/email.server");
          const lines = list
            .map(
              (c) =>
                `<tr><td style="padding:4px 12px 4px 0;color:#555">${fmtDate(c.occurred_at)}</td>` +
                `<td style="padding:4px 12px 4px 0;color:#555">${String(c.charge_type).replace(/_/g, " ")}</td>` +
                `<td style="padding:4px 0;text-align:right">$${(Number(c.amount) + Number(c.admin_fee)).toFixed(2)}</td></tr>`,
            )
            .join("");
          await sendEmail({
            to: app.email as string,
            subject: `Tolls & Charges on Your Rental — $${total.toFixed(2)}`,
            html: `<div style="font-family:Arial,Helvetica,sans-serif;padding:24px;max-width:560px;color:#111">
              <h1 style="font-size:19px">Charges on Your Rental</h1>
              <p style="font-size:15px;line-height:1.6">These were incurred on the vehicle while it was rented to you and are now due.</p>
              <table style="width:100%;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:12px 0;font-size:14px">${lines}</table>
              <p style="font-size:16px"><strong>Total due: $${total.toFixed(2)}</strong> by ${due}</p>
              <a href="https://drivereal.com/portal" style="display:inline-block;background:#D03020;color:#fff;padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:600">View In Portal</a>
              <p style="color:#888;font-size:12px;margin-top:18px">Think one of these is not yours? Reply to this email and we'll look into it.</p>
            </div>`,
          });
        }
      } catch (e) {
        console.error("[charges] rebill notice failed", e);
      }
    }

    return result;
  });

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Edit the agency deadline or Pay By on one charge. Pay By is stored as sent. */
export const updateChargeDates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        agencyDueDate: isoDay.nullable().optional(),
        renterPayBy: isoDay.nullable().optional(),
      })
      .refine((v) => v.agencyDueDate !== undefined || v.renterPayBy !== undefined, {
        message: "Nothing to update",
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const patch: Record<string, string | null> = {};
    if (data.agencyDueDate !== undefined) patch.agency_due_date = data.agencyDueDate;
    if (data.renterPayBy !== undefined) patch.renter_pay_by = data.renterPayBy;
    const { error } = await supabaseAdmin.from("toll_charges").update(patch as any).eq("id", data.id);
    if (error) {
      if (isMissingColumnError(error)) {
        throw new Error("Agency due and pay-by dates aren't available until the database update is applied.");
      }
      throw new Error(error.message);
    }
    return { ok: true as const };
  });

/**
 * Mark Disputed or File Affidavit. Manager and above. Records the escalation
 * and the time. Mark Disputed also sets the charge status so it is not rebilled.
 * File Affidavit stores affidavit_filed: that filing is what transfers the
 * citation to the renter. The status is left as it is.
 */
export const setChargeEscalation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        escalation: z.enum(["disputed", "affidavit_filed"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const patch: Record<string, string> = {
      escalation: data.escalation,
      escalated_at: new Date().toISOString(),
    };
    if (data.escalation === "disputed") patch.status = "disputed";
    const { error } = await supabaseAdmin.from("toll_charges").update(patch as any).eq("id", data.id);
    if (error) {
      if (isMissingColumnError(error)) {
        throw new Error("Charge escalation isn't available until the database update is applied.");
      }
      throw new Error(error.message);
    }
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: data.escalation === "disputed" ? "charge.disputed" : "charge.affidavit_filed",
      summary:
        data.escalation === "disputed"
          ? "Marked a toll charge disputed"
          : "Filed an affidavit to transfer a toll charge to the renter",
      entityType: "toll_charge",
      entityId: data.id,
      metadata: { escalation: data.escalation },
    });
    return { ok: true as const };
  });

export const updateChargeStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["new", "assigned", "rebilled", "paid", "disputed", "written_off"]),
        notes: z.string().max(1000).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const patch: Record<string, unknown> = { status: data.status };
    if (data.notes !== undefined) patch.notes = data.notes;
    const { error } = await supabaseAdmin
      .from("toll_charges")
      .update(patch as any)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    // A disputed or written-off toll takes its Toll Processing Fee with it, unless that fee was already billed.
    if (data.status === "disputed" || data.status === "written_off") {
      await supabaseAdmin
        .from("toll_charges")
        .update({ status: data.status })
        .eq("reference_number", tollFeeReference(data.id))
        .eq("charge_type", TOLL_PROCESSING_FEE_CHARGE_TYPE)
        .in("status", ["new", "assigned"]);
    }
    return { ok: true };
  });

export const deleteCharge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await assertStaff(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: charge } = await supabaseAdmin
      .from("toll_charges")
      .select("status")
      .eq("id", data.id)
      .maybeSingle();
    if (charge?.status === "rebilled" || charge?.status === "paid") {
      throw new Error("This charge has been rebilled — write it off instead of deleting it.");
    }
    const { error } = await supabaseAdmin.from("toll_charges").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    // Its Toll Processing Fee line item goes too, unless that fee was already billed.
    await supabaseAdmin
      .from("toll_charges")
      .delete()
      .eq("reference_number", tollFeeReference(data.id))
      .eq("charge_type", TOLL_PROCESSING_FEE_CHARGE_TYPE)
      .in("status", ["new", "assigned", "disputed", "written_off"]);
    return { ok: true };
  });

/** The renter's own view of what they have been charged. */
export const getMyCharges = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context: rawCtx, data: input }): Promise<TollCharge[]> => {
    const context = await (await import("@/lib/driver-preview.server")).portalScope(rawCtx as any, input, "charges");
    const { data: apps } = await context.supabase
      .from("applications")
      .select("id")
      .eq("user_id", context.userId);
    const appIds = (apps ?? []).map((a: any) => a.id as string);
    if (!appIds.length) return [];

    const { data } = await context.supabase
      .from("toll_charges")
      .select("*")
      .in("application_id", appIds)
      // A renter has no business seeing a charge still being worked out.
      .in("status", ["rebilled", "billed", "paid", "disputed"])
      .order("occurred_at", { ascending: false })
      .limit(200);

    return (data ?? []).map((r: any) => ({
      ...r,
      amount: Number(r.amount ?? 0),
      admin_fee: Number(r.admin_fee ?? 0),
    }));
  });
