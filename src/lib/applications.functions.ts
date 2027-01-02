import { contactPeopleFromRow, contactPeopleShape } from "@/lib/application-contacts";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { applicantPhone } from "@/lib/applicant-validation";
import { applicantPhoneForSubmit, applicantPhoneLookupValues } from "@/lib/us-phone";
import { APPROVAL_SOURCE_STATUSES, APPROVAL_STATUS_NOT_APPROVABLE } from "@/lib/approval-source-statuses";
import {
  APPLICANT_EDITABLE_STATUSES,
  APPLICATION_LOCKED_MESSAGE,
  canUploadBeforePickupStatus,
  isApplicantEditableStatus,
  isDocumentsOnlyStatus,
} from "@/lib/application-edit-status";
import { DOCUMENT_CONTENT_SHA256_ENABLED } from "@/lib/document-content-sha";
import { IDENTITY_VERIFICATION_ENABLED } from "@/lib/identity-verification";
import { applicationResumeAtomicEnabled, deliverApplicationRecovery } from "@/lib/application-recovery.server";
import { maskEmailOnFile } from "@/lib/email-on-file-mask";
import { z } from "zod";
import { isClosedContactStatus } from "@/lib/contact-closed";
import { SAVE_BUSY_CODE, SAVE_BUSY_MESSAGE } from "@/lib/wizard-save";
import type { ApprovalEmailStatus } from "@/lib/approval-email";

/** Longest the applicant's submit waits on the alert when the runtime has no waitUntil. */
const LEAD_ALERT_WAIT_MS = 6000;

const nullableString = z.string().trim().max(255).nullable().optional();

/**
 * Ad attribution (utm_*, gclid, landing page, referrer). Collected for
 * reporting only, so an over-long value is cut to 255 characters instead of
 * failing the whole application. The landing page is the first URL's path and
 * query: a Google Ads click on iOS already arrives at ~194 characters
 * (gad_source, gad_campaignid, gbraid, gclid), and a longer path or one more
 * parameter would push it over 255 and reject Step 1 with no record left
 * behind. The waitlist form already accepts 500.
 */
const attributionString = z
  .string()
  .max(4000)
  .transform((v) => v.trim().slice(0, 255))
  .nullable()
  .optional();

/** Exact case-insensitive match. Escapes ILIKE wildcards so a typed % is not a pattern. */
function literalIlike(value: string): string {
  return value.replace(/[%_\\]/g, (ch) => `\\${ch}`);
}
const nullableUuid = z.string().uuid().nullable().optional();

/*
 * Three applicant endpoints used to live here: submitApplication,
 * getApplicationRentalInfo and completeApplicationProfile. All three are gone.
 *
 * None of them had a caller anywhere in the app, and all three authorized on a
 * bare application UUID — completeApplicationProfile would take an id off the
 * wire and write rental dates onto that row. A createServerFn is an HTTP
 * endpoint whether or not the UI ever calls it, so leaving them exported would
 * have left exactly the UUID-as-credential hole the resume tokens exist to
 * close. The live paths are savePartialApplication (creates), and
 * getApplicationForWizard / updateApplicationStep (token-authorized).
 */

// ---------------- Multi-step wizard server fns ----------------

/**
 * The wizard's steps, in the order an applicant meets them.
 *
 * Part 1 is `rental` then `driving`; submitting it lands on `submitted`, which
 * is the conversion. Part 2 is `documents`, finishing at `profile_complete`.
 *
 * `submitted` deliberately is not called "complete": the storage and screening
 * gates both treat a current_step of complete/done/confirmation as "this
 * application is finished, stop accepting uploads", and Part 2 is entirely
 * about accepting uploads after Part 1 is in.
 */
export const WIZARD_STEP_VALUES = [
  "rental",
  "driving",
  "submitted",
  "documents",
  "profile_complete",
] as const;

const stepUpdateSchema = z.object({
  // Not the application id. See resume-tokens.server.ts: holding the UUID no
  // longer authorizes anything.
  token: z.string().min(20).max(200),
  step: z.enum(WIZARD_STEP_VALUES),
  // Part 1 — rental intent
  vehicle_size: z.string().trim().max(40).nullable().optional(),
  pickup_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  // Dated availability: the car from /apply?vehicle=. Checked against that
  // car's available_from and never written to the application.
  preferred_vehicle_id: z.string().uuid().nullable().optional(),
  // New applications send the month-scale values. The four week-scale ones
  // and "ongoing" are still accepted so a half-finished application saved
  // before this change can be resumed and saved again without being rejected
  // for an answer it was legitimately given.
  expected_duration: z
    .enum([
      "1_month",
      "2_months",
      "3_months",
      "4plus_months",
      "not_sure",
      "1-2_weeks",
      "3-4_weeks",
      "1-2_months",
      "2plus_months",
      "ongoing",
    ])
    .nullable()
    .optional(),
  // Part 1 — driving
  drive_type: z.enum(["full_time", "part_time"]).nullable().optional(),
  // The applicant ticked the Insurance Authorization (insurance-consent.ts).
  // Only ever `true`: it is evidence of an affirmative act, never a column.
  insurance_consent: z.literal(true).optional(),
  insurance_answer: z.enum(["yes", "no", "not_sure"]).nullable().optional(),
  // Part 2 — licence
  license_valid: z.boolean().nullable().optional(),
  // Proof of income upload (private bucket path, own folder only).
  income_proof_url: z.string().trim().max(500).nullable().optional(),
  gig_status: z.string().trim().max(60).nullable().optional(),
  // Gig
  platforms: z.array(z.string().trim().min(1).max(60)).max(12).nullable().optional(),
  profile_screenshot_url: z.string().trim().max(500).nullable().optional(),
  trips_completed: z.string().trim().max(40).nullable().optional(),
  trip_screenshots: z.array(z.string().trim().max(500)).max(10).nullable().optional(),
  /*
   * Which stored trip screenshots to keep, BY FILENAME.
   *
   * This was a list of positions, and positions drift. The client holds the
   * indices it was given at load; the server rewrites the array on every
   * save; so after the first upload the client's indices point at the wrong
   * entries and the next save silently dropped files the applicant had just
   * added. Executed, it went [A,B] -> [A,B,P] -> [A,B,Q] with P gone, while
   * the screen still listed all four.
   *
   * Filenames are already what the browser is given (getApplicationForWizard
   * returns basenames, never paths), they are unique — a timestamp plus six
   * random characters — and they do not move when the array is rewritten.
   */
  trip_screenshots_keep: z.array(z.string().trim().max(200)).max(50).nullable().optional(),
  rating: z.number().min(1).max(5).nullable().optional(),
  // Part 2 — insurance and address
  license_photo_url: z.string().trim().max(500).nullable().optional(),
  full_coverage_insurance: z.boolean().nullable().optional(),
  insurance_doc_url: z.string().trim().max(500).nullable().optional(),
  insurance_carrier: z.string().trim().max(120).nullable().optional(),
  insurance_policy_number: z.string().trim().max(80).nullable().optional(),
  insurance_expires_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  insurance_rideshare_endorsement: z.boolean().nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  state: z.string().trim().max(60).nullable().optional(),
  zip: z.string().trim().max(20).nullable().optional(),
  // Optional reference + emergency contact (application-contacts.ts). Checked
  // against the Renter Blacklist by the database.
  ...contactPeopleShape,
  // how_heard is deliberately absent. The question is gone from the applicant
  // flow and nothing replaces it; the column and its history stay untouched,
  // but no applicant-facing endpoint may write it any more.
});

/*
 * `applications.score` is legacy.
 *
 * computeScore() lived here and ran on every wizard step, writing a 0–100
 * number that the dashboard then coloured and sorted by. It was retired with
 * the deterministic readiness model, for the reason the whole model exists:
 * it scored every unanswered question as zero, so a thin application was
 * indistinguishable from a poor one. The applicant with a thousand completed
 * trips and an active gig account scored 12 out of 100 because she never
 * finished the web form.
 *
 * The canonical applicant-quality signal is now src/lib/readiness.ts, which
 * reports qualification and coverage separately and is computed on read rather
 * than stored.
 *
 * The column itself stays. It is NOT NULL DEFAULT 0, every historical value is
 * intact, and nothing recomputes, reinterprets or displays it as a current
 * signal — new rows simply take the default. Do not drop it, and do not
 * resurrect a writer for it.
 */

