import { createServerFn } from "@tanstack/react-start";
import { agreementInCurrentRental, type AgreementScopeRow } from "@/lib/returning-renter";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import {
  COMPANY_DEFAULTS,
  DEFAULT_AGREEMENT_BODY,
  renderTemplate,
  type MergeData,
} from "@/lib/agreement-merge";
import { contractTodayIso, defaultRentalEndIso, fmtContractDate, fmtContractDateOnly, minTermEndIso, minTermWeeks, rentalEndBeforeMinimum, rentalEndPastCap, maxRentalEndIso, RENTAL_END_PAST_CAP_ERROR, pickAgreementRental } from "@/lib/agreement-dates";
import { readTerms, resolveTerms, stripTerms, writeTerms, missingTerms, ALL_TERM_FIELDS } from "@/lib/agreement-builder";
import { homeAddressMissing, formatHomeAddress, HOME_ADDRESS_LABEL, HOME_ADDRESS_WHY } from "@/lib/agreement-home-address";
import { libraryTemplate, DRAFT_STATUS_LABEL, LIBRARY_KEYS, DEFAULT_LIBRARY_KEY, OWNER_APPROVED_LIBRARY, type LibraryTemplate } from "@/lib/agreement-library";
import { applyPrep, PrepSchema, type AgreementDetails, type AgreementPrep } from "@/lib/agreement-prep";
import { recordFillsFromDetails, type AppliedFill } from "@/lib/agreement-fills";
import { ADD_LAST_NAME_LABEL, ADD_LAST_NAME_WHY, hasLastName, resolveAgreementName } from "@/lib/legal-name";
import { STALE_PREVIEW_REFUSAL } from "@/lib/agreement-send-refusal";
import { SigningAdoptionSchema, adoptionProblems, type Adoption } from "@/lib/signature-adoption";
import { publicAppOrigin } from "@/lib/public-app-url";
import { SEND_DOCUMENT_FOR_SIGNATURE_ENABLED } from "@/lib/send-document-flag";
import { StandaloneFieldSchema, refuseStandaloneLink, standaloneSignatureProblems, type SourcePdfClient } from "@/lib/standalone-doc";
import { staffContactMiddleware } from "@/lib/dnc-middleware";

const previewInput = (d: unknown): { previewDriverId?: string } => {
  const id = (d as any)?.previewDriverId;
  if (id == null || id === "") return {};
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid driver");
  return { previewDriverId: id };
};

export type AgreementRow = {
  id: string;
  application_id: string;
  vehicle_id: string | null;
  title: string;
  body: string;
  status: string;
  sent_at: string | null;
  viewed_at: string | null;
  signed_at: string | null;
  voided_at: string | null;
  signer_name: string | null;
  signer_email: string | null;
  created_at: string;
  document_id: string | null;
  archive_status: string;
  archive_error: string | null;
  sha256: string | null;
  email_status: "sent" | "failed" | "not_attempted";
  email_error: string | null;
  sms_status: "sent" | "failed" | "not_attempted";
  sms_error: string | null;
  company_signer_name: string | null;
  company_signer_title: string | null;
  source?: string;
  timeline: { at: string; label: string }[];
  signers: { id: string; name: string | null; email: string | null; role: string; status: string; signing_order: number; signed_at: string | null }[];
  /** Renter opens of the signing link; null when tracking is not set up. */
  opens?: import("@/lib/agreement-opens").AgreementOpens | null;
};

const TIMELINE_LABELS: Record<string, string> = {
  "document.created": "Created",
  "document.sent": "Sent",
  "document.resent": "Link Resent",
  "document.delivery_failed": "Delivery failed",
  "document.viewed": "Viewed",
  "document.signed": "Signed",
  "document.archive_failed": "PDF save failed",
  "document.archive_recovered": "PDF recovered",
  "document.voided": "Voided",
};

const SITE_URL = () => publicAppOrigin();

