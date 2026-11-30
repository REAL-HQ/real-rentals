-- PREPARED, NOT RUN. Needs Dolmar's approval. Do not copy into supabase/migrations.
--
-- New Applicant Follow-Up texts, fun versions (Dolmar, t859u, Nov 29, 2026),
-- workflow 10abc873-e486-41d5-87ae-ab495460a847. Texts only: steps 2 (day 0), 3 (day 1, stays OFF)
-- and 5 (day 3). Emails, subjects, delays, order, is_active and skip flags are
-- unchanged. Each UPDATE is pinned to the step id, workflow id AND the live body
-- and body_not_driving read on Nov 29, 2026 at 10:35 PM ET, so it changes nothing
-- if anyone edited a step since. Running it twice is a no-op.
-- Source of truth: src/lib/applicant-followup-fun-copy.ts (tests keep them equal).
BEGIN;

-- Step 2 · SMS
-- BEFORE:
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
-- BEFORE (not driving yet):
--   Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
-- AFTER:
--   Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
-- AFTER (not driving yet):
--   Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$b$,
  body_not_driving = $n$Hi {{first_name}}, it's REAL RENTALS! Thanks for applying, we can't wait to get you on the road. Insurance is included in your weekly rental. Want to qualify faster? Send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$n$
WHERE id = '0a5d1ff8-c244-4baa-8404-f3ee7a4f1e9b' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your gig app profile screenshot (trips/deliveries and rating): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$old$
  AND body_not_driving = $oldn$Hi {{first_name}}, it's REAL RENTALS. Thanks for applying! Insurance is included in your weekly rental. To qualify faster, send your proof of income (income document or earnings screenshot): {{resume_link}} How soon do you need a car? Reply this week, next week, or later. Reply STOP to opt out.$oldn$;

-- Step 3 · SMS
-- BEFORE:
--   Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.
-- BEFORE (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.
-- AFTER:
--   Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.
-- AFTER (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.$b$,
  body_not_driving = $n$Hi {{first_name}}, REAL RENTALS here! You're so close. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.$n$
WHERE id = '5b74cbc3-f4ab-4de3-b570-c6027f238eff' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your gig app profile screenshot with trips/deliveries and rating: {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.$old$
  AND body_not_driving = $oldn$Hi {{first_name}}, REAL RENTALS here. Your application is open. The main thing we need is your proof of income (an income document or an earnings screenshot): {{resume_link}} Questions? Call {{company_phone}}. Reply STOP to opt out.$oldn$;

-- Step 5 · SMS
-- BEFORE:
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.
-- BEFORE (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.
-- AFTER:
--   Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.
-- AFTER (not driving yet):
--   Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.
UPDATE public.automation_steps SET
  body = $b$Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.$b$,
  body_not_driving = $n$Hi {{first_name}}, REAL RENTALS here. Still need wheels? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? No worries, just reply. Reply STOP to opt out.$n$
WHERE id = '3db206a9-aaee-4308-ae27-980ae5be19bb' AND workflow_id = '10abc873-e486-41d5-87ae-ab495460a847'
  AND body = $old$Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your gig app profile screenshot (trips/deliveries and rating) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.$old$
  AND body_not_driving = $oldn$Hi {{first_name}}, REAL RENTALS here. Still want a car? Insurance is included in your weekly rental. Send your proof of income (income document or earnings screenshot) here: {{resume_link}} Plans changed? Just reply. Reply STOP to opt out.$oldn$;

COMMIT;