// Returning applicants. The link always goes to the address already on file,
// never to whoever typed the form, and is a short-lived single-use recovery
// link. Rate limit per application, tracked in resubmission_history: one send
// per LINK_RETRY_SECONDS and at most LINK_DAILY_MAX per 24h. Only sends the
// email provider actually accepted are recorded as sent.
//
// APPLICATION_RESUME_ATOMIC_ENABLED=true (exact string) switches the send to
// the 0023 reservation functions. Any other value, including unset, keeps
// this history path. The reservation RPCs are not named in this file.
export const LINK_RETRY_SECONDS = 120;
const LINK_DAILY_MAX = 6;
type LinkOutcome = "sent" | "recent" | "failed";
/** Keep successful-send evidence when anonymous retries fill the history. Atomic path only. */
function boundedRecoveryHistory(history: unknown[]): unknown[] {
  const sent = history
    .filter(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "link_sent" in entry &&
        (entry as { link_sent?: unknown }).link_sent === true,
    )
    .slice(-LINK_DAILY_MAX);
  const other = history.filter((entry) => !sent.includes(entry)).slice(-(25 - sent.length));
  return [...sent, ...other];
}
/** Seconds until another send is allowed (0 = allowed now). */
function linkWaitSeconds(history: unknown[]): number {
  const now = Date.now();
  const sends = history.filter((h: any) => h?.link_sent).map((h: any) => new Date(h.at).getTime()).filter(Number.isFinite);
  const last = Math.max(0, ...sends);
  const short = Math.ceil((last + LINK_RETRY_SECONDS * 1000 - now) / 1000);
  const day = sends.filter((t) => t > now - 86400_000).sort((a, b) => a - b);
  const daily = day.length >= LINK_DAILY_MAX ? Math.ceil((day[day.length - LINK_DAILY_MAX] + 86400_000 - now) / 1000) : 0;
  return Math.max(0, short, daily);
}
async function emailLinkToAddressOnFile(supabaseAdmin: any, applicationId: string, submittedName?: string | null): Promise<boolean> {
  try {
    const { data: onFile } = await supabaseAdmin
      .from("applications")
      .select("id, email, full_name, status, user_id, current_step")
      .eq("id", applicationId)
      .maybeSingle();
    if (!onFile?.email) return false;
    const { shouldHandoffToPortal } = await import("@/lib/portal-handoff");
    if (await shouldHandoffToPortal(supabaseAdmin, onFile)) {
      const { sendPortalHandoffEmail } = await import("@/lib/email.server");
      const r = await sendPortalHandoffEmail({
        to: onFile.email,
        firstName: onFile.full_name ?? null,
        email: onFile.email,
      });
      if (!r.ok) console.error("[portal-handoff] provider refused", applicationId, r.error);
      return r.ok;
    }
    // Approved, not picked up yet: the documents-only secure link (t466u).
    if (isDocumentsOnlyStatus(onFile.status)) {
      const { sendDocumentsLinkEmail } = await import("@/lib/email.server");
      const r = await sendDocumentsLinkEmail({ to: onFile.email, firstName: onFile.full_name ?? null, submittedName, applicationId });
      if (!r.ok) console.error("[documents-link] provider refused", applicationId, r.error);
      return r.ok;
    }
    const { sendApplicationResumeEmail } = await import("@/lib/email.server");
    const { isAlreadySubmittedApplication } = await import("@/lib/returning-applicant");
    const r = await sendApplicationResumeEmail({
      to: onFile.email,
      firstName: onFile.full_name ?? null,
      submittedName,
      applicationId,
      alreadySubmitted: isAlreadySubmittedApplication(onFile),
    });
    if (!r.ok) console.error("[resume-link] provider refused", applicationId, r.error);
    return r.ok;
  } catch (e) {
    console.error("[resume-link] send failed", applicationId, e);
    return false;
  }
}
function submittedNameOf(entry: Record<string, unknown>): string | null {
  return typeof entry.submitted_full_name === "string" ? entry.submitted_full_name : null;
}
/** Append a history entry, send if not throttled, record the true outcome. */
async function sendRecoveryLink(
  supabaseAdmin: any,
  primaryId: string,
  entry: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<{ outcome: LinkOutcome; wait: number }> {
  if (applicationResumeAtomicEnabled()) {
    return sendAtomicRecoveryLink(supabaseAdmin, primaryId, entry, extra);
  }
  const { data: row } = await supabaseAdmin
    .from("applications")
    .select("resubmission_history, purged_at")
    .eq("id", primaryId)
    .maybeSingle();
  if (!row || row.purged_at) return { outcome: "recent", wait: LINK_RETRY_SECONDS };
  const history = Array.isArray(row.resubmission_history) ? (row.resubmission_history as unknown[]) : [];
  const pending = linkWaitSeconds(history);
  const throttled = pending > 0;
  const ok = throttled ? false : await emailLinkToAddressOnFile(supabaseAdmin, primaryId, submittedNameOf(entry));
  history.push({ at: new Date().toISOString(), ...entry, link_sent: ok, link_failed: !throttled && !ok });
  await supabaseAdmin
    .from("applications")
    .update({ resubmission_history: history.slice(-25), ...extra } as any)
    .eq("id", primaryId);
  if (throttled) return { outcome: "recent", wait: pending };
  return ok ? { outcome: "sent", wait: LINK_RETRY_SECONDS } : { outcome: "failed", wait: 30 };
}

/**
 * "Continue Application" / "Resend Link". Public. Matched, unmatched and
 * throttled requests all get the same neutral answer; only a real provider
 * failure for a matched address is reported, because the user asked that we
 * never claim a send that did not happen.
 */
export const requestApplicationLink = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ email: z.string().trim().email().max(160) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const emailLower = data.email.trim().toLowerCase();
    const { data: emailRows } = await supabaseAdmin
      .from("applications")
      .select("id, primary_application_id, created_at")
      .ilike("email", literalIlike(emailLower))
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1);
    const hit = emailRows?.[0] as any;
    let outcome: LinkOutcome | "none" = "none";
    if (hit) {
      outcome = (await sendRecoveryLink(supabaseAdmin, hit.primary_application_id ?? hit.id, { source: "link_request" })).outcome;
    }
    // Flag on: accepting the request never asserts delivery, so a provider
    // failure cannot be used to test whether an address is on file.
    // Flag off: same answer and same countdown for unmatched, sent and
    // recently-sent addresses; a real provider failure is still reported.
    if (applicationResumeAtomicEnabled()) {
      return { ok: true, retryAfterSeconds: LINK_RETRY_SECONDS };
    }
    return { ok: outcome !== "failed", retryAfterSeconds: outcome === "failed" ? 30 : LINK_RETRY_SECONDS };
  });

/**
 * Flag-on delivery. PostgreSQL owns the quota. History here is display only.
 * Defined after requestApplicationLink so the history function above stays
 * the one the flag-off path runs.
 */
