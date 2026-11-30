-- PREPARED, NOT RUN. Needs Dolmar's approval. Do not copy into supabase/migrations.
--
-- New Applicant Follow-Up (workflow 10abc873-e486-41d5-87ae-ab495460a847):
-- say upfront that insurance is included in the weekly rental, and ask in the
-- first messages how soon they need a car (Dolmar, t848u, Nov 29, 2026).
-- Plain wording only ("Insurance is included in your weekly rental"), never
-- "Big news" or "now included". No insurance broker or carrier named. Every
-- text keeps "Reply STOP to opt out."
--
-- Copy only: subject, order, delays, channels, is_active, skip_when_profile_complete
-- and the workflow's on/off are unchanged. Step 3 (day 1 text, turned off
-- Nov 29) is not touched. Each UPDATE is pinned to step id, workflow id AND
-- the current body and body_not_driving, so it changes nothing if anyone has
-- edited a step since the 2026-11-29 read.
-- Source of truth: src/lib/applicant-followup-copy.ts (tests keep them equal).
BEGIN;

-- Step 1 · Email · 5 min
-- BEFORE:
--   Hi {{first_name}},
--
--   Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.
--
--   Want to get on the road faster? Finish Step 2 here: {{resume_link}}
--
--   The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.
--
--   Questions? Just reply to this email. It comes straight to us.
--
--   REAL RENTALS
--   {{company_phone}}
-- BEFORE (not driving yet):
--   Hi {{first_name}},
--
--   Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.
--
--   Want to get on the road faster? Finish Step 2 here: {{resume_link}}
--
--   The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.
--
--   Questions? Just reply to this email. It comes straight to us.
--
--   REAL RENTALS
--   {{company_phone}}
-- AFTER:
--   Hi {{first_name}},
--
--   Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.
--
--   One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.
--
--   Want to get on the road faster? Finish Step 2 here: {{resume_link}}
--
--   The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.
--
--   Questions? Just reply to this email. It comes straight to us.
--
--   REAL RENTALS
--   {{company_phone}}
-- AFTER (not driving yet):
--   Hi {{first_name}},
--
--   Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.
--
--   One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.
--
--   Want to get on the road faster? Finish Step 2 here: {{resume_link}}
--
--   The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.
--
--   Questions? Just reply to this email. It comes straight to us.
--
--   REAL RENTALS
--   {{company_phone}}
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.

One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}$b$,
  body_not_driving = $n$Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now. Insurance is included in your weekly rental, so there's no need to shop for coverage.

One quick question: how soon do you need a car? Just reply to this email with this week, next week, or later.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}$n$
WHERE id = '76c4268c-5af4-4eea-9951-e9dcac9f4dbe' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}$old$
  AND body_not_driving = $oldn$Hi {{first_name}},

Thanks for applying to rent with REAL RENTALS. Your application is in, and our team is reviewing it now.

Want to get on the road faster? Finish Step 2 here: {{resume_link}}

The main thing we need is your proof of income (an income document or an earnings screenshot). The link is private to you and works for 14 days. If you've already done it, you're all set.

Questions? Just reply to this email. It comes straight to us.

REAL RENTALS
{{company_phone}}$oldn$;

-- Step 2 · SMS · 5 min (day 0)
-- BEFORE:
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload a screenshot of your gig app profile showing your trips/deliveries and rating (earnings optional): {{resume_link}} Reply STOP to opt out.
-- BEFORE (not driving yet):
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload your proof of income (an income document or an earnings screenshot): {{resume_link}} Reply STOP to opt out.
-- AFTER:
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
-- AFTER (not driving yet):
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$b$,
  body_not_driving = $n$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$n$
WHERE id = '0a5d1ff8-c244-4baa-8404-f3ee7a4f1e9b' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload a screenshot of your gig app profile showing your trips/deliveries and rating (earnings optional): {{resume_link}} Reply STOP to opt out.$old$
  AND body_not_driving = $oldn$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! To qualify faster, upload your proof of income (an income document or an earnings screenshot): {{resume_link}} Reply STOP to opt out.$oldn$;

-- Step 4 · Email · day 2
-- BEFORE:
--   Hi {{first_name}},
--
--   Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.
--
--   If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.
--
--   Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.
--
--   REAL RENTALS
-- BEFORE (not driving yet):
--   Hi {{first_name}},
--
--   Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.
--
--   If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.
--
--   Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.
--
--   REAL RENTALS
-- AFTER:
--   Hi {{first_name}},
--
--   Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.
--
--   If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.
--
--   Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.
--
--   REAL RENTALS
-- AFTER (not driving yet):
--   Hi {{first_name}},
--
--   Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.
--
--   If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.
--
--   Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.
--
--   REAL RENTALS
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.

If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS$b$,
  body_not_driving = $n$Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road. Insurance is included in your weekly rental, so there's no need to shop for coverage.

If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS$n$
WHERE id = 'd6dfc65c-2c5f-41ae-a242-f27277c55ffd' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.

If you haven't sent it yet, the main thing we need is a screenshot of your gig app profile showing your number of trips or deliveries and your rating. Earnings screenshots are optional. You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS$old$
  AND body_not_driving = $oldn$Hi {{first_name}},

Just checking in. Your application with REAL RENTALS is still open, and we'd love to help you get on the road.

If you haven't sent it yet, the main thing we need is your proof of income (an income document or an earnings screenshot). You can reply to this email with it.

Questions? Reply here or call us at {{company_phone}}. If your plans have changed, let us know and we'll close it out.

REAL RENTALS$oldn$;

-- Step 5 · SMS · day 3
-- BEFORE:
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.
-- BEFORE (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your proof of income (an income document or an earnings screenshot) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.
-- AFTER:
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.
-- AFTER (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.$b$,
  body_not_driving = $n$Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.$n$
WHERE id = '3db206a9-aaee-4308-ae27-980ae5be19bb' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.$old$
  AND body_not_driving = $oldn$Hi {{first_name}}, REAL RENTALS here. Still want a car? Send your proof of income (an income document or an earnings screenshot) here: {{resume_link}} or call {{company_phone}}. Plans changed? Just let us know. Reply STOP to opt out.$oldn$;

COMMIT;
