// Toll processing fee: $2.50 per toll on the new agreement (v1.21), tickets keep
// the $25 fee, older agreements stay at cost. Pure functions and template text;
// no database, no Stripe, nothing sent.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  TOLL_FEE_SINCE_VERSION,
  TOLL_PROCESSING_FEE_CENTS,
  TOLL_PROCESSING_FEE_CHARGE_TYPE,
  MAX_TOLLS_PER_ENTRY,
  decideTollFee,
  tollFeeNote,
  tollFeeReference,
  tollFeeTermsFor,
  tollProcessingFeeCents,
  versionHasTollProcessingFee,
} from "../src/lib/toll-processing-fee";
import { libraryTemplate, DEFAULT_LIBRARY_KEY, LIBRARY } from "../src/lib/agreement-library";
import { V120_SOURCE } from "../src/lib/agreement-v120";
import { V121_SOURCE, V121_TERM_DEFAULTS } from "../src/lib/agreement-v121";
import { V122_SOURCE, V122_TERM_DEFAULTS } from "../src/lib/agreement-v122";
import { resolveTerms, writeTerms } from "../src/lib/agreement-builder";
import type { AgreementFact } from "../src/lib/florida-addendum-need";

const signed = (key: string, signedAt: string, extra: Partial<AgreementFact> = {}): AgreementFact => ({
  status: "signed", signedAt, createdAt: signedAt, source: "rental", title: "Rental Agreement", templateKey: key, ...extra,
});
const NEW = tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T15:00:00Z")]);
const OLD = tollFeeTermsFor([signed("insurance_included_v120", "2026-11-30T15:00:00Z")]);

describe("agreement v1.21 text", () => {
  const plain = resolveTerms(writeTerms(V121_SOURCE, V121_TERM_DEFAULTS));
  test("tolls carry $2.50 per toll, tickets keep $25", () => {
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
  test("v1.22 is the default; v1.21 still compares with v1.20", () => {
    expect(DEFAULT_LIBRARY_KEY).toBe("insurance_included_v122");
    expect(libraryTemplate("insurance_included_v121")!.compareWith).toBe("insurance_included_v120");
    expect(libraryTemplate("insurance_included_v122")!.compareWith).toBe("insurance_included_v121");
    expect(LIBRARY).toHaveLength(11);
  });
  test("v1.22 still prints the $2.50 toll processing fee", () => {
    const v122 = resolveTerms(writeTerms(V122_SOURCE, V122_TERM_DEFAULTS));
    expect(v122).toContain("| Tolls (SunPass / toll-by-plate) | Actual amount owed + $2.50 processing fee per toll");
    expect(v122).toContain("you also pay the $2.50 processing fee shown in Section 4");
    expect(V122_TERM_DEFAULTS.fee_toll_processing).toBe(V121_TERM_DEFAULTS.fee_toll_processing);
  });
  test("the Toll And Fee Authorization default matches the agreement", () => {
    const src = readFileSync("src/lib/template-docs.ts", "utf8");
    expect(src).toContain('tollFee: "2.50"');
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
  test("reference and note", () => {
    expect(tollFeeReference("abc")).toBe("FEE-abc");
    expect(TOLL_PROCESSING_FEE_CHARGE_TYPE).toBe("toll_processing_fee");
    expect(tollFeeNote(1, false, NEW)).toBe("Toll Processing Fee: 1 toll x $2.50");
    expect(tollFeeNote(4, false, NEW)).toBe("Toll Processing Fee: 4 tolls x $2.50");
    expect(tollFeeNote(2, true, OLD)).toContain("Staff override");
  });
});

describe("old vs new terms", () => {
  test("cutoff is read from the templates and is v1.21", () => {
    expect(TOLL_FEE_SINCE_VERSION).toBe("1.21");
    expect(versionHasTollProcessingFee("1.20")).toBe(false);
    expect(versionHasTollProcessingFee("1.14")).toBe(false);
    expect(versionHasTollProcessingFee("1.21")).toBe(true);
    expect(versionHasTollProcessingFee("1.22")).toBe(true);
    expect(tollFeeTermsFor([signed("insurance_included_v122", "2026-12-19T15:00:00Z")])).toEqual({ applies: true, version: "1.22", reason: "new_terms" });
    expect(versionHasTollProcessingFee(null)).toBe(false);
    expect(versionHasTollProcessingFee("garbage")).toBe(false);
  });
  test("v1.21 signed agreement applies; v1.20 does not", () => {
    expect(NEW).toEqual({ applies: true, version: "1.21", reason: "new_terms" });
    expect(OLD).toEqual({ applies: false, version: "1.20", reason: "older_agreement" });
  });
  test("missing, paper, unsigned, voided and unreadable all fail safe to no fee", () => {
    expect(tollFeeTermsFor(null).applies).toBe(false);
    expect(tollFeeTermsFor([]).reason).toBe("paper_or_missing");
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { source: "paper" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { status: "pending" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("insurance_included_v121", "2026-12-05T00:00:00Z", { voidedAt: "2026-12-06T00:00:00Z" })]).applies).toBe(false);
    expect(tollFeeTermsFor([signed("nope", "2026-12-05T00:00:00Z")])).toEqual({ applies: false, version: null, reason: "unknown_version" });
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
  test("new terms: on by default, N x $2.50 in dollars", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 1, terms: NEW })).toEqual({ add: true, amount: 2.5, overridden: false, defaultOn: true });
    expect(decideTollFee({ chargeType: "toll", tollCount: 6, terms: NEW }).amount).toBe(15);
  });
  test("old terms: off by default", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 5, terms: OLD })).toEqual({ add: false, amount: 0, overridden: false, defaultOn: false });
  });
  test("staff override either way", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: OLD, staffChoice: true })).toEqual({ add: true, amount: 5, overridden: true, defaultOn: false });
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: NEW, staffChoice: false })).toEqual({ add: false, amount: 0, overridden: true, defaultOn: true });
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: NEW, staffChoice: null }).add).toBe(true);
    expect(decideTollFee({ chargeType: "toll", tollCount: 2, terms: NEW, staffChoice: true }).overridden).toBe(false);
  });
  test("tickets and other types never get the toll fee, even on override", () => {
    for (const chargeType of ["citation", "parking", "red_light", "speeding", "impound", "admin_fee", "other"]) {
      expect(decideTollFee({ chargeType, tollCount: 1, terms: NEW, staffChoice: true })).toMatchObject({ add: false, amount: 0, overridden: false });
    }
  });
  test("zero tolls adds nothing", () => {
    expect(decideTollFee({ chargeType: "toll", tollCount: 0, terms: NEW }).add).toBe(false);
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
  });
  test("public FAQ and Terms show no dollar amounts for the toll fee", () => {
    for (const f of ["src/routes/faq.tsx", "src/routes/$slug.tsx", "src/routes/terms.tsx"]) {
      const s = readFileSync(f, "utf8");
      expect(s).toContain("processing fee per toll");
      expect(s).not.toContain("$2.50");
    }
  });
});
