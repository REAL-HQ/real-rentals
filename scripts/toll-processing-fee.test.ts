// Toll processing fee: $2.50 per toll on v1.21 and v1.22, $4.95 per day
// (capped at $35 per 30-day period) on v1.23, tickets keep the $25 fee,
// older agreements stay at cost. Pure functions and template text;
// no database, no Stripe, nothing sent.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  TOLL_FEE_SINCE_VERSION,
  TOLL_PROCESSING_FEE_CENTS,
  TOLL_DAILY_FEE_CENTS,
  TOLL_DAILY_FEE_CAP_CENTS,
  TOLL_PROCESSING_FEE_CHARGE_TYPE,
  MAX_TOLLS_PER_ENTRY,
  dailyTollFeeCents,
  dailyTollFeeWindowStart,
  decideTollFee,
  tollFeeNote,
  tollFeeReference,
  tollFeeTermsFor,
  tollProcessingFeeCents,
  versionHasDailyTollFee,
  versionHasTollProcessingFee,
} from "../src/lib/toll-processing-fee";
import { libraryTemplate, DEFAULT_LIBRARY_KEY, LIBRARY } from "../src/lib/agreement-library";
import { V120_SOURCE } from "../src/lib/agreement-v120";
import { V121_SOURCE, V121_TERM_DEFAULTS } from "../src/lib/agreement-v121";
import { V122_SOURCE, V122_TERM_DEFAULTS } from "../src/lib/agreement-v122";
import { V123_SOURCE, V123_TERM_DEFAULTS, V123_TOLL_PROCESSING_FEE } from "../src/lib/agreement-v123";
import { resolveTerms, writeTerms } from "../src/lib/agreement-builder";
import type { AgreementFact } from "../src/lib/florida-addendum-need";

const signed = (key: string, signedAt: string, extra: Partial<AgreementFact> = {}): AgreementFact => ({
  status: "signed", signedAt, createdAt: signedAt, source: "rental", title: "Rental Agreement", templateKey: key, ...extra,
});
const PER_TOLL = tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T15:00:00Z")]);
const DAILY = tollFeeTermsFor([signed("insurance_included_v123", "2026-12-20T15:00:00Z")]);
const OLD = tollFeeTermsFor([signed("insurance_included_v120", "2026-11-30T15:00:00Z")]);

describe("agreement toll fee text", () => {
  const plain = resolveTerms(writeTerms(V121_SOURCE, V121_TERM_DEFAULTS));
  test("v1.21 tolls carry $2.50 per toll, tickets keep $25", () => {
    expect(plain).toContain("| Tolls (SunPass / toll-by-plate) | Actual amount owed + $2.50 processing fee per toll");
    expect(plain).toContain("Actual amount owed + $25 administrative fee per citation");
    expect(plain).toContain("you also pay the $2.50 processing fee shown in Section 4");
    expect(plain).toContain("our $2.50 processing fee on the same toll");
  });
  test("no no-fee wording is left and no em dashes", () => {
    expect(plain).not.toMatch(/no added fee|no fee of our own|remains \$0/i);
    expect(V121_SOURCE).not.toMatch(/[\u2013\u2014]/);
  });
  test("v1.20 is untouched and still says tolls at cost", () => {
    expect(V120_SOURCE).toContain("Actual amount owed, no added fee");
    expect(V120_SOURCE).toContain("We add no fee of our own on ordinary tolls.");
    expect(libraryTemplate("insurance_included_v120")!.body).toContain("no added fee");
  });
  test("v1.23 is the default; v1.22 still compares with v1.21", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v123");
    expect(libraryTemplate("insurance_included_v121")!.compareWith).toBe("insurance_included_v120");
    expect(libraryTemplate("insurance_included_v122")!.compareWith).toBe("insurance_included_v121");
    expect(libraryTemplate("insurance_included_v123")!.compareWith).toBe("insurance_included_v122");
    expect(LIBRARY).toHaveLength(12);
  });
  test("v1.22 still prints the $2.50 toll processing fee", () => {
    const v122 = resolveTerms(writeTerms(V122_SOURCE, V122_TERM_DEFAULTS));
    expect(v122).toContain("| Tolls (SunPass / toll-by-plate) | Actual amount owed + $2.50 processing fee per toll");
    expect(v122).toContain("you also pay the $2.50 processing fee shown in Section 4");
    expect(V122_TERM_DEFAULTS.fee_toll_processing).toBe(V121_TERM_DEFAULTS.fee_toll_processing);
  });
  test("v1.23 prints the daily toll fee and the SunPass opt-out", () => {
    const v123 = resolveTerms(writeTerms(V123_SOURCE, V123_TERM_DEFAULTS));
    expect(v123).toContain(`| Tolls (SunPass / toll-by-plate) | Actual amount owed + ${V123_TOLL_PROCESSING_FEE}`);
    expect(v123).toContain("For each day you use a toll road, you also pay");
    expect(v123).toContain("You can avoid this fee by using your own SunPass or toll transponder.");
    expect(v123).toContain("Actual amount owed + $25 administrative fee per citation");
    expect(v123).not.toContain("processing fee per toll");
    expect(v123).not.toContain("$2.50");
    expect(V123_SOURCE).not.toMatch(/[\u2013\u2014]/);
  });
  test("the Toll And Fee Authorization default matches the daily fee", () => {
    const src = readFileSync("src/lib/template-docs.ts", "utf8");
    expect(src).toContain('tollFee: "4.95"');
    expect(`$${(TOLL_DAILY_FEE_CENTS / 100).toFixed(2)}`).toBe("$4.95");
    expect(`$${(TOLL_PROCESSING_FEE_CENTS / 100).toFixed(2)}`).toBe(V121_TERM_DEFAULTS.fee_toll_processing);
  });
});

