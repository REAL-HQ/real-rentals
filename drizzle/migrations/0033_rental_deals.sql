-- Deals: one record per agreement with a renter, read by every money view (docs/deals.md, design in
-- /workspace/deal-design/DESIGN.md; Dolmar approved building it Dec 15 2026, t1165s7208 "Build all 9 steps").
-- NOT APPLIED. Additive and idempotent: six new tables, their RLS policies, grants and updated_at triggers.
-- No existing table or row is changed; nothing is sent; Stripe is untouched.
-- Every reader tolerates these tables being absent (src/lib/deal-records.server.ts), so code can ship first.
--
--   rental_deals             one agreement (status draft / active / settled / cancelled / superseded)
--   rental_deal_lines        what it changes, one row per effect (waived days, credit, prorated rent, ...)
--   rental_deal_allocations  which payments rows paid which deal line (credits are never payments rows)
--   rental_deal_events       insert-only audit trail
--   rental_payment_links     every payment link we create, so only the one sent to the renter stays active
--   rental_payment_covers    which rent week a payment covers, when it is not the week it is dated on
--                            (Damon CZO6DA: paid Dec 14, covers the Dec 10 week), so On Time judges it late
--
-- Amounts are whole cents. Dates are Eastern calendar days.
-- Rollback: DROP TABLE public.rental_payment_covers, public.rental_payment_links, public.rental_deal_events, public.rental_deal_allocations,
--           public.rental_deal_lines, public.rental_deals;  (no other table refers to them)
CREATE TABLE IF NOT EXISTS public.rental_deals (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.applications(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'settled', 'cancelled', 'superseded')),
  agreed_on date NOT NULL,
  effective_from date,
  effective_through date,
  approved_by text NOT NULL CHECK (length(approved_by) BETWEEN 1 AND 120),
  approval_ref text CHECK (approval_ref IS NULL OR length(approval_ref) <= 500),
  created_by_user uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_actor text NOT NULL DEFAULT 'admin' CHECK (created_by_actor IN ('admin', 'fleet', 'vibe', 'migration')),
  source text NOT NULL DEFAULT 'admin_ui' CHECK (source IN ('admin_ui', 'fleet_api', 'vibe_api', 'migration')),
  reason text CHECK (reason IS NULL OR length(reason) <= 2000),
  renter_note text CHECK (renter_note IS NULL OR length(renter_note) <= 1000),
  supersedes_deal_id uuid REFERENCES public.rental_deals(id) ON DELETE SET NULL,
  stripe_sync text NOT NULL DEFAULT 'not_needed' CHECK (stripe_sync IN ('not_needed', 'pending_approval', 'approved', 'applied', 'failed')),
  stripe_plan jsonb,
  idempotency_key text UNIQUE,
  settled_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_through IS NULL OR effective_from IS NULL OR effective_through >= effective_from),
  CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deals_rental_idx ON public.rental_deals (rental_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deals_active_idx ON public.rental_deals (rental_id) WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.rental_deal_lines (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.rental_deals(id) ON DELETE CASCADE,
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('waive_days', 'prorate', 'credit', 'custom_charge', 'move_due', 'installment',
    'late_fee_add', 'late_fee_set', 'late_fee_cap', 'late_fee_forgive', 'rate_change', 'pass_through')),
  charge_kind text CHECK (charge_kind IS NULL OR charge_kind IN ('rent', 'fee', 'toll', 'other')),
  applies_from date,
  applies_through date,
  due_on date,
  target_due_date date,
  target_payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  applies_to_line_id uuid REFERENCES public.rental_deal_lines(id) ON DELETE SET NULL,
  amount_cents integer CHECK (amount_cents IS NULL OR amount_cents >= 0),
  daily_rate_cents integer CHECK (daily_rate_cents IS NULL OR daily_rate_cents >= 0),
  days integer CHECK (days IS NULL OR days BETWEEN 0 AND 366),
  cap_days integer CHECK (cap_days IS NULL OR cap_days BETWEEN 0 AND 30),
  new_weekly_rate_cents integer CHECK (new_weekly_rate_cents IS NULL OR new_weekly_rate_cents > 0),
  pass_through_cents integer CHECK (pass_through_cents IS NULL OR pass_through_cents >= 0),
  our_fee_cents integer CHECK (our_fee_cents IS NULL OR our_fee_cents >= 0),
  credit_reason text CHECK (credit_reason IS NULL OR length(credit_reason) <= 500),
  label text CHECK (label IS NULL OR length(label) <= 120),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (applies_through IS NULL OR applies_from IS NULL OR applies_through >= applies_from),
  -- Each kind carries the fields it needs.
  CHECK (kind <> 'waive_days' OR (applies_from IS NOT NULL AND applies_through IS NOT NULL)),
  CHECK (kind <> 'prorate' OR (applies_from IS NOT NULL AND applies_through IS NOT NULL AND due_on IS NOT NULL AND daily_rate_cents IS NOT NULL)),
  CHECK (kind <> 'credit' OR (amount_cents > 0 AND credit_reason IS NOT NULL AND length(credit_reason) > 0)),
  CHECK (kind <> 'custom_charge' OR (amount_cents > 0 AND due_on IS NOT NULL)),
  CHECK (kind <> 'move_due' OR (due_on IS NOT NULL AND (target_payment_id IS NOT NULL OR target_due_date IS NOT NULL))),
  CHECK (kind <> 'installment' OR (amount_cents > 0 AND due_on IS NOT NULL AND (target_payment_id IS NOT NULL OR target_due_date IS NOT NULL))),
  CHECK (kind NOT IN ('late_fee_add', 'late_fee_set') OR (amount_cents IS NOT NULL AND (target_payment_id IS NOT NULL OR target_due_date IS NOT NULL))),
  CHECK (kind <> 'late_fee_cap' OR (cap_days IS NOT NULL AND (target_payment_id IS NOT NULL OR target_due_date IS NOT NULL))),
  CHECK (kind <> 'late_fee_forgive' OR target_payment_id IS NOT NULL OR target_due_date IS NOT NULL),
  CHECK (kind <> 'rate_change' OR (new_weekly_rate_cents IS NOT NULL AND applies_from IS NOT NULL)),
  CHECK (kind <> 'pass_through' OR (pass_through_cents IS NOT NULL AND our_fee_cents IS NOT NULL AND due_on IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deal_lines_deal_idx ON public.rental_deal_lines (deal_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deal_lines_rental_idx ON public.rental_deal_lines (rental_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.rental_deal_allocations (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.rental_deal_lines(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (line_id, payment_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deal_allocations_payment_idx ON public.rental_deal_allocations (payment_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.rental_deal_events (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.rental_deals(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('created', 'activated', 'edited', 'superseded', 'settled', 'cancelled',
    'stripe_planned', 'stripe_approved', 'stripe_applied', 'stripe_failed', 'link_created', 'link_sent',
    'link_deactivated', 'line_paid')),
  actor_user uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_label text NOT NULL,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_deal_events_deal_idx ON public.rental_deal_events (deal_id, at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.rental_payment_links (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  deal_id uuid REFERENCES public.rental_deals(id) ON DELETE SET NULL,
  deal_line_id uuid REFERENCES public.rental_deal_lines(id) ON DELETE SET NULL,
  provider_kind text NOT NULL CHECK (provider_kind IN ('payment_link', 'checkout_session', 'hosted_invoice')),
  stripe_id text NOT NULL,
  url text,
  amount_cents integer CHECK (amount_cents IS NULL OR amount_cents >= 0),
  purpose text NOT NULL CHECK (purpose IN ('rent', 'deal', 'toll', 'reservation_fee', 'other')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'sent', 'paid', 'deactivated', 'expired')),
  sent_at timestamptz,
  sent_via text,
  deactivated_at timestamptz,
  deactivate_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_kind, stripe_id)
);
--> statement-breakpoint
-- Only one live link per rental, purpose and deal line.
CREATE UNIQUE INDEX IF NOT EXISTS rental_payment_links_one_live_idx ON public.rental_payment_links
  (rental_id, purpose, coalesce(deal_line_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE state IN ('active', 'sent');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.rental_payment_covers (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  rental_id uuid NOT NULL REFERENCES public.rentals(id) ON DELETE CASCADE,
  -- The due date of the rent week this payment pays (the week's own due date, not the deal date).
  covers_due_date date NOT NULL,
  deal_id uuid REFERENCES public.rental_deals(id) ON DELETE SET NULL,
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, covers_due_date)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rental_payment_covers_rental_idx ON public.rental_payment_covers (rental_id);
--> statement-breakpoint
ALTER TABLE public.rental_payment_covers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers manage payment covers" ON public.rental_payment_covers;
--> statement-breakpoint
CREATE POLICY "Managers manage payment covers" ON public.rental_payment_covers
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());
--> statement-breakpoint
REVOKE ALL ON public.rental_payment_covers FROM anon;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rental_payment_covers TO authenticated, service_role;
--> statement-breakpoint
ALTER TABLE public.rental_deals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.rental_deal_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.rental_deal_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.rental_deal_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.rental_payment_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers manage deals" ON public.rental_deals;
--> statement-breakpoint
CREATE POLICY "Managers manage deals" ON public.rental_deals
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers manage deal lines" ON public.rental_deal_lines;
--> statement-breakpoint
CREATE POLICY "Managers manage deal lines" ON public.rental_deal_lines
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers manage deal allocations" ON public.rental_deal_allocations;
--> statement-breakpoint
CREATE POLICY "Managers manage deal allocations" ON public.rental_deal_allocations
  FOR ALL TO authenticated USING (private.is_manager()) WITH CHECK (private.is_manager());
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers read deal events" ON public.rental_deal_events;
--> statement-breakpoint
CREATE POLICY "Managers read deal events" ON public.rental_deal_events
  FOR SELECT TO authenticated USING (private.is_manager());
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers add deal events" ON public.rental_deal_events;
--> statement-breakpoint
CREATE POLICY "Managers add deal events" ON public.rental_deal_events
  FOR INSERT TO authenticated WITH CHECK (private.is_manager());
--> statement-breakpoint
DROP POLICY IF EXISTS "Managers read payment links" ON public.rental_payment_links;
--> statement-breakpoint
CREATE POLICY "Managers read payment links" ON public.rental_payment_links
  FOR SELECT TO authenticated USING (private.is_manager());
--> statement-breakpoint
REVOKE ALL ON public.rental_deals, public.rental_deal_lines, public.rental_deal_allocations, public.rental_deal_events, public.rental_payment_links FROM anon;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rental_deals, public.rental_deal_lines, public.rental_deal_allocations TO authenticated;
--> statement-breakpoint
-- The audit trail is insert-only, even for staff.
GRANT SELECT, INSERT ON public.rental_deal_events TO authenticated;
--> statement-breakpoint
-- Payment links are written only by the server (service role) after an approved Stripe step.
GRANT SELECT ON public.rental_payment_links TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rental_deals, public.rental_deal_lines, public.rental_deal_allocations, public.rental_payment_links TO service_role;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.rental_deal_events TO service_role;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.touch_rental_deals()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS rental_deals_touch ON public.rental_deals;
--> statement-breakpoint
CREATE TRIGGER rental_deals_touch BEFORE UPDATE ON public.rental_deals
  FOR EACH ROW EXECUTE FUNCTION public.touch_rental_deals();
--> statement-breakpoint
DROP TRIGGER IF EXISTS rental_payment_links_touch ON public.rental_payment_links;
--> statement-breakpoint
CREATE TRIGGER rental_payment_links_touch BEFORE UPDATE ON public.rental_payment_links
  FOR EACH ROW EXECUTE FUNCTION public.touch_rental_deals();
