import { usPhoneE164 } from "@/lib/us-phone";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isSignedAgreementEvidence } from "@/lib/signed-agreement-evidence";
import { listStoredDriverDocuments, type VaultDocument } from "@/lib/documents.functions";
import { portalRecentPayments } from "@/lib/portal-recent-payments";
import { choosePortalListingPhotoUrl, choosePortalVehiclePhoto } from "@/lib/portal-vehicle-photo";
import { vehicleListThumbnailKey } from "@/lib/vehicle-thumbnail";
import type { BalanceCreditInput, DriverBalanceSummary } from "@/lib/driver-balance";

/** Reads may name a driver for staff read-only preview; verified server-side in portalScope. */
const previewInput = (d: unknown): { previewDriverId?: string } => {
  const id = (d as any)?.previewDriverId;
  if (id == null || id === "") return {};
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid driver");
  return { previewDriverId: id };
};
const scope = async (context: any, data: any, section: string) =>
  (await import("@/lib/driver-preview.server")).portalScope(context, data, section);
const refuseWrite = async (userId: string) =>
  (await import("@/lib/driver-preview.server")).refuseStaffPortalWrite(userId);

/** Last 6 characters of a VIN for the renter's own car; never the full VIN. */
export function vinLast6ForDriver(vin: unknown): string | null {
  const v = String(vin ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return v ? v.slice(-6) : null;
}

export type DriverDashboard = {
  /** The newest linked application's status, or null if there is none. */
  applicationStatus: string | null;
  rental: {
    id: string;
    weekly_rate: number;
    deposit_amount: number | null;
    deposit_held: boolean | null;
    next_payment_due: string | null;
    /** From the shared ledger (rental-ledger.ts): the earliest date money is due and everything due by then. */
    next_due: { date: string; amount: number } | null;
    /** From the shared ledger: what is owed today (rent, fees, tolls), the same figure staff see as Owes. */
    owed_now: number | null;
    start_date: string | null;
    status: string;
    weeks_rented: number;
  } | null;
  /** Shared ledger balance for the home card. Null when there is no rental or the ledger could not be read. */
  balance: DriverBalanceSummary | null;
  vehicle: {
    id: string;
    year: number | null;
    make: string | null;
    model: string | null;
    trim: string | null;
    color: string | null;
    photo: string | null;
    /** Published listing photo (same-origin, never expires). Tried when `photo` is missing or fails to load. */
    photo_fallback?: string | null;
    plate: string | null;
    /** Last 6 of the VIN only. */
    vin_last6: string | null;
    status: string | null;
  } | null;
  payments: Array<{
    id: string;
    paid_date: string | null;
    due_date?: string | null;
    amount: number;
    type: string;
    status: string;
  }>;
  maintenance: Array<{
    id: string;
    item: string;
    status: string;
    due_date: string | null;
    category: string;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    body: string | null;
    kind: string;
    read: boolean;
    created_at: string;
  }>;
  shops: Array<{
    id: string;
    name: string;
    address: string | null;
    phone: string | null;
    services: string[];
  }>;
};

/**
 * One rental this driver has had, past or present.
 *
 * The dashboard answers "what am I driving now?" and deliberately reads only
 * the newest ACTIVE rental. That left a driver with no way to see a rental
 * that had ended — their own history was invisible to them while every staff
 * screen could see it. This is that history, and it is read-only.
 *
 * The vehicle columns are the same narrow set the dashboard allows: a renter
 * learns the car they drove, never the GPS identifiers, key location or
 * internal notes that live on the same row.
 */
export type DriverRentalHistoryItem = {
  id: string;
  status: string;
  /** "Active" | "Completed" | "Cancelled" — the reading of status, not a column. */
  phase: string;
  start_date: string | null;
  end_date: string | null;
  /** True when the rental runs until somebody ends it: not a missing date. */
  open_ended: boolean;
  weekly_rate: number | null;
  vehicle: {
    year: number | null;
    make: string | null;
    model: string | null;
    trim: string | null;
    color: string | null;
    plate: string | null;
    photo: string | null;
  } | null;
  /** Their own agreement for this rental, when one exists. */
  agreement: { id: string; status: string | null; signed_at: string | null } | null;
};

export const getMyRentalHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverRentalHistoryItem[]> => {
    const { userId } = await scope(context, input, "rental_history");

    // rentals.driver_id is the AUTH USER id (activate_rental_tx sets it from
    // applications.user_id) — not an applications row id, which is what
    // payments.driver_id and documents.driver_id hold. Only this user's own
    // rentals are ever read, and nothing here writes.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rentals } = await supabaseAdmin
      .from("rentals")
      .select("id,status,start_date,end_date,weekly_rate,vehicle_id")
      .eq("driver_id", userId)
      .order("start_date", { ascending: false, nullsFirst: false })
      .limit(50);
    const rows = (rentals ?? []) as Array<Record<string, unknown>>;
    if (!rows.length) return [];

    const vehicleIds = [...new Set(rows.map((r) => r.vehicle_id).filter(Boolean))] as string[];
    const rentalIds = rows.map((r) => String(r.id));
    const [vehicles, agreements] = await Promise.all([
      vehicleIds.length
        ? supabaseAdmin
            .from("vehicles")
            .select("id,year,make,model,trim,color,license_plate,photos")
            .in("id", vehicleIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      supabaseAdmin
        .from("agreements")
        .select("id,rental_id,status,signed_at")
        .in("rental_id", rentalIds)
        .order("created_at", { ascending: false }),
    ]);
    const vehById = new Map(
      ((vehicles.data ?? []) as Array<Record<string, unknown>>).map((v) => [String(v.id), v]),
    );
    const agreementByRental = new Map<string, Record<string, unknown>>();
    for (const a of (agreements.data ?? []) as Array<Record<string, unknown>>) {
      const key = String(a.rental_id ?? "");
      if (key && !agreementByRental.has(key)) agreementByRental.set(key, a);
    }

    const { bookingPhase, BOOKING_PHASE_LABEL } = await import("@/lib/bookings-list");
    return rows.map((r) => {
      const v = r.vehicle_id ? vehById.get(String(r.vehicle_id)) : undefined;
      const photos = (v?.photos as string[] | null) ?? null;
      const phase = bookingPhase(r.status as string | null);
      const a = agreementByRental.get(String(r.id));
      return {
        id: String(r.id),
        status: String(r.status ?? ""),
        phase: BOOKING_PHASE_LABEL[phase],
        start_date: (r.start_date as string | null) ?? null,
        end_date: (r.end_date as string | null) ?? null,
        open_ended: !r.end_date && phase === "active",
        weekly_rate: r.weekly_rate == null ? null : Number(r.weekly_rate),
        vehicle: v
          ? {
              year: (v.year as number | null) ?? null,
              make: (v.make as string | null) ?? null,
              model: (v.model as string | null) ?? null,
              trim: (v.trim as string | null) ?? null,
              color: (v.color as string | null) ?? null,
              plate: (v.license_plate as string | null) ?? null,
              photo: (photos && photos[0]) || null,
            }
          : null,
        agreement: a
          ? {
              id: String(a.id),
              status: (a.status as string | null) ?? null,
              signed_at: (a.signed_at as string | null) ?? null,
            }
          : null,
      };
    });
  });

export type DriverDocument = VaultDocument & {
  kind: string;
  notes: string | null;
};

export const getDriverDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverDashboard> => {
    const { supabase, userId, preview } = await scope(context, input, "dashboard");

    const { data: rental } = await supabase
      .from("rentals")
      .select(
        "id,weekly_rate,deposit_amount,deposit_held,next_payment_due,start_date,status,vehicle_id",
      )
      .eq("driver_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let vehicle: DriverDashboard["vehicle"] = null;
    if (rental?.vehicle_id) {
      // Read as the service role, not as the renter. The renter's own session
      // has no policy on vehicles and never should: the table carries GPS
      // identifiers, key locations and internal notes. Their claim to this one
      // car is the active rental checked immediately above, so the column list
      // here is the whole of what a driver may learn about the car they drive.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: v } = await supabaseAdmin
        .from("vehicles")
        .select("id,year,make,model,trim,color,status,license_plate,vin")
        .eq("id", rental.vehicle_id)
        .maybeSingle();
      if (v) {
        const [{ data: media }, { data: thumbnailSetting }] = await Promise.all([
          supabaseAdmin
            .from("vehicle_media")
            .select("id,vehicle_id,kind,storage_bucket,storage_path,review_status,published,is_primary,sort_order,created_at")
            .eq("vehicle_id", v.id)
            .order("is_primary", { ascending: false })
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: true }),
          supabaseAdmin
            .from("app_settings")
            .select("value")
            .eq("key", vehicleListThumbnailKey(v.id))
            .maybeSingle(),
        ]);
        const selected = choosePortalVehiclePhoto(v.id, (media ?? []) as any[], thumbnailSetting?.value);
        const photo_fallback = choosePortalListingPhotoUrl(v.id, (media ?? []) as any[]);
        let photo: string | null = null;
        if (selected) {
          const { data: signed } = await supabaseAdmin.storage
            .from(selected.storage_bucket)
            .createSignedUrl(selected.storage_path, 60 * 60);
          photo = signed?.signedUrl ?? null;
        }
        vehicle = {
          id: v.id,
          year: v.year,
          make: v.make,
          model: v.model,
          trim: v.trim ?? null,
          color: v.color ?? null,
          photo,
          photo_fallback,
          plate: (v as any).license_plate ?? null,
          // Last 6 only; the full VIN never leaves the server. No unit number.
          vin_last6: vinLast6ForDriver((v as any).vin),
          status: v.status ?? null,
        };
      }
    }

    // payments.driver_id references applications.id; resolve via application(s) linked to this user
    const { data: apps } = await supabase.from("applications").select("id").eq("user_id", userId);
    const appIds = (apps ?? []).map((a: any) => a.id);

    const [paymentsRes, maintRes, notifRes] = await Promise.all([
      appIds.length
        ? supabase
            .from("payments")
            .select("id,paid_date,due_date,amount,type,status")
            .in("driver_id", appIds)
            .order("paid_date", { ascending: false, nullsFirst: false })
            .limit(60)
        : Promise.resolve({ data: [] as any[] }),
      rental?.vehicle_id
        ? supabase
            .from("maintenance_records")
            .select("id,item,status,due_date,category")
            .eq("vehicle_id", rental.vehicle_id)
            .neq("status", "completed")
            .order("due_date", { ascending: true, nullsFirst: true })
            .limit(10)
        : Promise.resolve({ data: [] as any[] }),
      supabase
        .from("notifications")
        .select("id,title,body,kind,read,created_at")
        .eq("driver_id", userId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    // Driver-market shops (RLS already scopes to active + driver_market_id)
    const { data: shops } = preview ? { data: [] as any[] } : await supabase
      .from("shops")
      .select("id,name,address,phone,services")
      .eq("is_active", true)
      .limit(20);

    // The shared ledger for this renter's own active rental (checked above by
    // driver_id), read as the service role and scoped to that one rental id, so
    // the portal shows the same next due date and amount as Bookings and Payments.
    let ledgerDue: { next_due: { date: string; amount: number } | null; owed_now: number | null } = { next_due: null, owed_now: null };
    let balance: DriverBalanceSummary | null = null;
    if (rental?.id) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
        const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday, rentalLedger } = await import("@/lib/rental-ledger");
        const [{ data: lr }, { data: lp }, plans] = await Promise.all([
          (supabaseAdmin as any).from("rentals").select(LEDGER_RENTAL_COLUMNS).eq("id", rental.id).maybeSingle(),
          (supabaseAdmin as any).from("payments").select(LEDGER_PAYMENT_COLUMNS).eq("rental_id", rental.id).limit(1000),
          loadDailyRentPlans(supabaseAdmin),
        ]);
        if (lr) {
          const today = ledgerToday();
          const rentalRow = ledgerRentalFromRow(lr);
          const payments = ((lp ?? []) as any[]).map(ledgerPaymentFromRow);
          const dailyPlan = plans.get(rental.id) ?? null;
          const { rentalDeals } = await import("@/lib/deal-records.server");
          const deals = await rentalDeals(supabaseAdmin, [rental.id]);
          const ledger = rentalLedger({ today, rental: rentalRow, payments, dailyPlan, deals });
          ledgerDue = { next_due: ledger.nextDue, owed_now: ledger.owedNow };
          const { driverBalanceSummary, mergeBalanceCredits } = await import("@/lib/driver-balance");
          const stored = await readStoredCredits(supabaseAdmin, appIds);
          balance = driverBalanceSummary({
            today,
            rental: rentalRow,
            payments,
            dailyPlan,
            deals,
            credits: mergeBalanceCredits(stored, payments),
          });
        }
      } catch {
        // Fall back to the rental's own date and weekly rate.
      }
    }

    let weeks = 0;
    if (rental?.start_date) {
      const { etDay, etToday } = await import("@/lib/money-rules");
      const { daysBetween } = await import("@/lib/rent-standing");
      const start = etDay(String(rental.start_date));
      if (start) weeks = Math.max(0, Math.floor(daysBetween(start, etToday()) / 7));
    }

    // The pre-rental panel cannot tell an approved applicant from a rejected
    // one without this, and guessing "approved" from the absence of a rental
    // tells a rejected person they are approved.
    const { data: statusRow } = await supabase
      .from("applications")
      .select("status")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return {
      applicationStatus: (statusRow?.status as string | null) ?? null,
      rental: rental
        ? {
            id: rental.id,
            weekly_rate: Number(rental.weekly_rate ?? 0),
            deposit_amount: rental.deposit_amount == null ? null : Number(rental.deposit_amount),
            deposit_held: rental.deposit_held == null ? null : Boolean(rental.deposit_held),
            next_payment_due: rental.next_payment_due,
            next_due: ledgerDue.next_due,
            owed_now: ledgerDue.owed_now,
            start_date: rental.start_date,
            status: rental.status,
            weeks_rented: weeks,
          }
        : null,
      balance,
      vehicle,
      // Void rows were replaced or closed by another row (PR 648): never listed to the renter.
      payments: portalRecentPayments(paymentsRes.data ?? []).map((p: any) => ({
        id: p.id,
        paid_date: p.paid_date,
        due_date: p.due_date ?? null,
        amount: Number(p.amount ?? 0),
        type: p.type,
        status: p.status,
      })),
      maintenance: (maintRes.data ?? []) as any,
      notifications: (notifRes.data ?? []) as any,
      shops: (shops ?? []) as any,
    };
  });

