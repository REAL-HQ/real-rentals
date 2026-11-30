/**
 * New Applicant Follow-Up texts, fun versions (Dolmar, t859u, Nov 29, 2026;
 * from docs/handoff/REAL-RENTALS-Automated-Texts-Fun-Versions.pdf).
 *
 * The live copy sits in public.automation_steps. APPLICANT_FOLLOWUP_COPY in
 * applicant-followup-copy.ts is what is live now (PR 630, applied Nov 29);
 * this file holds the next wording for the three text steps only, and
 * proposed/applicant-followup-fun-texts-2026-11-29.sql writes exactly these
 * bodies, guarded on the live ones, only after Dolmar approves it. Emails,
 * subjects, delays, on/off and skip flags are not touched. Step 3 (day 1)
 * gets the new wording but stays turned off.
 */
import { APPLICANT_FOLLOWUP_COPY } from "@/lib/applicant-followup-copy";

export type FunStepCopy = { id: string; stepOrder: number; body: string; bodyNotDriving: string };

export const APPLICANT_FOLLOWUP_FUN_COPY: FunStepCopy[] = [
  {
    id: "0a5d1ff8-c244-4baa-8404-f3ee7a4f1e9b",
    stepOrder: 2,
    body: "Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.",
  },
  {
    id: "5b74cbc3-f4ab-4de3-b570-c6027f238eff",
    stepOrder: 3,
    body: "Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
  },
  {
    id: "3db206a9-aaee-4308-ae27-980ae5be19bb",
    stepOrder: 5,
    body: "Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.",
  },
];

/** The live text of each step (read from production Nov 29, 2026, 10:35 PM ET; equals APPLICANT_FOLLOWUP_COPY). */
export const APPLICANT_FOLLOWUP_FUN_BEFORE: Record<string, { body: string; bodyNotDriving: string }> = Object.fromEntries(
  APPLICANT_FOLLOWUP_FUN_COPY.map((s) => {
    const live = APPLICANT_FOLLOWUP_COPY.find((c) => c.id === s.id)!;
    return [s.id, { body: live.body, bodyNotDriving: live.bodyNotDriving }];
  }),
);
