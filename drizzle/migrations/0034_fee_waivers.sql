-- Fee waivers on deals: staff can forgive any agreement fee (late fees, tolls,
-- citations, cleaning, smoking, and the rest of Section 4), including a standing
-- open-ended waiver. Additive and idempotent. Existing rental_deals rows and
-- rent_late_fee_waivers stay as they are; the late-fee sweep still reads
-- rent_late_fee_waivers, and also reads active fee_waiver deal lines.
-- Readers tolerate these columns being absent until this migration is applied.
-- Rollback: drop the new columns and restore the previous kind check.

ALTER TABLE public.rental_deal_lines DROP CONSTRAINT IF EXISTS rental_deal_lines_kind_check;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines
  ADD CONSTRAINT rental_deal_lines_kind_check CHECK (kind IN (
    'waive_days', 'prorate', 'credit', 'custom_charge', 'move_due', 'installment',
    'late_fee_add', 'late_fee_set', 'late_fee_cap', 'late_fee_forgive', 'rate_change', 'pass_through',
    'fee_waiver'
  ));
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines ADD COLUMN IF NOT EXISTS fee_types text[];
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines ADD COLUMN IF NOT EXISTS waiver_scope text;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines ADD COLUMN IF NOT EXISTS waiver_mode text;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines ADD COLUMN IF NOT EXISTS waiver_percent integer;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines DROP CONSTRAINT IF EXISTS rental_deal_lines_waiver_scope_check;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines
  ADD CONSTRAINT rental_deal_lines_waiver_scope_check
  CHECK (waiver_scope IS NULL OR waiver_scope IN ('charge', 'range', 'standing'));
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines DROP CONSTRAINT IF EXISTS rental_deal_lines_waiver_mode_check;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines
  ADD CONSTRAINT rental_deal_lines_waiver_mode_check
  CHECK (waiver_mode IS NULL OR waiver_mode IN ('full', 'amount', 'percent'));
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines DROP CONSTRAINT IF EXISTS rental_deal_lines_waiver_percent_check;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines
  ADD CONSTRAINT rental_deal_lines_waiver_percent_check
  CHECK (waiver_percent IS NULL OR (waiver_percent BETWEEN 1 AND 100));
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines DROP CONSTRAINT IF EXISTS rental_deal_lines_fee_waiver_fields;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines
  ADD CONSTRAINT rental_deal_lines_fee_waiver_fields CHECK (
    kind <> 'fee_waiver' OR (
      fee_types IS NOT NULL AND cardinality(fee_types) >= 1
      AND waiver_scope IS NOT NULL
      AND waiver_mode IS NOT NULL
      AND (waiver_scope <> 'charge' OR target_payment_id IS NOT NULL OR target_due_date IS NOT NULL)
      AND (waiver_scope <> 'range' OR (applies_from IS NOT NULL AND applies_through IS NOT NULL))
      AND (waiver_scope <> 'standing' OR applies_from IS NOT NULL)
      AND (waiver_mode <> 'amount' OR (amount_cents IS NOT NULL AND amount_cents > 0))
      AND (waiver_mode <> 'percent' OR waiver_percent IS NOT NULL)
    )
  );
--> statement-breakpoint
ALTER TABLE public.rental_deal_events DROP CONSTRAINT IF EXISTS rental_deal_events_action_check;
--> statement-breakpoint
ALTER TABLE public.rental_deal_events
  ADD CONSTRAINT rental_deal_events_action_check CHECK (action IN (
    'created', 'activated', 'edited', 'superseded', 'settled', 'cancelled',
    'stripe_planned', 'stripe_approved', 'stripe_applied', 'stripe_failed',
    'link_created', 'link_sent', 'link_deactivated', 'line_paid', 'ended'
  ));