async function sendAtomicRecoveryLink(
  supabaseAdmin: any,
  primaryId: string,
  entry: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<{ outcome: LinkOutcome; wait: number }> {
  let result: { outcome: LinkOutcome; wait: number };
  try {
    result = await deliverApplicationRecovery(supabaseAdmin, primaryId, { submittedName: submittedNameOf(entry) });
  } catch {
    result = { outcome: "failed", wait: LINK_RETRY_SECONDS };
  }
  const { data: row } = await supabaseAdmin
    .from("applications")
    .select("resubmission_history, purged_at")
    .eq("id", primaryId)
    .maybeSingle();
  if (row && !row.purged_at) {
    const history = Array.isArray(row.resubmission_history) ? [...row.resubmission_history] : [];
    history.push({
      at: new Date().toISOString(),
      ...entry,
      link_sent: result.outcome === "sent",
      link_failed: result.outcome === "failed",
    });
    await supabaseAdmin
      .from("applications")
      .update({ resubmission_history: boundedRecoveryHistory(history), ...extra } as any)
      .eq("id", primaryId);
  }
  return result;
}

/**
 * True when `raw` is a live session resume token (not a recovery or card link)
 * for one of `applicationIds`. Any failure is simply "no".
 */
async function deviceDraftMatches(
  admin: any,
  raw: string,
  applicationIds: string[],
): Promise<boolean> {
  try {
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(admin, raw);
    return applicationIds.includes(id);
  } catch {
    return false;
  }
}

export const savePartialApplication = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        full_name: z.string().trim().min(2).max(120),
        phone: applicantPhone,
        email: z.string().trim().email().max(160),
        sms_consent: z.boolean(),
        /** Page path where the applicant saw the SMS opt-in. Evidence only. */
        consent_page: z.string().trim().max(200).regex(/^\/[A-Za-z0-9\-_/]*$/).nullable().optional(),
        market_id: nullableUuid,
        city: nullableString,
        state: nullableString,
        // Carried from a marketing catalog card, the same way pickup_date is
        // carried from a lead form. An enum of exactly the three values the
        // wizard offers, so an anonymous caller cannot write free text into
        // the column and the applicant sees their own answer preselected
        // rather than being asked the same question twice.
        //
        // Deliberately NOT vehicle_id. A catalog entry is a type, not a unit:
        // nothing here reserves a car or creates an operational assignment.
        vehicle_size: z.enum(["Sedan", "SUV", "XL"]).nullable().optional(),
        pickup_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        // No return_date. The lead forms ask when someone wants to start, not
        // when they will bring the car back — that is a contractual date and
        // an applicant cannot know it at this point. Part 1 asks for an
        // expected duration instead. The column keeps its history.
        source: z.enum(["homepage", "city_lp"]),
        utm_source: attributionString,
        utm_medium: attributionString,
        utm_campaign: attributionString,
        utm_term: attributionString,
        utm_content: attributionString,
        gclid: attributionString,
        landing_page: attributionString,
        referrer: attributionString,
        /**
         * The resume token this browser saved for its own draft (localStorage,
         * see src/lib/device-draft.ts). Proof of possession, not a lookup key:
         * it only resumes when it is a live session token for the exact
         * application the email matched. Without it, a match still gets the
         * emailed secure link and nothing else.
         */
        device_token: z.string().trim().min(20).max(200).nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data: input }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { device_token: deviceToken, ...raw } = input;
    // Store a valid US number as E.164 so later lookups (Quo, outreach,
    // toE164) see a contiguous digit run. Duplicate detection also matches
    // common typings of the same number, not only an exact string.
    const data = { ...raw, phone: applicantPhoneForSubmit(raw.phone) };
    // ---- Duplicate detection: same phone OR email within the last 30 days ----
    //
    // Two queries, not one `.or()`.
    //
    // This used to be .or(`phone.eq.${data.phone},email.eq.${data.email}`) —
    // the applicant's own phone number interpolated straight into a PostgREST
    // filter expression, in which a comma separates conditions. A phone of
    // "1234567,status.eq.new" therefore added a third condition of the
    // caller's choosing, widening the match to somebody else's application.
    // The handler then patches whatever it matches with the submitted name,
    // phone and email and returns a resume token for it: an anonymous form
    // post that overwrites a stranger's record and hands back a working link
    // to it.
    //
    // The regex on `phone` above closes that, but a validator is one mistake
    // away from being loosened again. Passing the values as arguments instead
    // of splicing them into a query language removes the class of bug rather
    // than this instance of it.
    //
    // The email comparison is case-insensitive, and that is a security
    // property rather than a courtesy. Detection matched exactly while
    // mergeDuplicateApplications groups on lower(trim(email)): submitting as
    // Victim@example.com therefore missed the duplicate check, created a
    // second row with a working token for the caller, and then the next time
    // staff pressed Merge duplicates the newer row won and the victim's real
    // application was marked `duplicate` and hidden.
    // No time window: a returning applicant from any date must resume their
    // existing record, never start a duplicate. Deleted records are skipped.
    const dupeCols =
      "id, email, primary_application_id, resubmission_count, resubmission_history, ai_flags, created_at";
    const emailLower = data.email.trim().toLowerCase();
    const [byPhone, byEmail] = await Promise.all([
      supabaseAdmin
        .from("applications")
        .select(dupeCols)
        .in("phone", applicantPhoneLookupValues(data.phone))
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1),
      supabaseAdmin
        .from("applications")
        .select(dupeCols)
        .ilike("email", literalIlike(emailLower))
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    // An email match wins; a phone-only match is handled as an identity conflict below.
    const newest = (rows: any[]) =>
      [...rows].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0];
    const existing = newest(byEmail.data ?? []) ?? newest(byPhone.data ?? []);
    // Set when the email matched a closed, merged or declined application:
    // a new application is created below and its link is emailed instead.
    let reapplyOf: { id: string; status: string; review: boolean } | null = null;
    if (existing) {
      const primaryId = existing.primary_application_id ?? existing.id;

      /*
       * A match is not an authentication.
       *
       * This endpoint is anonymous — it backs the public lead forms — and it
       * matches on email or phone, neither of which is a secret. Returning a
       * resume token here meant that submitting the form with somebody else's
       * email handed the caller a 14-day credential for that person's
       * application: their address, their insurance details, write access to
       * their row, upload access to their folder. The whole premise of this
       * change is that the token is the credential, so it cannot be given out
       * on the strength of a guessable value.
       *
       * The identity fields go the same way. An unauthenticated request must
       * not be able to overwrite the name, phone or email on a record that
       * already exists — that is how a victim stops receiving their own mail.
       * They are recorded in resubmission_history for staff to reconcile.
       */
      /*
       * An anonymous caller may not write to a record they merely matched.
       *
       * Excluding the identity fields was not enough: everything else in the
       * payload still landed on the row, and one of those is sms_consent —
       * an unauthenticated POST could flip a stranger's recorded consent to
       * true and manufacture the record this business relies on, or to false
       * and stop their messages. City, state, pickup date, market and the
       * whole attribution set went the same way.
       *
       * So nothing from the submission is applied. What the caller sent is
       * filed in the history for staff to look at, and the only columns that
       * move are the counter and that history.
       */
      const history = Array.isArray(existing.resubmission_history)
        ? (existing.resubmission_history as unknown[])
        : [];
      void history;
      // Phone matched but the email differs: not the same identity on its own.
      // Never link, send, merge or overwrite — file it for staff review.
      const sameEmail = String(existing.email ?? "").trim().toLowerCase() === emailLower;
      if (!sameEmail) {
        const { data: row } = await supabaseAdmin
          .from("applications").select("resubmission_history").eq("id", primaryId).maybeSingle();
        const h = Array.isArray(row?.resubmission_history) ? (row!.resubmission_history as unknown[]) : [];
        h.push({
          at: new Date().toISOString(), source: data.source, identity_conflict: "phone_match_email_differs",
          link_sent: false,
        });
        // Durable review row (survives AI re-scoring). Unique open index makes
        // a repeat submission a no-op instead of a second warning.
        const { error: revErr } = await supabaseAdmin.from("application_identity_reviews").insert({
          application_id: primaryId, kind: "phone_match_email_differs",
          submitted_full_name: data.full_name, submitted_email: emailLower,
          submitted_phone: data.phone, source: data.source ?? null,
        });
        if (revErr && (revErr as any).code !== "23505") {
          console.error("identity review insert failed", revErr.message);
          // Flag off keeps today's log-and-continue. Flag on, a failed review
          // insert must not look like a successful filing.
          if (applicationResumeAtomicEnabled()) {
            throw new Error("Could not record your request. Please retry or contact our team.");
          }
        }
        await supabaseAdmin.from("applications").update({
          resubmission_history: applicationResumeAtomicEnabled() ? boundedRecoveryHistory(h) : h.slice(-25),
          resubmission_count: (existing.resubmission_count ?? 0) + 1,
          updated_at: new Date().toISOString(),
        } as any).eq("id", primaryId);
        // The address on file is masked here and nowhere else in this response.
        const maskedEmailOnFile = maskEmailOnFile(existing.email);
        try {
          const { sendPhoneMatchEmailDiffersAlert } = await import("@/lib/phone-match-alert.server");
          const { keepAlive } = await import("@/lib/after-response.server");
          await keepAlive(
            sendPhoneMatchEmailDiffersAlert(supabaseAdmin, {
              leadId: primaryId,
              applicantName: data.full_name,
              newEmail: emailLower,
              phoneLast4: String(data.phone ?? "").replace(/\D/g, "").slice(-4),
            }),
            { maxWaitMs: LEAD_ALERT_WAIT_MS },
          );
        } catch (e) {
          console.error("[phone-match] team alert failed", e);
        }
        return {
          id: null as string | null, token: null as string | null, existing: true as const,
          linkStatus: "review" as const, linkOk: true, retryAfterSeconds: 0,
          maskedEmailOnFile,
        };
      }
      // Same email. Resume it only if there is something to resume: a closed,
      // merged or declined application opened "Already Submitted" with no way
      // forward (t316u). See src/lib/returning-applicant.ts.
      const [{ data: primaryRow }, { data: autoClaims }] = await Promise.all([
        supabaseAdmin.from("applications").select("status").eq("id", primaryId).maybeSingle(),
        supabaseAdmin
          .from("applicant_autoclose")
          .select("id")
          .eq("application_id", primaryId)
          .is("reopened_at", null)
          .limit(1),
      ]);
      const { returningAction } = await import("@/lib/returning-applicant");
      const action = returningAction((primaryRow as any)?.status, (autoClaims ?? []).length > 0);
      if (action !== "resume") {
        reapplyOf = { id: primaryId, status: String((primaryRow as any)?.status ?? ""), review: action === "fresh_review" };
      }
      // A Closed lead (Declined or Unqualified) who submits Step 1 again with
      // the same email is reopened to New: their application activity is the
      // sign, an inbound text or call alone is not. Never throws.
      {
        const { reopenClosedContact } = await import("@/lib/contact-reopen.server");
        const source = reapplyOf ? "step1_new_application" : "step1_resubmit";
        await reopenClosedContact(supabaseAdmin, primaryId, { source });
        if (existing.id !== primaryId) await reopenClosedContact(supabaseAdmin, existing.id, { source });
      }
    }
    if (existing && !reapplyOf) {
      const primaryId = existing.primary_application_id ?? existing.id;
      // Same device, same draft (Dolmar, Dec 5): this browser already holds a
      // live session token for exactly this application, so it is the
      // applicant coming back to their own draft, not someone typing their
      // email. Hand back the token it already has. Nothing from the form is
      // applied, no email is sent and nothing new is minted.
      if (deviceToken) {
        const resumed = await deviceDraftMatches(supabaseAdmin, deviceToken, [primaryId, existing.id]);
        if (resumed) {
          return {
            id: null as string | null,
            token: deviceToken as string | null,
            existing: true as const,
            resumed: true as const,
            linkStatus: undefined,
            linkOk: true,
            retryAfterSeconds: 0,
          };
        }
      }
      // Bounded history (25) — an anonymous caller must not grow JSONB without
      // limit. Submitted, not applied: staff decide whether it's the same person.
      const { outcome, wait } = await sendRecoveryLink(
        supabaseAdmin,
        primaryId,
        {
          source: data.source,
          pickup_date: data.pickup_date ?? null,
          market_id: data.market_id ?? null,
          submitted_full_name: data.full_name,
          submitted_phone: data.phone,
          submitted_email: data.email,
        },
        { resubmission_count: (existing.resubmission_count ?? 0) + 1, updated_at: new Date().toISOString() },
      );

      // No id. It authorizes nothing today, but handing an anonymous caller
      // the identifier of a record they guessed at is still telling them
      // something, and the browser has no use for it.
      return {
        id: null as string | null,
        token: null as string | null,
        existing: true as const,
        linkStatus: outcome as "sent" | "recent" | "failed" | "review",
        linkOk: outcome !== "failed",
        retryAfterSeconds: wait,
      };
    }

    /*
     * SMS consent evidence. Only an affirmative, unchecked-by-default opt-in
     * writes evidence; the wording and version come from the server-side
     * module, never from the browser. Declining stores sms_consent=false and
     * no evidence.
     */
    const { consent_page, ...insertFields } = data;
    const {
      SMS_CONSENT_TEXT, SMS_CONSENT_VERSION, SMS_CONSENT_SOURCE_WEB,
    } = await import("@/lib/sms-consent");
    const { businessPhoneE164 } = await import("@/lib/company");
    const consentEvidence = data.sms_consent
      ? {
          sms_consent: true,
          sms_consent_at: new Date().toISOString(),
          sms_consent_source: SMS_CONSENT_SOURCE_WEB,
          sms_consent_version: SMS_CONSENT_VERSION,
          sms_consent_text: SMS_CONSENT_TEXT,
          sms_consent_phone: businessPhoneE164(data.phone),
          sms_consent_page: consent_page ?? (data.source === "homepage" ? "/apply" : null),
        }
      : { sms_consent: false };

    const { data: row, error } = await supabaseAdmin
      .from("applications")
      // Stored lowercased so detection, merging and delivery all agree on
      // what "the same address" means.
      .insert({
        ...insertFields,
        email: emailLower,
        status: "partial",
        current_step: "rental",
        ...consentEvidence,
        ...(reapplyOf
          ? {
              resubmission_history: [
                { at: new Date().toISOString(), source: data.source, previous_application_id: reapplyOf.id, previous_status: reapplyOf.status },
              ],
            }
          : {}),
      } as any)
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    let freshLink: { outcome: LinkOutcome; wait: number } | null = null;
    if (reapplyOf) {
      // Returning applicant whose earlier application is closed, merged or
      // declined. Never hand the anonymous caller a token: email the link for
      // the NEW application to the address they typed (which is the address
      // on both records). Clicking it proves they own that email.
      const prevId = reapplyOf.id;
      const { data: prev } = await supabaseAdmin
        .from("applications").select("resubmission_history").eq("id", prevId).maybeSingle();
      const prevHistory = Array.isArray((prev as any)?.resubmission_history)
        ? ((prev as any).resubmission_history as unknown[])
        : [];
      prevHistory.push({ at: new Date().toISOString(), source: data.source, reapplied_as: row.id });
      await supabaseAdmin
        .from("applications")
        .update({ resubmission_history: boundedRecoveryHistory(prevHistory) } as any)
        .eq("id", prevId);
      if (reapplyOf.review) {
        // A decision is staff's: the new application waits on an open review.
        const { REAPPLIED_AFTER_DECLINE } = await import("@/lib/returning-applicant");
        const { error: revErr } = await supabaseAdmin.from("application_identity_reviews").insert({
          application_id: row.id, kind: REAPPLIED_AFTER_DECLINE,
          submitted_full_name: data.full_name, submitted_email: emailLower,
          submitted_phone: data.phone, source: data.source ?? null,
        });
        if (revErr && (revErr as any).code !== "23505") console.error("reapply review insert failed", revErr.message);
      }
      freshLink = await sendRecoveryLink(supabaseAdmin, row.id, { source: data.source, reapplied_from: prevId });
    }

    // Minted before anything else can fail. Without it the applicant has a row
    // they can never get back to.
    // Not for a returning applicant (freshLink): they get the emailed link,
    // never a token, and the link email is the only email they need now.
    const { issueResumeToken } = await import("@/lib/resume-tokens.server");
    const token = freshLink ? null : await issueResumeToken(supabaseAdmin, row.id);
    // Step 1 thank-you email to the applicant. Off until an Owner turns on
    // "Step 1 Thank-You Email" in Back Office → Automations. Awaited on
    // purpose (same reason as enrollInWorkflows / syncApplicationUploads): a
    // fire-and-forget send is killed when the Cloudflare Worker returns the
    // response. Errors still must not fail the applicant's submission.
    if (!freshLink) try {
      const { sendStepOneThankYouEmail } = await import("@/lib/step-one-email.server");
      const outcome = await sendStepOneThankYouEmail({ applicationId: row.id, to: emailLower, firstName: data.full_name ?? null, token: token ?? undefined });
      // Record why it did not go out, on the lead, so a silent miss is visible
      // (it never went out for anyone in its first two days, t351u). The
      // follow-up's 5-minute welcome step sends it instead (automations.server).
      if (outcome !== "sent") {
        await supabaseAdmin.from("outbound_messages").insert({
          channel: "email", to_address: emailLower, subject: "Step 1 thank-you email", body: `Not sent at Step 1: ${outcome}`,
          status: "skipped", provider: null, kind: "step1_thank_you", error: `step1: ${outcome}`, application_id: row.id,
        } as any);
      }
    } catch (e) {
      console.error("[step1-email] setup failed", e);
    }
    // The applications trigger queued a FLEET lead_created alert; try it now.
    // Sends nothing until FLEET_WEBHOOK_URL/KEY are set. Never blocks.
    void import("@/lib/fleet-webhook.server")
      .then(({ dispatchFleetWebhooks }) => dispatchFleetWebhooks(supabaseAdmin, { limit: 5 }, { timeoutMs: 5000 }))
      .catch((e) => console.error("[fleet-webhook] inline dispatch failed", e));
    // Fire-and-forget lead alert email. Never block the form submission.
    try {
      const { sendLeadAlertEmail } = await import("@/lib/email.server");
      let marketName: string | null = null;
      if (data.market_id) {
        const { data: m } = await supabaseAdmin
          .from("markets")
          .select("name")
          .eq("id", data.market_id)
          .maybeSingle();
        marketName = m?.name ?? null;
      }
      const { keepAlive } = await import("@/lib/after-response.server");
      // Awaited (bounded), never fire-and-forget: a bare `void` was cut off when
      // the response went out, so alerts stuck at "sending" or never sent.
      await keepAlive(
        sendLeadAlertEmail({
          event: "new",
          applicationId: row.id,
          full_name: data.full_name,
          phone: data.phone,
          email: data.email,
          city: data.city ?? null,
          state: data.state ?? null,
          market: marketName,
          pickup_date: data.pickup_date ?? null,
          return_date: null,
          platforms: null,
          sms_consent: data.sms_consent,
          source: data.source,
        }).catch((e) => console.error("[lead-email] new failed", e)),
        { maxWaitMs: LEAD_ALERT_WAIT_MS },
      );
    } catch (e) {
      console.error("[lead-email] new setup failed", e);
    }
    if (freshLink) {
      return {
        id: null as string | null,
        token: null as string | null,
        existing: true as const,
        fresh: true as const,
        linkStatus: freshLink.outcome as "sent" | "recent" | "failed" | "review",
        linkOk: freshLink.outcome !== "failed",
        retryAfterSeconds: freshLink.wait,
      };
    }
    return {
      id: row.id as string | null,
      token: token as string | null,
      existing: false as const,
      linkOk: true,
      retryAfterSeconds: 0,
    };
  });

