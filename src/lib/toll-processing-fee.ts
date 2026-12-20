// Toll processing fee. Client-safe. No database access here.
//
// How agreements are told apart (no new column):
//   The agreement text is versioned. Rental Agreement v1.21 (agreement-v121.ts)
//   is the first version that prints a toll fee (fill-in term fee_toll_processing).
//   v1.22 (agreement-v122.ts) keeps the $2.50 per toll fee.
//   v1.23 (agreement-v123.ts) replaces that with $4.95 per day a toll road is
//   used, capped at $35 per 30-day period, plus actual tolls. Renters can avoid
//   the daily fee by using their own SunPass or toll transponder.
//   Every signed agreement stores which library family it was written from in
//   agreements.metadata.template_key, and keeps the exact text it was signed
//   with in agreements.body. So the terms a renter agreed to are the display
//   version of their CURRENT signed e-sign rental agreement, as of the day the
//   toll happened (florida-addendum-need.ts reads versions the same way).
//   v1.20 and older, paper agreements, no agreement, or a version we cannot
//   read all fail safe to NO fee. Staff can override either way per charge.
//   A staff override onto an agreement with no toll fee uses the current
//   daily fee (v1.23).
//
// Tickets, citations, camera fines and mailed notices are not touched: they
// keep their own administrative fee (fee_citation_admin, $25).
//
// Already-recorded historical toll payments keep the fee that was written
// when they were billed. This module only decides the fee for a new charge.

import { LIBRARY } from "@/lib/agreement-library";
import {
  compareDisplayVersions,
  currentSignedRentalAgreement,
  displayVersionOf,
  type AgreementFact,
} from "@/lib/florida-addendum-need";
import { TOLL_PROCESSING_FEE_TERM, V121_TOLL_PROCESSING_FEE } from "@/lib/agreement-v121";
import { addDays, etDay } from "@/lib/money-rules";

/** Fee per toll on v1.21 and v1.22, in cents. Must equal the amount those versions print. */
export const TOLL_PROCESSING_FEE_CENTS = 250;
/** Daily toll fee on v1.23 and later, in cents. */
export const TOLL_DAILY_FEE_CENTS = 495;
/** Cap on the daily toll fee in one 30-day period, in cents. */
export const TOLL_DAILY_FEE_CAP_CENTS = 3500;
/** Length of the daily-fee cap window, in calendar days, including the toll day. */
export const TOLL_DAILY_FEE_PERIOD_DAYS = 30;
/** First display version that prints the daily toll fee. */
export const TOLL_DAILY_FEE_SINCE_VERSION = "1.23";
/** toll_charges.charge_type of the separate fee line item. */
export const TOLL_PROCESSING_FEE_CHARGE_TYPE = "toll_processing_fee";
/** The most tolls one Add Charge entry can cover. */
export const MAX_TOLLS_PER_ENTRY = 500;
/** Reference # on the fee line item. One fee row per toll row, so a retry cannot double charge. */
export function tollFeeReference(tollChargeId: string): string {
  return `FEE-${tollChargeId}`;
}

