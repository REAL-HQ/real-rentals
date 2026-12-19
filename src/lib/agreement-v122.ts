// REAL RENTALS Vehicle Rental Agreement v1.22 (Insurance Included): v1.21
// (agreement-v121.ts) with recovery and return-location wording, off-session
// card charges after return or repossession, credit-bureau reporting consent,
// Section 4 fee-table minimums, prohibited engine idling, and a post-return
// final-statement timeline. Client-safe.
//
// v1.22 is derived from the v1.21 source by exact substitutions (sub() throws
// if the v1.21 text it anchors on ever changes), so every other v1.21 word is
// kept. v1.21 and older stay exported and renderable: signed agreements keep
// the exact text they were signed with (agreements.body). The toll processing
// fee still applies to rentals whose current signed agreement is v1.21 or
// later (see toll-processing-fee.ts).

import { V121_SOURCE, V121_TERM_DEFAULTS } from "@/lib/agreement-v121";

/** Fill-in term values that change in v1.22. */
export const V121_FEE_KEY = "Actual replacement cost + Loss of Use";
export const V122_FEE_KEY = "$150 minimum or actual replacement or rekeying cost (whichever is greater) + Loss of Use";
export const V121_FEE_TOWING = "$250 + actual third-party recovery, tow, impound, and storage costs";
export const V122_FEE_TOWING =
  "$250 recovery fee whenever REAL RENTALS or its team or agents must pick up or retrieve the Vehicle away from our office/shop or agreed-upon location, including after default or a voluntary pickup after non-payment, plus any actual third-party recovery, tow, locksmith, impound, or storage costs";

/** Section 4 intro. */
export const V121_SECTION_4_INTRO =
  'This table lists everything you may be charged. Where it says "actual," we charge the actual cost and send a receipt or invoice.';
export const V122_SECTION_4_INTRO =
  'This table lists everything you may be charged. Where it says "actual," we charge the actual cost and send a receipt or invoice. You must return the Vehicle to our office/shop or agreed-upon location.';

/** Section 4 key / fob row. */
export const V121_KEY_ROW = "| Lost or damaged key / fob | [[fee_key]]";
export const V122_KEY_ROW = "| Lost, unreturned, or damaged key or fob | [[fee_key]]";
/** Section 4 GPS / starter-interrupt tampering row (new in v1.22). */
export const V122_GPS_TAMPER_ROW =
  "| GPS, Telematics, or starter-interrupt device tampering | $250 fee + actual repair or replacement cost";
/** Section 4 toll transponder replacement row (new in v1.22; amount already in Section 13.5). */
export const V122_TRANSPONDER_ROW = "| Toll transponder replacement | $25";
export const V121_TOLL_ROW =
  "| Tolls (SunPass / toll-by-plate) | Actual amount owed + [[fee_toll_processing]] processing fee per toll";

/** Section 3.3 Card on File. */
export const V121_SECTION_3_3 =
  "**3.3 Card on File.** Whatever method you use for rent, you must keep a valid debit or credit card in your name on file for the entire rental and until everything you owe is paid. You authorize us to charge that card for any amount you owe under this Agreement, with a receipt for each charge. [[deposit_clause]] If a charge is declined, you authorize us to retry it and to charge any replacement card you give us, and you remain responsible for the balance.";
export const V122_SECTION_3_3 =
  `${V121_SECTION_3_3} You authorize us to make off-session charges to the saved card on file after return, termination, or repossession for all unpaid or late-arriving amounts owed under this Agreement, including past-due rent, late fees, tolls, citations, replacement keys or rekeying, towing or recovery, cleaning, and damage, until the balance is $0.`;

/** Section 3.4 Autopay. */
export const V121_SECTION_3_4 =
  "**3.4 Autopay.** If you choose Autopay, you authorize REAL RENTALS to charge your card on file for the Amount Due Each Payment, in advance, on the same day of each payment period, starting on the Rental Start Date, until your rental ends and the Vehicle is returned. A failed Autopay charge is a late payment. Billing for rent ends when the Vehicle is returned and checked in, and we will cancel Autopay within one (1) business day after that. Cancelling Autopay, disputing a charge, or removing your card without returning the Vehicle does not end your rental or your duty to pay.";
export const V122_SECTION_3_4 =
  `${V121_SECTION_3_4} Cancelling Autopay at check-in does not end your duty to keep a card on file or our authorization to charge that saved card off-session for any unpaid or late-arriving amount until the balance is $0.`;