export const updateApplicationStep = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => stepUpdateSchema.parse(data))
  .handler(async ({ data }) => {
    const { token, step, ...fields } = data;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, token);
    // Missing-items auto-close: the applicant came back through their link,
    // so put the application back where it was (only our own close).
    {
      const { reopenAutoClosed } = await import("@/lib/missing-items-outreach.server");
      await reopenAutoClosed(supabaseAdmin, id);
    }

    // One read of the row as it stands, before anything else happens. Four
    // decisions need it: whether the applicant may still edit at all, whether
    // this write may promote the status, what coverage answer is already on
    // file, and which stored trip screenshots survive a removal.
    const { data: before, error: beforeError } = await supabaseAdmin
      .from("applications")
      .select("status, full_coverage_insurance, insurance_expires_on, trip_screenshots")
      .eq("id", id)
      .maybeSingle();
    if (beforeError) throw new Error(beforeError.message);

    // A live token is not permission to edit a decided application. Only the
    // status promotion used to be guarded, so an old tab could rewrite an
    // approved or active record — the licence and insurance file pointers
    // included — after staff had reviewed it. Refused here, before any patch
    // is built or written; the update below repeats the condition so a
    // decision landing between this read and that write still wins.
    if (!isApplicantEditableStatus(before?.status)) {
      throw new Error(APPLICATION_LOCKED_MESSAGE);
    }

    // Dated availability: a pickup date before the chosen car's available_from is refused.
    if (typeof fields.pickup_date === "string" && fields.pickup_date) {
      const { data: appRow } = await supabaseAdmin.from("applications").select("vehicle_id").eq("id", id).maybeSingle();
      const carId = fields.preferred_vehicle_id ?? ((appRow as { vehicle_id?: string | null } | null)?.vehicle_id ?? null);
      if (carId) {
        const { availableFromStartRefusal } = await import("@/lib/available-from.server");
        const refusal = await availableFromStartRefusal(supabaseAdmin, carId, fields.pickup_date);
        if (refusal) throw new Error(`Pickup date is before ${refusal}.`);
      }
    }

    // Clean undefined keys so we never overwrite with NULL by accident
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (k === "trip_screenshots_keep" || k === "insurance_consent" || k === "preferred_vehicle_id") continue;
      if (v !== undefined) patch[k] = v;
    }

    // A document column may only name an object inside this application's own
    // folder. requestUploadUrl already chooses the path, but nothing stopped
    // the value coming back changed — and the vault registers whatever these
    // columns say, then signs a download URL for it.
    const ownPath = (v: unknown) =>
      typeof v !== "string" || v === "" || v.startsWith(`${id}/`);
    for (const col of ["license_photo_url", "insurance_doc_url", "profile_screenshot_url", "income_proof_url"]) {
      if (patch[col] !== undefined && !ownPath(patch[col])) {
        throw new Error("That file reference is not one we issued.");
      }
    }
    if (Array.isArray(patch.trip_screenshots) &&
        !(patch.trip_screenshots as unknown[]).every(ownPath)) {
      throw new Error("That file reference is not one we issued.");
    }

    // Part 1 landing on `submitted` is the conversion: this is a real
    // application from here on, and staff see it whether or not Part 2 is ever
    // touched. Part 2 finishing does not move the status again — the team, not
    // the applicant, decides what happens to a submitted application.
    const isSubmission = step === "submitted";
    patch.current_step = step;

    // Removal resolved by filename against the stored array, plus whatever
    // the client is still claiming from this session. A name the client does
    // not mention is dropped; a path it uploaded survives whether or not the
    // previous save already stored it. An unrecognised name drops out rather
    // than erroring: the worst that does is keep a file, which they can retry.
    if (Array.isArray(fields.trip_screenshots_keep)) {
      const stored = Array.isArray(before?.trip_screenshots)
        ? (before.trip_screenshots as string[])
        : [];
      const keepNames = new Set(fields.trip_screenshots_keep);
      const claimed = new Set(
        Array.isArray(patch.trip_screenshots) ? (patch.trip_screenshots as string[]) : [],
      );
      const nameOf = (path: string) => path.split("/").pop() ?? path;
      const survivors = stored.filter((p) => keepNames.has(nameOf(p)) || claimed.has(p));
      const appended = [...claimed].filter((p) => !stored.includes(p));
      patch.trip_screenshots = [...survivors, ...appended].slice(0, 10);
    }

    // Promote to "new" on submission, and only out of "partial".
    //
    // This used to set status unconditionally, so any write carrying
    // step:"submitted" over a still-live token would walk an approved, active
    // or closed application back to new — a decided record reappearing in the
    // team's queue because somebody reopened an old tab.
    if (isSubmission && String(before?.status ?? "").toLowerCase() === "partial") {
      patch.status = "new";
    }

    // Three-state insurance. "Not sure" is an answer, and it is not "no".
    //
    // full_coverage_insurance stays the boolean it always was and stays NULL
    // for not_sure, so every downstream reader — readiness included — keeps
    // treating it as unknown. insurance_answer is what distinguishes "they
    // told us they don't know" from "we never asked", which is a difference
    // staff can act on and a boolean cannot express.
    if (fields.insurance_answer !== undefined && fields.insurance_answer !== null) {
      patch.full_coverage_insurance =
        fields.insurance_answer === "yes" ? true : fields.insurance_answer === "no" ? false : null;
    }

    // Derive a single qualify/disqualify signal from whatever insurance detail
    // we have, so the team can triage a new lead without opening the record.
    // Verification is a human step, so this never promotes to "verified".
    //
    // The coverage answer comes from Part 1 and the carrier, policy and expiry
    // come from Part 2, so by the time the detail arrives the boolean is only
    // on the row — not in this payload. Reading it from the patch alone made
    // an applicant who answered "yes" and then uploaded their insurance card
    // fall back from "declared" to "unknown": triage lost the signal at the
    // exact moment the evidence got stronger.
    if (
      patch.full_coverage_insurance !== undefined ||
      fields.insurance_expires_on !== undefined ||
      fields.insurance_carrier !== undefined
    ) {
      const hasCoverage = (patch.full_coverage_insurance ??
        before?.full_coverage_insurance) as boolean | null | undefined;
      // Falls back to the row for the same reason the coverage answer does:
      // Part 1 carries the answer and Part 2 carries the expiry, so a write
      // with one and not the other used to recompute from a null expiry and
      // turn a stored "expired" back into "declared".
      const expires = fields.insurance_expires_on ?? before?.insurance_expires_on ?? null;
      const expired = expires ? new Date(expires) < new Date(new Date().toDateString()) : false;
      patch.insurance_status =
        hasCoverage === false
          ? "none"
          : expired
            ? "expired"
            : hasCoverage === true
              ? "declared"
              : "unknown";
    }

    // Rental duration from the applicant's stated expectation.
    //
    // This used to be computed as return_date minus pickup_date. Both of those
    // were guesses typed into a date picker by somebody who had not yet been
    // quoted a rate, and the difference between them was then written into
    // rental_duration as though it were a plan. Now the applicant says how
    // long they expect to need the car and that answer is stored as given.
    //
    // rental_duration_days is still a number, but it is explicitly the
    // midpoint of the band they chose, not a date arithmetic result, and
    // nothing contractual reads it.
    // days is the midpoint of the band, for sorting and rough planning only.
    // It is not a contractual term and nothing in the agreement reads it.
    // "Not sure yet" gets no number at all: inventing 90 days for somebody who
    // said they do not know is how an estimate turns into a plan.
    const DURATION_LABELS: Record<string, { label: string; days: number | null }> = {
      "1_month": { label: "1 month", days: 30 },
      "2_months": { label: "2 months", days: 60 },
      "3_months": { label: "3 months", days: 90 },
      "4plus_months": { label: "4+ months", days: 120 },
      not_sure: { label: "Not sure yet", days: null },
      // Historical vocabulary. Preserved so an old application still reads
      // correctly; no longer offered to anybody.
      "1-2_weeks": { label: "1-2 weeks", days: 10 },
      "3-4_weeks": { label: "3-4 weeks", days: 24 },
      "1-2_months": { label: "1-2 months", days: 45 },
      "2plus_months": { label: "2+ months", days: 90 },
      ongoing: { label: "Ongoing", days: 90 },
    };
    const band = fields.expected_duration ? DURATION_LABELS[fields.expected_duration] : null;
    if (band) {
      patch.rental_duration = band.label;
      if (band.days !== null) patch.rental_duration_days = band.days;
    }

    // Promote to "new" on submission, and only out of "partial".
    //
    // This used to set status unconditionally, so any write carrying
    // step:"submitted" over a still-live token would walk an approved, active
    // or closed application back to new — a decided record reappearing in the
    // team's queue because somebody reopened an old tab.
    const { data: row, error } = await supabaseAdmin
      .from("applications")
      .update(patch as any)
      .eq("id", id)
      .in("status", [...APPLICANT_EDITABLE_STATUSES])
      .select("*")
      .maybeSingle();
    // A serialization conflict (SQLSTATE 40001) is "busy, try again", not a
    // failure of this applicant's answers. Only the message survives the trip
    // to the browser, so it carries the code; the wizard's save queue
    // recognises it and retries with backoff. The patch is absolute values,
    // so a replay is idempotent.
    if (error) throw new Error(error.code === SAVE_BUSY_CODE ? SAVE_BUSY_MESSAGE : error.message);
    // No row: the application was decided after the read above. Nothing was
    // written, and the applicant gets the same answer as the early refusal.
    // Terminal: the wizard never retries this message.
    if (!row) throw new Error(APPLICATION_LOCKED_MESSAGE);

    // The applicant came back through their own link and submitted: a Closed
    // lead (Declined or Unqualified) reopens to New. Before the follow-up
    // enrollment below, which skips Closed leads. Never throws.
    if (isSubmission && patch.status === "new") {
      const { reopenClosedContact } = await import("@/lib/contact-reopen.server");
      await reopenClosedContact(supabaseAdmin, id, { source: "application_submitted" });
    }

    // Insurance Authorization evidence. Written only for an affirmative,
    // unchecked-by-default tick, after the application itself is saved, with
    // the wording and version taken from the server-side module (never from
    // the browser) plus the request's IP and user agent. It lives in the
    // append-only audit log, which no browser session can write or erase.
    // logAudit swallows its own errors, so this can never fail a submission.
    if (fields.insurance_consent === true) {
      const { INSURANCE_CONSENT_ACTION, INSURANCE_CONSENT_SOURCE_WEB, INSURANCE_CONSENT_TEXT, INSURANCE_CONSENT_VERSION } =
        await import("@/lib/insurance-consent");
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(null, {
        action: INSURANCE_CONSENT_ACTION,
        summary: `Applicant gave the Insurance Authorization (${INSURANCE_CONSENT_VERSION})`,
        entityType: "application",
        entityId: id,
        metadata: { version: INSURANCE_CONSENT_VERSION, text: INSURANCE_CONSENT_TEXT, source: INSURANCE_CONSENT_SOURCE_WEB, step },
      });
    }

    // Mirror any files the applicant uploaded into the document vault so they
    // show up in the portal (where the renter can replace them) and in the
    // admin vault, instead of living only as a URL column on this row.
    //
    // AWAITED, deliberately. This was fire-and-forget, and on a serverless
    // runtime the worker tears down as soon as the response is returned — any
    // promise still in flight dies with it. Production showed the damage
    // precisely: one applicant uploaded four files and exactly one was
    // registered, the first entry in the loop, because the teardown landed
    // before the second round trip finished. Registering three documents is
    // worth the few hundred milliseconds it adds to a wizard step.
    //
    // Still non-fatal: a vault that failed to record a file must not fail the
    // applicant's step. The backfill in adminListDriverDocuments catches
    // anything missed here.
    try {
      const { syncApplicationUploads } = await import("@/lib/documents.functions");
      await syncApplicationUploads(supabaseAdmin, row);
    } catch (e) {
      console.error("[documents] application sync failed", e);
    }

    // Wizard-complete alert email. Fire-and-forget. Gated on the promotion
    // actually happening, so a replayed submission does not re-alert the team
    // or re-enrol a decided applicant in the follow-up sequence.
    if (isSubmission && patch.status === "new") {
      try {
        const { sendLeadAlertEmail } = await import("@/lib/email.server");
        let marketName: string | null = null;
        if (row.market_id) {
          const { data: m } = await supabaseAdmin
            .from("markets")
            .select("name")
            .eq("id", row.market_id)
            .maybeSingle();
          marketName = m?.name ?? null;
        }
        const { keepAlive } = await import("@/lib/after-response.server");
        // Awaited (bounded), never fire-and-forget: a bare `void` was cut off when
        // the response went out, so alerts stuck at "sending" or never sent.
        await keepAlive(
          sendLeadAlertEmail({
            event: "complete",
            applicationId: row.id,
            full_name: row.full_name ?? null,
            phone: row.phone ?? null,
            email: row.email ?? null,
            city: row.city ?? null,
            state: row.state ?? null,
            market: marketName,
            pickup_date: row.pickup_date ?? null,
            return_date: null,
            platforms: Array.isArray(row.platforms) ? row.platforms : null,
            sms_consent: row.sms_consent ?? null,
            source: row.source ?? null,
          }).catch((e) => console.error("[lead-email] complete failed", e)),
          { maxWaitMs: LEAD_ALERT_WAIT_MS },
        );
      } catch (e) {
        console.error("[lead-email] complete setup failed", e);
      }
      // Fire-and-forget AI scoring on wizard completion.
      try {
        const { runScoring } = await import("@/lib/scoring.functions");
        void runScoring(supabaseAdmin, row.id).catch((e) =>
          console.error("[ai-scoring] complete failed", e),
        );
      } catch (e) {
        console.error("[ai-scoring] complete setup failed", e);
      }
      // Start any active post-application follow-up sequence. Enrollment is
      // idempotent, so a re-submitted wizard never double-texts the applicant.
      // Awaited on purpose (same reason as syncApplicationUploads above). This
      // handler runs on Cloudflare Workers; a fire-and-forget enroll was killed
      // when the response returned, so real applicants were never enrolled in
      // New Applicant Follow-Up (prod had one test row). Errors still must not
      // fail the applicant's submission.
      try {
        const { enrollInWorkflows } = await import("@/lib/automations.server");
        await enrollInWorkflows({
          trigger: "application_submitted",
          applicationId: row.id,
        });
      } catch (e) {
        console.error("[automations] enroll on submit failed", e);
      }
    }
    return { ok: true };
  });

