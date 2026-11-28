// REAL RENTALS Vehicle Rental Agreement v1.20 (Insurance Included): v1.19
// (agreement-v119.ts) with Section 2.2 capped so automatic renewal cannot
// run the same agreement more than 11 months after the Rental Start Date.
// After that date the renter and REAL RENTALS must sign a new rental
// agreement. Client-safe.
//
// v1.20 is derived from the v1.19 source by exact substitutions (sub() throws
// if the v1.19 text it anchors on ever changes), so every other v1.19 word is
// kept. v1.19 stays exported and renderable: signed agreements keep the exact
// text they were signed with (agreements.body), and the library keeps v1.19
// as its own family. Section 10.1 and Section 20.1 are not changed.

import { V119_SOURCE, V119_TERM_DEFAULTS } from "@/lib/agreement-v119";

/** v1.19 (and earlier Insurance Included from v1.15) Section 2.2 body. */
export const V119_SECTION_2_2 =
  '**2.2 Automatic Renewal.** After the minimum term, your rental renews automatically for each payment period until you or we give notice under Section 2.3. You may not keep the Vehicle for any period that has not been paid for. If any payment is not received when due, the Rental Period expires at the end of the last paid period, and your right to possess the Vehicle ends at that time without further notice.';

/** v1.20 Section 2.2: same typography, with an 11-month cap on auto-renewal. */
export const V120_SECTION_2_2 =
  '**2.2 Automatic Renewal.** After the minimum term, your rental renews automatically for each payment period until you or we give notice under Section 2.3. Notwithstanding any automatic renewal, this Agreement will end no later than 11 months after the Rental Start Date. If you wish to continue renting after that date, you and REAL RENTALS must sign a new rental agreement. You may not keep the Vehicle for any period that has not been paid for. If any payment is not received when due, the Rental Period expires at the end of the last paid period, and your right to possess the Vehicle ends at that time without further notice.';

/** Exact substitution that fails loudly if the v1.19 anchor text is not found. */
function sub(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at < 0) throw new Error(`agreement-v120: v1.19 anchor not found: ${from.slice(0, 80)}`);
  if (text.indexOf(from, at + from.length) >= 0) throw new Error(`agreement-v120: v1.19 anchor is not unique: ${from.slice(0, 80)}`);
  return text.replace(from, to);
}

if (!V119_SOURCE.includes(V119_SECTION_2_2)) {
  throw new Error("agreement-v120: v1.19 no longer has the prior Section 2.2 body");
}

const V119_SECTION_10_1 =
  "**10.1 Permitted Use.** You may use the Vehicle for personal driving and for rideshare and delivery work under your own Platform accounts. Unlimited miles within 100 miles of Tampa are included, with no per-mile charge.";
const V119_SECTION_20_1 =
  "**20.1 Rental Business.** REAL RENTALS is engaged in the trade or business of renting motor vehicles. This Agreement is a rental of a motor vehicle for a period of less than one year.";

if (!V119_SOURCE.includes(V119_SECTION_10_1)) throw new Error("agreement-v120: v1.19 is missing Section 10.1");
if (!V119_SOURCE.includes(V119_SECTION_20_1)) throw new Error("agreement-v120: v1.19 is missing Section 20.1");

let s = V119_SOURCE;
s = sub(s, "#- Vehicle Rental Agreement (v1.19)", "#- Vehicle Rental Agreement (v1.20)");
s = sub(s, V119_SECTION_2_2, V120_SECTION_2_2);

if (!s.includes(V120_SECTION_2_2)) {
  throw new Error("agreement-v120: Section 2.2 is missing the 11-month cap");
}
if (!s.includes("end no later than 11 months after the Rental Start Date")) {
  throw new Error("agreement-v120: Section 2.2 is missing the 11-month end date");
}
if (!s.includes("you and REAL RENTALS must sign a new rental agreement")) {
  throw new Error("agreement-v120: Section 2.2 is missing the new-agreement sentence");
}
if (s.includes(V119_SECTION_2_2)) {
  throw new Error("agreement-v120: Section 2.2 still has the uncapped v1.19 wording");
}
if (!s.includes(V119_SECTION_10_1)) throw new Error("agreement-v120: Section 10.1 changed");
if (!s.includes(V119_SECTION_20_1)) throw new Error("agreement-v120: Section 20.1 changed");
if (/[\u2013\u2014]/.test(s)) throw new Error("agreement-v120: source has an em dash or en dash");

export const V120_SOURCE = s;

/** v1.20 prints the same contract values as v1.19. */
export const V120_TERM_DEFAULTS: Record<string, string> = { ...V119_TERM_DEFAULTS };
