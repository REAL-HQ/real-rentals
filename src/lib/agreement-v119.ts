// REAL RENTALS Vehicle Rental Agreement v1.19 (Insurance Included): v1.18
// (agreement-v118.ts) with Section 21 indemnity wording that covers claims
// occasioned wholly or in part by the renter's use or acts, including when
// a Protected Party is also alleged or found to be negligent, while still
// excluding a Protected Party's own sole negligence, gross negligence, or
// intentional misconduct. Client-safe.
//
// v1.19 is derived from the v1.18 source by exact substitutions (sub() throws
// if the v1.18 text it anchors on ever changes), so every other v1.18 word is
// kept. v1.18 stays exported and renderable: signed agreements keep the exact
// text they were signed with (agreements.body), and the library keeps v1.18
// as its own family.

import { V118_SOURCE, V118_TERM_DEFAULTS } from "@/lib/agreement-v118";

/** v1.18 (and earlier Insurance Included) Section 21 body. */
export const V118_SECTION_21 =
  'To the fullest extent the law allows, you will defend, indemnify, and hold harmless REAL RENTALS, any Vehicle Owner, and their owners, members, managers, employees, and agents (the "Protected Parties") from all claims, lawsuits, demands, damages, judgments, settlements, fines, penalties, losses, and costs, including reasonable attorney\'s fees, expert fees, and recovery costs, brought by anyone (including passengers, other drivers, pedestrians, property owners, Platforms, insurers, and government agencies) that arise from: (a) the use, operation, possession, or condition of the Vehicle during the Rental Period, by you or anyone you allowed to use it; (b) any breach of this Agreement; or (c) any false information you gave. This includes amounts above, or excluded from, the Renter Policy or any Platform insurance, and any amount a Protected Party must pay as owner of the Vehicle. This indemnity does not cover a Protected Party\'s own sole negligence, gross negligence, or intentional misconduct. It survives the end of this Agreement.';

/** v1.19 Section 21 body: same typography, with "wholly or in part" coverage. */
export const V119_SECTION_21 =
  'To the fullest extent the law allows, you will defend, indemnify, and hold harmless REAL RENTALS, any Vehicle Owner, and their owners, members, managers, employees, and agents (the "Protected Parties") from all claims, lawsuits, demands, damages, judgments, settlements, fines, penalties, losses, and costs, including reasonable attorney\'s fees, expert fees, and recovery costs, brought by anyone (including passengers, other drivers, pedestrians, property owners, Platforms, insurers, and government agencies) that arise from or are occasioned wholly or in part by: (a) the use, operation, possession, or condition of the Vehicle during the Rental Period, by you or anyone you allowed to use it; (b) any act or omission of you or anyone you allowed to use the Vehicle; (c) any breach of this Agreement; or (d) any false information you gave. This includes amounts above, or excluded from, the Renter Policy or any Platform insurance, and any amount a Protected Party must pay as owner of the Vehicle. This indemnity applies even if a Protected Party is alleged or found to be negligent, so long as the claim is also occasioned wholly or in part by your acts or omissions, or by the use of the Vehicle during the Rental Period. This indemnity does not cover a Protected Party\'s own sole negligence, gross negligence, or intentional misconduct. It survives the end of this Agreement.';

/** Exact substitution that fails loudly if the v1.18 anchor text is not found. */
function sub(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at < 0) throw new Error(`agreement-v119: v1.18 anchor not found: ${from.slice(0, 80)}`);
  if (text.indexOf(from, at + from.length) >= 0) throw new Error(`agreement-v119: v1.18 anchor is not unique: ${from.slice(0, 80)}`);
  return text.replace(from, to);
}

if (!V118_SOURCE.includes("## 21. Indemnification\n" + V118_SECTION_21)) {
  throw new Error("agreement-v119: v1.18 no longer has the prior Section 21 body");
}

let s = V118_SOURCE;
s = sub(s, "#- Vehicle Rental Agreement (v1.18)", "#- Vehicle Rental Agreement (v1.19)");
s = sub(s, V118_SECTION_21, V119_SECTION_21);

if (!s.includes("## 21. Indemnification\n" + V119_SECTION_21)) {
  throw new Error("agreement-v119: Section 21 is missing the new indemnity wording");
}
if (!s.includes("occasioned wholly or in part")) {
  throw new Error("agreement-v119: Section 21 is missing wholly or in part");
}
if (!s.includes("any act or omission of you or anyone you allowed to use the Vehicle")) {
  throw new Error("agreement-v119: Section 21 is missing the act or omission trigger");
}
if (!s.includes("This indemnity applies even if a Protected Party is alleged or found to be negligent")) {
  throw new Error("agreement-v119: Section 21 is missing the joint-negligence sentence");
}
if (!s.includes("This indemnity does not cover a Protected Party's own sole negligence, gross negligence, or intentional misconduct.")) {
  throw new Error("agreement-v119: Section 21 is missing the sole-negligence carve-out");
}
if (s.includes("that arise from: (a) the use, operation, possession, or condition of the Vehicle")) {
  throw new Error("agreement-v119: Section 21 still has the v1.18 arise-from wording");
}
if (s.includes("## 21. Indemnification.") || s.includes("**21. Indemnification.**")) {
  throw new Error("agreement-v119: Section 21 heading typography changed");
}
if (/[\u2013\u2014]/.test(s)) throw new Error("agreement-v119: source has an em dash or en dash");

export const V119_SOURCE = s;

/** v1.19 prints the same contract values as v1.18. */
export const V119_TERM_DEFAULTS: Record<string, string> = { ...V118_TERM_DEFAULTS };