/*
 * WHAT A RESUME TOKEN IS ALLOWED TO SEE
 *
 * A resume token exists so somebody can CONTINUE their own application. It is
 * a bearer credential that travels by email, so it must not double as a
 * retrieval key for everything they ever gave us. Every column on the row is
 * classified below; the payload is built by hand rather than spread, so a
 * column added to the table in future is withheld until somebody decides
 * otherwise.
 *
 * SAFE TO RETURN — the applicant typed it, the wizard renders it, and seeing
 * it again is the difference between resuming and starting over:
 *   first name, city, state, address, zip, pickup_date, expected_duration,
 *   vehicle_size, drive_type, platforms, trips_completed, rating, gig_status,
 *   license_valid, insurance_answer, full_coverage_insurance,
 *   insurance_carrier, insurance_expires_on, insurance_rideshare_endorsement,
 *   current_step, source
 *
 * MASK — useful to recognise, harmful to hand back in full:
 *   insurance_policy_number -> last four digits only, plus a flag. The wizard
 *   shows "Already Provided ••••4821" and offers to replace it. Nothing the
 *   applicant does requires reading the whole value back.
 *
 * PRESENCE-ONLY — the fact of the file, never its storage path. A path plus a
 * bucket name is the shape of an object; the wizard only ever needed to know
 * whether to say "Uploaded":
 *   license_photo_url, insurance_doc_url, profile_screenshot_url,
 *   income_proof_url -> booleans; trip_screenshots -> a count and the display
 *   names only.
 *
 * DO NOT RETURN — the applicant cannot act on it, or it is ours:
 *   id and market_id (internal identifiers), email and phone (contact
 *   details, and knowing them is how the dedupe attack started), dob,
 *   license_number, license_state, license_expiration, status, notes,
 *   doc_request_note, score, scored_at, ai_score, ai_tier, ai_flags,
 *   ai_summary, user_id, reviewed_at, reviewed_by, contacted_at,
 *   weekly_rent, deposit_amount, deposit_paid, deposit_status,
 *   payment_status, card_last4, card_brand, card_exp_*, card_on_file_at,
 *   stripe_*, vehicle_id, primary_application_id, resubmission_*,
 *   contract_start_date, contract_end_date, background_check_status,
 *   mvr_status, earnings_verified_status, rideshare_history_status,
 *   incident_count, requested_docs, recovery_*, sms_opt_out_at, utm_*,
 *   gclid, landing_page, referrer, return_date, start_timing, how_heard,
 *   platform_status, platform_active, rental_*, weekly_hours,
 *   years_licensed, consent_*, insurance_status, dob.
 *
 * Nothing from driver_screenings, documents, audit_log or the readiness model
 * is reachable from here at all — this endpoint reads one table.
 */