/** Available renter credits for this driver's own applications. A missing table reads as none. */
async function readStoredCredits(admin: { from: (table: string) => any }, appIds: string[]): Promise<BalanceCreditInput[]> {
  if (!appIds.length) return [];
  try {
    const res = await admin
      .from("renter_credits")
      .select("id,source_payment_id,amount,status,expires_at,created_at,reason")
      .in("application_id", appIds)
      .limit(20);
    if (res?.error || !Array.isArray(res?.data)) return [];
    return res.data.map((row: Record<string, unknown>) => ({
      id: row.id == null ? null : String(row.id),
      sourcePaymentId: row.source_payment_id == null ? null : String(row.source_payment_id),
      amount: row.amount as number | string | null,
      status: (row.status as string | null) ?? null,
      expiresAt: row.expires_at == null ? null : String(row.expires_at),
      createdAt: row.created_at == null ? null : String(row.created_at),
      reason: (row.reason as string | null) ?? null,
    }));
  } catch {
    return [];
  }
}

/**
 * The signed-in driver's own next payment, for the read-only portal banner.
 *
 * Same portal scope as the dashboard: a driver reads their row, and a staff
 * preview reads only the driver they were allowed to open. Nothing else on
 * the rental is selected. While the flag is off this refuses before that read.
 */
