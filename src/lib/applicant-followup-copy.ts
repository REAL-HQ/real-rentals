/**
 * New Applicant Follow-Up copy (the 5-minute and day 1/2/3 messages).
 *
 * The live copy is stored in the database (public.automation_steps, workflow
 * 10abc873-e486-41d5-87ae-ab495460a847), not in code. This file is the
 * reviewed source for it: proposed/applicant-followup-insurance-upfront-2026-11-29.sql
 * writes exactly these bodies, and only after Dolmar approves it.
 *
 * Nov 29, 2026 (Dolmar, t848u): say upfront that insurance is included in the
 * weekly rental (plain wording, never "Big news" or "now included": that was
 * for applicants from before Nov 16, 2026), and ask in the first messages how
 * soon they need a car so the team knows who is ready to start.
 *
 * Each step has a gig-driver body and a body_not_driving for applicants who
 * are not driving for a gig app yet (automations.server.ts picks one). Asks
 * for the gig app profile screenshot (trips or deliveries and rating) or the
 * proof of income. Never names the insurance broker or carrier, never says
 * "no extra cost". Every text keeps the STOP line. Step 3 (day 1 text) is
 * turned off (Nov 29) and its copy is left as is.
 */
export const APPLICANT_FOLLOWUP_WORKFLOW_ID = "10abc873-e486-41d5-87ae-ab495460a847";

export type FollowupStepCopy = {
  id: string;
  stepOrder: number;
  channel: "email" | "sms";
  delayMinutes: number;
  subject: string | null;
  body: string;
  bodyNotDriving: string;
};

export type FollowupStepBefore = { subject: string | null; body: string; bodyNotDriving: string };

export const APPLICANT_FOLLOWUP_COPY: FollowupStepCopy[] = [
  {
    id: "76c4268c-5af4-4eea-9951-e9dcac9f4dbe",
    stepOrder: 1,
    channel: "email",
    delayMinutes: 5,
    subject: "We Got Your Application, {{first_name}}",
    body: `Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.

One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}`,
    bodyNotDriving: `Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.

One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}`,
  },
  {
    id: "0a5d1ff8-c244-4baa-8404-f3ee7a4f1e9b",
    stepOrder: 2,
    channel: "sms",
    delayMinutes: 5,
    subject: null,
    body: "Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.",
  },
  {
    id: "5b74cbc3-f4ab-4de3-b570-c6027f238eff",
    stepOrder: 3,
    channel: "sms",
    delayMinutes: 1440,
    subject: null,
    body: "Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
  },
  {
    id: "d6dfc65c-2c5f-41ae-a242-f27277c55ffd",
    stepOrder: 4,
    channel: "email",
    delayMinutes: 2880,
    subject: "Checking In on Your REAL RENTALS Application",
    body: `Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.

If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS`,
    bodyNotDriving: `Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.

If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS`,
  },
  {
    id: "3db206a9-aaee-4308-ae27-980ae5be19bb",
    stepOrder: 5,
    channel: "sms",
    delayMinutes: 4320,
    subject: null,
    body: "Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.",
  },
];

/** Live copy read from production on 2026-11-29 (read-only), kept for the before/after review. */
export const APPLICANT_FOLLOWUP_COPY_BEFORE: Record<string, FollowupStepBefore> = {
  "76c4268c-5af4-4eea-9951-e9dcac9f4dbe": {
    subject: "We Got Your Application, {{first_name}}",
    body: `Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}`,
    bodyNotDriving: `Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}`,
  },
  "0a5d1ff8-c244-4baa-8404-f3ee7a4f1e9b": {
    subject: null,
    body: "Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload a screenshot of your gig app profile showing your trips/deliveries and rating (earnings optional): {{resume_link}} Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload your proof of income (an income document or an earnings screenshot): {{resume_link}} Reply STOP to opt out.",
  },
  "5b74cbc3-f4ab-4de3-b570-c6027f238eff": {
    subject: null,
    body: "Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.",
  },
  "d6dfc65c-2c5f-41ae-a242-f27277c55ffd": {
    subject: "Checking In on Your REAL RENTALS Application",
    body: `Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.

If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS`,
    bodyNotDriving: `Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.

If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS`,
  },
  "3db206a9-aaee-4308-ae27-980ae5be19bb": {
    subject: null,
    body: "Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.",
    bodyNotDriving: "Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your proof of income (an income document or an earnings screenshot) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.",
  },
};