const RESUME_COLUMNS = [
  "full_name",
  "city",
  "state",
  "address",
  "zip",
  // Optional reference + emergency contact (20261126213000_application_references.sql, not applied).
  "reference_name",
  "reference_phone",
  "reference_relationship",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_relationship",
  "pickup_date",
  "expected_duration",
  "vehicle_size",
  "drive_type",
  "platforms",
  "trips_completed",
  "rating",
  "gig_status",
  "license_valid",
  "insurance_answer",
  "full_coverage_insurance",
  "insurance_carrier",
  "insurance_expires_on",
  "insurance_rideshare_endorsement",
  "current_step",
  "source",
  // Read to be reduced, never returned as-is.
  "status",
  "insurance_policy_number",
  "license_photo_url",
  "insurance_doc_url",
  "profile_screenshot_url",
  "trip_screenshots",
  "income_proof_url",
] as const;

/** Last four characters of a reference, for recognition only. */
function lastFour(value: string | null | undefined): string | null {
  const clean = String(value ?? "").replace(/\s+/g, "");
  if (clean.length < 4) return clean ? "••••" : null;
  return clean.slice(-4);
}

export const getApplicationForWizard = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => z.object({ token: z.string().min(20).max(200) }).parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    // Missing-items auto-close: the applicant came back through their link,
    // so put the application back where it was (only our own close).
    {
      const { reopenAutoClosed } = await import("@/lib/missing-items-outreach.server");
      await reopenAutoClosed(supabaseAdmin, id);
    }
    const { data: row, error } = await supabaseAdmin
      .from("applications")
      .select(RESUME_COLUMNS.join(","))
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Application not found");

    const r = row as unknown as Record<string, unknown>;
    const trips = Array.isArray(r.trip_screenshots) ? (r.trip_screenshots as string[]) : [];

    return {
      // Enough for the greeting. The surname is not something the wizard
      // renders, so it does not travel.
      full_name: String(r.full_name ?? "").trim().split(/\s+/)[0] ?? "",
      city: (r.city ?? null) as string | null,
      state: (r.state ?? null) as string | null,
      address: (r.address ?? null) as string | null,
      zip: (r.zip ?? null) as string | null,
      // The applicant's own answers, shown back to them so they can correct them.
      ...contactPeopleFromRow(r),
      pickup_date: (r.pickup_date ?? null) as string | null,
      expected_duration: (r.expected_duration ?? null) as string | null,
      vehicle_size: (r.vehicle_size ?? null) as string | null,
      drive_type: (r.drive_type ?? null) as string | null,
      platforms: (Array.isArray(r.platforms) ? r.platforms : []) as string[],
      trips_completed: (r.trips_completed ?? null) as string | null,
      rating: (r.rating ?? null) as number | null,
      gig_status: (r.gig_status ?? null) as string | null,
      license_valid: (r.license_valid ?? null) as boolean | null,
      insurance_answer: (r.insurance_answer ?? null) as string | null,
      full_coverage_insurance: (r.full_coverage_insurance ?? null) as boolean | null,
      insurance_carrier: (r.insurance_carrier ?? null) as string | null,
      insurance_expires_on: (r.insurance_expires_on ?? null) as string | null,
      insurance_rideshare_endorsement: (r.insurance_rideshare_endorsement ?? null) as
        | boolean
        | null,
      current_step: (r.current_step ?? null) as string | null,
      source: (r.source ?? null) as string | null,

      // Whether the applicant may still change anything, reduced from the
      // status. The status itself does not travel: a resume link is a bearer
      // credential that can be forwarded, and whether the team approved or
      // declined somebody is not the link's to tell. updateApplicationStep
      // enforces the same rule; this only lets the wizard say so up front.
      editable: isApplicantEditableStatus(r.status),
      // Approved, not picked up yet: the link opens a documents-only page
      // (t466u). replaceApplicantDocument enforces the same rule.
      documentsOnly: isDocumentsOnlyStatus(r.status),

      // Masked.
      insurance_policy_on_file: Boolean(r.insurance_policy_number),
      insurance_policy_last4: lastFour(r.insurance_policy_number as string | null),

      // Presence only — no storage paths cross this boundary.
      license_photo_on_file: Boolean(r.license_photo_url),
      insurance_doc_on_file: Boolean(r.insurance_doc_url),
      profile_screenshot_on_file: Boolean(r.profile_screenshot_url),
      income_proof_on_file: Boolean(r.income_proof_url),
      trip_screenshot_names: trips.map((p) => String(p).split("/").pop() ?? ""),
    };
  });

/**
 * Hand the browser a one-time signed URL to upload one applicant file.
 *
 * Applicant uploads used to go straight from the browser to Supabase Storage
 * on the anon key, gated by a policy that checked the folder name was a real
 * application id. That made the application UUID a write credential, which is
 * the whole thing the resume tokens exist to stop.
 *
 * Now the token is checked here, this picks the path, and the service role
 * mints a signed upload URL for that one path. The bytes still go straight
 * from the phone to storage — they never pass through this server — but
 * nothing about the request is chosen by the caller except which document it
 * is, and the old anon INSERT policies are dropped.
 */
