-- Stripe's next autopay charge date (ET), kept by the payments webhook from the
-- subscription (trial_end while trialing, else current_period_end) on
-- customer.subscription.created / updated / deleted and invoice.paid. Shown as
-- "Next Charge" on Bookings, the renter profile, Payments and the Driver Portal,
-- separate from Due / Overdue. Null when autopay is off or not synced yet (the
-- app then computes it from the rent plan: autopay-status.ts).
alter table public.rentals add column if not exists autopay_next_charge_on date;

comment on column public.rentals.autopay_next_charge_on is
  'Next autopay charge date (ET) from the Stripe subscription; webhook-synced. Separate from next_payment_due (Due).';
