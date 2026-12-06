/**
 * Returning renters: server readers and writers (see returning-renter.ts).
 *
 * `admin` is injected (a Supabase-style client) so every rule is testable with
 * an in-memory fake (scripts/returning-renter.test.ts). Nothing here sends a
 * message: the Renewal link is minted for staff to copy, never delivered.
 */
import {
  CLOSED_RENTAL_STATUSES,
  NEW_RENTAL_ACTION,
  NEW_RENTAL_CLEARED_FIELDS,
  NEW_RENTAL_SOURCE_STATUSES,
  RENEWAL_COMPLETED_ACTION,
  RENEWAL_PATH,
  INSURANCE_CONSENT_SOURCE_RENEWAL,
  SMS_CONSENT_SOURCE_RENEWAL,
  agreementInCurrentRental,
  newRentalClearPatch,
  newRentalEligibility,
  overrideReasonProblem,
  pickedUpSinceNewRental,
  renewalProblems,
  returningChecklist,
  rentalIsClosed,
  type ChecklistStep,
  type CurrentRentalScope,
  type NewRentalEligibility,
  type RenewalInput,
} from "@/lib/returning-renter";
import { openChargeAmount } from "@/lib/driver-balance";
import { isReservationRow } from "@/lib/payment-category";
import { SETTLED_STATUSES } from "@/lib/money-rules";

type Admin = { from: (table: string) => any; rpc?: (fn: string, args: Record<string, unknown>) => any };

export type NewRentalActor = { userId: string; email: string | null; role?: string; tier: "owner" | "manager" | "coordinator" };
export type AuditFn = (
  actor: NewRentalActor | null,
  entry: { action: string; summary: string; entityType?: string; entityId?: string; metadata?: Record<string, unknown> },
) => Promise<void>;

export type NewRentalDeps = {
  audit?: AuditFn;
  blacklisted?: (admin: Admin, applicationId: string) => Promise<boolean>;
  onDnc?: (admin: Admin, who: { applicationId: string; phone: string | null; email: string | null }) => Promise<boolean>;
  now?: () => Date;
};

async function defaultAudit(actor: NewRentalActor | null, entry: Parameters<AuditFn>[1]) {
  const { logAudit } = await import("@/lib/audit.server");
  await logAudit(actor as any, entry);
}

async function defaultBlacklisted(admin: Admin, applicationId: string): Promise<boolean> {
  const { checkBlacklist } = await import("@/lib/blacklist.server");
  const c = await checkBlacklist(admin, applicationId);
  return c.blacklisted || c.block !== null;
}

async function defaultOnDnc(admin: Admin, who: { applicationId: string; phone: string | null; email: string | null }) {
  const { isDncSuppressed } = await import("@/lib/dnc.server");
  return isDncSuppressed(admin, who);
}

const APP_COLUMNS =
  "id,full_name,email,phone,status,approved_at,reviewed_at,reviewed_by,address,city,state,zip,license_photo_url,license_state,vehicle_id,weekly_rent,deposit_amount,contract_start_date,contract_end_date,sms_consent";

type RentalRow = { id: string; status: string | null; created_at: string | null; balance_due_cents?: number | null };

/** Latest New Rental marker for the application, or null. Never throws. */
export async function latestNewRentalAt(admin: Admin, applicationId: string): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from("audit_log")
      .select("created_at")
      .eq("action", NEW_RENTAL_ACTION)
      .eq("entity_id", applicationId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || !data.length) return null;
    return String(data[0].created_at ?? "") || null;
  } catch {
    return null;
  }
}

async function rentalsFor(admin: Admin, applicationId: string): Promise<RentalRow[]> {
  const { data, error } = await admin
    .from("rentals")
    .select("id,status,created_at,balance_due_cents")
    .eq("application_id", applicationId)
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as RentalRow[];
}

/** Dollars still owed across these rentals: open charge rows, or the rental balance if larger. */
export async function owedAcrossRentals(admin: Admin, rentals: RentalRow[]): Promise<number> {
  if (!rentals.length) return 0;
  const { data, error } = await admin
    .from("payments")
    .select("id,rental_id,status,balance_due,amount,late_fees,type,reason,notes")
    .in(
      "rental_id",
      rentals.map((r) => r.id),
    )
    .limit(2000);
  if (error) throw new Error(error.message);
  const fromRows = ((data ?? []) as Record<string, unknown>[]).reduce((s, row) => s + openChargeAmount(row), 0);
  const fromRentals = rentals.reduce((s, r) => s + Math.max(0, Number(r.balance_due_cents ?? 0)) / 100, 0);
  return Math.round(Math.max(fromRows, fromRentals) * 100) / 100;
}