export const requestUploadUrl = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        token: z.string().min(20).max(200),
        kind: z.enum(["license", "insurance", "gig_profile", "trip_history", "income"]),
        // An allowlist, not a shape check. `[a-z0-9]{1,5}` would have accepted
        // "html", "svg" or "js" — and while these buckets are private and the
        // browser never picks the path, a file the server agreed to sign is a
        // file somebody eventually opens.
        ext: z.enum(["jpg", "jpeg", "png", "webp", "heic", "heif", "pdf"]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);

    // The storage policies used to carry this check and no longer can: these
    // uploads are signed by the service role, which bypasses RLS entirely. The
    // token's own expiry covers the 14-day window that application_accepts_
    // uploads() enforced, but not the status half of it, so a decided
    // application would have gone on accepting files. Same rule, moved.
    const { data: app } = await supabaseAdmin
      .from("applications")
      .select("status")
      .eq("id", id)
      .maybeSingle();
    // The real vocabulary from applications_status_check, not a guess. The
    // old list was copied from application_accepts_uploads() and carried its
    // bug: it blocked "rejected", which is not a status this system has, and
    // missed "declined", which is — so a declined applicant kept a working
    // upload credential for the full life of their token.
    // Before pickup (t466u) approved renters may still send documents
    // through their secure link; every decided or started application is
    // refused. "complete" never took uploads and still does not.
    const status = String(app?.status ?? "").toLowerCase();
    if (!canUploadBeforePickupStatus(status)) {
      throw new Error(
        "This application has already been decided. Email team@drivereal.com and we'll add the document for you.",
      );
    }
    if (isDocumentsOnlyStatus(status)) {
      const { applicationPickedUp } = await import("@/lib/portal-pickup-gate.server");
      if (await applicationPickedUp(supabaseAdmin, id, status)) {
        const { DOC_REPLACE_LOCKED_MESSAGE } = await import("@/lib/applicant-document-replace.server");
        throw new Error(DOC_REPLACE_LOCKED_MESSAGE);
      }
    }

    // One signed URL is one opportunity to write an object, so issuance is
    // capped. Generous on purpose: a driver profile is five documents, and
    // retakes on a phone camera are normal. Per application, because that is
    // what the token binds to.
    const WINDOW_MINUTES = 60;
    const MAX_GRANTS_PER_WINDOW = 40;
    const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
    const { count } = await supabaseAdmin
      .from("applicant_upload_grants")
      .select("id", { count: "exact", head: true })
      .eq("application_id", id)
      .gte("created_at", since);
    if ((count ?? 0) >= MAX_GRANTS_PER_WINDOW) {
      throw new Error(
        "That's a lot of uploads in one go. Give it an hour and try again, or email team@drivereal.com and we'll take the documents that way.",
      );
    }

    // The applicant names a document, never a destination. The bucket comes
    // from the kind, the folder from the token-resolved application id, and
    // the filename from a timestamp and a random suffix — so there is no
    // traversal to attempt, no other application's folder to reach, and no
    // existing object to overwrite. The restricted verification_recording
    // category is not in the `kind` enum at all and lives in a different
    // bucket entirely.
    const bucket =
      data.kind === "license" || data.kind === "insurance" || data.kind === "income"
        ? "license-uploads"
        : "profile-screenshots";
    const path = `${id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${data.ext}`;

    const { data: signed, error } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUploadUrl(path);
    if (error || !signed) throw new Error(error?.message ?? "Could not start the upload.");
    // Recorded after the URL exists, so a failed issue does not spend quota.
    await supabaseAdmin
      .from("applicant_upload_grants")
      .insert({ application_id: id, kind: data.kind });
    return { bucket, path, uploadToken: signed.token };
  });

/**
 * Upload or replace one document through the secure link, before pickup.
 * Documents only: no other field changes (applicant-document-replace.server.ts).
 */
export const replaceApplicantDocument = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        token: z.string().min(20).max(200),
        kind: z.enum(["license", "insurance", "gig_profile", "trip_history", "income"]),
        path: z.string().min(40).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    const { replaceApplicantDocumentCore } = await import("@/lib/applicant-document-replace.server");
    return replaceApplicantDocumentCore(supabaseAdmin as any, id, { kind: data.kind, path: data.path });
  });

/**
 * Add another file to a section through the secure link. Keeps every file
 * already there; Replace (above) is the explicit swap.
 */
export const addApplicantDocument = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        token: z.string().min(20).max(200),
        kind: z.enum(["license", "insurance", "gig_profile", "trip_history", "income"]),
        path: z.string().min(40).max(200),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveResumeToken } = await import("@/lib/resume-tokens.server");
    const id = await resolveResumeToken(supabaseAdmin, data.token);
    const { addApplicantDocumentCore } = await import("@/lib/applicant-document-replace.server");
    return addApplicantDocumentCore(supabaseAdmin as any, id, { kind: data.kind, path: data.path });
  });

/**
 * Staff: revoke every live resume link for an application and mint a fresh one.
 *
 * This is the reissue path. It exists because the tokens are stored hashed —
 * nobody, including us, can recover a link once it has been sent — so "the
 * applicant lost the email" and "that link ended up somewhere it shouldn't"
 * have the same answer: kill the old ones, make a new one, send it.
 */
export const reissueApplicantLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string; revoked: number }> => {
    // Manager and above. A reissued link opens the applicant's own
    // application — their licence number, their address, their documents —
    // to whoever holds it, and this call both revokes the existing links and
    // mints a fresh one. That is an identity decision, not casework.
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { revokeResumeTokens, issueResumeToken, resumeUrl } =
      await import("@/lib/resume-tokens.server");

    const { data: app } = await supabaseAdmin
      .from("applications")
      .select("id,status,email,user_id")
      .eq("id", data.id)
      .maybeSingle();
    const { shouldHandoffToPortal, portalLoginUrl } = await import("@/lib/portal-handoff");
    const revoked = await revokeResumeTokens(supabaseAdmin, data.id);
    if (await shouldHandoffToPortal(supabaseAdmin, app as any)) {
      const url = portalLoginUrl((app as any)?.email);
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor, {
        action: "application.link_reissued",
        summary: `Directed approved applicant to portal sign-in${revoked ? ` and revoked ${revoked}` : ""}`,
        entityType: "application",
        entityId: data.id,
        metadata: { revoked, portal: true },
      });
      return { url, revoked };
    }
    const url = resumeUrl(await issueResumeToken(supabaseAdmin, data.id));

    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor, {
      action: "application.link_reissued",
      summary: `Reissued the applicant link${revoked ? ` and revoked ${revoked}` : ""}`,
      entityType: "application",
      entityId: data.id,
      metadata: { revoked },
    });
    return { url, revoked };
  });

// ---------------- Admin: merge duplicate applications ----------------
// One-time cleanup: groups existing applications by phone/email and links
// older duplicates to the newest surviving record. Admin-only.
//
// KNOWN DEFECT, see docs/BACKLOG.md. Grouping by phone and by email
// separately, with the primary chosen from a stale snapshot, can link A <- B
// <- C instead of A <- B and A <- C. The middle row is then hidden by the
// admin list's status filter and the tail renders as orphaned history. It
// needs a union-find pass over the phone and email edges that picks one
// canonical primary per connected component and flattens the chains already
// in production. Left out of the Part 1 / Part 2 change on purpose.
export const mergeDuplicateApplications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: adminRow } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .eq("role", "admin")
      .maybeSingle();
    if (!adminRow) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: all, error } = await supabaseAdmin
      .from("applications")
      .select("id, phone, email, created_at, primary_application_id, resubmission_count, contact_status")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const groups = new Map<string, typeof all>();
    for (const row of all ?? []) {
      for (const key of [
        row.phone ? `phone:${row.phone.trim().toLowerCase()}` : null,
        row.email ? `email:${row.email.trim().toLowerCase()}` : null,
      ]) {
        if (!key) continue;
        const arr = groups.get(key) ?? [];
        arr.push(row);
        groups.set(key, arr);
      }
    }

    const linked = new Set<string>();
    let mergedCount = 0;
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      // rows are ordered newest first; primary = first not already linked
      const primary = rows.find((r) => !r.primary_application_id) ?? rows[0];
      for (const r of rows) {
        if (r.id === primary.id) continue;
        if (linked.has(r.id)) continue;
        const { error: uErr } = await supabaseAdmin
          .from("applications")
          .update({
            primary_application_id: primary.id,
            status: "duplicate",
            updated_at: new Date().toISOString(),
          })
          .eq("id", r.id);
        if (!uErr) {
          linked.add(r.id);
          mergedCount += 1;
        }
      }
      // A newer submission folded into a Closed primary is the same person
      // applying again: reopen the primary to New.
      if (
        isClosedContactStatus((primary as any).contact_status) &&
        rows.some((r) => r.id !== primary.id && String(r.created_at ?? "") > String(primary.created_at ?? ""))
      ) {
        const { reopenClosedContact } = await import("@/lib/contact-reopen.server");
        await reopenClosedContact(supabaseAdmin, primary.id, { source: "duplicate_merge" });
      }
      // Bump the primary's resubmission_count to reflect discovered dupes.
      const bump = rows.length - 1;
      if (bump > 0) {
        await supabaseAdmin
          .from("applications")
          .update({
            resubmission_count: (primary.resubmission_count ?? 0) + bump,
          })
          .eq("id", primary.id);
      }
    }
    return { merged: mergedCount };
  });

/**
 * Approve an applicant. Approval Confirmation is automatic on the first
 * transition; a rental agreement is sent only when sendAgreement === true.
 * Repeating an explicit send is safe when an agreement is already out or signed.
 */
export const approveApplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        sendAgreement: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ApproveApplicationResult> => {
    // Manager, not staff. A Coordinator may read and work an application —
    // that is the vetting job — but approving it commits the business and
    // fires off the rental agreement, so it stays with someone trusted with
    // money.
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return approveApplicationCore({
      admin: supabaseAdmin,
      data,
      actor,
      createdBy: context.userId,
      rpc: (name, params) =>
        (
          context.supabase as unknown as {
            rpc: (
              fn: string,
              args: Record<string, unknown>,
            ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
          }
        ).rpc(name, params),
    });
  });

export type ApproveApplicationResult = {
  ok: boolean;
  agreementSent: boolean;
  agreementSkippedReason?: string;
  /** Account provisioning and login delivery intentionally wait for Reserved. */
  portalAccount: "deferred";
  approvalEmail?: ApprovalEmailStatus;
  error?: string;
};

/**
 * The one approval code path. Staff Approve (above) and FLEET's automated
 * approval (src/lib/fleet-review.server.ts) both run exactly this: the same
 * gate, the same status write, the same application.approved audit, the same
 * Stripe customer and the same one-time Approval Confirmation. Never touches
 * insurance, screening or verification fields.
 *
 * `rpc` is the caller's session RPC (staff: the manager JWT). FLEET has no
 * session, so on a database with the approval packet installed its rpc
 * refuses and nothing is written; staff then approve by hand.
 * `decidedBy` labels an automated decision in the audit entry.
 */
