-- Dec 19, 2026 Final Notice backfill for Schrita Thomas and Heather Bell.
-- NOT RUN. Apply only after 20261227020000_final_notices.sql is applied and Dolmar approves.
-- Idempotent: skips a renter who already has a notice on that rental.
-- notice_amount is the amount on the notice that was sent. line_items_snapshot lists the
-- itemized lines from that email. The two $250 Vehicle Recovery Fees were added to
-- Recovery on Dec 26, 2026, so Recovery is $1,100 (Schrita) / $1,000 (Heather), $2,100 total,
-- and each notice matches Recovery.

INSERT INTO public.final_notices
  (rental_id, application_id, revision, status, notice_amount, line_items_snapshot, sent_at, due_date, recipient_email, stripe_payment_url, notes, created_by_label)
SELECT r.id, r.application_id, 1, 'sent', 1100.00,
  '[
    {"reason":"unpaid_rent","label":"Weekly rent due December 9, 2026","amount":350.00},
    {"reason":"late_fees","label":"Late fees on the December 9, 2026 rent","amount":150.00},
    {"reason":"unpaid_rent","label":"Weekly rent due December 16, 2026","amount":350.00},
    {"reason":"towing_repo","label":"Vehicle Recovery Fee","amount":250.00}
  ]'::jsonb,
  '2026-12-19 13:00:17+00', '2026-12-29', 'schritathomas@gmail.com',
  'https://buy.stripe.com/28EaEXds434O8qi18f83C0X',
  'Final Notice emailed Dec 19, 2026 from team@drivereal.com.', 'Backfill'
FROM public.rentals r
WHERE r.id = '49f6008f-bc8f-44f7-bd9a-82ded5e7d8af'
  AND NOT EXISTS (SELECT 1 FROM public.final_notices f WHERE f.rental_id = r.id);

INSERT INTO public.final_notices
  (rental_id, application_id, revision, status, notice_amount, line_items_snapshot, sent_at, due_date, recipient_email, stripe_payment_url, notes, created_by_label)
SELECT r.id, r.application_id, 1, 'sent', 1000.00,
  '[
    {"reason":"unpaid_rent","label":"Weekly rent due November 17, 2026","amount":350.00},
    {"reason":"late_fees","label":"Late fees on the November 17, 2026 rent","amount":100.00},
    {"reason":"cleaning","label":"Excessive cleaning fee (November 19, 2026)","amount":150.00},
    {"reason":"key_replacement","label":"Replacement key fee (December 16, 2026)","amount":150.00},
    {"reason":"towing_repo","label":"Vehicle Recovery Fee","amount":250.00}
  ]'::jsonb,
  '2026-12-19 16:32:24+00', '2026-12-29', 'heatherbell863@gmail.com',
  'https://buy.stripe.com/8x2eVd9bO6h09um04b83C0Y',
  'Final Notice emailed Dec 19, 2026 from team@drivereal.com.', 'Backfill'
FROM public.rentals r
WHERE r.id = '36973513-480e-4423-8129-2e37324ac455'
  AND NOT EXISTS (SELECT 1 FROM public.final_notices f WHERE f.rental_id = r.id);
