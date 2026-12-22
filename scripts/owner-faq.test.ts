// Owner FAQ on /owners#faq. The first eight question titles stay as live.
// Public answers stay general: no prices, no kill switch, and no claim
// that most owners live out of state.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EXISTING_OWNER_FAQ_COUNT, OWNER_FAQS } from "../src/lib/owner-faq";

const EXISTING = [
  { q: "Do I keep the title to my vehicle?", a: "Yes. The title stays in your name at all times. We operate the vehicle on your behalf under a written management agreement." },
  { q: "How do payouts work?", a: "Our only pay is a management fee. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50. Your half is paid to you, and our half is our management fee. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time." },
  { q: "Who pays for maintenance and repairs?", a: "We coordinate maintenance and repairs. All expenses are shared 50/50 between you and Real Rentals before payout, and each one is itemized on your monthly statement. When the vehicle is down, there is no revenue to share for that time." },
  { q: "Is insurance included for my vehicle?", a: "Yes. Vehicles in our program carry full coverage with rideshare, including liability and physical damage, while your car is rented. Coverage details are provided in writing." },
  { q: "How do you screen the drivers?", a: "We carefully screen every driver before they're placed in a vehicle." },
  { q: "What if a driver stops paying or disappears?", a: "We handle it, including collections and, if needed, recovery of the vehicle." },
  { q: "Can I pull my car out of the program?", a: "Yes. Each vehicle has a 90-day minimum term from its first rental. After that, either of us can end it with at least 30 days' written notice." },
  { q: "Do I need to live in Tampa?", a: "No. Most of our owners are not local. We handle all local operations, handoffs, inspections, and maintenance." },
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
  test("the original eight question titles stay first, with the approved public answers", () => {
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
    for (const item of OWNER_FAQS) {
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
    expect(byQ["Is There A Fixed Monthly Payment?"]).toContain("Our only pay is our management fee, which is our half of what is left after expenses.");
    expect(byQ["Do You Accept My Vehicle?"]).toContain("2015 or newer");
    expect(byQ["Where Are Vehicles Managed?"]).toContain("coverage areas");
    expect(byQ["How do payouts work?"]).toBe(
      "Our only pay is a management fee. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50. Your half is paid to you, and our half is our management fee. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time.",
    );
    expect(byQ["Who pays for maintenance and repairs?"]).toContain("All expenses are shared 50/50");
    expect(byQ["Is insurance included for my vehicle?"]).toContain("full coverage with rideshare, including liability and physical damage");
    expect(byQ["Can I pull my car out of the program?"]).toBe("Yes. Each vehicle has a 90-day minimum term from its first rental. After that, either of us can end it with at least 30 days' written notice.");
    expect(byQ["Can I Keep My Personal Insurance?"]).toBe(
      "You keep the minimum coverage Florida requires to keep the vehicle registered, in your own name, unless we confirm in writing that you may be named on our coverage instead. We do not use your personal policy for claims. Coverage for the vehicle while it is in the program is set up by us.",
    );
    expect(byQ["Is insurance included for my vehicle?"]).toContain("Coverage details are provided in writing.");
    expect(byQ["Who Handles Claims, Deductibles, And A Total Loss?"]).toContain("is provided in writing");
    expect(byQ["Who Handles Claims, Deductibles, And A Total Loss?"]).not.toContain("management agreement");
    expect(byQ["Is insurance included for my vehicle?"]).not.toContain("management agreement");

    expect(byQ["Do You Accept My Vehicle?"]).toContain("you pay for a mechanic inspection");
    expect(byQ["What Up-Front Costs Do I Pay?"]).toContain("a vehicle inspection, and fleet equipment setup and removal");
    expect(byQ["What Up-Front Costs Do I Pay?"]).not.toMatch(/GPS/i);
    expect(byQ["What Does Fully Managed Include?"]).not.toMatch(/GPS/i);
    expect(byQ["What Does Fully Managed Include?"]).toContain("You keep ownership and collect monthly payments.");
    expect(byQ["Do I need to live in Tampa?"]).toContain("Most of our owners are not local");
    expect(byQ["Where Are Vehicles Managed?"]).toContain("Most of our owners are not local");
    expect(byQ["How do you screen the drivers?"]).toBe("We carefully screen every driver before they're placed in a vehicle.");
    expect(byQ["What if a driver stops paying or disappears?"]).toBe("We handle it, including collections and, if needed, recovery of the vehicle.");
    expect(byQ["What Documents Do I Need To Get Started?"]).not.toContain("You do not need to send it up front.");
  });

  test("partner FAQ answers stay vague and do not disclose prices, kill switches, or out-of-state residency", () => {
    for (const item of OWNER_FAQS) {
      const text = `${item.q} ${item.a}`;
      expect(text.includes("$")).toBe(false);
      expect(/kill switch/i.test(text)).toBe(false);
      expect(/out-of-state|out of state/i.test(text)).toBe(false);
    }
  });

  test("partner-facing FAQs do not volunteer insurance details or the old vehicle rule", () => {
    const investor = readFileSync("src/routes/investor-faq.tsx", "utf8");
    const owner = OWNER_FAQS.map((f) => `${f.q} ${f.a}`).join("\n");
    const NO_INSURANCE_DETAILS = [
      /exact limits/i,
      /policy documents/i,
      /policy details/i,
      /on request/i,
      /proof of insurance/i,
      /\bcarrier\b/i,
      /\bbroker\b/i,
      /insurance agent/i,
      /\b2018 or newer\b/i,
      /80,000/,
    ];
    for (const re of NO_INSURANCE_DETAILS) {
      expect(re.test(owner)).toBe(false);
      expect(re.test(investor)).toBe(false);
    }
    expect(investor).toContain("2015 or newer. There is no mileage cutoff.");
    expect(investor).toContain("it must pass a mechanic inspection");
    expect(investor).not.toMatch(/a: "[^"]*[\u2013\u2014][^"]*"/);
    expect(investor.includes("$")).toBe(false);
  });

  test("our 50% is described as a management fee, with no JV wording", () => {
    const owner = OWNER_FAQS.map((f) => `${f.q} ${f.a}`).join("\n");
    const investor = readFileSync("src/routes/investor-faq.tsx", "utf8");
    const owners = readFileSync("src/routes/owners.tsx", "utf8");
    for (const text of [owner, investor, owners]) {
      expect(/\bJV\b|joint[\s-]+venture/i.test(text)).toBe(false);
      expect(/no management fees?/i.test(text)).toBe(false);
      expect(/revenue share only/i.test(text)).toBe(false);
    }
    expect(owner).toContain("our half is our management fee");
    expect(investor).toContain("our half is our management fee");
    expect(owners).toContain("Our half is our management fee.");
  });

  test("the program is called the Owner Program, with no em dash in the title", () => {
    const owners = readFileSync("src/routes/owners.tsx", "utf8");
    const home = readFileSync("src/routes/index.tsx", "utf8");
    for (const text of [owners, home]) expect(/Partner Program/i.test(text)).toBe(false);
    expect(owners).toContain('{ title: "Owner Program | REAL RENTALS" }');
    expect(owners).toContain(">Owner Program</div>");
    expect(owners).toContain("Real Rentals Owner Program.");
    expect(home).toContain(">Owner Program</div>");
    expect(home).toContain("Learn About The Owner Program");
    const title = owners.match(/\{ title: "([^"]*)" \}/)?.[1] ?? "";
    expect(/[\u2013\u2014]/.test(title)).toBe(false);
  });

  test("the owners page renders this list", () => {
    const src = readFileSync("src/routes/owners.tsx", "utf8");
    expect(src).toContain('import { OWNER_FAQS } from "@/lib/owner-faq"');
    expect(src).toContain("const FAQS = OWNER_FAQS;");
    expect(src).toContain("{FAQS.map((f) =>");
  });
});
