// REAL RENTALS Vehicle Rental Agreement v1.21 (Insurance Included): v1.20
// (agreement-v120.ts) with a toll processing fee. Each toll we bill to the
// renter is charged at the actual amount plus a processing fee per toll
// (fill-in term fee_toll_processing, $2.50). Tickets, citations, camera fines
// and mailed notices keep the same administrative fee (fee_citation_admin,
// $25). Client-safe.
//
// v1.21 is derived from the v1.20 source by exact substitutions (sub() throws
// if the v1.20 text it anchors on ever changes), so every other v1.20 word is
// kept. v1.20 and older stay exported and renderable: signed agreements keep
// the exact text they were signed with (agreements.body), so a renter who
// signed v1.20 or older still pays tolls at cost with no added fee. The toll
// processing fee applies only to rentals whose current signed agreement is
// v1.21 or later (see toll-processing-fee.ts).

import { V120_SOURCE, V120_TERM_DEFAULTS } from "@/lib/agreement-v120";

/** Fill-in term key for the fee per toll. */
export const TOLL_PROCESSING_FEE_TERM = "fee_toll_processing";
/** Fee per toll as printed in the agreement. */
export const V121_TOLL_PROCESSING_FEE = "$2.50";

/** v1.20 Section 4 Fee Schedule row for tolls. */
export const V120_TOLL_ROW = "| Tolls (SunPass / toll-by-plate) | Actual amount owed, no added fee";
/** v1.21 Section 4 Fee Schedule row for tolls. */
export const V121_TOLL_ROW = `| Tolls (SunPass / toll-by-plate) | Actual amount owed + [[${TOLL_PROCESSING_FEE_TERM}]] processing fee per toll`;

/** v1.20 Section 13.1 closing sentence. */
export const V120_SECTION_13_1_END = "We add no fee of our own on ordinary tolls.";
/** v1.21 Section 13.1 closing sentence. */
export const V121_SECTION_13_1_END = `For each toll we bill to you, you also pay the [[${TOLL_PROCESSING_FEE_TERM}]] processing fee shown in Section 4, in addition to the toll amount.`;

/** v1.20 Section 13.6 body. */
export const V120_SECTION_13_6 =
  "**13.6 Third-Party Toll Billing.** If we use a third-party toll billing service, that service's fee may be billed to you instead of, and not in addition to, any fee of ours on ordinary tolls. Our fee on ordinary tolls remains $0. You authorize us to share the information in Section 13.3 with that service.";
/** v1.21 Section 13.6 body. */
export const V121_SECTION_13_6 =
  `**13.6 Third-Party Toll Billing.** If we use a third-party toll billing service, that service's fee may be billed to you instead of, and not in addition to, our [[${TOLL_PROCESSING_FEE_TERM}]] processing fee on the same toll. We will not charge you both. You authorize us to share the information in Section 13.3 with that service.`;

/** Exact substitution that fails loudly if the v1.20 anchor text is not found. */
function sub(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at < 0) throw new Error(`agreement-v121: v1.20 anchor not found: ${from.slice(0, 80)}`);
  if (text.indexOf(from, at + from.length) >= 0) throw new Error(`agreement-v121: v1.20 anchor is not unique: ${from.slice(0, 80)}`);
  return text.replace(from, to);
}

if (V120_TERM_DEFAULTS.fee_citation_admin !== "$25") {
  throw new Error("agreement-v121: fee_citation_admin is no longer $25");
}

let s = V120_SOURCE;
s = sub(s, "#- Vehicle Rental Agreement (v1.20)", "#- Vehicle Rental Agreement (v1.21)");
s = sub(s, V120_TOLL_ROW, V121_TOLL_ROW);
s = sub(s, V120_SECTION_13_1_END, V121_SECTION_13_1_END);
s = sub(s, V120_SECTION_13_6, V121_SECTION_13_6);

if (/no added fee|no fee of our own|remains \$0/i.test(s)) throw new Error("agreement-v121: a no-toll-fee sentence is still present");
if (!s.includes("[[fee_citation_admin]] administrative fee per citation")) throw new Error("agreement-v121: citation administrative fee row changed");
if (/[\u2013\u2014]/.test(s)) throw new Error("agreement-v121: source has an em dash or en dash");

export const V121_SOURCE = s;

/** v1.21 prints the v1.20 contract values plus the toll processing fee. */
export const V121_TERM_DEFAULTS: Record<string, string> = {
  ...V120_TERM_DEFAULTS,
  [TOLL_PROCESSING_FEE_TERM]: V121_TOLL_PROCESSING_FEE,
};