export type MyPaymentBanner = {
  active: boolean;
  weeklyRate: number | null;
  nextPaymentDue: string | null;
};

export const getMyPaymentBanner = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<MyPaymentBanner> => {
    const { assertRenterPaymentBannerEnabled } = await import("@/lib/renter-payment-banner");
    assertRenterPaymentBannerEnabled();
    const { supabase, userId } = await scope(context, input, "payment_banner");
    const { data: rental } = await supabase
      .from("rentals")
      .select("weekly_rate,next_payment_due")
      .eq("driver_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!rental) return { active: false, weeklyRate: null, nextPaymentDue: null };
    const rate = rental.weekly_rate;
    return {
      active: true,
      weeklyRate: rate == null || Number.isNaN(Number(rate)) ? null : Number(rate),
      nextPaymentDue: rental.next_payment_due ?? null,
    };
  });

export const getDriverDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverDocument[]> => {
    const { supabase, userId, preview } = await scope(context, input, "documents");

    // documents.driver_id references applications.id (not auth.users.id), so
    // resolve this user's application(s) before querying the vault.
    const { data: apps } = await supabase.from("applications").select("id").eq("user_id", userId);
    const appIds = (apps ?? []).map((a: any) => a.id as string);
    if (appIds.length === 0) return [];

    const { data } = await supabase
      .from("documents")
      .select("id,kind,category,label,notes,file_name,mime_type,size_bytes,expires_at,is_current,visibility,uploaded_by_role,created_at,storage_bucket,storage_path,review_status,review_note,reviewed_at")
      .in("driver_id", appIds)
      .order("created_at", { ascending: false });

    // Rows came through the renter's own session, so RLS has already limited
    // them to this renter's application(s). Internal categories never pass,
    // whatever the row's visibility says (src/lib/driver-portal-documents.ts).
    const { driverPortalShows } = await import("@/lib/driver-portal-documents");
    const rows = (data ?? []).filter((d: any) => driverPortalShows(d));
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const shared = await Promise.all(
      rows.map(async (d: any) => {
        let url: string | null = null;
        if (!preview) {
          // Signed as the service role. Renters have no storage read policy
          // on these buckets, so signing with their session returned no link
          // and the file could be listed but not opened. Ownership is the
          // RLS-scoped row read above.
          const { data: signed } = await supabaseAdmin.storage
            .from(d.storage_bucket)
            .createSignedUrl(d.storage_path, 60 * 10);
          url = signed?.signedUrl ?? null;
        }
        return {
          id: d.id,
          kind: d.kind,
          // Staff notes stay internal; only a shared receipt's note is meant
          // for the renter (Shared By Our Team).
          notes: d.kind === "receipt" && (d.visibility ?? []).includes("driver") ? d.notes ?? null : null,
          category: d.category ?? "other",
          label: d.label ?? null,
          file_name: d.file_name ?? null,
          mime_type: d.mime_type ?? null,
          size_bytes: d.size_bytes ?? null,
          expires_at: d.expires_at ?? null,
          is_current: d.is_current ?? true,
          visibility: (d.visibility ?? []) as string[],
          uploaded_by_role: d.uploaded_by_role ?? null,
          created_at: d.created_at,
          url,
          review_status: d.review_status ?? "uploaded",
          review_note: null,
          reviewed_at: d.reviewed_at ?? null,
          signed_agreement: isSignedAgreementEvidence(d),
        } satisfies DriverDocument;
      }),
    );
    const stored = await listStoredDriverDocuments(supabaseAdmin, appIds, !preview);
    const merged = new Map<string, DriverDocument>();
    for (const document of [...shared, ...stored]) merged.set(document.id, document);
    return [...merged.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  });