/**
 * Which agreements are "this rental": the closed rentals and the latest New
 * Rental marker. On any read error the scope is empty, which keeps the old
 * every-agreement behaviour (fails closed: never sends a second agreement).
 */
export async function currentRentalScope(admin: Admin, applicationId: string): Promise<CurrentRentalScope> {
  const empty: CurrentRentalScope = { closedRentalIds: new Set(), newRentalStartedAt: null };
  try {
    const { data, error } = await admin
      .from("rentals")
      .select("id,status")
      .eq("application_id", applicationId)
      .in("status", [...CLOSED_RENTAL_STATUSES])
      .limit(100);
    if (error) return empty;
    const closedRentalIds = new Set<string>(((data ?? []) as { id: string; status: string }[]).filter((r) => rentalIsClosed(r.status)).map((r) => String(r.id)));
    return { closedRentalIds, newRentalStartedAt: await latestNewRentalAt(admin, applicationId) };
  } catch {
    return empty;
  }
}

export type NewRentalState = {
  applicationId: string;
  status: string | null;
  eligibility: NewRentalEligibility;
  newRentalStartedAt: string | null;
  original: { approvedAt: string | null; approvedBy: string | null };
  owed: number;
  checklist: ChecklistStep[] | null;
  vehicleId: string | null;
};

/** Everything the profile card needs, read-only. */
export async function loadNewRentalState(admin: Admin, applicationId: string, deps: NewRentalDeps = {}): Promise<NewRentalState> {
  const { data: app, error } = await admin.from("applications").select(APP_COLUMNS).eq("id", applicationId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!app) throw new Error("Application not found");
  const rentals = await rentalsFor(admin, applicationId);
  const [owed, blacklisted, onDnc, newRentalStartedAt] = await Promise.all([
    owedAcrossRentals(admin, rentals),
    (deps.blacklisted ?? defaultBlacklisted)(admin, applicationId),
    (deps.onDnc ?? defaultOnDnc)(admin, { applicationId, phone: app.phone ?? null, email: app.email ?? null }),
    latestNewRentalAt(admin, applicationId),
  ]);
  const eligibility = newRentalEligibility({
    applicationStatus: app.status,
    rentals,
    blacklisted,
    onDnc,
    owed,
    newRentalStartedAt,
  });
  const checklist = eligibility.inProgress
    ? await loadChecklist(admin, applicationId, app, rentals, newRentalStartedAt, deps.now?.() ?? new Date())
    : null;
  return {
    applicationId,
    status: app.status ?? null,
    eligibility,
    newRentalStartedAt,
    original: { approvedAt: app.approved_at ?? null, approvedBy: app.reviewed_by ?? null },
    owed,
    checklist,
    vehicleId: app.vehicle_id ?? null,
  };
}