type Tier = "owner" | "manager" | "coordinator";
/** Server-side tier check (Owner > Manager > Coordinator). */
async function requireTierFor(userId: string, t: Tier) {
  const m = await import("@/lib/roles.server");
  return m.requireTier(userId, t);
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
// Generic engine helpers live in esign.server.ts; these two stay inline
// because this module is client-reachable and must not import it statically.

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What renderTemplate substitutes for a merge field it has no value for. */
const BLANK = "__________";
/**
 * Printed in {{card_on_file}} when nothing is saved yet.
 * A Reservation Fee collected after signing saves the card. Any other send
 * (fee not required, or rent paid by Zelle, Cash App, Venmo, or another
 * method) prints that no card is saved. Neither line is a send requirement.
 */
const CARD_SAVED_WITH_RESERVATION_FEE = "Saved when you pay the Reservation Fee right after signing";
const CARD_NOT_SAVED_YET = "Not saved yet";
const AGREEMENT_NUMBER_PLACEHOLDER = "Assigned When Sent";
const NUMBERING_PENDING =
  "Agreement numbers (RRA-000001) are assigned when the agreement record is created, which needs the pending agreement-number database change. This v1.6 agreement can be prepared and reviewed but not sent until that change is approved and applied.";

/** Merge fields an issuable agreement must carry (mirrors buildMergeData's blockers). */
const AGREEMENT_REQUIRED_KEYS = [
  "driver_name", "driver_email", "driver_phone", "driver_address",
  "license_number", "license_state", "license_expiration",
  "vehicle", "vehicle_vin", "vehicle_color",
  "weekly_rate", "deposit_amount", "start_date", "return_date",
] as const;

function money(v: unknown): string {
  const n = Number(v ?? 0);
  if (!n) return "";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/** "$50" for a whole dollar amount, "$50.50" otherwise. */
function feeDollars(amount: number): string {
  const whole = Math.round(amount * 100) % 100 === 0;
  return amount.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * What an agreement cannot be signed without.
 *
 * Kept as a list rather than a series of throws so the preview can show a
 * staff member everything that is missing at once, instead of one item per
 * attempt.
 */
export type AgreementBlocker = {
  field: string;
  label: string;
  why: string;
  /** Where staff fix it: a driver-profile tab, or the vehicle's own page. */
  fix?: { tab: "payments" | "rental" } | { vehicleId: string };
};

/** Staff-only. Never disables prepare or send, and never printed on the agreement. */
export type AgreementNote = { field: string; label: string; why: string };

async function buildMergeData(
  admin: any,
  applicationId: string,
  vehicleId?: string,
  prep?: AgreementPrep,
  amendmentRate?: number,
  swap?: AgreementSwapRender,
): Promise<{
  data: MergeData;
  app: any;
  vehicle: any;
  blockers: AgreementBlocker[];
  /** The contract start date as stored: a date-only ISO string, or null. */
  startIso: string | null;
  namedVehicleId: string | null;
  editorValues: AgreementDetails;
}> {
  const { data: app, error } = await admin
    .from("applications")
    .select(
      "id,full_name,email,phone,address,city,state,zip,license_number,license_state,license_expiration,vehicle_id,weekly_rent,deposit_amount,contract_start_date,contract_end_date,market_id,dob,card_brand,card_last4,insurance_carrier,insurance_policy_number",
    )
    .eq("id", applicationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!app) throw new Error("Driver not found");

  // Per-agreement corrections stay in this fingerprinted snapshot. They do
  // not overwrite the application, verify identity, or change a live rental.
  const details = prep?.details;
  if (details) {
    Object.assign(app, {
      full_name: details.driverName,
      email: details.driverEmail,
      phone: details.driverPhone,
      address: details.address,
      city: details.city,
      state: details.state,
      zip: details.zip,
      dob: details.dob || null,
      license_number: details.licenseNumber,
      license_state: details.licenseState,
      license_expiration: details.licenseExpiration || null,
      weekly_rent: details.weeklyRate.trim() ? Number(details.weeklyRate) : null,
      insurance_carrier: details.insuranceCarrier,
      insurance_policy_number: details.insurancePolicy,
    });
  }

  // An amended agreement for an active rental (rental-amendment.server.ts)
  // prints the proposed weekly rate. In memory only: the rental and the
  // application keep today's rate until the renter signs.
  if (amendmentRate != null) app.weekly_rent = amendmentRate;

  // Full legal name (Dolmar, t863u). A first name alone never prints: the
  // newest license reading fills the last name when it keeps the same first
  // name; otherwise the Add Last Name blocker below stops preview and send.
  if (!hasLastName(app.full_name)) {
    const { latestLicenseName } = await import("@/lib/fleet-license.server");
    const resolved = resolveAgreementName(app.full_name, await latestLicenseName(admin, applicationId));
    if (resolved.name) app.full_name = resolved.name;
  }

  // A LIVE rental is the authority on its own dates once it exists; before
  // activation the agreed contract dates on the application are.
  //
  // "Live" is doing real work here. endRental leaves the row in place with
  // status 'closed' and rewrites end_date to the day it was closed, so taking
  // the newest rental regardless of status meant a returning driver's second
  // agreement was rendered with their first rental's dates — staff set new
  // ones, pressed send, and the contract said something else. Both dates come
  // from the same source, too: mixing a live rental's start with the
  // application's end produces a pair nobody agreed together.
  // A Reserved rental's start date counts too (Dolmar, Nov 30 2026: a vehicle
  // switch re-sign defaulted to the application's Nov 27 instead of the
  // reservation's Nov 30). An active rental still wins over a reserved one.
  const { data: liveRentals } = await admin
    .from("rentals")
    .select("start_date,end_date,status")
    .eq("application_id", applicationId)
    .in("status", ["active", "reserved", "pending_reservation"])
    .order("created_at", { ascending: false })
    .limit(5);
  const rental: any = pickAgreementRental((liveRentals ?? []) as { start_date: string | null; end_date: string | null; status: string | null }[]);

  // A live rental is authoritative for the dates it actually has. end_date is
  // nullable and activation does not require one — "no end date" means the
  // rental is open-ended, not that the agreed end date is unknown. Reading it
  // as authoritative-and-null left the agreement permanently unissuable, with
  // the only field staff could fill being the one the code had decided to
  // ignore.
  const fromRental = Boolean(rental?.start_date);
  const storedStart = fromRental ? rental.start_date : (app.contract_start_date ?? null);
  // A reservation has no agreed end of its own yet: never pair its start with the
  // application's older end date (the minimum term default applies instead).
  const storedEnd = fromRental && rental?.status === "reserved"
    ? (rental.end_date ?? null)
    : ((fromRental ? rental?.end_date : null) ?? app.contract_end_date ?? null);
  const startDate = prep ? (details?.startDate ?? storedStart ?? contractTodayIso()) : storedStart;
  const endDate = prep ? (details?.endDate ?? storedEnd ?? defaultRentalEndIso(startDate)) : storedEnd;

  /*
   * Application intent is NOT contract data.
   *
   * This used to read pickup_date and return_date straight off the
   * application. Both were typed into a date picker on a marketing page by
   * somebody who had not been quoted a rate or shown a car, and the return
   * one in particular was routinely a placeholder — and both then appeared in
   * a signed contract as the rental's dates. pickup_date is still collected
   * and is still useful for scheduling the call; it is not a term of the
   * agreement and does not appear below. Part 1 no longer collects a return
   * date at all.
   */
  const blockers: AgreementBlocker[] = [];
  // Never send an agreement to a blacklisted renter, or to an applicant who
  // matches one until an Owner clears the match.
  {
    const { checkBlacklist } = await import("@/lib/blacklist.server");
    let refusal: string | null = null;
    try {
      refusal = (await checkBlacklist(admin, applicationId)).message;
    } catch (e) {
      refusal = e instanceof Error ? e.message : "Could Not Check The Blacklist. Try Again.";
    }
    if (refusal) blockers.push({ field: "blacklisted", label: "Not Blacklisted", why: refusal });
  }
  // State DMV license check (Dolmar, Nov 20 2026): this gate covers preview, staff
  // send, FLEET send, approval auto-send and resend, so none of them can send an
  // agreement without a Valid check under 24 hours old.
  // Not for an amended agreement on an already-active rental (the renter was checked before activation).
  if (amendmentRate == null) {
    const { dmvRefusal } = await import("@/lib/dmv-license-check.server");
    const refusal = await dmvRefusal(admin, applicationId);
    if (refusal) blockers.push({ field: "dmv_license_check", label: "State DMV License Check", why: refusal });
  }
  if (!startDate)
    blockers.push({
      field: "contract_start_date",
      label: "Contract start date",
      why: "The applicant's desired start date is an estimate, not a term. Agree a start date with the driver and record it.",
    });
  if (!endDate)
    blockers.push({
      field: "contract_end_date",
      label: "Scheduled end date",
      why: "The applicant only told us roughly how long they expect to need the vehicle. That cannot become a contractual return date.",
    });
  if (startDate && endDate && endDate <= startDate) {
    blockers.push({
      field: "contract_end_date",
      label: "A scheduled end date after the start date",
      why: `The agreement would run from ${startDate} to ${endDate}, which ends on or before it begins.`,
    });
  } else if (startDate && endDate) {
    const minimumEnd = defaultRentalEndIso(startDate);
    if (rentalEndBeforeMinimum(startDate, endDate) && minimumEnd) {
      blockers.push({
        field: "contract_end_date",
        label: "Minimum four-week rental",
        why: `The scheduled end date must be at least ${fmtContractDate(minimumEnd)}. Staff can choose a later date.`,
      });
    }
    // Section 2.2 ends every agreement 11 months after the Rental Start Date. This is the
    // one validator for preview, send, auto-send and resend, so no path can send a later end.
    const latestEnd = maxRentalEndIso(startDate);
    if (rentalEndPastCap(startDate, endDate) && latestEnd) {
      blockers.push({
        field: "contract_end_date",
        label: RENTAL_END_PAST_CAP_ERROR,
        why: `The scheduled end date can be no later than ${fmtContractDate(latestEnd)}. After that, a new agreement is signed.`,
      });
    }
  }
  // ---- Agreement Readiness: every value the contract renders must be real.
  // No placeholders, no defaults — a blank here would print "__________" in a
  // document someone signs. This is the ONE validator: preview, send, the
  // approval auto-send and resend all go through it.
  const pay = { tab: "payments" as const };
  if (!hasLastName(app.full_name))
    blockers.push({ field: "driver_name", label: ADD_LAST_NAME_LABEL, why: ADD_LAST_NAME_WHY, fix: pay });
  if (!app.email)
    blockers.push({ field: "driver_email", label: "Driver email", why: "The signing link is emailed and the agreement prints it.", fix: pay });
  if (!String(app.phone ?? "").trim())
    blockers.push({ field: "driver_phone", label: "Driver phone", why: "The agreement prints the renter's phone number.", fix: pay });
  // Home Address is required before any agreement can be sent (v1.15: it is
  // the address for legal notices, including s. 812.155 demands).
  if (homeAddressMissing(app))
    blockers.push({ field: "driver_address", label: HOME_ADDRESS_LABEL, why: HOME_ADDRESS_WHY, fix: pay });
  // Licence: the contract prints number, issuing state and expiry, and limits
  // operation to the Renter — so all three identify the authorised driver, and
  // a licence that has expired by the start date cannot authorise anyone.
  if (!String(app.license_number ?? "").trim())
    blockers.push({ field: "license_number", label: "Driver licence number", why: "Identifies the only person allowed to drive the vehicle.", fix: pay });
  if (!String(app.license_state ?? "").trim())
    blockers.push({ field: "license_state", label: "Licence issuing state", why: "A licence number is only meaningful with its issuing state.", fix: pay });
  // The expiry prints as a contract date ("Jun 1, 2029"), like every other
  // date in the agreement. It is a date-only value, so it is formatted from
  // its own fields and never shifts a day; one that is not a calendar date
  // prints nothing and blocks, rather than printing raw text or a guess.
  const licenceExpiry = fmtContractDateOnly(app.license_expiration);
  if (!app.license_expiration)
    blockers.push({ field: "license_expiration", label: "Licence expiry date", why: "The agreement prints it, and shows the licence is valid for the rental.", fix: pay });
  else if (!licenceExpiry)
    blockers.push({ field: "license_expiration", label: "A valid licence expiry date", why: "The recorded licence expiry is not a calendar date. Enter the date printed on the licence.", fix: pay });
  else if (startDate && String(app.license_expiration) < String(startDate))
    blockers.push({ field: "license_expiration", label: "A licence valid on the start date", why: `The licence expires ${app.license_expiration}, before the rental starts ${startDate}.`, fix: pay });

  let vehicle: any = null;
  // No override: the application vehicle, exactly as before. An override is
  // accepted only when the server finds it is the active rental's current
  // vehicle, or, for a vehicle swap agreement, the replacement car that this
  // active rental's swap names (swapVehicleForAgreement). That is the car the
  // agreement names.
  const namedVehicleId = vehicleId
    ? swap
      ? await swapVehicleForAgreement(admin, applicationId, vehicleId, swap)
      : await rentalVehicleForAgreement(admin, applicationId, vehicleId)
    : ((app.vehicle_id as string | null) ?? null);
  if (startDate && namedVehicleId) {
    // A start before the car's available_from is refused on preview and send.
    const { availableFromStartRefusal } = await import("@/lib/available-from.server");
    const refusal = await availableFromStartRefusal(admin, namedVehicleId, String(startDate).slice(0, 10));
    if (refusal) {
      blockers.push({
        field: "contract_start_date",
        label: "Start Date On Or After Available From",
        why: `The agreement would start ${fmtContractDate(String(startDate).slice(0, 10))}, before the car's ${refusal}.`,
      });
    }
  }
  if (namedVehicleId) {
    const { data: v } = await admin
      .from("vehicles")
      .select("id,year,make,model,trim,color,vin,unit_number,weekly_rate,deposit,license_plate,plate_state")
      .eq("id", namedVehicleId)
      .maybeSingle();
    vehicle = v ?? null;
    if (vehicle && details) {
      Object.assign(vehicle, {
        color: details.vehicleColor,
        vin: details.vehicleVin,
        license_plate: details.licensePlate,
      });
    }
  }
  if (!vehicle) {
    blockers.push({ field: "vehicle", label: "Vehicle assignment", why: "Choose the vehicle this agreement covers.", fix: { tab: "rental" } });
  } else {
    const vfix = { vehicleId: vehicle.id as string };
    const { checkVin } = await import("@/lib/vin");
    if (!details?.vehicleDescription.trim() && (!vehicle.year || !vehicle.make || !vehicle.model))
      blockers.push({ field: "vehicle", label: "Vehicle year, make and model", why: "The agreement describes the vehicle.", fix: vfix });
    if (!vehicle.vin)
      blockers.push({ field: "vehicle_vin", label: "VIN", why: "The agreement identifies the vehicle by VIN.", fix: vfix });
    else if (!checkVin(String(vehicle.vin)).formatValid)
      blockers.push({ field: "vehicle_vin", label: "A valid 17-character VIN", why: `"${vehicle.vin}" is not a valid VIN.`, fix: vfix });
    if (!String(vehicle.color ?? "").trim())
      blockers.push({ field: "vehicle_color", label: "Vehicle colour", why: "The agreement prints the vehicle's colour.", fix: vfix });
  }

  // weekly_rent may be the last agreement's charge total (rent + drivers +
  // Damage Waiver). Start this prepare from the stored base instead, so those
  // amounts are added once. A sent agreement is not rewritten.
  const { prepareBaseRent, moneyNumber: asMoney } = await import("@/lib/agreement-prep");
  const { previousPrepareBase } = await import("@/lib/agreement-weekly.server");
  const previous = await previousPrepareBase(admin, applicationId);
  const starting = prepareBaseRent({
    entered: asMoney(app.weekly_rent),
    vehicleWeekly: asMoney(vehicle?.weekly_rate),
    vehicleChanged: !!(previous?.vehicleId && namedVehicleId && previous.vehicleId !== namedVehicleId),
    previous,
  });
  if (starting != null && starting > 0) app.weekly_rent = starting;

  const weekly = app.weekly_rent ?? vehicle?.weekly_rate;
  if (!(Number(weekly) > 0))
    blockers.push({ field: "weekly_rate", label: "Weekly rate", why: "The agreement states the weekly rent.", fix: pay });
  const deposit = app.deposit_amount ?? vehicle?.deposit;
  if (deposit == null || !Number.isFinite(Number(deposit)) || Number(deposit) < 0)
    blockers.push({ field: "deposit_amount", label: "Security deposit (enter 0 if none)", why: "The agreement states the deposit.", fix: pay });

  let marketName: string | null = null;
  if (app.market_id) {
    const { data: m } = await admin
      .from("markets")
      .select("name,state")
      .eq("id", app.market_id)
      .maybeSingle();
    marketName = m ? [m.name, m.state].filter(Boolean).join(", ") : null;
  }

  const { getCompanyIdentity } = await import("@/lib/company-identity.server");
  const company = await getCompanyIdentity(admin);
  const data: MergeData = {
    ...COMPANY_DEFAULTS,
    ...company.merge,
    driver_name: app.full_name ?? "",
    driver_email: app.email ?? "",
    driver_phone: app.phone ?? "",
    driver_address: formatHomeAddress(app),
    license_number: app.license_number ?? "",
    license_state: app.license_state ?? "",
    license_expiration: licenceExpiry,
    vehicle: details?.vehicleDescription ?? (vehicle
      ? [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(" ")
      : ""),
    vehicle_color: vehicle?.color ?? "",
    // The real VIN, never a stand-in. (This used to print the first 8
    // characters of our internal record id under the heading "VIN".)
    vehicle_vin: vehicle?.vin ? String(vehicle.vin).toUpperCase() : "",
    weekly_rate: money(weekly),
    deposit_amount: deposit != null && Number(deposit) === 0 ? "$0" : money(deposit),
    start_date: startDate ? fmtContractDate(startDate) : "",
    return_date: endDate ? fmtContractDate(endDate) : "",
    // v1.6 fields — real records only; empty values block a template that uses them.
    // RRA-000001 numbers are assigned only when the agreement record is created
    // (pending migration); previews print this placeholder so regenerating a
    // preview never consumes a number.
    agreement_number: AGREEMENT_NUMBER_PLACEHOLDER,
    driver_dob: app.dob ? fmtContractDate(app.dob) : "",
    license_plate: vehicle?.license_plate
      ? [String(vehicle.license_plate).toUpperCase(), vehicle.plate_state].filter(Boolean).join(" / ")
      : "",
    card_on_file: details?.cardOnFile ?? (app.card_last4 ? `${app.card_brand ? String(app.card_brand).toUpperCase() : "Card"} ending ${app.card_last4}` : ""),
    // Not stored anywhere yet: entered by staff in Driver Agreement Preparation.
    additional_drivers: "",
    // "If Any" rows: say plainly that nothing is on file rather than leave a blank.
    insurance_carrier: String(app.insurance_carrier ?? "").trim() || "None on file",
    insurance_policy: String(app.insurance_policy_number ?? "").trim() || "None on file",
    min_term_end: "",
    market: marketName ?? [app.city, app.state].filter(Boolean).join(", "),
    // The execution date is the business (Eastern) calendar day, not the
    // server's UTC one: it is part of the preview fingerprint, so a UTC day
    // flipping at 8pm EDT made an evening preview refuse to Send.
    today: fmtContractDate(new Date()),
  };
  // The rendered start_date above is for the human. Calculations get the real
  // value: reading the formatted string back is what broke min_term_end and
  // the additional-driver licence check when the display format changed.
  const editorValues = {
    driverName: String(app.full_name ?? ""),
    driverEmail: String(app.email ?? ""),
    driverPhone: String(app.phone ?? ""),
    address: String(app.address ?? ""),
    city: String(app.city ?? ""),
    state: String(app.state ?? ""),
    zip: String(app.zip ?? ""),
    dob: String(app.dob ?? ""),
    licenseNumber: String(app.license_number ?? ""),
    licenseState: String(app.license_state ?? ""),
    licenseExpiration: String(app.license_expiration ?? ""),
    vehicleDescription: data.vehicle,
    vehicleColor: String(vehicle?.color ?? ""),
    vehicleVin: String(vehicle?.vin ?? ""),
    licensePlate: String(vehicle?.license_plate ?? ""),
    startDate: startDate ?? "",
    endDate: endDate ?? "",
    weeklyRate: weekly == null ? "" : String(weekly),
    cardOnFile: data.card_on_file,
    insuranceCarrier: String(app.insurance_carrier ?? ""),
    insurancePolicy: String(app.insurance_policy_number ?? ""),
  };
  return { data, app, vehicle, blockers, startIso: startDate ?? null, namedVehicleId, editorValues };
}

/** The only vehicle an override may name: the active rental's current car. */
async function rentalVehicleForAgreement(admin: any, applicationId: string, vehicleId: string): Promise<string> {
  const { data: rental, error } = await admin
    .from("rentals")
    .select("vehicle_id")
    .eq("application_id", applicationId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!rental?.vehicle_id || rental.vehicle_id !== vehicleId) {
    throw new Error("The agreement vehicle must be the rental's current vehicle.");
  }
  return rental.vehicle_id as string;
}

/**
 * The only vehicle a swap agreement may name: a car other than the active
 * rental's current one that is Available and not archived. At send the swap
 * row must already exist (pending_signature) for this rental and car.
 */
async function swapVehicleForAgreement(admin: any, applicationId: string, vehicleId: string, swap: AgreementSwapRender): Promise<string> {
  const { data: rental, error } = await admin
    .from("rentals")
    .select("id,vehicle_id,status")
    .eq("application_id", applicationId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!rental || rental.id !== swap.rentalId) throw new Error("A swap agreement needs this renter's active rental.");
  if (rental.vehicle_id === vehicleId || rental.vehicle_id !== swap.fromVehicleId) throw new Error("The swap agreement must name a different car than the rental's current one.");
  const { data: v, error: vErr } = await admin.from("vehicles").select("id,status,archived_at").eq("id", vehicleId).maybeSingle();
  if (vErr) throw new Error(vErr.message);
  if (!v || v.archived_at) throw new Error("The replacement car must be Available.");
  if (v.status !== "available") {
    // A future-dated car (Available: Tue, Jan 5) may be named on a swap agreement now.
    const { isFutureAssignable } = await import("@/lib/future-assign");
    const { loadAssignVehicle } = await import("@/lib/future-assign.server");
    const dated = await loadAssignVehicle(admin, vehicleId).catch(() => null);
    if (!dated || !isFutureAssignable(dated)) throw new Error("The replacement car must be Available.");
  }
  if (swap.swapId) {
    const { VEHICLE_SWAPS_TABLE } = await import("@/lib/vehicle-swap");
    const { data: row, error: sErr } = await admin.from(VEHICLE_SWAPS_TABLE).select("id,rental_id,to_vehicle_id,from_vehicle_id,status").eq("id", swap.swapId).maybeSingle();
    if (sErr) throw new Error(sErr.message);
    if (!row || row.rental_id !== rental.id || row.to_vehicle_id !== vehicleId || row.from_vehicle_id !== rental.vehicle_id || row.status !== "pending_signature")
      throw new Error("The swap agreement does not match an open swap for this rental.");
  }
  return vehicleId;
}

/** Title every rental agreement row carries (agreements.title column default). */
const AGREEMENT_TITLE = "Vehicle Rental Agreement";

export type TemplateMeta = {
  id: string | null;
  /** Library family key (e.g. "insurance_required"); absent for the legacy single template. */
  key?: string;
  name: string;
  version: number;
  /** draft | approved | retired — "draft" for the in-code baseline. */
  approvalStatus: string;
  label: string;
  effectiveDate: string | null;
  approvedAt: string | null;
  /** True once the versioning migration exists (approval_status column present). */
  versioningActive: boolean;
  /** True once the Phase A columns exist (Owner can save/approve/retire). */
  schemaReady: boolean;
};

/**
 * The template a send would use. Reads `*` so it works both before and after
 * the versioning migration. Before it, there is no saved row and the in-code
 * wording is the Draft v1 baseline; after it, the newest APPROVED version is
 * used, falling back to the newest draft (which send then refuses).
 */
export async function activeTemplate(admin: any): Promise<{ body: string; meta: TemplateMeta }> {
  const { data: rows } = await admin
    .from("agreement_templates")
    .select("*")
    .order("version", { ascending: false })
    .limit(20);
  const list = (rows ?? []) as any[];
  const hasVersioning = list.some((r) => "approval_status" in r);
  const approved = hasVersioning ? list.find((r) => r.approval_status === "approved") ?? null : null;
  // Staged rollout: approval enforcement is ON only when the Owner explicitly
  // switched it on (app_settings.esign_template_enforcement.enabled) AND an
  // approved version exists. The migration alone never changes what is sent.
  let switchOn = false;
  try {
    const { data: s } = await admin.from("app_settings").select("value").eq("key", "esign_template_enforcement").maybeSingle();
    switchOn = (s?.value as any)?.enabled === true;
  } catch { switchOn = false; }
  const versioningActive = hasVersioning && switchOn && !!approved;
  const pick = versioningActive
    ? approved
    : list.find((r) => r.is_active) ?? null;
  if (!pick) {
    return {
      body: DEFAULT_AGREEMENT_BODY,
      meta: {
        id: null, name: "Rental Agreement", version: 1, approvalStatus: "draft",
        label: "Draft v1 — Legal Review Required", effectiveDate: null, approvedAt: null, versioningActive, schemaReady: hasVersioning,
      },
    };
  }
  const status = hasVersioning ? String(pick.approval_status ?? "draft") : "draft";
  return {
    body: String(pick.body),
    meta: {
      id: pick.id, name: pick.name ?? "Rental Agreement", version: Number(pick.version ?? 1),
      approvalStatus: status,
      label: status === "approved" ? `Approved v${pick.version}` : `Draft v${pick.version} — Legal Review Required`,
      effectiveDate: pick.effective_date ?? null, approvedAt: pick.approved_at ?? null, versioningActive, schemaReady: hasVersioning,
    },
  };
}

/** Back-compat for callers that only need id + body. */
async function activeTemplateBody(admin: any): Promise<{ id: string | null; body: string }> {
  const t = await activeTemplate(admin);
  return { id: t.meta.id, body: t.body };
}

/**
 * Server-validated snapshot of what staff reviewed: template identity and the
 * exact rendered text + every merge value. Any change to driver, vehicle,
 * dates, rate, deposit, template or wording changes it, and Send refuses.
 */
async function agreementFingerprint(meta: TemplateMeta, body: string, merge: MergeData): Promise<string> {
  const { sha256Hex } = await import("@/lib/esign-pdf.server");
  const sorted = Object.fromEntries(Object.keys(merge).sort().map((k) => [k, merge[k]]));
  // Library templates add their key, so switching templates always changes the
  // fingerprint; existing (keyless) fingerprints are unchanged.
  const base = { t: AGREEMENT_TITLE, tid: meta.id, tv: meta.version, ts: meta.approvalStatus, body, merge: sorted };
  return sha256Hex(JSON.stringify(meta.key ? { ...base, tk: meta.key } : base));
}

/**
 * Template evidence persisted into agreements.metadata when an agreement is
 * issued: the family key, the label staff saw, the version, where the wording
 * came from, and the SHA-256 fingerprint of the preview Send matched (for an
 * approval auto-send, the fingerprint of the text the server rendered).
 *
 * Exported for scripts/esign-signing-fixes.test.mjs. Not printed on the
 * signing certificate: that renderer is pinned (esign-pdf.server.ts).
 */
export type TemplateEvidence = {
  template_key: string | null;
  template_label: string;
  template_version: number;
  preview_fingerprint: string;
  template_source: "library" | "saved_template" | "built_in_default";
};
export function templateEvidence(meta: TemplateMeta, fingerprint: string, fromLibrary: boolean): TemplateEvidence {
  return {
    template_key: meta.key ?? null,
    template_label: meta.label,
    template_version: meta.version,
    preview_fingerprint: fingerprint,
    template_source: fromLibrary ? "library" : meta.id ? "saved_template" : "built_in_default",
  };
}

/** Once versioning is active, only an Owner-approved template can be sent. */
function templateSendRefusal(meta: TemplateMeta): string | null {
  // Retired families (v1.10, v1.10.2) stay previewable but are never sent.
  const retired = meta.key ? libraryTemplate(meta.key)?.retired : undefined;
  if (retired) return `${meta.label} is retired, so it cannot be sent. ${retired.reason}`;
  if (meta.key && meta.approvalStatus !== "approved")
    return `${meta.label} is not approved, so it cannot be sent. The Admin approves it in the Agreement Template Library after legal review.`;
  if (meta.versioningActive && meta.approvalStatus !== "approved")
    return `The agreement template (${meta.label}) has not been approved by the Admin, so it cannot be sent.`;
  return null;
}

/**
 * The agreement new sends use when no saved template is active: v1.23
 * (Insurance Included; agreement-library.ts DEFAULT_LIBRARY_KEY). Signed
 * agreements keep the text they were signed with.
 */
export { DEFAULT_LIBRARY_KEY, OWNER_APPROVED_LIBRARY };

/** A built-in library template: an unapproved draft unless the Owner approved the family for sending. */
function libraryAsActive(lib: LibraryTemplate): { body: string; meta: TemplateMeta } {
  const ok = OWNER_APPROVED_LIBRARY[lib.key];
  return {
    body: lib.body,
    meta: {
      id: null, key: lib.key, name: lib.name, version: 1, approvalStatus: ok ? "approved" : "draft",
      label: ok ? `${lib.name} v${lib.displayVersion} — Admin Approved ${ok.at}` : `${lib.name} v${lib.displayVersion} — ${DRAFT_STATUS_LABEL}`,
      effectiveDate: ok ? ok.at : null, approvedAt: ok ? ok.at : null, versioningActive: false, schemaReady: false,
    },
  };
}

/** Library template with the Owner's latest saved draft values (still unapproved). */
async function libraryWithDraft(admin: any, lib: LibraryTemplate) {
  const { loadLibraryDraft } = await import("@/lib/agreement-templates.functions");
  const last = (await loadLibraryDraft(admin, lib.key)).at(-1);
  const t = libraryAsActive(lib);
  if (!last) return t;
  return { body: writeTerms(lib.source, last.terms), meta: { ...t.meta, version: last.n + 1, label: `${t.meta.label} (Draft Values #${last.n})` } };
}

/** Standard choices for a v1.14 send nobody prepared by hand. */
async function autoSendPrep(admin: any, applicationId: string): Promise<AgreementPrep> {
  const { withAutoSendDefaults } = await import("@/lib/agreement-prep");
  const { loadReservationFeeSettings } = await import("@/lib/reservation-fee-core.server");
  const fee = await loadReservationFeeSettings(admin);
  const { data: app } = await admin.from("applications").select("deposit_amount,vehicle_id").eq("id", applicationId).maybeSingle();
  let dep = app?.deposit_amount == null ? null : Number(app.deposit_amount);
  if (dep == null && app?.vehicle_id) {
    const { data: v } = await admin.from("vehicles").select("deposit").eq("id", app.vehicle_id).maybeSingle();
    dep = v?.deposit == null ? null : Number(v.deposit);
  }
  return withAutoSendDefaults({
    drivers: { mode: "none", list: [] },
    reservation: fee.enabled ? { mode: "required", amount: fee.amount } : { mode: "not_required", amount: null },
    deposit: dep != null && dep > 0 ? { mode: "required", amount: dep, reason: "" } : { mode: "none", amount: null, reason: "" },
  });
}

/**
 * v1.14 "Vehicle Owner (as shown on the registration)" when staff did not type
 * one: the vehicle partner's name for a partner car, otherwise REAL RENTALS'
 * legal name (Settings -> Company). Staff can always type the exact name.
 */
async function registeredOwnerFallback(admin: any, vehicleId: string | null, companyName: string): Promise<string> {
  if (vehicleId) {
    const { data: v } = await admin.from("vehicles").select("partner_id").eq("id", vehicleId).maybeSingle();
    if (v?.partner_id) {
      const { data: p } = await admin.from("partners").select("name").eq("id", v.partner_id).maybeSingle();
      if (String(p?.name ?? "").trim()) return String(p.name).trim();
    }
  }
  return companyName.trim();
}

/** Insurance Required templates: carrier/policy on file AND a staff verification. */
function insuranceBlockers(data: MergeData, blockers: AgreementBlocker[]) {
  const none = (v: unknown) => { const s = String(v ?? "").trim(); return !s || s === "None on file"; };
  const pay = { tab: "payments" as const };
  if (none(data.insurance_carrier)) blockers.push({ field: "insurance_carrier", label: "Renter's insurance carrier", why: "The Insurance Required agreement prints the renter's carrier.", fix: pay });
  if (none(data.insurance_policy)) blockers.push({ field: "insurance_policy", label: "Insurance policy number", why: "The Insurance Required agreement prints the policy number.", fix: pay });
  // An uploaded card is never treated as verified. Staff verification (who,
  // when, coverage dates) needs the insurance-verification table, which is
  // part of the pending template database update.
  blockers.push({ field: "insurance_verification", label: "Insurance verified by staff", why: "Coverage must be verified by a staff member (carrier contacted, coverage dates confirmed). An uploaded card alone does not count. Recording verification arrives with the template database update." });
}

/**
 * Designed (v1.6) templates print more fields than the legacy wording. Every
 * {{field}} the template actually uses must have a real value before sending;
 * pickup/return fields are literal "To Be Completed" text in the template, so
 * they never block and are never shown as already completed.
 */
// Exported for scripts/contract-min-term.test.mjs: this is the function the
// display-format regression actually broke, so the test exercises it rather
// than only the arithmetic helper underneath it.
export function templateFieldBlockers(tplBody: string, data: MergeData, blockers: AgreementBlocker[], vehicle: any, app: any, startIso: string | null) {
  const used = new Set([...resolveTerms(tplBody).matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase()));
  const terms = readTerms(tplBody) ?? {};
  if (used.has("min_term_end")) {
    void app;
    // From the real start date. Null leaves the field blank, which is what
    // makes the "Minimum-term end date" blocker below fire rather than a
    // contract printing a date nobody computed.
    const endIso = minTermEndIso(startIso, minTermWeeks(terms.min_term_weeks));
    if (endIso) data.min_term_end = fmtContractDate(endIso);
  }
  const pay = { tab: "payments" as const };
  const vfix = vehicle ? { vehicleId: vehicle.id as string } : { tab: "rental" as const };
  const need: Record<string, Omit<AgreementBlocker, "field">> = {
    driver_dob: { label: "Driver date of birth", why: "The v1.6 agreement prints the renter's date of birth.", fix: pay },
    license_plate: { label: "Vehicle license plate", why: "The v1.6 agreement identifies the vehicle by plate.", fix: vfix },
    // card_on_file is intentionally not here. A saved card is never required
    // to prepare or send (84b133ae added that block; 8fddb5db only filled the
    // row when a Reservation Fee was already required). Applicants sign first
    // and pay the Reservation Fee, which saves the card. Other renters pay by
    // another method and may have no card at all. The row is filled below so
    // the autopay clause still prints, and staff only see a note.
    min_term_end: { label: "Minimum-term end date", why: "Needs the contract start date and the template's minimum term (weeks).", fix: pay },
    damage_waiver: { label: "Damage Waiver: Accepted or Declined", why: "This agreement prints the renter's Damage Waiver choice, and the renter initials it. Ask the renter and record the answer under Payment & Damage Waiver." },
    payment_method: { label: "Payment method", why: "This agreement prints how the renter will pay rent. Choose it under Payment & Damage Waiver." },
    payment_amount: { label: "Payment Schedule (Weekly or Every 4 Weeks)", why: "The amount due each payment is calculated from the weekly rate, each approved Additional Driver, the Damage Waiver choice and the payment schedule. Choose all three." },
    balance_due: { label: "Balance Due At Pickup", why: "Calculated as the first payment less the Reservation Fee. The first payment includes each approved Additional Driver and the Damage Waiver when it is accepted." },
    vehicle_owner: { label: "Owner as shown on the registration", why: "This agreement names the registered owner of the vehicle. Enter the name exactly as printed on the registration." },
    additional_drivers: { label: "Approved additional drivers (or None)", why: "The team must state the approved additional drivers. This entry arrives with Driver Agreement Preparation; nothing is assumed until then." },
  };
  for (const [k, b] of Object.entries(need)) {
    if (used.has(k) && !String(data[k] ?? "").trim() && !blockers.some((x) => x.field === k)) blockers.push({ field: k, ...b });
  }
  // A deposit on file must not sit under wording that says there is none.
  const dep = Number(String(data.deposit_amount ?? "").replace(/[^0-9.]/g, ""));
  if (dep > 0 && /no security deposit/i.test(String(terms.deposit_clause ?? "") + String(terms.deposit_ack ?? "")))
    blockers.push({ field: "deposit_amount", label: "Deposit wording matching the deposit on file", why: `This driver has a ${data.deposit_amount} deposit, but the template's deposit clause says there is no security deposit. The Admin must approve deposit wording first.`, fix: pay });
}

/**
 * The ONE generation step for preview and send: readiness, template,
 * rendered text and fingerprint.
 */
function usesField(body: string, key: string): boolean {
  return new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "i").test(body);
}

/** An amended agreement: the proposed rate plus the notice printed at the top. */
export type AgreementAmendmentRender = {
  weeklyRate: number;
  notice: string;
  /** No-fee preparation (rental-amendment.ts amendmentPrep). Forced to no Reservation Fee / no deposit here too. */
  prep?: AgreementPrep;
  /** Library template family; the amendment flow passes the current default (AMENDMENT_TEMPLATE_KEY). */
  templateKey?: string;
  /** A vehicle swap agreement (vehicle-swap.server.ts): names the replacement car, same rent. */
  swap?: AgreementSwapRender;
};

/** What a swap agreement is checked against (swapVehicleForAgreement). swapId is null for a preview. */
export type AgreementSwapRender = { rentalId: string; swapId: string | null; fromVehicleId: string };

async function prepareAgreement(admin: any, applicationId: string, prep?: AgreementPrep, templateKey?: string, vehicleId?: string, amendment?: AgreementAmendmentRender) {
  // An amendment renders only with its own forced no-fee preparation and template.
  if (amendment) {
    const { forceNoFee } = await import("@/lib/rental-amendment");
    prep = amendment.prep ? forceNoFee(amendment.prep) : undefined;
    templateKey = amendment.templateKey ?? templateKey;
  }
  // No template named: a saved, active template wins; otherwise the default (v1.20).
  let key = templateKey;
  let saved: { body: string; meta: TemplateMeta } | null = null;
  if (!key) {
    const active = await activeTemplate(admin);
    if (active.meta.id || active.meta.versioningActive) saved = active;
    else key = DEFAULT_LIBRARY_KEY;
  }
  const lib = key ? libraryTemplate(key) : null;
  if (key && !lib) throw new Error("Unknown agreement template.");
  // A v1.14 send nobody prepared by hand (approval auto-send, FLEET's check)
  // gets the standard choices: the Reservation Fee when its switch is on, no
  // additional drivers, the deposit on file, no Damage Waiver, weekly card autopay.
  // Never for an amendment: it carries its own no-fee preparation.
  if (!prep && !amendment && lib?.key === DEFAULT_LIBRARY_KEY) prep = await autoSendPrep(admin, applicationId);
  const built = await buildMergeData(admin, applicationId, vehicleId, prep, amendment?.weeklyRate, amendment?.swap);
  if (!amendment) {
    // Multi-assign until paid: other unpaid agreements on this car never
    // block; a car another renter is renting or already paid to reserve does.
    const { rentedVehicleAgreementBlocker, reservedVehicleAgreementBlocker } = await import("@/lib/rented-vehicle-agreements.server");
    const carInput = {
      applicationId,
      vehicleId: built.namedVehicleId ?? (built.app?.vehicle_id as string | null) ?? vehicleId ?? null,
    };
    const [rented, reserved] = await Promise.all([
      rentedVehicleAgreementBlocker(admin, carInput),
      reservedVehicleAgreementBlocker(admin, carInput),
    ]);
    if (rented) built.blockers.push({ field: "vehicle_id", label: "Vehicle Already Rented", why: rented });
    else if (reserved) built.blockers.push({ field: "vehicle_id", label: "Vehicle Already Reserved", why: reserved });
  }
  const tpl = lib ? await libraryWithDraft(admin, lib) : (saved as { body: string; meta: TemplateMeta });
  let tplBody = tpl.body;
  if (prep) {
    const terms = readTerms(tpl.body);
    // The real start date, not one recovered from the printed string — this is
    // what guards "an additional driver's licence must still be valid on the
    // start date", and it failed open while the display format had moved on.
    const r = applyPrep(prep, { startIso: built.startIso, depositClause: String(terms?.deposit_clause ?? "") });
    Object.assign(built.data, r.merge);
    // The staff deposit choice replaces the record-based deposit checks.
    for (let i = built.blockers.length - 1; i >= 0; i--) if (built.blockers[i].field === "deposit_amount") built.blockers.splice(i, 1);
    built.blockers.push(...r.blockers);
    // v1.10+ prints the entered Reservation Fee amount (or "None"), not checkboxes.
    // A saved template that prints Balance Due (v1.14) uses the same style.
    const amountStyle = lib?.reservationStyle === "amount" || usesField(tpl.body, "balance_due");
    // v1.14 money rows: amount due each payment and the balance due at pickup.
    let priceTerms: Record<string, string> = {};
    if (usesField(tpl.body, "balance_due") || usesField(tpl.body, "payment_amount")) {
      const { paymentRows, parseUsd, moneyNumber, BILLING_MERGE_KEY, DEFAULT_DRIVER_WEEKLY_FEE, DEFAULT_RESERVATION_FEE, driverFeeScheduleLine, usdText } = await import("@/lib/agreement-prep");
      let reservationDefault = DEFAULT_RESERVATION_FEE;
      try {
        const { loadReservationFeeSettings } = await import("@/lib/reservation-fee-core.server");
        const fee = await loadReservationFeeSettings(admin);
        if (fee.enabled && fee.amount > 0) reservationDefault = fee.amount;
      } catch { /* the $50 default */ }
      const templateDriver = parseUsd(terms?.fee_additional_driver);
      const rows = paymentRows(prep, {
        weeklyRate: parseUsd(built.data.weekly_rate),
        waiverFee: parseUsd(terms?.damage_waiver_fee),
        additionalDriverWeeklyFee: templateDriver != null && templateDriver >= 0 ? templateDriver : DEFAULT_DRIVER_WEEKLY_FEE,
        catalogWeeklyRate: moneyNumber(built.vehicle?.weekly_rate),
        defaults: {
          weekly: moneyNumber(built.vehicle?.weekly_rate),
          driverFee: templateDriver != null && templateDriver >= 0 ? templateDriver : DEFAULT_DRIVER_WEEKLY_FEE,
          waiver: parseUsd(terms?.damage_waiver_fee),
          reservation: reservationDefault,
        },
      });
      built.data.payment_amount = rows.payment_amount;
      built.data.balance_due = rows.balance_due;
      if (rows.billing) (built.data as Record<string, string>)[BILLING_MERGE_KEY] = JSON.stringify(rows.billing);
      if (rows.driverFeeNote) (built.data as Record<string, string>)._driver_fee_note = rows.driverFeeNote;
      built.blockers.push(...rows.blockers);
      if (rows.billing?.drivers?.length) {
        const line = driverFeeScheduleLine(rows.billing.drivers);
        if (line) priceTerms.fee_additional_driver = line;
      }
      if (prep.damageWaiver === "accepted" && rows.billing?.waiverWeekly != null) priceTerms.damage_waiver_fee = usdText(rows.billing.waiverWeekly);
    }
    const line = amountStyle
      ? (prep.reservation.mode === "required" && (prep.reservation.amount ?? 0) > 0
          ? `$${Number(prep.reservation.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : prep.reservation.mode === "paid" && (prep.reservation.amount ?? 0) > 0
          ? `$${Number(prep.reservation.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Paid)`
          : prep.reservation.mode === "not_applicable" ? "Not Applicable" : "None")
      : r.reservationLine;
    // v1.14 values with no record behind them yet.
    if (usesField(tpl.body, "vehicle_owner") && !String(built.data.vehicle_owner ?? "").trim())
      built.data.vehicle_owner = await registeredOwnerFallback(admin, built.namedVehicleId ?? (built.app?.vehicle_id as string | null) ?? null, String(built.data.company_name ?? ""));
    if (terms) tplBody = writeTerms(stripTerms(tpl.body), { ...terms, reservation_line: line, ...priceTerms });
  }
  // An updated agreement for an already-active rental: no Reservation Fee, no
  // new deposit and nothing due now. The renter already paid week 1, and the
  // new rate applies only to rent weeks billed after they sign.
  if (amendment) {
    const { AMENDMENT_NO_FEE_LINE, AMENDMENT_NO_DEPOSIT_LINE, AMENDMENT_NOTHING_DUE_LINE } = await import("@/lib/rental-amendment");
    // A vehicle swap prints no "deposit" wording at all (Dolmar t548u, Nov 21 2026);
    // a rate change keeps its line unchanged.
    built.data.deposit_amount = amendment.swap ? (await import("@/lib/vehicle-swap")).SWAP_DEPOSIT_FIELD_LINE : AMENDMENT_NO_DEPOSIT_LINE;
    for (let i = built.blockers.length - 1; i >= 0; i--) if (built.blockers[i].field === "deposit_amount") built.blockers.splice(i, 1);
    const terms = readTerms(tplBody);
    if (terms) tplBody = writeTerms(stripTerms(tplBody), { ...terms, reservation_line: AMENDMENT_NO_FEE_LINE });
    if (usesField(tplBody, "balance_due")) (built.data as any).balance_due = AMENDMENT_NOTHING_DUE_LINE;
    // Already-active rental with no saved card (e.g. week 1 paid by invoice):
    // the card is saved at the next payment, so print that instead of blocking
    // (Dolmar, t327s1775). Never charges or saves anything here.
    if (usesField(tplBody, "card_on_file") && !String(built.data.card_on_file ?? "").trim()) {
      const { AMENDMENT_CARD_NEXT_PAYMENT_LINE } = await import("@/lib/rental-amendment");
      built.data.card_on_file = AMENDMENT_CARD_NEXT_PAYMENT_LINE;
      for (let i = built.blockers.length - 1; i >= 0; i--) if (built.blockers[i].field === "card_on_file") built.blockers.splice(i, 1);
    }
  }
  // No saved card is normal. Fill the row so the autopay clause prints, and
  // tell staff with a note. This never joins blockers, so preview and send
  // both proceed (issueAgreement refuses only on blockers and blank fields).
  const notes: AgreementNote[] = [];
  if (!amendment && usesField(tplBody, "card_on_file") && !String(built.data.card_on_file ?? "").trim()) {
    const feeAmount = prep?.reservation.mode === "required" ? (prep.reservation.amount ?? 0) : 0;
    if (feeAmount > 0) {
      built.data.card_on_file = CARD_SAVED_WITH_RESERVATION_FEE;
      notes.push({
        field: "card_on_file",
        label: "Payment Card On File",
        why: `Card will be saved when the renter pays the ${feeDollars(feeAmount)} Reservation Fee.`,
      });
    } else {
      built.data.card_on_file = CARD_NOT_SAVED_YET;
      notes.push({
        field: "card_on_file",
        label: "Payment Card On File",
        why: "No card is saved yet. A card is not required to send this agreement.",
      });
    }
  }
  templateFieldBlockers(
    tplBody,
    built.data,
    built.blockers,
    built.vehicle,
    built.app,
    built.startIso,
  );
  if (lib?.insuranceRequired) insuranceBlockers(built.data, built.blockers);
  if (lib) {
    for (const k of missingTerms(readTerms(tplBody) ?? {}, stripTerms(tplBody)))
      built.blockers.push({ field: `term_${k}`, label: `Template value: ${ALL_TERM_FIELDS.find((f) => f.key === k)?.label ?? k}`, why: "This template leaves the value blank. The Admin sets it in the Agreement Template Library before the template can be approved." });
  }
  // Agreement numbers are assigned when the agreement is sent (issueAgreement);
  // the preview prints "Assigned When Sent".
  const numberingPending = false;
  let body = renderTemplate(tplBody, built.data);
  if (amendment) {
    const { insertAmendmentNotice } = await import("@/lib/rental-amendment");
    const { LAYOUT_MARKER } = await import("@/lib/agreement-layout");
    body = insertAmendmentNotice(body, amendment.notice, LAYOUT_MARKER);
  }
  if (/\[ \] Required: \$_+/.test(body))
    built.blockers.push({ field: "reservation_fee", label: "Reservation Fee marked Required or Not Required", why: "The agreement's Reservation Fee row still shows both unchecked boxes. Staff entry for this rental arrives with Driver Agreement Preparation." });
  const fingerprint = await agreementFingerprint(tpl.meta, body, built.data);
  const { getCompanyIdentity } = await import("@/lib/company-identity.server");
  const ci = await getCompanyIdentity(admin);
  const companyFallback = Object.entries(ci.fromSettings).filter(([, v]) => !v).map(([k]) => ({ field: k, value: String((built.data as any)[k] ?? "") }));
  return { ...built, tpl, body, fingerprint, companyMissing: ci.missing, companyFallback, numberingPending, notes };
}

// ---------------------------------------------------------------- admin reads

export const getAgreementTemplate = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    void actor;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const t = await activeTemplateBody(supabaseAdmin);
    return t;
  });

// Template wording changes go only through agreement-templates.functions.ts
// (saved as an unapproved Draft version that never changes what is sent).

export const listAgreements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<AgreementRow[]> => {
    const actor = await requireTierFor(context.userId, "manager");
    void actor;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("agreements")
      .select(
        "id,application_id,vehicle_id,title,body,status,source,sent_at,viewed_at,signed_at,voided_at,signer_name,signer_email,created_at,document_id,archive_status,archive_error,sha256,email_status,email_error,sms_status,sms_error,company_signer_name,company_signer_title",
      )
      .eq("application_id", data.applicationId)
      .order("created_at", { ascending: false });
    const list = (rows ?? []) as any[];
    const ids = list.map((r) => r.id);
    const byId = new Map<string, { at: string; label: string }[]>();
    if (ids.length) {
      const { data: events } = await supabaseAdmin
        .from("audit_log")
        .select("entity_id,action,created_at")
        .eq("entity_type", "esign_document")
        .in("entity_id", ids)
        .order("created_at", { ascending: true });
      for (const e of events ?? []) {
        const label = TIMELINE_LABELS[e.action as string];
        if (!label) continue;
        const arr = byId.get(e.entity_id as string) ?? [];
        arr.push({ at: e.created_at as string, label });
        byId.set(e.entity_id as string, arr);
      }
    }
    const signersById = new Map<string, AgreementRow["signers"]>();
    if (ids.length) {
      const { data: recipients } = await supabaseAdmin
        .from("esign_recipients")
        .select("id,document_id,name,email,role,status,signing_order,signed_at")
        .in("document_id", ids)
        .eq("role", "signer")
        .order("signing_order", { ascending: true });
      for (const recipient of recipients ?? []) {
        const listForDoc = signersById.get(recipient.document_id as string) ?? [];
        listForDoc.push({
          id: recipient.id as string,
          name: (recipient.name as string | null) ?? null,
          email: (recipient.email as string | null) ?? null,
          role: (recipient.role as string) ?? "signer",
          status: (recipient.status as string) ?? "",
          signing_order: Number(recipient.signing_order ?? 0),
          signed_at: (recipient.signed_at as string | null) ?? null,
        });
        signersById.set(recipient.document_id as string, listForDoc);
      }
    }
    // Agreement opens (t854u). null until the migration is applied: the card
    // then shows nothing rather than a false "Not Opened".
    const { loadAgreementOpens } = await import("@/lib/agreement-opens.server");
    const { opensFor } = await import("@/lib/agreement-opens");
    const opens = await loadAgreementOpens(supabaseAdmin, ids);
    return list.map((r) => ({
      ...r,
      timeline: byId.get(r.id) ?? [],
      signers: signersById.get(r.id) ?? [],
      opens: opensFor(opens, r.id),
    })) as AgreementRow[];
  });

async function finishPreview(admin: any, prep: Awaited<ReturnType<typeof prepareAgreement>>, namedVehicle: boolean) {
  const { data: merge, app, blockers, tpl } = prep;
    const missing = Object.entries(merge)
      .filter(([, v]) => !v || !String(v).trim())
      .map(([k]) => k);
    const refusal = templateSendRefusal(tpl.meta) ?? (prep.numberingPending ? NUMBERING_PENDING : null);
    let pdfBase64: string | null = null;
    // The document is withheld while anything blocks the send: blanks are
    // exactly what must not reach a signature.
    if (!blockers.length) {
      const { getCompanySigner } = await import("@/lib/esign.server");
      const company = await getCompanySigner(admin);
      const { renderPreviewPdf } = await import("@/lib/esign-pdf.server");
      const bytes = await renderPreviewPdf({
        title: AGREEMENT_TITLE,
        body: prep.body,
        fingerprint: prep.fingerprint,
        templateLabel: tpl.meta.label,
        companySignerName: company.name,
        companySignerTitle: company.title,
        generatedAt: new Date().toISOString(),
      });
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      pdfBase64 = btoa(bin);
    }
    return {
      body: prep.body,
      pdfBase64,
      fingerprint: blockers.length ? null : prep.fingerprint,
      template: tpl.meta,
      canSend: !blockers.length && !refusal,
      sendRefusal: refusal,
      companyMissing: prep.companyMissing,
      companyFallback: prep.companyFallback,
      merge,
      values: prep.editorValues,
      terms: readTerms(tpl.body),
      templateFields: [...new Set([...tpl.body.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)].map((x) => x[1].toLowerCase()))],
      missing,
      blockers,
      notes: prep.notes ?? [],
      vehicleId: namedVehicle ? prep.namedVehicleId : ((app.vehicle_id as string | null) ?? null),
      availableFrom: await (async () => {
        const { availableFromForVehicle } = await import("@/lib/available-from.server");
        return availableFromForVehicle(admin, namedVehicle ? prep.namedVehicleId : ((app.vehicle_id as string | null) ?? null));
      })(),
      email: (app.email as string | null) ?? null,
      name: (app.full_name as string | null) ?? null,
      generatedAt: new Date().toISOString(),
      // Lets the staff dialog start with the Reservation Fee the switch sets,
      // and mark an amount Edited against these defaults.
      ...await (async () => {
        let reservationFeeAuto = { enabled: false, amount: 0 };
        try {
          const { loadReservationFeeSettings } = await import("@/lib/reservation-fee-core.server");
          reservationFeeAuto = await loadReservationFeeSettings(admin);
        } catch { /* switch unread: the dialog uses $50 */ }
        const { parseUsd, moneyNumber, DEFAULT_DRIVER_WEEKLY_FEE, DEFAULT_RESERVATION_FEE } = await import("@/lib/agreement-prep");
        const termsNow = readTerms(tpl.body);
        const templateDriver = parseUsd(termsNow?.fee_additional_driver);
        // A Reservation Fee this applicant already paid (still uncredited): the
        // dialog starts on Already Paid with that amount.
        let reservationFeePaid: { amount: number } | null = null;
        try {
          if (prep.app?.id) {
            const { paidReservationFee } = await import("@/lib/reservation-fee-core.server");
            const paid = await paidReservationFee(admin, String(prep.app.id));
            if (paid && paid.amount > 0) reservationFeePaid = { amount: paid.amount };
          }
        } catch { /* unread: staff choose */ }
        return {
          reservationFeeAuto,
          reservationFeePaid,
          priceDefaults: {
            weeklyRent: moneyNumber(prep.vehicle?.weekly_rate),
            driverFee: templateDriver != null && templateDriver >= 0 ? templateDriver : DEFAULT_DRIVER_WEEKLY_FEE,
            damageWaiver: parseUsd(termsNow?.damage_waiver_fee),
            reservationFee: reservationFeeAuto.enabled && reservationFeeAuto.amount > 0 ? reservationFeeAuto.amount : DEFAULT_RESERVATION_FEE,
          },
          savedPrices: await (await import("@/lib/agreement-weekly.server")).previousPrepareBase(admin, prep.app?.id).then((row) => row?.saved ?? null).catch(() => null),
        };
      })(),
    };
}

export const previewAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid(), prep: PrepSchema.optional(), templateKey: z.enum(LIBRARY_KEYS).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    void actor;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const prep = await prepareAgreement(supabaseAdmin, data.applicationId, data.prep, data.templateKey);
    return finishPreview(supabaseAdmin, prep, false);
  });

/**
 * Staff preview of a vehicle swap agreement (vehicle-swap.server.ts checks the
 * swap switch, the rental and the replacement car first). Same generation
 * step as the send, so the fingerprint it returns is what Send must carry.
 */
export async function previewSwapAgreement(
  admin: any,
  applicationId: string,
  render: AgreementAmendmentRender & { vehicleId: string; swap: AgreementSwapRender },
) {
  const prep = await prepareAgreement(admin, applicationId, undefined, undefined, render.vehicleId, render);
  return finishPreview(admin, prep, true);
}

// ---------------------------------------------------------------- admin writes

/**
 * Build, store and email a rental agreement.
 *
 * Extracted from the sendAgreement server function so approval can send the
 * agreement automatically without going back through the HTTP layer. Not a
 * server function itself — callers are already authenticated and have done
 * their own staff check.
 */
export async function issueAgreement(
  admin: any,
  applicationId: string,
  opts: {
    fingerprint?: string;
    createdBy?: string | null;
    companyAck?: boolean;
    prep?: AgreementPrep;
    templateKey?: string;
    /** Updated agreement for an active rental (rental-amendment.server.ts). */
    amendment?: AgreementAmendmentRender & { vehicleId: string | null; rentalId: string; metadata: Record<string, unknown> };
  } = {},
): Promise<{ id: string; url: string; delivery: { email: string; sms: string; delivered: boolean } }> {
  // Same generation step as the preview — the stored text is re-rendered here
  // on the server, never taken from the browser. A vehicle override exists
  // only for an amendment: it names the active rental's own car (checked
  // server-side by rentalVehicleForAgreement) or, for a vehicle swap, the
  // replacement car of that rental's open swap (swapVehicleForAgreement).
  const amendment = opts.amendment;
  // An amendment never takes staff preparation from the caller (Reservation
  // Fee, deposit, edited details): it renders with its own no-fee preparation.
  if (amendment && opts.prep) throw new Error("An updated agreement for an active rental cannot carry a Reservation Fee, deposit or first payment.");
  const vehicleOverride = amendment ? (amendment.vehicleId ?? undefined) : undefined;
  const prep = await prepareAgreement(admin, applicationId, opts.prep, opts.templateKey, vehicleOverride, amendment);
  const { data: merge, app, blockers, tpl, body } = prep;
  const lib = tpl.meta.key ? libraryTemplate(tpl.meta.key) : null;
  if (!app.email) throw new Error("This driver has no email on file");
  // A contract with a guessed start date or a blank address is not a contract
  // worth sending, and an applicant who signs one has signed terms nobody
  // agreed with them.
  if (blockers.length)
    throw new Error(
      `This agreement is missing ${blockers.map((b) => b.label.toLowerCase()).join(" and ")}. ${blockers[0].why}`,
    );
  const refusal = templateSendRefusal(tpl.meta);
  if (refusal) throw new Error(refusal);
  if (prep.numberingPending) throw new Error(NUMBERING_PENDING);
  // Staff sends must match exactly what was previewed.
  if (opts.fingerprint !== undefined && opts.fingerprint !== prep.fingerprint)
    throw new Error(STALE_PREVIEW_REFUSAL);
  if (body.includes(BLANK)) throw new Error("The agreement still contains blank fields. Regenerate the preview.");
  // Staff sends with incomplete Settings → Company details need an explicit
  // acknowledgment (not a legal approval). Auto-send keeps today's behaviour.
  if (opts.fingerprint !== undefined && prep.companyMissing.length && opts.companyAck !== true)
    throw new Error(`Company details are incomplete (${prep.companyMissing.join(", ")}). Confirm you want to send with the current fallback values.`);

  // After the fingerprint matches, save only the blank or invalid driver and
  // vehicle fields the reviewed details filled. A failure here sends nothing.
  if (opts.prep?.details) {
    await persistReviewedGaps(admin, applicationId, opts.prep.details, vehicleOverride ? prep.namedVehicleId : null, opts.createdBy ?? null);
  }

  const token = randomToken();
  const tokenHash = await hashToken(token);
  const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

  const { getCompanySigner } = await import("@/lib/esign.server");
  const company = await getCompanySigner(admin);
  // The agreement number is assigned now, from the new row's id (no number
  // is consumed by previews): RRA-YYYYMMDD-XXXXXX.
  const agreementId = crypto.randomUUID();
  const agreementNumber = `RRA-${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).replace(/-/g, "")}-${agreementId.slice(0, 6).toUpperCase()}`;
  const numbered = body.split(AGREEMENT_NUMBER_PLACEHOLDER).join(agreementNumber);
  const numberedMerge = merge.agreement_number === AGREEMENT_NUMBER_PLACEHOLDER ? { ...merge, agreement_number: agreementNumber } : merge;
  const { data: row, error } = await admin
    .from("agreements")
    .insert({
      id: agreementId,
      source: "rental",
      company_signer_name: company.name,
      company_signer_title: company.title,
      application_id: applicationId,
      vehicle_id: vehicleOverride ? prep.namedVehicleId : (app.vehicle_id ?? null),
      template_id: tpl.meta.id,
      // Which wording this is, recorded with the row. template_id is null for
      // library families and for the in-code baseline, so without this a sent
      // agreement could not say which template version or preview it came
      // from. Written once, at insert; signing merges metadata.signature into
      // this object (esign.server.ts) and never replaces it.
      metadata: amendment
        ? { ...templateEvidence(tpl.meta, prep.fingerprint, Boolean(lib)), amendment: amendment.metadata }
        : templateEvidence(tpl.meta, prep.fingerprint, Boolean(lib)),
      ...(amendment ? { title: amendment.swap ? "Vehicle Swap Addendum To Rental Agreement" : "Rental Agreement (Amended)", rental_id: amendment.rentalId } : {}),
      body: numbered,
      merge_data: numberedMerge,
      status: "sent",
      token_hash: tokenHash,
      token_expires_at: expires,
      sent_at: new Date().toISOString(),
      signer_email: app.email,
      created_by: opts.createdBy ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  // The weekly amount billing charges (rent + Additional Driver fees + Damage
  // Waiver) is written here, on a new send only. The agreement row itself is
  // not updated again, and a resend does not come through here.
  if (!amendment) {
    const { recordAgreementWeeklyRate } = await import("@/lib/agreement-weekly.server");
    await recordAgreementWeeklyRate(admin, applicationId, numberedMerge as Record<string, unknown>, { amendment: false });
    if (prep.startIso) {
      const { syncContractStartDate } = await import("@/lib/rental-start-date.server");
      await syncContractStartDate(admin, applicationId, prep.startIso);
    }
  }
  // Agreements are prepared before the rental exists. Tie this one only to an
  // active rental. A pending, reserved, or on-hold rental leaves rental_id null
  // so activation can still count the signed agreement. The booking still shows
  // an unlinked agreement for the same person (booking-links.ts).
  if (!amendment) await (await import("@/lib/booking-links.server")).linkAgreementToLiveRental(admin, row.id as string);

  const { data: primaryRecipient, error: primaryRecipientError } = await admin.from("esign_recipients").insert({
    document_id: row.id,
    name: (app.full_name as string | null) ?? null,
    email: app.email,
    phone: (app.phone as string | null) ?? null,
    role: "signer",
    signing_order: 1,
    status: "sent",
    sent_at: new Date().toISOString(),
    token_hash: tokenHash,
    token_expires_at: expires,
  }).select("id").single();
  if (primaryRecipientError) throw new Error(primaryRecipientError.message);
  const { rememberSigningToken } = await import("@/lib/agreement-resend.server");
  await rememberSigningToken(admin, primaryRecipient?.id as string | undefined, token);
  if (!amendment) await attachAdditionalDriverSigners(admin, { agreementId: row.id as string, applicationId, primaryEmail: String(app.email), vehicle: merge.vehicle || null, expires });
  {
    const { logAudit } = await import("@/lib/audit.server");
    const actor = opts.createdBy ? await (await import("@/lib/roles.server")).getActor(opts.createdBy) : null;
    const what = amendment ? (amendment.swap ? "Vehicle swap rental agreement" : "Updated rental agreement (amendment)") : "Rental agreement";
    const meta = amendment ? { metadata: amendment.metadata } : {};
    await logAudit(actor, { action: "document.created", summary: `${what} created`, entityType: "esign_document", entityId: row.id as string, ...meta });
    await logAudit(actor, { action: "document.sent", summary: `${what} sent for signature`, entityType: "esign_document", entityId: row.id as string, ...meta });
  }

  const url = `${SITE_URL()}/sign/${token}`;
  const { deliverSigningLink } = await import("@/lib/esign.server");
  const delivery = await deliverSigningLink(admin, {
    id: row.id as string,
    url,
    email: app.email as string,
    phone: (app.phone as string | null) ?? null,
    name: (app.full_name as string | null) ?? null,
    vehicle: merge.vehicle || null,
    applicationId,
    actor: opts.createdBy ? await (await import("@/lib/roles.server")).getActor(opts.createdBy) : null,
  });

  return { id: row.id as string, url, delivery };
}

/** Each approved additional driver gets their own signing link. The agreement stays open until all of them sign. */
async function attachAdditionalDriverSigners(
  admin: any,
  args: { agreementId: string; applicationId: string; primaryEmail: string; vehicle: string | null; expires: string },
) {
  const { listAdditionalDrivers, additionalDriverDbMessage } = await import("@/lib/additional-drivers.server");
  let drivers: Awaited<ReturnType<typeof listAdditionalDrivers>> = [];
  try {
    drivers = await listAdditionalDrivers(admin, { applicationId: args.applicationId });
  } catch (e) {
    const known = additionalDriverDbMessage(e instanceof Error ? e.message : e);
    if (known) return;
    throw e;
  }
  const primary = args.primaryEmail.trim().toLowerCase();
  const extras = drivers.filter((d) => d.status === "approved" && !d.removedAt && d.email.trim() && d.email.trim().toLowerCase() !== primary);
  let order = 2;
  for (const driver of extras) {
    const token = randomToken();
    const tokenHash = await hashToken(token);
    const { data: extraRecipient, error } = await admin.from("esign_recipients").insert({
      document_id: args.agreementId,
      name: driver.name,
      email: driver.email.trim().toLowerCase(),
      phone: driver.phone || null,
      role: "signer",
      signing_order: order,
      status: "sent",
      sent_at: new Date().toISOString(),
      token_hash: tokenHash,
      token_expires_at: args.expires,
    }).select("id").single();
    if (error) throw new Error(error.message);
    const { rememberSigningToken } = await import("@/lib/agreement-resend.server");
    await rememberSigningToken(admin, extraRecipient?.id as string | undefined, token);
    order += 1;
    const url = `${SITE_URL()}/sign/${token}`;
    try {
      const { sendAgreementEmail } = await import("@/lib/email.server");
      await sendAgreementEmail({ to: driver.email.trim().toLowerCase(), firstName: driver.name, url, vehicle: args.vehicle });
      if (driver.smsConsent && driver.phone) {
        const { sendSms } = await import("@/lib/sms.server");
        await sendSms({ to: driver.phone, body: `REAL RENTALS: Good news, your rental agreement is ready to sign: ${url} Reply STOP to opt out.`, kind: "agreement_sent", applicationId: args.applicationId, requireConsent: false });
      }
    } catch (e) {
      console.error("[agreement] additional driver signing link failed", e);
    }
  }
}

const APPLICATION_FILL_COLUMNS = new Set([
  "full_name", "email", "phone", "address", "city", "state", "zip", "dob",
  "license_number", "license_state", "license_expiration", "weekly_rent",
  "contract_start_date", "contract_end_date", "insurance_carrier", "insurance_policy_number",
]);
const VEHICLE_FILL_COLUMNS = new Set(["vin", "color", "license_plate"]);

/** Writes reviewed gap-fills onto empty or invalid fields. Does not insert the agreement. */
async function persistReviewedGaps(
  admin: any,
  applicationId: string,
  details: AgreementDetails,
  namedVehicleId: string | null,
  actorId: string | null,
) {
  const { data: source } = await admin.from("applications").select("*").eq("id", applicationId).is("deleted_at", null).maybeSingle();
  if (!source) throw new Error("Application not found");
  const vehicleId = namedVehicleId || (source.vehicle_id as string | null) || null;
  let vehicle: Record<string, unknown> | null = null;
  if (vehicleId) {
    const { data } = await admin.from("vehicles").select("*").eq("id", vehicleId).is("archived_at", null).maybeSingle();
    vehicle = (data as Record<string, unknown> | null) ?? null;
  }
  const { data: openRental } = await admin
    .from("rentals")
    .select("id")
    .eq("application_id", applicationId)
    .is("end_date", null)
    .limit(1);
  const datesFromRental = Array.isArray(openRental) && openRental.length > 0;
  let staffConfirmedStart: string | null = null;
  try {
    const t = await admin.from("staff_terms_confirmations").select("start_date").eq("application_id", applicationId).order("clicked_at", { ascending: false }).limit(1);
    const v = t?.data?.[0]?.start_date;
    staffConfirmedStart = typeof v === "string" ? v.slice(0, 10) : null;
  } catch { /* optional table */ }
  const applied = recordFillsFromDetails(source as Record<string, unknown>, vehicle, details, {
    datesFromRental,
    startIso: (source.contract_start_date as string | null) ?? null,
    endIso: (source.contract_end_date as string | null) ?? null,
    staffConfirmedStart,
  });
  for (const fill of applied) {
    if (fill.table === "vehicles" && fill.column === "vin") {
      const { data: dup } = await admin.from("vehicles").select("id").eq("vin", fill.value).neq("id", fill.id).is("archived_at", null).limit(1);
      if (dup?.length) throw new Error("Another vehicle already has this VIN.");
    }
    if (fill.table === "vehicles" && fill.column === "license_plate") {
      const { data: dup } = await admin.from("vehicles").select("id").eq("license_plate", fill.value).neq("id", fill.id).is("archived_at", null).limit(1);
      if (dup?.length) throw new Error("Another vehicle already has this license plate.");
    }
  }
  const appPatch: Record<string, string | number> = {};
  const vehiclePatch: Record<string, string | number> = {};
  for (const fill of applied) {
    if (fill.table === "applications" && APPLICATION_FILL_COLUMNS.has(fill.column)) appPatch[fill.column] = fill.value;
    if (fill.table === "vehicles" && VEHICLE_FILL_COLUMNS.has(fill.column)) vehiclePatch[fill.column] = fill.value;
  }
  if (Object.keys(appPatch).length) {
    const { error } = await admin.from("applications").update(appPatch).eq("id", applicationId).is("deleted_at", null);
    if (error) throw new Error(error.message);
  }
  if (vehicle && Object.keys(vehiclePatch).length) {
    const { error } = await admin.from("vehicles").update(vehiclePatch).eq("id", vehicle.id).is("archived_at", null);
    if (error) throw new Error(error.message);
  }
  if (applied.length) {
    const { logAudit } = await import("@/lib/audit.server");
    const actor = actorId ? await (await import("@/lib/roles.server")).getActor(actorId) : null;
    await logAudit(actor, {
      action: "agreement.fields_saved",
      summary: "Blank or invalid driver and vehicle fields saved from the reviewed agreement",
      entityType: "application",
      entityId: applicationId,
      metadata: { fields: applied.map((f: AppliedFill) => `${f.table}.${f.column}`) },
    });
  }
}

/**
 * The terms an auto-sent agreement (issueAgreement without a preview) would
 * print for this applicant right now, plus everything that would stop it
 * sending. Read-only. FLEET's send (fleet-agreement.server.ts) compares these
 * with the terms the applicant confirmed before it calls issueAgreement.
 */
export async function agreementSendCheck(admin: any, applicationId: string): Promise<{
  blockers: { field: string; label: string; why: string }[];
  weeklyRate: number | null;
  /** The Reservation Fee the agreement prints and signing charges (0 = none). */
  reservationFee: number | null;
  deposit: number | null;
  startDate: string | null;
  vehicleId: string | null;
  vehicleLabel: string | null;
}> {
  const prep = await prepareAgreement(admin, applicationId);
  // Same source FLEET's send uses (fleet-agreement.server.ts termsPrep) and
  // the auto-send preparation: the reservation_fee_auto switch and amount.
  let reservationFee: number | null = null;
  try {
    const { loadReservationFeeSettings } = await import("@/lib/reservation-fee-core.server");
    const fee = await loadReservationFeeSettings(admin);
    reservationFee = fee.enabled ? fee.amount : 0;
  } catch { reservationFee = null; }
  const blockers = prep.blockers.map((b) => ({ field: b.field, label: b.label, why: b.why }));
  const refusal = templateSendRefusal(prep.tpl.meta) ?? (prep.numberingPending ? NUMBERING_PENDING : null);
  if (refusal) blockers.push({ field: "template", label: "Approved agreement template", why: refusal });
  if (!prep.app?.email) blockers.push({ field: "driver_email", label: "Driver email", why: "The signing link is emailed." });
  const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    blockers,
    weeklyRate: num(prep.app?.weekly_rent ?? prep.vehicle?.weekly_rate),
    reservationFee,
    deposit: num(prep.app?.deposit_amount ?? prep.vehicle?.deposit),
    startDate: prep.startIso,
    vehicleId: prep.namedVehicleId,
    vehicleLabel: prep.data.vehicle || null,
  };
}

/** Whether a rendered body prints a Reservation Fee amount above $0. */
const AMENDMENT_FEE_PRINTED = (body: string) => /Reservation Fee[^\n]{0,40}\$\s*[1-9]/i.test(body);

/**
 * What an amended agreement (active rental, new weekly rate) would print and
 * what would stop it sending. Read-only. Same generation step as the send.
 */
export async function amendmentSendCheck(
  admin: any,
  applicationId: string,
  amendment: AgreementAmendmentRender & { vehicleId: string | null },
): Promise<{ blockers: { field: string; label: string; why: string }[]; weeklyRate: number | null; vehicleLabel: string | null; body: string; merge: { deposit_amount: string; balance_due: string; reservation: boolean } }> {
  const prep = await prepareAgreement(admin, applicationId, undefined, undefined, amendment.vehicleId ?? undefined, amendment);
  const blockers = prep.blockers.map((b) => ({ field: b.field, label: b.label, why: b.why }));
  const refusal = templateSendRefusal(prep.tpl.meta) ?? (prep.numberingPending ? NUMBERING_PENDING : null);
  if (refusal) blockers.push({ field: "template", label: "Approved agreement template", why: refusal });
  if (!prep.app?.email) blockers.push({ field: "driver_email", label: "Driver email", why: "The signing link is emailed." });
  if (prep.body.includes(BLANK)) blockers.push({ field: "body", label: "Blank fields", why: "The agreement still contains blank fields." });
  // Belt and braces: an amended agreement must never print a fee or deposit due.
  if (/\[ \] Required:|\[x\] Required:|Reservation Fee:?\s*\$[1-9]/i.test(prep.body))
    blockers.push({ field: "reservation_fee", label: "No Reservation Fee on an updated agreement", why: "The template prints a Reservation Fee amount; an active rental's updated agreement must not." });
  const n = Number(prep.app?.weekly_rent);
  return { blockers, weeklyRate: Number.isFinite(n) && n > 0 ? n : null, vehicleLabel: prep.data.vehicle || null, body: prep.body, merge: { deposit_amount: String(prep.data.deposit_amount ?? ""), balance_due: String((prep.data as any).balance_due ?? ""), reservation: AMENDMENT_FEE_PRINTED(prep.body) } };
}

/**
 * Is there already an agreement this applicant can act on, for the current
 * (or new) rental?
 * Used to keep approval, Move Forward and FLEET from sending a second copy.
 *
 * Per rental (Dolmar, Dec 6 2026): a returning renter's signed agreement from
 * a past rental is history, not "already out". An agreement tied to a closed
 * rental, or created before the latest New Rental (returning-renter.ts), does
 * not count. If the scope cannot be read, every agreement counts, as before.
 */
export async function hasOpenOrSignedAgreement(
  admin: any,
  applicationId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("agreements")
    .select("id,metadata,rental_id,created_at,source,title,status,signed_at,voided_at")
    .eq("application_id", applicationId)
    .in("status", ["sent", "viewed", "signed"])
    .limit(50);
  const { isNoticeDocument } = await import("@/lib/unsigned-agreements");
  // First To Pay: a Car Taken agreement (someone else paid first) is not one
  // they can act on, so staff and FLEET can send an updated one for another car.
  // Notice documents (Insurance Cancellation, Lease Termination, standalone PDFs)
  // are not rental agreements and never block a send.
  const live = ((data ?? []) as AgreementScopeRow[]).filter((a) => !a?.metadata?.car_taken && !isNoticeDocument(a as any));
  if (!live.length) return false;
  const { currentRentalScope } = await import("@/lib/returning-renter.server");
  const scope = await currentRentalScope(admin, applicationId);
  return live.some((a) => agreementInCurrentRental(a, scope));
}

export const sendAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) =>
    z
      .object({
        applicationId: z.string().uuid(),
        // The fingerprint of the preview the staff member reviewed. There is
        // no free-text body any more: contract wording changes only through
        // the Owner's template.
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
        companyAck: z.boolean().optional(),
        prep: PrepSchema.optional(),
        templateKey: z.enum(LIBRARY_KEYS).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const res = await issueAgreement(supabaseAdmin, data.applicationId, {
      fingerprint: data.fingerprint,
      createdBy: context.userId,
      companyAck: data.companyAck,
      prep: data.prep,
      templateKey: data.templateKey,
    });
    if (data.companyAck) {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(actor as any, { action: "agreement.company_fallback_ack", summary: "Sent with incomplete company details (staff acknowledgment — not a legal approval)", entityType: "agreement", entityId: res.id, metadata: {} });
    }
    return res;
  });

/**
 * Retry Delivery and Resend are the same operation. Each signer keeps their
 * own link. A still-valid token is reused; an expired or revoked one is
 * reissued for that signer only. Signed signers are skipped. signerId limits
 * the send to one person. channels "email" sends no text.
 */
export const resendAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) =>
    z.object({
      agreementId: z.string().uuid(),
      signerId: z.string().uuid().optional(),
      channels: z.enum(["email", "email_and_sms"]).optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resendAgreementSigners, SignerResendError } = await import("@/lib/agreement-resend.server");
    try {
      const result = await resendAgreementSigners(supabaseAdmin, {
        agreementId: data.agreementId,
        signerId: data.signerId,
        channels: data.channels,
        actor,
        source: "staff",
        siteUrl: SITE_URL(),
        setStatusSent: true,
        statuses: ["draft", "sent", "viewed"],
      });
      return { ok: true as const, url: result.url, delivery: result.delivery, signers: result.signers };
    } catch (e) {
      if (e instanceof SignerResendError) throw new Error(e.message);
      throw e;
    }
  });

export const voidAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { voidDocument } = await import("@/lib/esign.server");
    const res = await voidDocument(supabaseAdmin, data.agreementId, actor);
    if (res === "signed" || res === "signing")
      throw new Error("This agreement has already been signed and cannot be voided");
    if (res === "invalid") throw new Error("Agreement not found");
    return { ok: true };
  });

export const retryAgreementArchive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const actor = await requireTierFor(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { retryArchive } = await import("@/lib/esign.server");
    const ok = await retryArchive(supabaseAdmin, data.agreementId, actor);
    if (!ok) throw new Error("Archiving failed again. The error is recorded on the agreement.");
    return { ok: true };
  });

/**
 * The completed PDF itself, served through our own server. The browser never
 * sees a storage hostname or path. Staff, or the renter it belongs to — RLS
 * on the caller's own client decides; an id they can't read is "not found".
 */
export const getAgreementPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ agreementId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { getActor, requireManager } = await import("@/lib/roles.server");
    if (await getActor(context.userId)) await requireManager(context.userId);
    const { data: ag } = await context.supabase
      .from("agreements")
      .select("id,status,document_id,archive_status")
      .eq("id", data.agreementId)
      .maybeSingle();
    if (!ag) throw new Error("Agreement not found");
    if (ag.status !== "signed") throw new Error("This agreement hasn't been signed yet");
    if (!ag.document_id || ag.archive_status !== "archived")
      throw new Error("The signed PDF hasn't been saved yet — use Retry to save it");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: doc } = await supabaseAdmin
      .from("documents")
      .select("storage_bucket,storage_path")
      .eq("id", ag.document_id)
      .maybeSingle();
    if (!doc) throw new Error("The signed PDF record is missing");
    const { data: file, error } = await supabaseAdmin.storage
      .from(doc.storage_bucket as string)
      .download(doc.storage_path as string);
    if (error || !file) throw new Error("The signed PDF could not be loaded from storage");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      base64: btoa(bin),
      contentType: "application/pdf" as const,
      fileName: `REAL-RENTALS-Rental-Agreement-${String(ag.id).slice(0, 8)}.pdf`,
    };
  });

/**
 * Staff sends an uploaded PDF for the renter to sign. The same Manager
 * check as sendAgreement. The flag is still read first so turning the
 * constant off stops the upload before any read.
 */
export const sendStandaloneDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, staffContactMiddleware])
  .inputValidator((d: unknown) =>
    z.object({
      applicationId: z.string().uuid(),
      title: z.string().trim().min(1).max(160),
      pdfBase64: z.string().min(20).max(28_000_000),
      fields: z.array(StandaloneFieldSchema).max(30),
      insurerEmail: z.string().trim().min(3).max(254),
      cc: z.array(z.string().trim().max(254)).max(8).optional(),
      copyRenter: z.boolean().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    if (!SEND_DOCUMENT_FOR_SIGNATURE_ENABLED) throw new Error("Send Document For Signature is turned off.");
    const actor = await requireTierFor(context.userId, "manager");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { createStandaloneDocument } = await import("@/lib/standalone-doc.server");
    return createStandaloneDocument(supabaseAdmin, { ...data, actor });
  });

// ------------------------------------------------------------- public signing

export type SigningView = {
  id: string;
  title: string;
  body: string;
  status: string;
  signer_name: string | null;
  signed_at: string | null;
  driver_name: string | null;
  company_signer_name: string;
  /** False when this signer already has text consent. The page renders no checkbox then. */
  sms_consent_needed: boolean;
  expired?: boolean;
  /** Another renter already paid to reserve (or is renting) this car: no signing form. */
  car_taken?: boolean;
  source?: string;
  source_pdf?: SourcePdfClient | null;
  /** Sent from Admin Documents to a named recipient: the signed copy goes to them and REAL RENTALS, not an insurer. */
  from_documents?: boolean;
} | null;

export const getAgreementByToken = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ token: z.string().min(20).max(200), session: z.string().max(200).optional() }).parse(d),
  )
  .handler(async ({ data }): Promise<SigningView> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const hash = await hashToken(data.token);
    let recipientName: string | null = null;
    let signerRecipientId: string | null = null;
    const { data: direct } = await supabaseAdmin
      .from("agreements")
      .select(
        "id,application_id,vehicle_id,title,body,status,signer_name,signed_at,merge_data,company_signer_name,token_expires_at,viewed_at,source,metadata",
      )
      .eq("token_hash", hash)
      .maybeSingle();
    let ag = direct;
    if (!ag) {
      const { data: recipient } = await supabaseAdmin
        .from("esign_recipients")
        .select("id,document_id,name,status,token_revoked_at,token_expires_at,signing_order")
        .eq("token_hash", hash)
        .eq("role", "signer")
        .maybeSingle();
      if (!recipient || recipient.token_revoked_at || recipient.status === "signed") return null;
      if (recipient.token_expires_at && new Date(recipient.token_expires_at as string).getTime() < Date.now()) {
        const { data: expiredDoc } = await supabaseAdmin.from("agreements").select("id,title,status,signer_name,signed_at,merge_data,company_signer_name").eq("id", recipient.document_id).maybeSingle();
        if (!expiredDoc) return null;
        const merge = (expiredDoc.merge_data ?? {}) as MergeData;
        return { id: expiredDoc.id as string, title: expiredDoc.title as string, body: "", status: expiredDoc.status as string, signer_name: expiredDoc.signer_name as string | null, signed_at: expiredDoc.signed_at as string | null, driver_name: recipient.name ?? merge.driver_name ?? null, company_signer_name: expiredDoc.company_signer_name as string, sms_consent_needed: false, expired: true };
      }
      const { data: doc } = await supabaseAdmin
        .from("agreements")
        .select("id,application_id,vehicle_id,title,body,status,signer_name,signed_at,merge_data,company_signer_name,token_expires_at,viewed_at,source,metadata")
        .eq("id", recipient.document_id)
        .maybeSingle();
      ag = doc;
      recipientName = (recipient.name as string | null) ?? null;
      signerRecipientId = recipient.id as string;
    }
    if (!ag) return null;
    // Owner agreements sign only at /owner-sign (owner wording and initials).
    if ((ag as { source?: string }).source === "owner") return null;
    const merge = (ag.merge_data ?? {}) as MergeData;
    const base = {
      id: ag.id as string,
      title: ag.title as string,
      body: "",
      status: ag.status as string,
      signer_name: ag.signer_name as string | null,
      signed_at: ag.signed_at as string | null,
      driver_name: recipientName ?? merge.driver_name ?? null,
      company_signer_name: ag.company_signer_name as string,
    };
    if (ag.status === "voided") return null;
    if (ag.token_expires_at && new Date(ag.token_expires_at as string).getTime() < Date.now()) {
      return { ...base, sms_consent_needed: false, expired: true };
    }
    // Multi-assign until paid: another renter already signed and paid to
    // reserve this car (or it is out on rent). Show the Car Taken message
    // instead of the signing form.
    if (ag.status !== "signed" && (await signingCarTaken(supabaseAdmin, ag as any))) {
      return { ...base, sms_consent_needed: false, car_taken: true };
    }
    if (ag.status === "sent" && !ag.viewed_at) {
      const now = new Date().toISOString();
      const { data: upd } = await supabaseAdmin
        .from("agreements")
        .update({ status: "viewed", viewed_at: now })
        .eq("id", ag.id)
        .eq("status", "sent")
        .select("id");
      if (upd?.length) {
        await supabaseAdmin.from("esign_recipients").update({ status: "viewed", viewed_at: now }).eq("document_id", ag.id).eq("token_hash", hash).eq("role", "signer");
        const { logAudit } = await import("@/lib/audit.server");
        await logAudit(null, { action: "document.viewed", summary: "Signer opened the document", entityType: "esign_document", entityId: ag.id as string });
      }
    }
    {
      const { noteSignerViewed } = await import("@/lib/agreement-resend.server");
      await noteSignerViewed(supabaseAdmin, ag.id as string, hash, new Date().toISOString());
    }
    {
      // Agreement opens (t854u): one count per real renter open; staff and
      // same-tab refreshes within two minutes are skipped. Never blocks.
      const { recordAgreementOpen } = await import("@/lib/agreement-opens.server");
      await recordAgreementOpen(supabaseAdmin, {
        agreementId: ag.id as string,
        recipientId: signerRecipientId,
        sessionId: data.session ?? null,
        request: getRequest() ?? null,
      });
    }
    const standaloneDoc = (ag as { source?: string }).source === "standalone";
    let sms_consent_needed = false;
    let source_pdf: SourcePdfClient | null = null;
    if (standaloneDoc) {
      const { sourcePdfForClient } = await import("@/lib/standalone-doc.server");
      source_pdf = await sourcePdfForClient(supabaseAdmin, ag);
    } else {
      sms_consent_needed = true;
      try {
        const { resolveSignerConsent } = await import("@/lib/sms-consent-signing.server");
        const subject = await resolveSignerConsent(supabaseAdmin, {
          agreementId: ag.id as string,
          applicationId: (ag.application_id as string | null) ?? null,
          recipientId: signerRecipientId,
        });
        sms_consent_needed = !subject.consented;
      } catch (e) {
        console.error("[sms-consent] lookup failed", e);
      }
    }
    return {
      ...base,
      sms_consent_needed,
      body: ag.body as string,
      status: ag.status === "sent" ? "viewed" : (ag.status as string),
      source: (ag as { source?: string }).source,
      source_pdf,
      from_documents: standaloneDoc && Boolean((ag as { metadata?: any }).metadata?.documents),
    };
  });

/** Server-side truth: the agreement's application is linked to a sign-in account. */
async function agreementPortalAccess(admin: any, applicationId: string | null): Promise<boolean> {
  if (!applicationId) return false;
  const { data } = await admin.from("applications").select("user_id").eq("id", applicationId).maybeSingle();
  return !!data?.user_id;
}

/**
 * `out.reservationFee` receives the signing page's next step: the SAME $50
 * Checkout the email links to (reservationFeeSigningStep), so the applicant is
 * sent straight to it. No second session is ever created for the page.
 */
async function sendSignedEmails(
  admin: any,
  id: string,
  signerName: string,
  out?: { reservationFee?: import("@/lib/reservation-fee").ReservationFeeSigningStep | null },
): Promise<boolean> {
  const { data: ag } = await admin
    .from("agreements")
    .select("application_id,signer_email,merge_data,metadata,source")
    .eq("id", id)
    .maybeSingle();
  if (!ag) return false;
  if ((ag as { source?: string }).source === "standalone") return false;
  const merge = (ag.merge_data ?? {}) as MergeData;
  // An updated agreement for an active rental (rental-amendment.server.ts):
  // no Reservation Fee and no first-week payment link. The renter's email
  // says when the new rate starts.
  const amendment = ((ag.metadata ?? {}) as any).amendment as { new_weekly_rate?: number; effective_date?: string; kind?: string } | undefined;
  // The signed PDF rides on both emails (t445u). Archived synchronously in
  // completeSigning before this runs; null (still archiving, missing, too big)
  // sends the emails without it.
  const { loadSignedAgreementAttachment } = await import("@/lib/signed-agreement-pdf.server");
  const attachment = await loadSignedAgreementAttachment(admin, id);
  if (amendment) {
    const portal = await agreementPortalAccess(admin, ag.application_id as string | null);
    try {
      const { sendAgreementSignedEmail, sendAgreementSignedOpsEmail } = await import("@/lib/email.server");
      let line: string | null;
      if (amendment.kind === "vehicle_swap") {
        // A vehicle swap keeps the rent; the email only confirms the swap.
        line = (await import("@/lib/vehicle-swap")).SWAP_SIGNED_EMAIL_LINE;
      } else {
        const { data: am } = await admin.from("rental_rate_amendments").select("apply_on,new_weekly_rate").eq("agreement_id", id).maybeSingle();
        const rate = Number(am?.new_weekly_rate ?? amendment.new_weekly_rate);
        const on = String(am?.apply_on ?? amendment.effective_date ?? "");
        line = rate > 0 && on ? `Your new weekly rate of $${rate.toLocaleString("en-US", { maximumFractionDigits: 2 })} starts ${fmtContractDate(on)}. Rent before then stays the same.` : null;
      }
      if (ag.signer_email) await sendAgreementSignedEmail({ to: ag.signer_email as string, firstName: merge.driver_name ?? signerName, vehicle: merge.vehicle || null, portalAccess: portal, amendmentLine: line, attachment });
      await sendAgreementSignedOpsEmail({ driverName: signerName, applicationId: ag.application_id as string, vehicle: merge.vehicle || null, amendment: true, attachment });
    } catch (e) {
      console.error("[agreement] amendment signed emails failed", e);
    }
    return portal;
  }
  // Signing never creates a login or sends account details. Reserved handles
  // that after the pickup appointment is confirmed; existing logins still work.
  const portalAccess = await agreementPortalAccess(admin, ag.application_id as string | null);
  let payment: { url: string; amount: number; tiedToRenter: boolean; label: string } | null = null;
  // $50 Reservation Fee, collected only AFTER signing and applied to week 1
  // (Dolmar, t299s1618 and t309u). Switch reservation_fee_auto, OFF by default;
  // only when the signed agreement prints the fee. No card on file (the normal
  // case): the signed email carries a Stripe Checkout button for the $50 that
  // saves the card on file for the rental balance. A card already on file is
  // charged. When the fee path handled it no other payment link is sent;
  // otherwise the payment link below works as before.
  let reservationFeeLine: string | null = null;
  let reservationFeePay: { url: string; amount: number } | null = null;
  let feeHandled = false;
  // The agreement prints a Reservation Fee but no payment link exists (Stripe
  // unreachable or unconfigured, row write failed). Before Nov 18 2026 this
  // was silent: the renter saw "You're All Set" and nobody was told
  // (Jonathon Boykins). Now the renter is told the link follows and staff get
  // an ACTION NEEDED email.
  let feeProblem: { amount: number; reason: string } | null = null;
  let reservationFeeAlreadyPaid = false;
  // State DMV check no longer Valid / over 24 hours old at signing: no fee link and
  // no fallback payment link either. Staff re-check, then use Copy Reservation Fee Link.
  let dmvBlocked = false;
  try {
    const { chargeReservationFeeAfterSigning } = await import("@/lib/reservation-fee.server");
    const { reservationFeeEmailLine, reservationFeePayLink, reservationFeeSigningStep, reservationFeeLinkProblem } = await import("@/lib/reservation-fee");
    const fee = await chargeReservationFeeAfterSigning(admin, id);
    reservationFeeLine = reservationFeeEmailLine(fee);
    reservationFeePay = reservationFeePayLink(fee);
    if (out) out.reservationFee = reservationFeeSigningStep(fee);
    feeHandled = reservationFeeLine !== null || fee.status === "covered";
    feeProblem = reservationFeeLinkProblem(fee);
    if (fee.status === "already_paid") reservationFeeAlreadyPaid = true;
    // A Car Taken agreement (First To Pay) gets no fee link and no fallback pay link either.
    dmvBlocked = fee.status === "dmv_check_required" || fee.status === "car_taken";
    if (feeProblem) {
      // The usual pay-link fallback below still runs (docs/reservation-fee.md).
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(null, { action: "payment.reservation_fee_link_failed", summary: `Reservation Fee link was not created after signing (${feeProblem.reason}); staff alerted`, entityType: "esign_document", entityId: id, metadata: { application_id: ag.application_id, status: fee.status } }).catch(() => {});
    }
  } catch (e) {
    console.error("[agreement] reservation fee failed", e);
  }
  if (ag.application_id) {
    try {
      const { canonicalStartDate, syncContractStartDate } = await import("@/lib/rental-start-date.server");
      const { isoFromDateLabel } = await import("@/lib/date-format");
      const start = (await canonicalStartDate(admin, String(ag.application_id)))
        ?? isoFromDateLabel(merge.start_date)
        ?? null;
      if (start) await syncContractStartDate(admin, String(ag.application_id), start);
    } catch (e) {
      console.error("[agreement] start date sync failed", e);
    }
  }
  if (reservationFeeAlreadyPaid && ag.application_id) {
    try {
      const { alertFeePaidNoPickup } = await import("@/lib/pickup-not-booked.server");
      await alertFeePaidNoPickup(admin, String(ag.application_id));
    } catch (e) {
      console.error("[agreement] fee paid no pickup alert failed", e);
    }
  }
  if (!feeHandled && !dmvBlocked) try {
    const { createInitialPaymentLink } = await import("@/lib/initial-payment.server");
    payment = await createInitialPaymentLink(admin, id, null);
  } catch (e) {
    console.error("[agreement] initial payment link failed", e);
  }
  try {
    const { sendAgreementSignedEmail, sendAgreementSignedOpsEmail } = await import("@/lib/email.server");
    if (ag.signer_email) {
      await sendAgreementSignedEmail({
        to: ag.signer_email as string,
        firstName: merge.driver_name ?? signerName,
        vehicle: merge.vehicle || null,
        portalAccess,
        payment,
        reservationFeeLine,
        reservationFeePay,
        reservationFeeLinkPending: feeProblem && !payment ? { amount: feeProblem.amount } : null,
        attachment,
      });
    }
    await sendAgreementSignedOpsEmail({
      driverName: signerName,
      applicationId: ag.application_id as string,
      vehicle: merge.vehicle || null,
      reservationFeeProblem: feeProblem,
      attachment,
    });
  } catch (e) {
    console.error("[agreement] signed emails failed", e);
  }
  return portalAccess;
}

async function signingSmsOffer(
  admin: any,
  args: {
    agreementId: string;
    applicationId: string | null;
    recipientId: string | null;
    consent: boolean | undefined;
    ip: string | null;
    userAgent: string | null;
  },
) {
  const { finishSigningSmsConsent } = await import("@/lib/sms-consent-signing.server");
  return finishSigningSmsConsent(admin, args);
}

/**
 * First To Pay / multi-assign until paid: an agreement cannot be signed when
 * its car is no longer this renter's to claim: marked Car Taken, or (live
 * check) another renter already holds the car with a paid reservation, hold
 * or active rental. Status stays as it was (never voided); staff send an
 * updated agreement for another car. Standalone documents only honor the
 * Car Taken mark.
 */
export async function signingCarTaken(admin: any, ag: { application_id?: string | null; vehicle_id?: string | null; metadata?: unknown; source?: string | null } | null | undefined): Promise<boolean> {
  if (!ag) return false;
  const { isCarTaken } = await import("@/lib/first-to-pay");
  if (isCarTaken(ag as { metadata?: unknown })) return true;
  if (ag.source === "standalone" || ag.source === "owner") return false;
  const { carTakenRefusal } = await import("@/lib/first-to-pay.server");
  return (await carTakenRefusal(admin, ag)) !== null;
}

async function refuseCarTaken(admin: any, ag: unknown): Promise<void> {
  const { CAR_TAKEN_SIGN_MESSAGE } = await import("@/lib/first-to-pay");
  if (await signingCarTaken(admin, ag as any)) throw new Error(CAR_TAKEN_SIGN_MESSAGE);
}

function claimError(result: string): never {
  if (result === "voided") throw new Error("This agreement was cancelled");
  if (result === "expired") throw new Error("This signing link has expired — please ask us to resend it");
  if (result === "in_progress") throw new Error("Your signature is being recorded — refresh in a moment");
  throw new Error("This signing link is no longer valid");
}

export const signAgreement = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        token: z.string().min(20).max(200),
        signerName: z.string().trim().min(2).max(120),
        agree: z.literal(true),
        adoption: SigningAdoptionSchema.optional(),
        smsConsent: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { completeSigning, requestMeta } = await import("@/lib/esign.server");
    const hash = await hashToken(data.token);
    const { data: byAgreement } = await supabaseAdmin
      .from("agreements")
      .select("id,application_id,vehicle_id,body,source,status,token_expires_at,metadata")
      .eq("token_hash", hash)
      .maybeSingle();
    let ag = byAgreement;
    let recipientId: string | null = null;
    if (!ag) {
      const { data: recipient } = await supabaseAdmin
        .from("esign_recipients")
        .select("id,document_id,status,token_revoked_at,token_expires_at")
        .eq("token_hash", hash)
        .eq("role", "signer")
        .maybeSingle();
      if (!recipient || recipient.token_revoked_at || recipient.status === "signed") throw new Error("This signing link is no longer valid");
      if (recipient.token_expires_at && new Date(recipient.token_expires_at as string).getTime() < Date.now()) throw new Error("This signing link has expired — please ask us to resend it");
      const { data: doc } = await supabaseAdmin.from("agreements").select("id,application_id,vehicle_id,body,status,source,token_expires_at,metadata").eq("id", recipient.document_id).maybeSingle();
      if (!doc || doc.status === "voided" || doc.status === "signed") throw new Error("This signing link is no longer valid");
      ag = doc;
      recipientId = recipient.id as string;
    } else {
      const { data: recipient } = await supabaseAdmin.from("esign_recipients").select("id").eq("document_id", ag.id).eq("token_hash", hash).eq("role", "signer").maybeSingle();
      recipientId = (recipient?.id as string | undefined) ?? null;
    }
    if (!ag || (ag as { source?: string }).source === "owner") throw new Error("This signing link is no longer valid");
    await refuseCarTaken(supabaseAdmin, ag);
    const standalone = (ag as { source?: string }).source === "standalone";
    if (standalone) refuseStandaloneLink(ag as { status?: string | null; token_expires_at?: string | null });
    if (!standalone && data.adoption && !data.adoption.initials) {
      throw new Error("Adopt a signature and initials, and initial each acknowledgment.");
    }
    const problems = standalone
      ? standaloneSignatureProblems(data.adoption, data.signerName)
      : adoptionProblems(ag.body as string, data.adoption as Adoption | undefined, data.signerName);
    if (problems.length) throw new Error(problems[0]);
    const meta = requestMeta(getRequest());
    const { result } = await completeSigning(supabaseAdmin, {
      id: ag.id as string,
      tokenHash: hash,
      signerName: data.signerName,
      ip: meta.ip,
      userAgent: meta.userAgent,
      authMethod: "email_link",
      adoption: data.adoption ?? null,
      recipientId,
    });
    if (result !== "partial" && result !== "already_signed" && result !== "won") claimError(result);
    const sms = standalone
      ? { smsConsentNeeded: false, smsConsentTicket: null }
      : await signingSmsOffer(supabaseAdmin, {
          agreementId: ag.id as string,
          applicationId: (ag.application_id as string | null) ?? null,
          recipientId,
          consent: data.smsConsent,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
    if (result === "partial") {
      return { ok: true, alreadySigned: false, awaitingOthers: true, portalAccess: false, reservationFee: null, ...sms };
    }
    if (result === "already_signed") {
      if ((ag as { source?: string }).source === "standalone") {
        return { ok: true, alreadySigned: true, portalAccess: false, reservationFee: null };
      }
      // Read-only: the open Checkout from the first signing, never a new one.
      const { existingReservationFeeStep } = await import("@/lib/reservation-fee.server");
      return {
        ok: true,
        alreadySigned: true,
        portalAccess: await agreementPortalAccess(supabaseAdmin, ag.application_id as string | null),
        reservationFee: await existingReservationFeeStep(supabaseAdmin, ag.id as string),
        ...sms,
      };
    }
    if (result !== "won") claimError(result);
    if ((ag as { source?: string }).source === "standalone") {
      const { deliverSignedStandalone } = await import("@/lib/standalone-doc.server");
      await deliverSignedStandalone(supabaseAdmin, ag.id as string);
      return { ok: true, alreadySigned: false, portalAccess: false, reservationFee: null };
    }
    const out: { reservationFee?: import("@/lib/reservation-fee").ReservationFeeSigningStep | null } = {};
    const portalAccess = await sendSignedEmails(supabaseAdmin, ag.id as string, data.signerName, out);
    return { ok: true, alreadySigned: false, portalAccess, reservationFee: out.reservationFee ?? null, ...sms };
  });

// ------------------------------------------------------------- driver portal

export const getMyAgreements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context: rawCtx, data: input }) => {
    const context = await (await import("@/lib/driver-preview.server")).portalScope(rawCtx as any, input, "agreements");
    type Mine = {
      id: string;
      title: string;
      status: string;
      signed_at: string | null;
      sent_at: string | null;
      body: string;
      document_id: string | null;
      smsConsentNeeded: boolean;
      source?: string;
      source_pdf?: SourcePdfClient | null;
    };
    const { data: apps } = await context.supabase
      .from("applications")
      .select("id,sms_consent")
      .eq("user_id", context.userId);
    const needed = new Map((apps ?? []).map((a: any) => [a.id as string, a.sms_consent !== true]));
    const ids = (apps ?? []).map((a: any) => a.id);
    if (!ids.length) return [] as Mine[];
    const { data } = await context.supabase
      .from("agreements")
      .select("id,title,status,signed_at,sent_at,body,document_id,application_id,source,metadata,token_expires_at")
      .in("application_id", ids)
      .order("created_at", { ascending: false });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sourcePdfForClient } = await import("@/lib/standalone-doc.server");
    const out: Mine[] = [];
    for (const row of (data ?? []) as any[]) {
      const standalone = row.source === "standalone";
      const source_pdf = standalone ? await sourcePdfForClient(supabaseAdmin, row) : null;
      const { metadata: _metadata, token_expires_at: _exp, application_id, ...rest } = row;
      out.push({
        ...rest,
        source_pdf,
        smsConsentNeeded: !standalone && needed.get(application_id) === true,
      });
    }
    return out;
  });

export const signMyAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        agreementId: z.string().uuid(),
        signerName: z.string().trim().min(2).max(120),
        agree: z.literal(true),
        adoption: SigningAdoptionSchema.optional(),
        smsConsent: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await (await import("@/lib/driver-preview.server")).refuseStaffPortalWrite(context.userId);
    // Ownership through the driver's own RLS-scoped client — an id belonging
    // to someone else simply isn't found. The emailed link is left intact.
    const { data: own } = await context.supabase
      .from("agreements")
      .select("id,status,application_id,vehicle_id,body,source,token_expires_at,metadata")
      .eq("id", data.agreementId)
      .maybeSingle();
    if (!own) throw new Error("Agreement not found");
    {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await refuseCarTaken(supabaseAdmin, own);
    }
    const standalone = (own as { source?: string }).source === "standalone";
    if (standalone) refuseStandaloneLink(own as { status?: string | null; token_expires_at?: string | null });
    if (!standalone && data.adoption && !data.adoption.initials) {
      throw new Error("Adopt a signature and initials, and initial each acknowledgment.");
    }
    const problems = standalone
      ? standaloneSignatureProblems(data.adoption, data.signerName)
      : adoptionProblems(own.body as string, data.adoption as Adoption | undefined, data.signerName);
    if (problems.length) throw new Error(problems[0]);
    const { data: mine } = await context.supabase
      .from("applications")
      .select("id")
      .eq("id", own.application_id as string)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!mine) throw new Error("Agreement not found");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { completeSigning, requestMeta } = await import("@/lib/esign.server");
    const meta = requestMeta(getRequest());
    const { data: primaryRecipient } = await supabaseAdmin
      .from("esign_recipients")
      .select("id")
      .eq("document_id", data.agreementId)
      .eq("role", "signer")
      .eq("signing_order", 1)
      .maybeSingle();
    const { result } = await completeSigning(supabaseAdmin, {
      id: data.agreementId,
      tokenHash: null,
      signerName: data.signerName,
      ip: meta.ip,
      userAgent: meta.userAgent,
      authMethod: "portal",
      adoption: data.adoption ?? null,
      recipientId: (primaryRecipient?.id as string | undefined) ?? null,
    });
    if (result !== "partial" && result !== "already_signed" && result !== "won") claimError(result);
    const sms = standalone
      ? { smsConsentNeeded: false, smsConsentTicket: null }
      : await signingSmsOffer(supabaseAdmin, {
          agreementId: data.agreementId,
          applicationId: own.application_id as string,
          recipientId: (primaryRecipient?.id as string | undefined) ?? null,
          consent: data.smsConsent,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
    if (result === "partial") {
      return { ok: true, alreadySigned: false, awaitingOthers: true, reservationFee: null, ...sms };
    }
    if (result === "already_signed") {
      if ((own as { source?: string }).source === "standalone") return { ok: true, alreadySigned: true, reservationFee: null };
      const { existingReservationFeeStep } = await import("@/lib/reservation-fee.server");
      return { ok: true, alreadySigned: true, reservationFee: await existingReservationFeeStep(supabaseAdmin, data.agreementId), ...sms };
    }
    if (result !== "won") claimError(result);
    if ((own as { source?: string }).source === "standalone") {
      const { deliverSignedStandalone } = await import("@/lib/standalone-doc.server");
      await deliverSignedStandalone(supabaseAdmin, data.agreementId);
      return { ok: true, alreadySigned: false, reservationFee: null };
    }
    const out: { reservationFee?: import("@/lib/reservation-fee").ReservationFeeSigningStep | null } = {};
    await sendSignedEmails(supabaseAdmin, data.agreementId, data.signerName, out);
    return { ok: true, alreadySigned: false, reservationFee: out.reservationFee ?? null, ...sms };
  });

/**
 * Staff (Manager+): the renter's $50 Reservation Fee Checkout link for their
 * latest signed agreement, to copy and send by hand (Nov 18 2026, after
 * Jonathon Boykins signed while card checkout was down). Reuses the open
 * Checkout (under 23 hours) or creates one on the same unpaid fee row; a paid
 * fee is never charged again (chargeReservationFeeAfterSigning). Sends
 * nothing to anyone. Writes what signing would have written: the fee row if
 * missing, the Stripe customer, the Checkout session, and an audit entry.
 */
export const staffReservationFeeLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }): Promise<{ url: string; amount: number }> => {
    const { requireManager } = await import("@/lib/roles.server");
    const actor = await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { reservationFeeLinkForApplication } = await import("@/lib/reservation-fee.server");
    const link = await reservationFeeLinkForApplication(supabaseAdmin, data.applicationId);
    const res = link.ok ? { ok: true as const, url: link.url, amount: link.amount } : { ok: false as const, message: link.message };
    const { logAudit } = await import("@/lib/audit.server");
    await logAudit(actor as any, {
      action: "payment.reservation_fee_link_copied",
      summary: res.ok ? "Staff copied the Reservation Fee payment link (nothing was sent)" : `Staff asked for the Reservation Fee link: ${res.message}`,
      entityType: "esign_document",
      entityId: link.agreementId,
      metadata: { application_id: data.applicationId, status: link.status },
    }).catch(() => {});
    if (!res.ok) throw new Error(res.message);
    return { url: res.url, amount: res.amount };
  });

/** For scripts/v114-default-agreement.test.ts: the one generation step, read-only. */
export const prepareAgreementForTest = prepareAgreement;