export type DriverIssue = {
  id: string;
  title: string;
  body: string | null;
  kind: string;
  severity: string;
  status: string;
  created_at: string;
};

export const getDriverIssues = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverIssue[]> => {
    const sc = await scope(context, input, "issues");
    const { data } = await sc.supabase
      .from("issues")
      .select("id,title,body,kind,severity,status,created_at")
      .eq("driver_id", sc.userId)
      .order("created_at", { ascending: false })
      .limit(30);
    return (data ?? []) as DriverIssue[];
  });

export const createDriverIssue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { title: string; body?: string; kind?: string; severity?: string }) => {
    const title = (d?.title ?? "").trim();
    if (title.length < 3) throw new Error("Please describe the issue.");
    return {
      title: title.slice(0, 140),
      body: (d?.body ?? "").trim().slice(0, 2000) || null,
      kind: d?.kind || "vehicle",
      severity: d?.severity || "normal",
    };
  })
  .handler(async ({ context, data }): Promise<{ ok: true } | { error: string }> => {
    await refuseWrite(context.userId);
    const { supabase, userId } = context;
    const { data: rental } = await supabase
      .from("rentals")
      .select("id,vehicle_id")
      .eq("driver_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: created, error } = await supabase
      .from("issues")
      .insert({
        driver_id: userId,
        title: data.title,
        body: data.body,
        kind: data.kind,
        severity: data.severity,
        rental_id: rental?.id ?? null,
        vehicle_id: rental?.vehicle_id ?? null,
      })
      .select("id")
      .single();
    if (error) return { error: error.message };
    // Staff notice only after the row exists. Email and roadside SMS stay inside
    // driver-issue-alert.server and both default off. The driver still gets { ok: true }.
    // Isolated from the dashboard deposit fields (PR #62 edits those, not this insert).
    void import("@/lib/driver-issue-alert.server")
      .then(({ notifyManagersOfDriverIssue }) =>
        notifyManagersOfDriverIssue({
          issueId: created?.id ?? null,
          title: data.title,
          kind: data.kind,
          severity: data.severity,
          rentalId: rental?.id ?? null,
          vehicleId: rental?.vehicle_id ?? null,
        }),
      )
      .catch((err) => console.error("[driver-issue] staff alert failed", err));
    return { ok: true };
  });

export type DriverReferral = {
  id: string;
  referred_email: string | null;
  reward_amount: number;
  status: string;
  created_at: string;
};

export const getDriverReferrals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverReferral[]> => {
    const sc = await scope(context, input, "referrals");
    const { data } = await sc.supabase
      .from("referrals")
      .select("id,referred_email,reward_amount,status,created_at")
      .eq("referrer_id", sc.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    return (data ?? []).map((r: any) => ({ ...r, reward_amount: Number(r.reward_amount ?? 0) }));
  });

export const createDriverReferral = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { email: string }) => {
    const email = (d?.email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
    return { email };
  })
  .handler(async ({ context, data }): Promise<{ ok: true } | { error: string }> => {
    await refuseWrite(context.userId);
    const { error } = await context.supabase.from("referrals").insert({
      referrer_id: context.userId,
      referred_email: data.email,
    });
    if (error) return { error: error.message };
    return { ok: true };
  });