/** Whole cents for a dollar string like "$2.50". Null when it is not a plain dollar amount. */
function centsOfDollarText(text: string): number | null {
  const m = /^\$(\d+)(?:\.(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number(m[2] ?? "0");
}

/**
 * Lowest library display version whose source prints the toll processing fee.
 * Every version below it must not print it, and every version at or above it
 * must, so this cutoff always matches the templates.
 */
function feeSinceVersion(): string {
  const ranked = [...LIBRARY].sort((a, b) => compareDisplayVersions(a.displayVersion, b.displayVersion) ?? 0);
  const marker = `[[${TOLL_PROCESSING_FEE_TERM}]]`;
  const first = ranked.find((t) => t.source.includes(marker));
  if (!first) throw new Error("toll-processing-fee: no agreement template prints the toll processing fee");
  for (const t of ranked) {
    const has = t.source.includes(marker);
    const atOrAfter = (compareDisplayVersions(t.displayVersion, first.displayVersion) ?? -1) >= 0;
    if (has !== atOrAfter) {
      throw new Error(`toll-processing-fee: v${t.displayVersion} ${has ? "prints" : "does not print"} the toll fee, which does not match the v${first.displayVersion}+ rule`);
    }
  }
  if (centsOfDollarText(V121_TOLL_PROCESSING_FEE) !== TOLL_PROCESSING_FEE_CENTS) {
    throw new Error("toll-processing-fee: fee amount does not match the agreement");
  }
  return first.displayVersion;
}

/** Display version that first printed the toll processing fee. Read from the template sources. */
export const TOLL_FEE_SINCE_VERSION = feeSinceVersion();

/** True only for a known display version at or after the cutoff. Unknown is false. */
export function versionHasTollProcessingFee(version: string | null | undefined): boolean {
  if (!version) return false;
  const compared = compareDisplayVersions(version, TOLL_FEE_SINCE_VERSION);
  return compared != null && compared >= 0;
}

/** True when this signed version prints the daily toll fee (v1.23+). */
export function versionHasDailyTollFee(version: string | null | undefined): boolean {
  if (!version) return false;
  const compared = compareDisplayVersions(version, TOLL_DAILY_FEE_SINCE_VERSION);
  return compared != null && compared >= 0;
}

export type TollFeeModel = "none" | "per_toll" | "per_day";
export type TollFeeReason = "new_terms" | "older_agreement" | "paper_or_missing" | "unknown_version";
export type TollFeeTerms = { applies: boolean; version: string | null; reason: TollFeeReason; model: TollFeeModel };

function modelOf(version: string | null, applies: boolean): TollFeeModel {
  if (!applies) return "none";
  return versionHasDailyTollFee(version) ? "per_day" : "per_toll";
}

/**
 * Whether tolls carry the processing fee for a renter, from their agreements.
 * `asOf` is when the toll happened: only an agreement signed on or before then
 * counts, so a toll from before a renter signed the new terms stays at cost.
 * Omit it to use the newest signed agreement.
 */
export function tollFeeTermsFor(
  agreements: readonly AgreementFact[] | null | undefined,
  asOf?: string | null,
): TollFeeTerms {
  if (!agreements) return { applies: false, version: null, reason: "paper_or_missing", model: "none" };
  const cutoff = asOf ? Date.parse(asOf) : NaN;
  const list = Number.isFinite(cutoff)
    ? agreements.filter((a) => {
        const at = a.signedAt ? Date.parse(a.signedAt) : NaN;
        return Number.isFinite(at) && at <= cutoff;
      })
    : [...agreements];
  const current = currentSignedRentalAgreement(list);
  if (!current) return { applies: false, version: null, reason: "paper_or_missing", model: "none" };
  const version = displayVersionOf(current);
  if (!version) return { applies: false, version: null, reason: "unknown_version", model: "none" };
  if (versionHasTollProcessingFee(version)) {
    return { applies: true, version, reason: "new_terms", model: modelOf(version, true) };
  }
  return { applies: false, version, reason: "older_agreement", model: "none" };
}

/** Fee in cents for a number of tolls on the per-toll terms. Not a whole count from 0 to MAX_TOLLS_PER_ENTRY is an error. */
export function tollProcessingFeeCents(tollCount: number): number {
  if (!Number.isInteger(tollCount) || tollCount < 0 || tollCount > MAX_TOLLS_PER_ENTRY) {
    throw new Error(`Toll count must be a whole number from 0 to ${MAX_TOLLS_PER_ENTRY}.`);
  }
  return tollCount * TOLL_PROCESSING_FEE_CENTS;
}

export type DailyTollFeePrior = {
  /** Eastern Time calendar days that already have a daily toll fee. */
  chargedDays: readonly string[];
  /** Daily-fee cents already charged in the 30-day window that ends on this toll day. */
  windowFeeCents: number;
};

/**
 * Daily fee in cents for one toll day.
 * One $4.95 fee per Eastern Time day, skipped when that day is already charged,
 * and never more than $35 in the 30 calendar days that end on this day.
 */
export function dailyTollFeeCents(day: string, prior?: DailyTollFeePrior | null): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error("Toll day must be an Eastern Time calendar date.");
  }
  const charged = new Set((prior?.chargedDays ?? []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  if (charged.has(day)) return 0;
  const already = Math.max(0, Math.round(prior?.windowFeeCents ?? 0));
  const room = Math.max(0, TOLL_DAILY_FEE_CAP_CENTS - already);
  return Math.min(TOLL_DAILY_FEE_CENTS, room);
}

/** First day of the 30-day cap window that ends on `day`. */
export function dailyTollFeeWindowStart(day: string): string {
  return addDays(day, 1 - TOLL_DAILY_FEE_PERIOD_DAYS);
}

/** Eastern Time calendar day of a toll timestamp, or null when unreadable. */
export function tollFeeDay(occurredAt: string | null | undefined): string | null {
  return etDay(occurredAt);
}

export type TollFeeDecision = {
  /** Add a fee line item. */
  add: boolean;
  /** Dollars for the line item (0 when not added). */
  amount: number;
  /** Staff chose the opposite of what the agreement terms say. */
  overridden: boolean;
  /** What the agreement terms say, before any override. */
  defaultOn: boolean;
  /** Which fee rule was used. */
  model: TollFeeModel;
};

function modelForDecision(terms: TollFeeTerms, staffChoice: boolean | null | undefined): TollFeeModel {
  if (terms.applies) return terms.model === "none" ? "per_toll" : terms.model;
  if (staffChoice === true) return "per_day";
  return "none";
}

/**
 * Decide the fee for one toll entry.
 *  - Only a toll charge can carry it (not tickets, citations or camera fines).
 *  - Default is on only when the renter's agreement is on fee terms.
 *  - v1.21 and v1.22: N tolls x $2.50.
 *  - v1.23 and later: $4.95 per day, capped at $35 per 30-day period.
 *  - `staffChoice` true/false overrides the default; undefined or null follows it.
 *  - Zero tolls, a day already charged, or a reached cap means no fee.
 */
export function decideTollFee(input: {
  chargeType: string;
  tollCount: number;
  terms: TollFeeTerms;
  staffChoice?: boolean | null;
  occurredAt?: string | null;
  priorDailyFees?: DailyTollFeePrior | null;
}): TollFeeDecision {
  const eligible = input.chargeType === "toll";
  const defaultOn = eligible && input.terms.applies;
  const choice = input.staffChoice == null ? defaultOn : input.staffChoice;
  const model = eligible && choice ? modelForDecision(input.terms, input.staffChoice) : "none";
  let cents = 0;
  if (eligible && choice && input.tollCount > 0) {
    if (model === "per_toll") cents = tollProcessingFeeCents(input.tollCount);
    else if (model === "per_day") {
      const day = tollFeeDay(input.occurredAt) ?? "";
      cents = day ? dailyTollFeeCents(day, input.priorDailyFees) : TOLL_DAILY_FEE_CENTS;
    }
  }
  const add = cents > 0;
  return {
    add,
    amount: add ? cents / 100 : 0,
    overridden: eligible && input.staffChoice != null && input.staffChoice !== defaultOn,
    defaultOn,
    model: add ? model : "none",
  };
}

/** Notes text for the fee line item. An override here always means a fee was added to an older agreement. */
export function tollFeeNote(
  tollCount: number,
  overridden: boolean,
  terms: TollFeeTerms,
  model: TollFeeModel = terms.model === "none" ? "per_toll" : terms.model,
  amountCents?: number,
): string {
  let base: string;
  if (model === "per_day") {
    const cents = amountCents ?? TOLL_DAILY_FEE_CENTS;
    base = `Toll Processing Fee: 1 day x $${(cents / 100).toFixed(2)}`;
  } else {
    const per = (TOLL_PROCESSING_FEE_CENTS / 100).toFixed(2);
    base = `Toll Processing Fee: ${tollCount} toll${tollCount === 1 ? "" : "s"} x $${per}`;
  }
  if (!overridden) return base;
  return `${base}. Staff override: ${terms.version ? `the signed agreement is v${terms.version}` : "no signed e-sign agreement is on file"}.`;
}