/** Section 10.2 closing bullets and the prohibited-use sentence. */
export const V121_SECTION_10_2_END = `- modify the Vehicle, including window tint, stereo, lighting, or decals other than required Platform signage; or
- leave the Vehicle unlocked, running unattended, or with the keys inside.
A prohibited use may void insurance coverage, and you are responsible for all losses that result.`;
export const V122_SECTION_10_2_END = `- modify the Vehicle, including window tint, stereo, lighting, or decals other than required Platform signage;
- excessive or prolonged engine idling, including leaving the engine running unattended or idling for extended periods; or
- leave the Vehicle unlocked, running unattended, or with the keys inside.
A prohibited use may void insurance coverage, and you are responsible for all losses that result. If you engage in excessive or prolonged engine idling, including leaving the engine running unattended or idling for extended periods, you are responsible for the resulting wear, maintenance, or repair costs.`;

/** Section 13.4 late items. */
export const V121_SECTION_13_4 =
  "**13.4 Items That Arrive Late; Declined Charges.** A toll or citation may reach us after the Rental Period ends. You remain responsible for it, and under Section 3.3 we may charge your card on file for it as it comes in, until everything you owe is paid. If a charge for a toll, citation, or fee is declined, you must give us a working payment method within 1 day of our notice.";
export const V122_SECTION_13_4 =
  "**13.4 Items That Arrive Late; Declined Charges.** A toll or citation may reach us after the Rental Period ends. You remain responsible for it, and under Section 3.3 we may charge your saved card on file off-session for it as it comes in, including after return, termination, or repossession, and even after recurring rent Autopay is cancelled at check-in, until everything you owe is paid and the balance is $0. If a charge for a toll, citation, or fee is declined, you must give us a working payment method within 1 day of our notice.";

/** Section 17.1 Return. */
export const V121_SECTION_17_1 =
  "**17.1 Return.** Return the Vehicle on time, at the agreed place, with its keys and all equipment, all personal items removed, the same fuel level, and in the same condition except normal wear. The rental ends only when we check the Vehicle in.";
export const V122_SECTION_17_1 =
  "**17.1 Return.** Return the Vehicle on time to our office/shop or agreed-upon location, with its keys and all equipment, all personal items removed, the same fuel level, and in the same condition except normal wear. If REAL RENTALS or its team or agents must pick up or retrieve the Vehicle away from our office/shop or agreed-upon location, including after default or a voluntary pickup after non-payment, the $250 recovery fee in Section 4 applies, plus any actual third-party recovery, tow, locksmith, impound, or storage costs. The rental ends only when we check the Vehicle in.";

/** Section 24 Collections. */
export const V121_SECTION_24 =
  "If you don't pay what you owe, we may send your account to a collection agency or attorney and report it as the law allows. To the extent Florida law allows, you will pay our reasonable costs of collection, court costs, and reasonable attorney's fees. In any lawsuit about this Agreement, the prevailing party may recover its reasonable attorney's fees and costs, including on appeal.";
export const V122_SECTION_24 =
  "If you don't pay what you owe, we may send your account to a collection agency or attorney and report it as the law allows. You consent to REAL RENTALS reporting any unpaid balance to the national credit bureaus (Equifax, Experian, and TransUnion), directly or through a collection agency, in addition to sending your account to a collection agency or attorney and recovering attorney's fees and costs as this Section allows. After return or recovery, we may issue an itemized final statement within 14 to 30 days, with late-arriving tolls and citations billed as they are received. The statement will include a clear due date. If the balance remains unpaid after that due date, we may turn the unpaid balance over to collections. To the extent Florida law allows, you will pay our reasonable costs of collection, court costs, and reasonable attorney's fees. In any lawsuit about this Agreement, the prevailing party may recover its reasonable attorney's fees and costs, including on appeal.";

/** Section 28 Survival. */
export const V121_SECTION_28_SURVIVAL =
  "**Survival.** Your payment, damage, indemnity, toll and citation, chargeback, and collection obligations survive the end of this Agreement.";
export const V122_SECTION_28_SURVIVAL =
  "**Survival.** Your payment, damage, indemnity, toll and citation, chargeback, and collection obligations survive the end of this Agreement. Your authorization for off-session charges to the saved card on file also survives return, termination, or repossession, until every unpaid or late-arriving amount owed under this Agreement is paid and the balance is $0, including past-due rent, late fees, tolls, citations, replacement keys or rekeying, towing or recovery, cleaning, and damage, even after recurring rent Autopay is cancelled at check-in.";