export async function approveApplicationCore(args: {
  admin: any;
  data: { id: string; sendAgreement?: boolean };
  actor: any;
  createdBy: string | null;
  rpc: (
    name: string,
    params: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string | null; message?: string | null } | null }>;
  decidedBy?: { label: string; reason: string } | null;
  /** D30 (decided Nov 16 2026): FLEET sent its own approval text, so the approval email is skipped. */
  skipApprovalEmail?: boolean;
}): Promise<ApproveApplicationResult> {
  const { admin: supabaseAdmin, data, actor, rpc } = args;
  const auditSuffix = args.decidedBy ? ` (${args.decidedBy.label})` : "";
  const auditExtra = args.decidedBy ? { decided_by: args.decidedBy.label, reason: args.decidedBy.reason } : {};

  const { data: app } = await supabaseAdmin
    .from("applications")
    .select("id,status,email,full_name,contacted_at")
    .eq("id", data.id)
    .maybeSingle();
  if (!app)
    return {
      ok: false,
      agreementSent: false,
      portalAccount: "deferred",
      error: "Application not found",
    };

  // Blacklisted, or matching a blacklisted renter without an Owner's
  // clearance: never approved, and no agreement goes out. The database
  // trigger (applications_blacklist_guard) refuses the write regardless.
  {
    const { checkBlacklist } = await import("@/lib/blacklist.server");
    let refusal: string | null = null;
    try {
      refusal = (await checkBlacklist(supabaseAdmin, data.id)).message;
    } catch (e) {
      refusal = e instanceof Error ? e.message : "Could Not Check The Blacklist. Try Again.";
    }
    if (refusal) return { ok: false, agreementSent: false, portalAccount: "deferred", error: refusal };
  }

  // State DMV license check (Dolmar, Nov 20 2026): no approval, by staff or FLEET,
  // without a Valid check under 24 hours old. Not valid / out-of-state: Needs Staff.
  {
    const { dmvRefusal } = await import("@/lib/dmv-license-check.server");
    const refusal = await dmvRefusal(supabaseAdmin, data.id);
    if (refusal) return { ok: false, agreementSent: false, portalAccount: "deferred", error: refusal };
  }

  // Already approved: do not write status, application.approved, or the
  // one-time Approval Confirmation again. A repeat call manages only the agreement.
  const newlyApproved = app.status !== "approved";
  if (newlyApproved) {
    const { approveThroughPacket } = await import("@/lib/approval-rpc.server");
    const approved = await approveThroughPacket({
      applicationId: data.id,
      readVersion: async () => {
        const read = await (supabaseAdmin as any)
          .from("applications")
          .select("approval_evidence_version")
          .eq("id", data.id)
          .maybeSingle();
        const row = read.data as { approval_evidence_version?: number | null } | null;
        return {
          version: row?.approval_evidence_version ?? null,
          error: read.error,
        };
      },
      rpc,
      legacy: async () => {
        // The packet refuses active and suspended. This fallback runs only
        // when that function is not installed. Once an owner has approved
        // the flag-on build, the same refusal applies here too.
        if (DOCUMENT_CONTENT_SHA256_ENABLED && IDENTITY_VERIFICATION_ENABLED) {
          const status = String(app.status ?? "").toLowerCase();
          if (status === "active" || status === "suspended") {
            return { error: { message: APPROVAL_STATUS_NOT_APPROVABLE } };
          }
          if (!(APPROVAL_SOURCE_STATUSES as readonly string[]).includes(status)) {
            return { error: { message: "application_state_invalid" } };
          }
        }
        // Approval never fills contacted_at (staff or FLEET): Contacted needs a
        // real text, call or reply (Dolmar, t306s1653).
        const patch: Record<string, unknown> = { status: "approved" };
        const { error: updErr } = await supabaseAdmin
          .from("applications")
          .update(patch as any)
          .eq("id", data.id);
        if (updErr) return { error: updErr };
        const { logAudit } = await import("@/lib/audit.server");
        await logAudit(actor, {
          action: "application.approved",
          summary: `Approved ${app.full_name ?? app.email ?? data.id}${auditSuffix}`,
          entityType: "application",
          entityId: data.id,
          metadata: { previous_status: app.status, send_agreement: data.sendAgreement === true, ...auditExtra },
        });
        return { error: null };
      },
    });
    if (!approved.ok) {
      const { blacklistRefusalFromDbError } = await import("@/lib/blacklist.server");
      return { ok: false, agreementSent: false, portalAccount: "deferred", error: blacklistRefusalFromDbError(approved.error) ?? approved.error };
    }
    // One Stripe customer per renter from approval on, so every later
    // checkout, invoice and subscription uses it. Never blocks approval.
    try {
      const { ensureCustomerAtApproval, stripeForLinking } = await import("@/lib/stripe-link.server");
      const stripe = await stripeForLinking();
      if (stripe) await ensureCustomerAtApproval(supabaseAdmin, stripe, data.id);
    } catch (e) {
      console.error("[approve] stripe customer not created", e);
    }
    try {
      const { stampApprovedAt, scheduleCapacitySideEffects } = await import("@/lib/fleet-capacity.server");
      await stampApprovedAt(supabaseAdmin, data.id);
      scheduleCapacitySideEffects(supabaseAdmin, { applicationId: data.id });
    } catch (e) {
      console.error("[capacity-waitlist] approval hook failed", (e as Error)?.message ?? e);
    }
  }

  // Approval records the vetting decision only. The existing Reserved
  // workflow provisions the account and emails login details after staff
  // confirm the pickup appointment; activation remains the safety net.
  const portalAccount = "deferred" as const;
  let approvalEmail: ApprovalEmailStatus = "not_sent";
  if (newlyApproved && args.skipApprovalEmail === true) approvalEmail = "bot_text";
  else if (newlyApproved) {
    if (!app.email) approvalEmail = "no_email";
    else {
      try {
        const { sendApprovalConfirmationEmail } = await import("@/lib/email.server");
        const result = await sendApprovalConfirmationEmail({
          to: String(app.email),
          firstName: (app.full_name as string | null) ?? null,
          applicationId: data.id,
          agreementComing: data.sendAgreement === true,
        });
        approvalEmail = result.ok ? "sent" : result.blocked === "blacklisted" || result.blocked === "dnc" || result.blocked === "test" ? "not_sent" : result.blocked === "bounced" ? "bad_email" : result.blocked ?? "failed";
      } catch {
        // Approval is already durable; never undo it because a notice failed.
        approvalEmail = "failed";
      }
    }
  }

  if (data.sendAgreement !== true) {
    return {
      ok: true,
      agreementSent: false,
      agreementSkippedReason: "not requested",
      portalAccount,
      approvalEmail,
    };
  }
  if (!app.email) {
    return {
      ok: true,
      agreementSent: false,
      agreementSkippedReason: "no email on file",
      portalAccount,
      approvalEmail,
    };
  }

  const { hasOpenOrSignedAgreement, issueAgreement } =
    await import("@/lib/agreements.functions");
  if (await hasOpenOrSignedAgreement(supabaseAdmin, data.id)) {
    return {
      ok: true,
      agreementSent: false,
      agreementSkippedReason: "an agreement is already out",
      portalAccount,
      approvalEmail,
    };
  }

  try {
    await issueAgreement(supabaseAdmin, data.id, { createdBy: args.createdBy });
    return { ok: true, agreementSent: true, portalAccount, approvalEmail };
  } catch (e) {
    // Approval already succeeded; report the send failure without undoing it.
    return {
      ok: true,
      agreementSent: false,
      agreementSkippedReason: e instanceof Error ? e.message : "could not send agreement",
      portalAccount,
      approvalEmail,
    };
  }
}

// ---------------------------------------------------------- acknowledgement

/**
 * Record that a staff member has opened an application.
 *
 * The dashboard's "New" count means *unacknowledged*, not "status is still
 * new" — status only moves when somebody changes it by hand, so counting it
 * alone would keep showing work that has already been looked at.
 *
 * Stamped once and never overwritten: the useful fact is when it was first
 * seen, not most recently. Idempotent, so opening the same record twice is
 * free, and deliberately quiet — failing to record a read must never stop
 * somebody reading.
 */
export const acknowledgeApplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    try {
      const { requireStaff } = await import("@/lib/roles.server");
      const actor = await requireStaff(context.userId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

      await supabaseAdmin
        .from("applications")
        .update({ reviewed_at: new Date().toISOString(), reviewed_by: actor.userId } as any)
        .eq("id", data.id)
        .is("reviewed_at", null);

      return { ok: true };
    } catch {
      // Not worth an error toast on top of the record the person came to read.
      return { ok: false };
    }
  });

/**
 * Open a resume/recovery link. Recovery links are single-use and are swapped
 * for a fresh session token that stays in this browser tab; ordinary links
 * come back unchanged. Generic error for every failure.
 */
export const openResumeLink = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().min(20).max(200) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { exchangeResumeToken, inspectResumeToken } = await import("@/lib/resume-tokens.server");
    const { shouldHandoffToPortal } = await import("@/lib/portal-handoff");
    // Peek first: approved/active (or a linked driver) go to /login, and we
    // never exchange a recovery link into a wizard session for them.
    let documentsOnly = false;
    try {
      const peek = await inspectResumeToken(supabaseAdmin, data.token);
      if (peek) {
        const { data: app } = await supabaseAdmin
          .from("applications")
          .select("id,status,email,user_id")
          .eq("id", peek.applicationId)
          .maybeSingle();
        if (await shouldHandoffToPortal(supabaseAdmin, app as any)) {
          return {
            token: null as string | null,
            portal: { email: String((app as any)?.email ?? "").trim() },
            documentsOnly: false,
          };
        }
        // Approved, not picked up: documents only (t466u).
        documentsOnly = isDocumentsOnlyStatus((app as any)?.status);
      }
      // exchangeResumeToken is the gate: hash lookup, expiry, revocation, and
      // single-use consume of a recovery credential before a session is issued.
      return { token: await exchangeResumeToken(supabaseAdmin, data.token), portal: null as null, documentsOnly };
    } catch {
      return { token: null as string | null, portal: null as null, documentsOnly: false };
    }
  });
