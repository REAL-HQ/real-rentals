// Owner FAQ on /partners#faq. The first eight question titles stay as live.
// Payouts, maintenance, insurance, and pull-out answers match the approved
// Nov 28 2026 wording. The twelve later questions are unchanged.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EXISTING_OWNER_FAQ_COUNT, OWNER_FAQS } from "../src/lib/owner-faq";

const EXISTING = [
  { q: "Do I keep the title to my vehicle?", a: "Yes. The title stays in your name at all times. We operate the vehicle on your behalf under a written management agreement." },
  { q: "How do payouts work?", a: "Compensation is a revenue share only. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50 between you and Real Rentals. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time." },
  { q: "Who pays for maintenance and repairs?", a: "We coordinate maintenance and repairs. All expenses are shared 50/50 between you and Real Rentals before payout, and each one is itemized on your monthly statement. When the vehicle is down, there is no revenue to share for that time." },
  { q: "Is insurance included for my vehicle?", a: "Yes. Partner vehicles carry full coverage with rideshare, including liability and physical damage. Exact limits, deductibles, and terms are provided in writing in the management agreement and policy documents." },
  { q: "How do you screen the drivers?", a: "Every driver passes a background check, MVR review, ID verification, and platform eligibility check before they're placed in a vehicle." },
  { q: "What if a driver stops paying or disappears?", a: "Every car is GPS-tracked. We handle collections and, if needed, recover the vehicle ourselves." },
  { q: "Can I pull my car out of the program?", a: "Yes. If your vehicle is currently rented, we need 30 days' notice so we can move the driver into a comparable vehicle. If it is not rented, removal can happen quickly, though reasonable notice is still preferred. We remove the GPS tracker and kill switch when the vehicle leaves the program." },
  { q: "Do I need to live in Tampa?", a: "No. Most owners are out-of-state. We handle all local operations, handoffs, inspections, and maintenance." },
] as const;

const ADDED = [
  "Do You Accept My Vehicle?",
  "Can I Enroll A Financed Vehicle?",
  "Where Are Vehicles Managed?",
  "What Does Fully Managed Include?",
  "What Up-Front Costs Do I Pay?",
  "Is There A Fixed Monthly Payment?",
  "Are There Usage Limits?",
  "Can I Keep My Personal Insurance?",
  "Who Handles Claims, Deductibles, And A Total Loss?",
  "What Documents Do I Need To Get Started?",
  "Can I See A Sample Agreement Or Earnings Examples?",
  "How Long Until My Vehicle Starts Earning?",
] as const;

const SKIPPED_OVERLAPS = [
  "Do I Keep The Title?",
  "How Do Payouts Work?",
  "Who Pays For Maintenance And Repairs?",
  "What Insurance Is In Place?",
  "How Do You Screen Drivers?",
  "What If A Driver Stops Paying Or Does Not Return The Car?",
  "Can I Pull My Vehicle Out Of The Program?",
];

const FORBIDDEN = [
  /[\u2013\u2014]/, // en or em dash
  /\bdeposit\b/i,
  /\bRoamly\b/i,
  /\bAllcom\b/i,
  /\bBristol\b/i,
  /\bProgressive\b/i,
];

describe("owner FAQ", () => {
  test("the original eight question titles stay first, with the four approved answer updates", () => {
    expect(EXISTING_OWNER_FAQ_COUNT).toBe(8);
    expect(OWNER_FAQS.slice(0, 8)).toEqual([...EXISTING]);
  });

  test("adds the approved questions that were not already on the page", () => {
    expect(OWNER_FAQS.map((f) => f.q).slice(8)).toEqual([...ADDED]);
    expect(OWNER_FAQS).toHaveLength(EXISTING.length + ADDED.length);
  });

  test("does not re-add overlapping draft questions", () => {
    const questions = new Set(OWNER_FAQS.map((f) => f.q));
    for (const q of SKIPPED_OVERLAPS) expect(questions.has(q)).toBe(false);
  });

  test("updated and new answers use approved wording, with no dashes, deposits, or carrier names", () => {
    const updatedTitles = new Set([
      "How do payouts work?",
      "Who pays for maintenance and repairs?",
      "Is insurance included for my vehicle?",
      "Can I pull my car out of the program?",
    ]);
    const checked = OWNER_FAQS.filter((item, i) => i >= 8 || updatedTitles.has(item.q));
    for (const item of checked) {
      expect(item.a.length).toBeGreaterThan(40);
      expect(item.q).toMatch(/^[A-Z]/);
      for (const re of FORBIDDEN) {
        expect(re.test(item.q) || re.test(item.a)).toBe(false);
      }
    }
    const byQ = Object.fromEntries(OWNER_FAQS.map((f) => [f.q, f.a]));
    expect(byQ["Are There Usage Limits?"]).toBe(
      "Our program runs on unlimited miles with no usage restrictions. If you need limited miles or any limitations, we may not be the best fit.",
    );
    expect(byQ["Is There A Fixed Monthly Payment?"]).toContain("Our program is revenue share only.");
    expect(byQ["Do You Accept My Vehicle?"]).toContain("2015 or newer");
    expect(byQ["Where Are Vehicles Managed?"]).toContain("coverage areas");
    expect(byQ["How do payouts work?"]).toBe(
      "Compensation is a revenue share only. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50 between you and Real Rentals. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time.",
    );
    expect(byQ["Who pays for maintenance and repairs?"]).toContain("All expenses are shared 50/50");
    expect(byQ["Is insurance included for my vehicle?"]).toContain("full coverage with rideshare, including liability and physical damage");
    expect(byQ["Can I pull my car out of the program?"]).toContain("30 days' notice");
    expect(byQ["Do You Accept My Vehicle?"]).toContain("you pay for a mechanic inspection");
    expect(byQ["What Up-Front Costs Do I Pay?"]).toContain("a vehicle inspection, and GPS tracker and kill switch installation and removal");
    expect(byQ["What Does Fully Managed Include?"]).toContain("You keep ownership and collect monthly payments.");
  });


  test("partner FAQ answers do not disclose prices", () => {
    for (const item of OWNER_FAQS) {
      expect(item.q.includes("$")).toBe(false);
      expect(item.a.includes("$")).toBe(false);
    }
  });

  test("the partners page renders this list", () => {
    const src = readFileSync("src/routes/partners.tsx", "utf8");
    expect(src).toContain('import { OWNER_FAQS } from "@/lib/owner-faq"');
    expect(src).toContain("const FAQS = OWNER_FAQS;");
    expect(src).toContain("{FAQS.map((f) =>");
  });
});