async function latestAuditAfter(admin: Admin, applicationId: string, action: string, since: string): Promise<string | null> {
  const { data } = await admin
    .from("audit_log")
    .select("created_at")
    .eq("action", action)
    .eq("entity_id", applicationId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  return Array.isArray(data) && data.length ? String(data[0].created_at) : null;
}

async function loadChecklist(
  admin: Admin,
  applicationId: string,
  app: Record<string, any>,
  rentals: RentalRow[],
  since: string | null,
  now: Date,
): Promise<ChecklistStep[]> {
  const start = since ?? "1970-01-01T00:00:00Z";
  const scope: CurrentRentalScope = {
    closedRentalIds: new Set(rentals.filter((r) => rentalIsClosed(r.status)).map((r) => r.id)),
    newRentalStartedAt: since,
  };
  const [renewalAt, appliedAt, dmvRead, quoteRead, agRead] = await Promise.all([
    latestAuditAfter(admin, applicationId, RENEWAL_COMPLETED_ACTION, start),
    latestAuditAfter(admin, applicationId, "application.insurance_quote_applied", start),
    admin.from("license_dmv_checks").select("status,checked_at").eq("application_id", applicationId).order("checked_at", { ascending: false }).limit(1),
    admin.from("documents").select("created_at").eq("driver_id", applicationId).eq("category", "insurance_quote").eq("is_current", true).gte("created_at", start).order("created_at", { ascending: false }).limit(1),
    admin.from("agreements").select("id,status,rental_id,created_at,signed_at,sent_at,metadata").eq("application_id", applicationId).in("status", ["sent", "viewed", "signed"]).order("created_at", { ascending: false }).limit(20),
  ]);
  const dmvRow = Array.isArray(dmvRead?.data) && dmvRead.data.length ? dmvRead.data[0] : null;
  const quoteAt = Array.isArray(quoteRead?.data) && quoteRead.data.length ? String(quoteRead.data[0].created_at) : null;
  const agreements = ((agRead?.data ?? []) as any[]).filter((a) => agreementInCurrentRental(a, scope));
  let feePaidAt: string | null = null;
  if (agreements.length) {
    const notes = agreements.map((a) => `reservation_fee:${a.id}`);
    const { data: fees } = await admin.from("payments").select("status,paid_date,created_at,type,reason,notes").in("notes", notes).limit(20);
    const paid = ((fees ?? []) as any[]).find((p) => isReservationRow(p) && SETTLED_STATUSES.has(String(p.status ?? "").toLowerCase()));
    if (paid) feePaidAt = String(paid.paid_date ?? paid.created_at ?? start);
  }
  const newRentals = rentals.filter((r) => Date.parse(String(r.created_at ?? "")) >= Date.parse(start));
  const active = newRentals.find((r) => String(r.status) === "active");
  const reserved = newRentals.find((r) => String(r.status) === "reserved");
  if (!feePaidAt && (active || reserved)) {
    const held = active ?? reserved;
    const { data: rr } = await admin.from("rentals").select("reservation_deposit_status,created_at").eq("id", held!.id).maybeSingle();
    if (rr && ["paid", "credited", "applied"].includes(String(rr.reservation_deposit_status ?? "").toLowerCase())) feePaidAt = String(rr.created_at ?? start);
  }
  return returningChecklist(
    {
      newRentalStartedAt: since,
      renewalCompletedAt: renewalAt,
      dmv: dmvRow ? { status: String(dmvRow.status), checkedAt: String(dmvRow.checked_at) } : null,
      insuranceQuoteAt: quoteAt,
      insuranceAppliedAt: appliedAt,
      vehicleId: app.vehicle_id ?? null,
      agreements,
      reservationFeePaidAt: feePaidAt,
      pickup: active ? { status: "active", at: active.created_at } : reserved ? { status: "reserved", at: reserved.created_at } : null,
    },
    now.getTime(),
  );
}

export type StartNewRentalResult =
  | { ok: true; newRentalStartedAt: string; cleared: string[]; overridden: string[] }
  | { ok: false; status: number; error: string };

/**
 * New Rental. Manager+ only (the caller checks the tier; this checks again).
 * Reopens the application to Approved, keeps approved_at and reviewed_by as
 * they were (the original approval), clears the old rental fields, and writes
 * the audit entry that is the New Rental marker. An override is allowed only
 * for overridable blockers and only with a reason, which is logged.
 */
export async function startNewRentalCore(args: {
  admin: Admin;
  actor: NewRentalActor;
  applicationId: string;
  overrideReason?: string | null;
  deps?: NewRentalDeps;
}): Promise<StartNewRentalResult> {
  const { admin, actor, applicationId } = args;
  const deps = args.deps ?? {};
  if (actor.tier !== "manager" && actor.tier !== "owner") return { ok: false, status: 403, error: "Managers Only." };
  const state = await loadNewRentalState(admin, applicationId, { ...deps, now: deps.now });
  const { eligibility } = state;
  let overridden: string[] = [];
  if (!eligibility.eligible) {
    if (!eligibility.overridable) {
      return { ok: false, status: 409, error: `New Rental Is Blocked: ${eligibility.blockers.map((b) => b.label).join(", ")}.` };
    }
    const problem = overrideReasonProblem(args.overrideReason);
    if (problem) return { ok: false, status: 400, error: problem };
    overridden = eligibility.blockers.map((b) => b.code);
  }
  const { data: before } = await admin.from("applications").select(APP_COLUMNS).eq("id", applicationId).maybeSingle();
  if (!before) return { ok: false, status: 404, error: "Application Not Found." };
  const patch: Record<string, unknown> = { ...newRentalClearPatch(), status: "approved" };
  const { data: row, error } = await admin
    .from("applications")
    .update(patch)
    .eq("id", applicationId)
    .in("status", [...NEW_RENTAL_SOURCE_STATUSES])
    .select("id,status")
    .maybeSingle();
  if (error) {
    const { blacklistRefusalFromDbError } = await import("@/lib/blacklist.server");
    return { ok: false, status: 409, error: blacklistRefusalFromDbError(error.message) ?? String(error.message) };
  }
  if (!row) return { ok: false, status: 409, error: "The Status Changed. Refresh And Try Again." };
  const at = (deps.now?.() ?? new Date()).toISOString();
  const cleared: Record<string, unknown> = {};
  for (const k of NEW_RENTAL_CLEARED_FIELDS) cleared[k] = (before as Record<string, unknown>)[k] ?? null;
  await (deps.audit ?? defaultAudit)(actor, {
    action: NEW_RENTAL_ACTION,
    summary: overridden.length
      ? `New Rental started with a Manager override (${overridden.join(", ")})`
      : "New Rental started; original approval kept",
    entityType: "application",
    entityId: applicationId,
    metadata: {
      previous_status: before.status ?? null,
      original_approval: { approved_at: before.approved_at ?? null, approved_by: before.reviewed_by ?? null, reviewed_at: before.reviewed_at ?? null },
      cleared,
      override: overridden.length ? { blockers: overridden, reason: String(args.overrideReason ?? "").trim() } : null,
      owed: state.owed,
      started_at: at,
    },
  });
  return { ok: true, newRentalStartedAt: at, cleared: Object.keys(cleared), overridden };
}

/**
 * The Renewal link. Same credential as every renter link: a 14-day resume
 * token (resume-tokens.server.ts), hashed at rest. Staff copy it; nothing is
 * sent. Refused unless a New Rental is in progress.
 */
export async function issueRenewalLink(admin: Admin, applicationId: string, deps: NewRentalDeps = {}): Promise<{ url: string }> {
  const state = await loadNewRentalState(admin, applicationId, deps);
  if (!state.eligibility.inProgress) throw new Error("Start A New Rental First.");
  const { issueResumeToken } = await import("@/lib/resume-tokens.server");
  const raw = await issueResumeToken(admin as any, applicationId);
  return { url: renewalUrl(raw) };
}

export function renewalUrl(raw: string): string {
  return `https://drivereal.com${RENEWAL_PATH}?t=${encodeURIComponent(raw)}`;
}

export const RENEWAL_CLOSED_MESSAGE = "This link is no longer open. Text or email us and we'll send a new one.";

type RenewalContext = { app: Record<string, any>; since: string; rentals: RentalRow[] };

/** The application behind a Renewal link, only while its New Rental is open and before pickup. */
async function renewalContext(admin: Admin, applicationId: string): Promise<RenewalContext> {
  const { data: app } = await admin.from("applications").select(APP_COLUMNS).eq("id", applicationId).maybeSingle();
  if (!app || String(app.status ?? "").toLowerCase() !== "approved") throw new Error(RENEWAL_CLOSED_MESSAGE);
  const since = await latestNewRentalAt(admin, applicationId);
  if (!since) throw new Error(RENEWAL_CLOSED_MESSAGE);
  const rentals = await rentalsFor(admin, applicationId);
  if (pickedUpSinceNewRental(app.status, rentals, since)) throw new Error(RENEWAL_CLOSED_MESSAGE);
  return { app, since, rentals };
}

export type RenewalView = {
  firstName: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  licenseOnFile: boolean;
  smsConsent: boolean;
  completed: boolean;
};

export async function renewalView(admin: Admin, applicationId: string): Promise<RenewalView> {
  const { app, since } = await renewalContext(admin, applicationId);
  const done = await latestAuditAfter(admin, applicationId, RENEWAL_COMPLETED_ACTION, since);
  const first = String(app.full_name ?? "").trim().split(/\s+/)[0] || null;
  return {
    firstName: first,
    address: app.address ?? null,
    city: app.city ?? null,
    state: app.state ?? null,
    zip: app.zip ?? null,
    licenseOnFile: await licenseSince(admin, applicationId, since),
    smsConsent: app.sms_consent === true,
    completed: !!done,
  };
}

/** A license front uploaded through the Renewal link for this rental. */
async function licenseSince(admin: Admin, applicationId: string, since: string): Promise<boolean> {
  const { data } = await admin
    .from("documents")
    .select("id")
    .eq("driver_id", applicationId)
    .eq("category", "license_front")
    .gte("created_at", since)
    .limit(1);
  return Array.isArray(data) && data.length > 0;
}

export type RenewalSubmitDeps = NewRentalDeps & {
  sync?: (admin: Admin, row: Record<string, unknown>) => Promise<unknown>;
  phoneE164?: (raw: string | null | undefined) => string | null;
};

/**
 * The renter submits the Renewal link. Address and license go on the
 * application; the license is registered in the vault like any upload. The
 * Insurance Authorization is logged exactly as /apply logs it (same action,
 * summary, version and server-side text; source website_renewal, step
 * renewal). Text consent is optional and stored the way /apply stores it.
 */
export async function submitRenewalCore(
  admin: Admin,
  applicationId: string,
  input: RenewalInput,
  deps: RenewalSubmitDeps = {},
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const { app, since } = await renewalContext(admin, applicationId);
  const licenseOnFile = await licenseSince(admin, applicationId, since);
  if (input.licensePath) {
    const { isIssuedUploadPath } = await import("@/lib/applicant-document-replace.server");
    if (!isIssuedUploadPath(applicationId, input.licensePath)) return { ok: false, errors: ["That file reference is not one we issued."] };
  }
  const errors = renewalProblems(input, licenseOnFile);
  if (errors.length) return { ok: false, errors };
  const patch: Record<string, unknown> = {
    address: input.address.trim(),
    city: input.city.trim(),
    state: input.state.trim().toUpperCase(),
    zip: input.zip.trim(),
  };
  if (input.licensePath) patch.license_photo_url = input.licensePath;
  if (input.smsConsent === true) {
    const { SMS_CONSENT_TEXT, SMS_CONSENT_VERSION } = await import("@/lib/sms-consent");
    const e164 = deps.phoneE164 ?? (await import("@/lib/company")).businessPhoneE164;
    Object.assign(patch, {
      sms_consent: true,
      sms_consent_at: (deps.now?.() ?? new Date()).toISOString(),
      sms_consent_source: SMS_CONSENT_SOURCE_RENEWAL,
      sms_consent_version: SMS_CONSENT_VERSION,
      sms_consent_text: SMS_CONSENT_TEXT,
      sms_consent_phone: e164(app.phone ?? null),
      sms_consent_page: RENEWAL_PATH,
    });
  }
  const { error } = await admin.from("applications").update(patch).eq("id", applicationId).eq("status", "approved");
  if (error) throw new Error(error.message);

  if (input.licensePath) {
    try {
      const sync = deps.sync ?? (await import("@/lib/documents.functions")).syncApplicationUploads;
      await sync(admin, { ...app, ...patch });
    } catch (e) {
      console.error("[documents] renewal license sync failed", e);
    }
  }

  const audit = deps.audit ?? defaultAudit;
  const { INSURANCE_CONSENT_ACTION, INSURANCE_CONSENT_TEXT, INSURANCE_CONSENT_VERSION } = await import("@/lib/insurance-consent");
  await audit(null, {
    action: INSURANCE_CONSENT_ACTION,
    summary: `Applicant gave the Insurance Authorization (${INSURANCE_CONSENT_VERSION})`,
    entityType: "application",
    entityId: applicationId,
    metadata: { version: INSURANCE_CONSENT_VERSION, text: INSURANCE_CONSENT_TEXT, source: INSURANCE_CONSENT_SOURCE_RENEWAL, step: "renewal" },
  });
  await audit(null, {
    action: RENEWAL_COMPLETED_ACTION,
    summary: "Returning renter confirmed address, license and Insurance Authorization",
    entityType: "application",
    entityId: applicationId,
    metadata: { license_uploaded: !!input.licensePath, sms_consent: input.smsConsent === true, new_rental_started_at: since },
  });
  await admin
    .from("notifications")
    .insert({
      kind: "document",
      title: "Renewal Received",
      body: `${String(app.full_name ?? "").trim() || "A returning renter"} sent their address, license and Insurance Authorization. Review it on their profile.`,
      read: false,
      channels: ["in_app"],
    })
    .then(
      () => {},
      () => {},
    );
  return { ok: true };
}

/** Signed upload for the license front, through the Renewal link only. */
export async function renewalUploadGrant(
  admin: Admin & { storage?: any },
  applicationId: string,
  ext: string,
): Promise<{ bucket: string; path: string; uploadToken: string }> {
  await renewalContext(admin, applicationId);
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const { count } = await admin
    .from("applicant_upload_grants")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .gte("created_at", since);
  if ((count ?? 0) >= 40) throw new Error("That's a lot of uploads in one go. Give it an hour and try again.");
  const bucket = "license-uploads";
  const path = `${applicationId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { data: signed, error } = await admin.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !signed) throw new Error(error?.message ?? "Could not start the upload.");
  await admin.from("applicant_upload_grants").insert({ application_id: applicationId, kind: "license" });
  return { bucket, path, uploadToken: signed.token };
}