describe("fee math", () => {
  test("N tolls x $2.50 in whole cents", () => {
    expect(TOLL_PROCESSING_FEE_CENTS).toBe(250);
    expect(tollProcessingFeeCents(0)).toBe(0);
    expect(tollProcessingFeeCents(1)).toBe(250);
    expect(tollProcessingFeeCents(3)).toBe(750);
    expect(tollProcessingFeeCents(14)).toBe(3500);
    expect(tollProcessingFeeCents(MAX_TOLLS_PER_ENTRY)).toBe(125000);
  });
  test("bad counts are refused", () => {
    for (const n of [-1, 1.5, NaN, MAX_TOLLS_PER_ENTRY + 1]) expect(() => tollProcessingFeeCents(n)).toThrow();
  });
  test("daily fee is $4.95 once per day and capped at $35", () => {
    expect(TOLL_DAILY_FEE_CENTS).toBe(495);
    expect(TOLL_DAILY_FEE_CAP_CENTS).toBe(3500);
    expect(dailyTollFeeCents("2026-12-20")).toBe(495);
    expect(dailyTollFeeCents("2026-12-20", { chargedDays: ["2026-12-20"], windowFeeCents: 495 })).toBe(0);
    expect(dailyTollFeeCents("2026-12-21", { chargedDays: ["2026-12-20"], windowFeeCents: 495 })).toBe(495);
    expect(dailyTollFeeCents("2026-12-27", { chargedDays: ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"], windowFeeCents: 3465 })).toBe(35);
    expect(dailyTollFeeCents("2026-12-28", { chargedDays: ["2026-12-21"], windowFeeCents: 3500 })).toBe(0);
    expect(dailyTollFeeWindowStart("2026-12-30")).toBe("2026-12-01");
  });
  test("reference and note", () => {
    expect(tollFeeReference("abc")).toBe("FEE-abc");
    expect(TOLL_PROCESSING_FEE_CHARGE_TYPE).toBe("toll_processing_fee");
    expect(tollFeeNote(1, false, PER_TOLL)).toBe("Toll Processing Fee: 1 toll x $2.50");
    expect(tollFeeNote(4, false, PER_TOLL)).toBe("Toll Processing Fee: 4 tolls x $2.50");
    expect(tollFeeNote(1, false, DAILY, "per_day", 495)).toBe("Toll Processing Fee: 1 day x $4.95");
    expect(tollFeeNote(2, true, OLD, "per_day", 495)).toContain("Staff override");
  });
});

describe("old vs new terms", () => {
  test("cutoff is read from the templates and is v1.21", () => {
    expect(TOLL_FEE_SINCE_VERSION).toBe("1.21");
    expect(versionHasTollProcessingFee("1.20")).toBe(false);
    expect(versionHasTollProcessingFee("1.14")).toBe(false);
    expect(versionHasTollProcessingFee("1.21")).toBe(true);
    expect(versionHasTollProcessingFee("1.22")).toBe(true);
    expect(versionHasTollProcessingFee("1.23")).toBe(true);
    expect(versionHasDailyTollFee("1.22")).toBe(false);
    expect(versionHasDailyTollFee("1.23")).toBe(true);
    expect(tollFeeTermsFor([signed("insurance_included_v122", "2026-12-19T15:00:00Z")])).toEqual({ applies: true, version: "1.22", reason: "new_terms", model: "per_toll" });
    expect(tollFeeTermsFor([signed("insurance_included_v123", "2026-12-20T15:00:00Z")])).toEqual({ applies: true, version: "1.23", reason: "new_terms", model: "per_day" });
    expect(versionHasTollProcessingFee(null)).toBe(false);
    expect(versionHasTollProcessingFee("garbage")).toBe(false);
  });
  test("v1.21 signed agreement applies; v1.20 does not", () => {
    expect(PER_TOLL).toEqual({ applies: true, version: "1.21", reason: "new_terms", model: "per_toll" });
    expect(OLD).toEqual({ applies: false, version: "1.20", reason: "older_agreement", model: "none" });
  });
  test("missing, paper, unsigned, voided and unreadable all fail safe to no fee", () => {
    expect(tollFeeTermsFor(null).applies).toBe(false);
    expect(tollFeeTermsFor([]).reason).toBe("paper_or_missing");
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { source: "paper" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { status: "pending" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { voidedAt: "2026-12-06T00:00:00Z" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("nope", "2026-12-05T00:00:00Z")])).toEqual({ applies: false, version: null, reason: "unknown_version", model: "none" });
  });
  test("version can come from the printed heading when there is no template key", () => {
    const t = tollFeeTermsFor([signed("", "2026-12-05T00:00:00Z", { templateKey: null, body: "# REAL RENTALS - Vehicle Rental Agreement (v1.21)" })]);
    expect(t.applies).toBe(true);
  });
  test("newest signed agreement wins", () => {
    const t = tollFeeTermsFor([signed("insurance_included_v120", "2026-11-01T00:00:00Z"), signed("insurance_included_v121", "2026-12-05T00:00:00Z")]);
    expect(t.applies).toBe(true);
    const back = tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z"), signed("insurance_included_v120", "2026-12-08T00:00:00Z")]);
    expect(back.applies).toBe(false);
  });
  test("cutoff by toll date: a toll before the v1.21 signature stays at cost", () => {
    const agreements = [signed("insurance_included_v120", "2026-11-01T00:00:00Z"), signed("insurance_included_v121", "2026-12-05T12:00:00Z")];
    expect(tollFeeTermsFor(agreements, "2026-12-04T10:00:00Z")).toMatchObject({ applies: false, version: "1.20" });
    expect(tollFeeTermsFor(agreements, "2026-12-05T12:00:00Z")).toMatchObject({ applies: true, version: "1.21" });
    expect(tollFeeTermsFor(agreements, "2026-12-09T00:00:00Z").applies).toBe(true);
    expect(tollFeeTermsFor(agreements, "2026-10-01T00:00:00Z")).toMatchObject({ applies: false, reason: "paper_or_missing" });
  });
});

describe("decideTollFee", () => {
  test("per-toll terms: on by default, N x $2.50 in dollars", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 1, terms: PER_TOLL })).toMatchObject({ add: true, amount: 2.5, overridden: false, defaultOn: true, model: "per_toll" });
    expect(decideTollFee({ chargeType: "toll", tollCount: 6, terms: PER_TOLL }).amount).toBe(15);
  });
  test("daily terms: one $4.95 fee for the day, even when several tolls are entered", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 1, terms: DAILY, occurredAt: "2026-12-20T15:00:00Z" })).toMatchObject({ add: true, amount: 4.95, model: "per_day" });
    expect(decideTollFee({ chargeType: "toll", tollCount: 6, terms: DAILY, occurredAt: "2026-12-20T15:00:00Z" }).amount).toBe(4.95);
    expect(decideTollFee({
      chargeType: "toll", tollCount: 2, terms: DAILY, occurredAt: "2026-12-20T18:00:00Z",
      priorDailyFees: { chargedDays: ["2026-12-20"], windowFeeCents: 495 },
    }).add).toBe(false);
  });
  test("old terms: off by default", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 5, terms: OLD })).toMatchObject({ add: false, amount: 0, overridden: false, defaultOn: false });
  });
  test("staff override either way", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: OLD, staffChoice: true, occurredAt: "2026-12-20T15:00:00Z" })).toMatchObject({ add: true, amount: 4.95, overridden: true, defaultOn: false, model: "per_day" });
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: PER_TOLL, staffChoice: false })).toMatchObject({ add: false, amount: 0, overridden: true, defaultOn: true });
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: PER_TOLL, staffChoice: null }).add).toBe(true);
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: PER_TOLL, staffChoice: true }).overridden).toBe(false);
  });
  test("tickets and other types never get the toll fee, even on override", () => {
    for (const chargeType of ["citation", "parking", "red_light", "speeding", "impound", "admin_fee", "other"]) {
      expect(decideTollFee({ chargeType, tollCount: 1, terms: DAILY, staffChoice: true })).toMatchObject({ add: false, amount: 0, overridden: false });
    }
  });
  test("zero tolls adds nothing", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 0, terms: DAILY }).add).toBe(false);
  });
  test("unattributed renter (no agreements) is off", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 1, terms: tollFeeTermsFor(null) }).add).toBe(false);
  });
});

describe("wiring", () => {
  const fn = readFileSync("src/lib/charges.functions.ts", "utf8");
  test("the fee is its own row, not added to the toll's admin_fee, and tickets are unchanged", () => {
    expect(fn).toContain("charge_type: TOLL_PROCESSING_FEE_CHARGE_TYPE");
    expect(fn).toContain("reference_number: tollFeeReference(base.tollId)");
    expect(fn).toContain("tollFeeTermsAt(supabaseAdmin, applicationId, data.occurredAt)");
    expect(fn).toContain("addProcessingFee");
    expect(fn).toContain("loadDailyFeePrior");
  });
  test("public FAQ and Terms show the daily toll fee and the SunPass opt-out", () => {
    for (const f of ["src/routes/faq.tsx", "src/routes/$slug.tsx", "src/routes/terms.tsx"]) {
      const s = readFileSync(f, "utf8");
      expect(s).toContain("$4.95 per day a toll road is used, capped at $35 per 30-day period");
      expect(s).toContain("SunPass");
      expect(s).not.toContain("processing fee per toll");
      expect(s).not.toContain("$2.50");
    }
  });
});