export type DriverProfile = {
  full_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  address: string | null;
  state: string | null;
  zip: string | null;
  sms_consent: boolean | null;
  status: string | null;
  applied_at: string | null;
  account_email: string | null;
};

export const getDriverProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverProfile> => {
    const sc = await scope(context, input, "profile");
    const { data } = await sc.supabase
      .from("applications")
      .select("full_name,email,phone,city,status,created_at,address,state,zip,sms_consent")
      .eq("user_id", sc.userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return {
      full_name: data?.full_name ?? null,
      email: data?.email ?? null,
      phone: data?.phone ?? null,
      city: (data as any)?.city ?? null,
      address: (data as any)?.address ?? null,
      state: (data as any)?.state ?? null,
      zip: (data as any)?.zip ?? null,
      sms_consent: (data as any)?.sms_consent ?? null,
      status: data?.status ?? null,
      applied_at: data?.created_at ?? null,
      account_email: sc.preview ? (data?.email ?? null) : ((context.claims as any)?.email ?? null),
    };
  });

/**
 * Let a renter correct their own contact details.
 *
 * Name, email and phone are theirs to change. Anything that affects
 * eligibility or billing — status, rates, licence validity — is deliberately
 * not editable here and still goes through the team.
 *
 * Changing the phone number resets SMS consent: consent was given for the old
 * number and does not carry over to a new one.
 */