/** Exact substitution that fails loudly if the v1.21 anchor text is not found. */
function sub(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at < 0) throw new Error(`agreement-v122: v1.21 anchor not found: ${from.slice(0, 80)}`);
  if (text.indexOf(from, at + from.length) >= 0) throw new Error(`agreement-v122: v1.21 anchor is not unique: ${from.slice(0, 80)}`);
  return text.replace(from, to);
}

if (V121_TERM_DEFAULTS.fee_key !== V121_FEE_KEY) {
  throw new Error("agreement-v122: v1.21 fee_key is no longer the prior key wording");
}
if (V121_TERM_DEFAULTS.fee_towing !== V121_FEE_TOWING) {
  throw new Error("agreement-v122: v1.21 fee_towing is no longer the prior recovery wording");
}
if (V121_TERM_DEFAULTS.fee_toll_processing !== "$2.50") {
  throw new Error("agreement-v122: fee_toll_processing is no longer $2.50");
}
if (V121_TERM_DEFAULTS.fee_citation_admin !== "$25") {
  throw new Error("agreement-v122: fee_citation_admin is no longer $25");
}

let s = V121_SOURCE;
s = sub(s, "#- Vehicle Rental Agreement (v1.21)", "#- Vehicle Rental Agreement (v1.22)");
s = sub(s, V121_SECTION_3_3, V122_SECTION_3_3);
s = sub(s, V121_SECTION_3_4, V122_SECTION_3_4);
s = sub(s, V121_SECTION_4_INTRO, V122_SECTION_4_INTRO);
s = sub(s, V121_TOLL_ROW, `${V121_TOLL_ROW}\n${V122_TRANSPONDER_ROW}`);
s = sub(s, V121_KEY_ROW, `${V122_KEY_ROW}\n${V122_GPS_TAMPER_ROW}`);
s = sub(s, V121_SECTION_10_2_END, V122_SECTION_10_2_END);
s = sub(s, V121_SECTION_13_4, V122_SECTION_13_4);
s = sub(s, V121_SECTION_17_1, V122_SECTION_17_1);
s = sub(s, V121_SECTION_24, V122_SECTION_24);
s = sub(s, V121_SECTION_28_SURVIVAL, V122_SECTION_28_SURVIVAL);

if (!s.includes("[[fee_toll_processing]]")) throw new Error("agreement-v122: toll processing fee term is missing");
if (!s.includes("[[fee_citation_admin]] administrative fee per citation")) throw new Error("agreement-v122: citation administrative fee row changed");
if (!s.includes(V122_SECTION_3_3)) throw new Error("agreement-v122: Section 3.3 is missing the off-session authorization");
if (!s.includes(V122_SECTION_17_1)) throw new Error("agreement-v122: Section 17.1 is missing the return-location wording");
if (!s.includes("Equifax, Experian, and TransUnion")) throw new Error("agreement-v122: Section 24 is missing credit-bureau consent");
if (!s.includes("itemized final statement within 14 to 30 days")) throw new Error("agreement-v122: Section 24 is missing the final-statement timeline");
if (!s.includes(V122_GPS_TAMPER_ROW)) throw new Error("agreement-v122: Section 4 is missing the GPS tampering row");
if (!s.includes(V122_TRANSPONDER_ROW)) throw new Error("agreement-v122: Section 4 is missing the transponder replacement row");
if (!s.includes("excessive or prolonged engine idling")) throw new Error("agreement-v122: Section 10 is missing the idling prohibition");
if (s.includes(V121_SECTION_17_1)) throw new Error("agreement-v122: Section 17.1 still has the v1.21 return wording");
if (/kill switch/i.test(s)) throw new Error("agreement-v122: source uses kill switch");
if (/\b(Partner|JV|joint venture)\b/.test(s)) throw new Error("agreement-v122: source uses a partnership word");
if (/[\u2013\u2014]/.test(s)) throw new Error("agreement-v122: source has an em dash or en dash");

export const V122_SOURCE = s;

/** v1.22 prints the v1.21 contract values, with the updated key and recovery fees. */
export const V122_TERM_DEFAULTS: Record<string, string> = {
  ...V121_TERM_DEFAULTS,
  fee_key: V122_FEE_KEY,
  fee_towing: V122_FEE_TOWING,
};
