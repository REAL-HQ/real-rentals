// REAL RENTALS Vehicle Rental Agreement v1.23 (Insurance Included): v1.22
// (agreement-v122.ts) with the daily toll fee. Each day the renter uses a
// toll road is charged at the actual toll amounts plus the fee in Section 4
// ($4.95 per day, capped at $35 per 30-day period). Renters can avoid the
// fee by using their own SunPass or toll transponder. Tickets, citations,
// camera fines and mailed notices keep the same administrative fee
// (fee_citation_admin, $25). Client-safe.
//
// v1.23 is derived from the v1.22 source by exact substitutions (sub() throws
// if the v1.22 text it anchors on ever changes), so every other v1.22 word is
// kept. v1.22 and older stay exported and renderable: signed agreements keep
// the exact text they were signed with (agreements.body). A renter who signed
// v1.21 or v1.22 still pays the $2.50 per toll fee those versions print. The
// daily fee applies only to rentals whose current signed agreement is v1.23
// or later (see toll-processing-fee.ts).

import { TOLL_PROCESSING_FEE_TERM, V121_SECTION_13_1_END, V121_SECTION_13_6, V121_TOLL_ROW } from "@/lib/agreement-v121";
import { V122_SOURCE, V122_TERM_DEFAULTS } from "@/lib/agreement-v122";

/** Daily toll fee as printed in the agreement. */
export const V123_TOLL_DAILY_FEE = "$4.95";
/** Cap on the daily toll fee in one 30-day period. */
export const V123_TOLL_FEE_CAP = "$35";
/** Fill-in term value printed for the daily toll fee. */
export const V123_TOLL_PROCESSING_FEE =
  `${V123_TOLL_DAILY_FEE} per day a toll road is used, capped at ${V123_TOLL_FEE_CAP} per 30-day period`;

/** v1.22 Section 4 Fee Schedule row for tolls. */
export const V122_TOLL_ROW = V121_TOLL_ROW;
/** v1.23 Section 4 Fee Schedule row for tolls. */
export const V123_TOLL_ROW =
  `| Tolls (SunPass / toll-by-plate) | Actual amount owed + [[${TOLL_PROCESSING_FEE_TERM}]]`;

/** v1.22 Section 13.1 closing sentence (same as v1.21). */
export const V122_SECTION_13_1_END = V121_SECTION_13_1_END;
/** v1.23 Section 13.1 closing sentence. */
export const V123_SECTION_13_1_END =
  `For each day you use a toll road, you also pay the [[${TOLL_PROCESSING_FEE_TERM}]] shown in Section 4, in addition to the toll amounts. You can avoid this fee by using your own SunPass or toll transponder.`;

/** v1.22 Section 13.6 body (same as v1.21). */
export const V122_SECTION_13_6 = V121_SECTION_13_6;
/** v1.23 Section 13.6 body. */
export const V123_SECTION_13_6 =
  "**13.6 Third-Party Toll Billing.** If we use a third-party toll billing service, that service's fee may be billed to you instead of, and not in addition to, our toll fee shown in Section 4. We will not charge you both. You authorize us to share the information in Section 13.3 with that service.";

/** Exact substitution that fails loudly if the v1.22 anchor text is not found. */
function sub(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at < 0) throw new Error(`agreement-v123: v1.22 anchor not found: ${from.slice(0, 80)}`);
  if (text.indexOf(from, at + from.length) >= 0) throw new Error(`agreement-v123: v1.22 anchor is not unique: ${from.slice(0, 80)}`);
  return text.replace(from, to);
}

if (V122_TERM_DEFAULTS.fee_toll_processing !== "$2.50") {
  throw new Error("agreement-v123: v1.22 fee_toll_processing is no longer $2.50");
}
if (V122_TERM_DEFAULTS.fee_citation_admin !== "$25") {
  throw new Error("agreement-v123: fee_citation_admin is no longer $25");
}

let s = V122_SOURCE;
s = sub(s, "#- Vehicle Rental Agreement (v1.22)", "#- Vehicle Rental Agreement (v1.23)");
s = sub(s, V122_TOLL_ROW, V123_TOLL_ROW);
s = sub(s, V122_SECTION_13_1_END, V123_SECTION_13_1_END);
s = sub(s, V122_SECTION_13_6, V123_SECTION_13_6);

if (!s.includes("[[fee_toll_processing]]")) throw new Error("agreement-v123: toll processing fee term is missing");
if (s.includes("processing fee per toll")) throw new Error("agreement-v123: per-toll fee wording is still present");
if (!s.includes("your own SunPass or toll transponder")) throw new Error("agreement-v123: SunPass opt-out is missing");
if (!s.includes("[[fee_citation_admin]] administrative fee per citation")) throw new Error("agreement-v123: citation administrative fee row changed");
if (/[\u2013\u2014]/.test(s)) throw new Error("agreement-v123: source has an em dash or en dash");
if (/\b(Partner|JV|joint venture)\b/.test(s)) throw new Error("agreement-v123: source uses a partnership word");

export const V123_SOURCE = s;

/** v1.23 prints the v1.22 contract values, with the daily toll fee. */
export const V123_TERM_DEFAULTS: Record<string, string> = {
  ...V122_TERM_DEFAULTS,
  [TOLL_PROCESSING_FEE_TERM]: V123_TOLL_PROCESSING_FEE,
};