export const updateDriverProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      full_name?: string;
      phone?: string;
      address?: string;
      city?: string;
      state?: string;
      zip?: string;
    }) => {
      const out: Record<string, string> = {};
      const name = (d?.full_name ?? "").trim();
      if (name) {
        if (name.length < 2 || name.length > 120) throw new Error("Enter your full name.");
        out.full_name = name;
      }
      const phone = (d?.phone ?? "").trim();
      if (phone) {
        if (phone.replace(/\D/g, "").length < 10) throw new Error("Enter a valid phone number.");
        // Same stored shape as the apply form: E.164 for a US number, so Quo
        // inbound matching and duplicate checks keep finding the digits.
        out.phone = (usPhoneE164(phone) ?? phone).slice(0, 40);
      }
      /*
       * Email is deliberately NOT self-editable, and is dropped rather than
       * rejected so an older client posting it still saves the rest.
       *
       * applications.email is now load-bearing for identity: approval resolves
       * the driver's login from it. A driver who could change it to somebody
       * else's address could, at the next approval, point their application at
       * that person's account — or cause a "you're approved, set your
       * password" email to be sent to a stranger for an application they never
       * filed. provisionDriverAccount refuses the relink, but the right place
       * to stop this is before the value moves at all.
       *
       * It is also the address every agreement, receipt and reset goes to.
       * Settings already has a staff-mediated request box for exactly this
       * kind of change.
       */
      for (const k of ["address", "city", "state", "zip"] as const) {
        const v = (d?.[k] ?? "").trim();
        if (v) out[k] = v.slice(0, 200);
      }
      if (Object.keys(out).length === 0) throw new Error("Nothing to update.");
      return out;
    },
  )
  .handler(async ({ context, data }): Promise<{ ok: true } | { error: string }> => {
    await refuseWrite(context.userId);
    const { supabase, userId } = context;
    const { data: app } = await supabase
      .from("applications")
      .select("id,phone")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!app) return { error: "No application on file." };

    const patch: Record<string, unknown> = { ...data };
    const oldDigits = String(app.phone ?? "")
      .replace(/\D/g, "")
      .slice(-10);
    const newDigits = String(data.phone ?? "")
      .replace(/\D/g, "")
      .slice(-10);
    if (newDigits && newDigits !== oldDigits) {
      patch.sms_consent = false;
      patch.sms_opt_out_at = null;
    }

    /*
     * Written with the service role, deliberately.
     *
     * The only UPDATE policy on public.applications is private.is_staff(), so
     * this same statement through the caller's own session matches zero rows,
     * returns no error, and reports success — the driver sees "Details
     * updated" and nothing is saved. (Confirmed against every policy in the
     * migration history.)
     *
     * Ownership is established above by reading the application through the
     * caller's RLS session, so the id below is one this user provably owns,
     * and `patch` is built from a closed allow-list in the validator — name,
     * phone, address, city, state, zip. Not email, not status, not user_id.
     *
     * .select() so a write that matches nothing is reported as a failure
     * rather than silently claimed.
     */
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: updated, error } = await supabaseAdmin
      .from("applications")
      .update(patch as any)
      .eq("id", app.id)
      .select("id");
    if (error) return { error: error.message };
    if (!updated || updated.length === 0) return { error: "Could not save your details." };
    return { ok: true };
  });

export type DriverPicture = { url: string; label: string };

export const getDriverPictures = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<DriverPicture[]> => {
    const { supabase, userId } = await scope(context, input, "pictures");
    const { data: rental } = await supabase
      .from("rentals")
      .select("vehicle_id")
      .eq("driver_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!rental?.vehicle_id) return [];
    // Same reasoning as the dashboard: the rental above is the proof of claim,
    // and the service role fetches exactly the four fields a photo strip needs.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: v } = await supabaseAdmin
      .from("vehicles")
      .select("year,make,model,photos")
      .eq("id", rental.vehicle_id)
      .maybeSingle();
    const photos = ((v?.photos as string[] | null) ?? []).filter(Boolean);
    const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ") || "Vehicle";
    return photos.map((url, i) => ({ url, label: `${name} · Photo ${i + 1}` }));
  });
