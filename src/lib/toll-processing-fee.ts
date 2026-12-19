// Toll processing fee: each toll billed to a renter carries a processing fee
// (Dolmar's decision, Dec 3 2026) when that renter's signed rental agreement
// is on the new terms. Client-safe. No database access here.
//
// How old and new agreements are told apart (no new column):
//   The agreement text is versioned. Rental Agreement v1.21 (agreement-v121.ts)
//   is the first version that prints the fee (fill-in term fee_toll_processing).
//   v1.22 (agreement-v122.ts) keeps that fee.
//   Every signed agreement stores which library family it was written from in
//   agreements.metadata.template_key, and keeps the exact text it was signed
//   with in agreements.body. So the terms a renter agreed to are the display
//   version of their CURRENT signed e-sign rental agreement, as of the day the
//   toll happened (florida-addendum-need.ts reads versions the same way).
//   v1.20 and older, paper agreements, no agreement, or a version we cannot
//   read all fail safe to NO fee. Staff can override either way per charge.
//
// Tickets, citations, camera fines and mailed notices are not touched: they
// keep their own administrative fee (fee_citation_admin, $25).

import { LIBRARY } from "@/lib/agreement-library";
import {
  compareDisplayVersions,
  currentSignedRentalAgreement,
  displayVersionOf,
  type AgreementFact,
} from "@/lib/florida-addendum-need";
import { TOLL_PROCESSING_FEE_TERM, V121_TOLL_PROCESSING_FEE } from "@/lib/agreement-v121";

/** Fee per toll, in cents. Must equal the amount printed in the current agreement. */
export const TOLL_PROCESSING_FEE_CENTS = 250;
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

export type TollFeeReason = "new_terms" | "older_agreement" | "paper_or_missing" | "unknown_version";
export type TollFeeTerms = { applies: boolean; version: string | null; reason: TollFeeReason };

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
  if (!agreements) return { applies: false, version: null, reason: "paper_or_missing" };
  const cutoff = asOf ? Date.parse(asOf) : NaN;
  const list = Number.isFinite(cutoff)
    ? agreements.filter((a) => {
        const at = a.signedAt ? Date.parse(a.signedAt) : NaN;
        return Number.isFinite(at) && at <= cutoff;
      })
    : [...agreements];
  const current = currentSignedRentalAgreement(list);
  if (!current) return { applies: false, version: null, reason: "paper_or_missing" };
  const version = displayVersionOf(current);
  if (!version) return { applies: false, version: null, reason: "unknown_version" };
  if (versionHasTollProcessingFee(version)) return { applies: true, version, reason: "new_terms" };
  return { applies: false, version, reason: "older_agreement" };
}

/** Fee in cents for a number of tolls. Not a whole count from 0 to MAX_TOLLS_PER_ENTRY is an error. */
export function tollProcessingFeeCents(tollCount: number): number {
  if (!Number.isInteger(tollCount) || tollCount < 0 || tollCount > MAX_TOLLS_PER_ENTRY) {
    throw new Error(`Toll count must be a whole number from 0 to ${MAX_TOLLS_PER_ENTRY}.`);
  }
  return tollCount * TOLL_PROCESSING_FEE_CENTS;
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
};

/**
 * Decide the fee for one toll entry.
 *  - Only a toll charge can carry it (not tickets, citations or camera fines).
 *  - Default is on only when the renter's agreement is on the new terms.
 *  - `staffChoice` true/false overrides the default; undefined or null follows it.
 *  - Zero tolls means no fee.
 */
export function decideTollFee(input: {
  chargeType: string;
  tollCount: number;
  terms: TollFeeTerms;
  staffChoice?: boolean | null;
}): TollFeeDecision {
  const eligible = input.chargeType === "toll";
  const defaultOn = eligible && input.terms.applies;
  const choice = input.staffChoice == null ? defaultOn : input.staffChoice;
  const add = eligible && choice && input.tollCount > 0;
  const amount = add ? tollProcessingFeeCents(input.tollCount) / 100 : 0;
  return { add, amount, overridden: eligible && input.staffChoice != null && input.staffChoice !== defaultOn, defaultOn };
}

/** Notes text for the fee line item. An override here always means a fee was added to an older agreement. */
export function tollFeeNote(tollCount: number, overridden: boolean, terms: TollFeeTerms): string {
  const per = (TOLL_PROCESSING_FEE_CENTS / 100).toFixed(2);
  const base = `Toll Processing Fee: ${tollCount} toll${tollCount === 1 ? "" : "s"} x $${per}`;
  if (!overridden) return base;
  return `${base}. Staff override: ${terms.version ? `the signed agreement is v${terms.version}` : "no signed e-sign agreement is on file"}.`;
}
