import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { createStripeClient, getStripeErrorMessage, type StripeEnv } from '@/lib/stripe.server';
import { RENTAL_SUBSCRIPTION_COORDINATION_ENABLED } from '@/lib/record-rental-live-path';
import { AUTOPAY_START_OFF_MESSAGE, RENTAL_AUTOPAY_START_ENABLED } from '@/lib/rental-autopay-flag';
import { addDays, calendarDayNoonUtcUnix, etToday } from '@/lib/money-rules';

const previewInput = (d: unknown): { previewDriverId?: string } => {
  const id = (d as any)?.previewDriverId;
  if (id == null || id === "") return {};
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid driver");
  return { previewDriverId: id };
};


const REASONS = ['rent', 'late_fee', 'toll', 'damage', 'cleaning', 'fuel', 'other'] as const;
export type ChargeReason = (typeof REASONS)[number];

// Owner only. Checked server-side from user_roles (roles.server.ts). The former
// rpc('has_role') call named public.has_role, which migration 20260713042639 dropped
// (it is private.has_role now, not exposed), so every call answered Forbidden.
async function assertAdmin(context: any) {
  const { requireOwner } = await import('@/lib/roles.server');
  return requireOwner(context.userId);
}

async function findOrCreateStripeCustomer(
  admin: any,
  stripe: ReturnType<typeof createStripeClient>,
  driver: { id: string; full_name?: string | null; email?: string | null; phone?: string | null; stripe_customer_id?: string | null },
): Promise<string> {
  // One customer per application, shared with approval and activation.
  const { ensureApplicationStripeCustomer } = await import('@/lib/stripe-link.server');
  return ensureApplicationStripeCustomer(admin, stripe, driver);
}

async function copyCardFromApplicationToRental(admin: any, rentalId: string, applicationId: string) {
  const { data: app } = await admin
    .from('applications')
    .select('stripe_customer_id, stripe_payment_method_id, card_brand, card_last4, card_exp_month, card_exp_year, card_on_file_at')
    .eq('id', applicationId)
    .maybeSingle();
  if (!app) return;
  await admin.from('rentals').update({
    stripe_customer_id: app.stripe_customer_id,
    stripe_payment_method_id: app.stripe_payment_method_id,
    card_brand: app.card_brand,
    card_last4: app.card_last4,
    card_exp_month: app.card_exp_month,
    card_exp_year: app.card_exp_year,
    card_on_file_at: app.card_on_file_at,
  }).eq('id', rentalId);
}

// ─── Admin: charge card on file for an incidental / manual rent charge ─────
//
// The charge is recorded FIRST, then collected. A decline, a provider error or
// a missing card leaves an owed charge with the reason — it never vanishes.
// Pass `paymentId` to retry an existing unpaid charge: the same row is
// re-attempted, so a retry can never create a second charge.

export const chargeCardOnRental = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: {
    rentalId: string;
    amountCents: number;
    reason: ChargeReason;
    note?: string;
    paymentId?: string;
    environment: StripeEnv;
  }) => {
    if (!/^[0-9a-f-]{36}$/i.test(data.rentalId)) throw new Error('Invalid rentalId');
    if (data.paymentId && !/^[0-9a-f-]{36}$/i.test(data.paymentId)) throw new Error('Invalid paymentId');
    if (!Number.isFinite(data.amountCents) || data.amountCents < 50) throw new Error('Amount must be at least $0.50');
    if (!REASONS.includes(data.reason)) throw new Error('Invalid reason');
    return data;
  })
  .handler(async ({ data, context }): Promise<{ ok: true; paymentIntentId: string; paymentId: string; status: string } | { error: string; paymentId?: string }> => {
    let paymentId: string | undefined;
    try {
      const actor = await assertAdmin(context);
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { collectRows, markUncollectable, REASON_TO_TYPE, CLAIMABLE_STATUSES } = await import('@/lib/payment-collection.server');
      const { data: rental } = await supabaseAdmin
        .from('rentals')
        .select('id, application_id, vehicle_id, stripe_customer_id, stripe_payment_method_id')
        .eq('id', data.rentalId)
        .maybeSingle();
      if (!rental) throw new Error('Rental not found');

      // One payment at a time per rental: a charge still Processing (in flight, or its outcome not
      // yet confirmed by Stripe) blocks a new one. collectRows enforces this again atomically.
      const { data: inFlight } = await supabaseAdmin.from('payments').select('id').eq('rental_id', data.rentalId).eq('status', 'pending').limit(1);
      if ((inFlight ?? []).length)
        return { error: 'A charge on this rental is still Processing: Stripe has not confirmed it yet. Don\'t charge again. Check it in Stripe; it settles automatically, or the Admin can release it from Payments once Stripe shows nothing was collected.' };

      // 1. The charge (amount owed) exists before any collection attempt.
      let row: any;
      let created = false;
      if (data.paymentId) {
        const { data: existing } = await supabaseAdmin
          .from('payments')
          .select('id, status, amount, balance_due, attempt_count, rental_id, stripe_invoice_id')
          .eq('id', data.paymentId)
          .eq('rental_id', data.rentalId)
          .maybeSingle();
        if (!existing) throw new Error('Charge not found on this rental');
        if (existing.status === 'paid' || existing.status === 'refunded' || existing.status === 'void' || existing.status === 'waived')
          return { error: `This charge is ${existing.status} and cannot be collected again`, paymentId: existing.id as string };
        if (existing.status === 'pending')
          return { error: 'This charge is still Processing in Stripe and cannot be charged again until Stripe confirms it.', paymentId: existing.id as string };
        if (existing.stripe_invoice_id)
          return { error: 'This charge belongs to a Stripe invoice, which Stripe retries itself. Collect it in Stripe, not here.', paymentId: existing.id as string };
        row = existing;
      } else {
        // One week's rent, one row: a rent charge for this driver still owed from the last 6 days
        // is this week's rent. Charging rent again would create a second debt that Pay Now (or a
        // later charge) also collects. Next week's rent is not blocked by an older unpaid week.
        if (data.reason === 'rent') {
          const weekAgo = addDays(etToday(), -6);
          const thisWeek = (col: string, value: string) => supabaseAdmin.from('payments').select('id, amount, due_date')
            .eq(col, value).eq('type', 'rent').in('status', [...CLAIMABLE_STATUSES]).gte('due_date', weekAgo).limit(1);
          const [byRental, byDriver] = await Promise.all([
            thisWeek('rental_id', data.rentalId),
            rental.application_id ? thisWeek('driver_id', rental.application_id as string) : Promise.resolve({ data: [] as any[] }),
          ]);
          const openRent = [...(byRental.data ?? []), ...(byDriver.data ?? [])];
          if (openRent.length)
            return { error: `This week's rent is already charged and still owed ($${Number(openRent![0].amount).toFixed(2)}, due ${openRent![0].due_date}). Charge that one from Payments (Charge Card for This Charge), or void it first if it was replaced.` };
        }
        const amount = data.amountCents / 100;
        const { data: inserted, error: insErr } = await supabaseAdmin
          .from('payments')
          .insert({
            rental_id: data.rentalId,
            driver_id: rental.application_id as string,
            vehicle_id: (rental as any).vehicle_id ?? null,
            amount,
            balance_due: amount,
            type: REASON_TO_TYPE[data.reason] ?? 'other',
            reason: data.reason,
            // Owed until collectRows claims it for this attempt.
            status: 'current',
            due_date: etToday(),
            notes: data.note ?? null,
          } as any)
          .select('id, status, amount, balance_due, attempt_count')
          .single();
        if (insErr) throw new Error(`Could not record the charge: ${insErr.message}`);
        row = inserted;
        created = true;
      }
      paymentId = row.id as string;

      // 2. Card on file.
      let customerId = rental.stripe_customer_id as string | null;
      let paymentMethodId = rental.stripe_payment_method_id as string | null;
      if ((!customerId || !paymentMethodId) && rental.application_id) {
        await copyCardFromApplicationToRental(supabaseAdmin, rental.id as string, rental.application_id as string);
        const { data: refetched } = await supabaseAdmin
          .from('rentals')
          .select('stripe_customer_id, stripe_payment_method_id')
          .eq('id', data.rentalId)
          .maybeSingle();
        customerId = (refetched?.stripe_customer_id as string | null) ?? null;
        paymentMethodId = (refetched?.stripe_payment_method_id as string | null) ?? null;
      }
      if (!customerId || !paymentMethodId) {
        await markUncollectable(supabaseAdmin, [paymentId], 'No card on file');
        return { error: 'No card on file — the charge is recorded as unpaid.', paymentId };
      }

      // 3. Collect.
      const stripe = createStripeClient(data.environment);
      const { chargeMetadataForRental } = await import('@/lib/stripe-charge-metadata.server');
      const { easternDay } = await import('@/lib/stripe-charge-metadata');
      let chargeMetadata: Record<string, string>;
      try {
        chargeMetadata = await chargeMetadataForRental(supabaseAdmin, data.rentalId, data.reason, easternDay());
      } catch (e) {
        return { error: e instanceof Error ? e.message : 'Stripe payment metadata is incomplete.', paymentId };
      }
      const res = await collectRows(supabaseAdmin, stripe, [row], {
        rentalId: data.rentalId,
        customerId,
        paymentMethodId,
        description: `${data.reason.replace('_', ' ')}${data.note ? ` — ${data.note}` : ''}`,
        metadata: {
          ...chargeMetadata,
          rentalId: data.rentalId,
          reason: data.reason,
          ...(data.note && { note: data.note.slice(0, 450) }),
        },
      });
      // Never invite a blind retry: a retry is a new charge with a new idempotency key.
      if ('error' in res) {
        if (res.outcome === 'busy') {
          // Another payment on this rental got there first. A charge this request created is not
          // owed twice: void it, unless that other payment has already taken it over.
          if (created) {
            const { data: voided } = await supabaseAdmin.from('payments').update({ status: 'void', notes: [data.note, 'Voided automatically: not charged, another payment on this rental was in progress.'].filter(Boolean).join('\n') } as any).eq('id', paymentId).eq('status', 'current').select('id');
            if (!voided?.length)
              return { error: 'Another payment on this rental picked up this new charge and is collecting it. Check Payments before doing anything else.', paymentId };
            await (supabaseAdmin as any).from('audit_log').insert({
              actor_user_id: actor.userId, actor_email: actor.email, actor_role: actor.role, action: 'payment.void',
              entity_type: 'payment', entity_id: paymentId, summary: `Voided automatically (not charged): $${(data.amountCents / 100).toFixed(2)}`,
              metadata: { from: 'current', to: 'void', reason: 'Charge Card request not charged: another payment on this rental was in progress', rental_id: data.rentalId, automatic: true },
            });
          }
          return { error: res.error, paymentId };
        }
        if (res.outcome === 'unconfirmed')
          return { error: `${res.error} — Stripe has not confirmed this charge, so it may have gone through. It stays Processing until Stripe confirms it. Don't charge again: check it in Stripe.`, paymentId };
        return { error: `${res.error} — Stripe declined or refused it, so nothing was collected. It is recorded as failed and still owed.`, paymentId };
      }
      return { ok: true, paymentIntentId: res.paymentIntentId, paymentId, status: res.status };
    } catch (error) {
      return { error: getStripeErrorMessage(error), paymentId };
    }
  });

// ─── Admin: start weekly rent autopay on a rental ─────────────────────────

async function coordinatedAutopay(context: any, data: { rentalId: string; environment: StripeEnv }, action: 'start' | 'stop') {
  if (!/^[0-9a-f-]{36}$/i.test(data.rentalId) || !['live', 'sandbox'].includes(data.environment)) throw new Error('Invalid rental scope');
  const sessionId = context.claims?.session_id;
  if (typeof sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('Verified session required');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { coordinateRentalSubscription } = await import('@/lib/rental-subscription-coordination.server');
  const { chargeMetadataForRental } = await import('@/lib/stripe-charge-metadata.server');
  const chargeMetadata = action === 'start' ? await chargeMetadataForRental(supabaseAdmin, data.rentalId, 'rent') : undefined;
  return coordinateRentalSubscription({
    authorize: async () => {
      const { data: user, error } = await context.supabase.auth.getUser();
      if (error || user?.user?.id !== context.userId) throw new Error('Session expired');
      await assertAdmin(context);
    },
    rpc: async (name, args) => {
      const { data, error } = await (supabaseAdmin as any).rpc(name, args);
      if (error) throw new Error(error.message);
      return data;
    },
    stripe: createStripeClient(data.environment),
  }, { ...data, actorId: context.userId, sessionId, action, chargeMetadata });
}

export const startRentalAutopay = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string; environment: StripeEnv }) => data)
  .handler(async ({ data, context }): Promise<{ ok: true; subscriptionId: string } | { error: string }> => {
    try {
      // Off for launch (see rental-autopay-flag.ts). Checked before any Stripe call, on both paths.
      if (!RENTAL_AUTOPAY_START_ENABLED) return { error: AUTOPAY_START_OFF_MESSAGE };
      // rental_subscription_begin_v1 / finish_v1 do not exist until
      // subscription-coordination-v1.sql. The flag-off path is today's Stripe call.
      if (RENTAL_SUBSCRIPTION_COORDINATION_ENABLED) return await coordinatedAutopay(context, data, 'start');
      await assertAdmin(context);
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { data: rental } = await supabaseAdmin
        .from('rentals')
        .select('id, application_id, status, weekly_rate, start_date, stripe_customer_id, stripe_payment_method_id, stripe_subscription_id')
        .eq('id', data.rentalId)
        .maybeSingle();
      if (!rental) throw new Error('Rental not found');
      if (rental.status !== 'active') throw new Error('Autopay can only start on an active rental');
      if (rental.stripe_subscription_id) throw new Error('Autopay already active');
      let daily = false;
      let dailyRate = 0;
      try {
        const extra = await supabaseAdmin.from('rentals').select('billing_cadence, daily_rate').eq('id', data.rentalId).maybeSingle();
        daily = String((extra.data as any)?.billing_cadence ?? "") === "daily" && Number((extra.data as any)?.daily_rate) > 0;
        dailyRate = Number((extra.data as any)?.daily_rate) || 0;
      } catch { daily = false; }
      if (!daily && !rental.weekly_rate) throw new Error('Weekly rate not set');
      if (daily && !(dailyRate > 0)) throw new Error('Daily rate not set');

      let customerId = rental.stripe_customer_id as string | null;
      let paymentMethodId = rental.stripe_payment_method_id as string | null;
      if ((!customerId || !paymentMethodId) && rental.application_id) {
        await copyCardFromApplicationToRental(supabaseAdmin, rental.id as string, rental.application_id as string);
        const { data: refetched } = await supabaseAdmin
          .from('rentals')
          .select('stripe_customer_id, stripe_payment_method_id')
          .eq('id', data.rentalId)
          .maybeSingle();
        customerId = (refetched?.stripe_customer_id as string | null) ?? null;
        paymentMethodId = (refetched?.stripe_payment_method_id as string | null) ?? null;
      }
      if (!customerId || !paymentMethodId) throw new Error('No card on file');

      const stripe = createStripeClient(data.environment);
      await stripe.customers.update(customerId, {
        invoice_settings: { default_payment_method: paymentMethodId },
      });

      // Date-only start_date is an Eastern calendar day. new Date("YYYY-MM-DD") is UTC
      // midnight, the evening before in ET, which would anchor Stripe a day early.
      const startUnix = calendarDayNoonUtcUnix(typeof rental.start_date === "string" ? rental.start_date : null);
      const startTs = startUnix != null
        ? Math.max(startUnix, Math.floor(Date.now() / 1000) + 60)
        : Math.floor(Date.now() / 1000) + 60;

      const { chargeMetadataForRental } = await import('@/lib/stripe-charge-metadata.server');
      const { subscriptionChargeMetadata } = await import('@/lib/stripe-charge-metadata');
      const chargeMetadata = await chargeMetadataForRental(
        supabaseAdmin,
        data.rentalId,
        'rent',
        typeof rental.start_date === 'string' ? String(rental.start_date).slice(0, 10) : null,
      );
      const sub = await stripe.subscriptions.create({
        customer: customerId,
        default_payment_method: paymentMethodId,
        items: [{
          price_data: {
            currency: 'usd',
            product_data: { name: `${daily ? "Daily" : "Weekly"} Rent, Rental ${String(rental.id).slice(0, 8)}` },
            // Daily plans bill daily_rate every day. Weekly plans bill weekly_rate.
            // Additional Driver fees are already inside the weekly rate when the
            // agreement included them. billAdditionalDriver adds a separate line
            // only when they are not.
            unit_amount: Math.round(Number(daily ? dailyRate : rental.weekly_rate) * 100),
            recurring: { interval: daily ? 'day' : 'week' },
          } as any,
        }],
        billing_cycle_anchor: startTs,
        proration_behavior: 'none',
        collection_method: 'charge_automatically',
        ...subscriptionChargeMetadata(chargeMetadata),
      });

      const { nextChargeOnFromSubscription } = await import('@/lib/autopay-status');
      await supabaseAdmin.from('rentals').update({
        stripe_subscription_id: sub.id,
        autopay_active: true,
        // Next Charge (autopay-status.ts): the first charge on the billing anchor.
        autopay_next_charge_on: nextChargeOnFromSubscription(sub) ?? (startTs ? (await import('@/lib/rent-reminders')).easternDateOf(startTs) : null),
      }).eq('id', data.rentalId);

      return { ok: true, subscriptionId: sub.id };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

export const stopRentalAutopay = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string; environment: StripeEnv }) => data)
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    try {
      if (RENTAL_SUBSCRIPTION_COORDINATION_ENABLED) return await coordinatedAutopay(context, data, 'stop');
      await assertAdmin(context);
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { data: rental } = await supabaseAdmin
        .from('rentals').select('stripe_subscription_id').eq('id', data.rentalId).maybeSingle();
      if (rental?.stripe_subscription_id) {
        // The subscription id is cleared only once Stripe confirms the subscription is over.
        // A failed or unconfirmed cancel leaves autopay on here, so it can be retried and the
        // driver is never charged by a subscription the app no longer knows about.
        const stripe = createStripeClient(data.environment);
        const { subscriptionEnded } = await import('@/lib/subscription-cancel.server');
        const problem = await subscriptionEnded(stripe, rental.stripe_subscription_id as string);
        if (problem) return { error: `${problem} Autopay is still on; nothing was changed. Check the subscription in Stripe.` };
      }
      const { error: clearError } = await supabaseAdmin.from('rentals').update({
        stripe_subscription_id: null,
        autopay_active: false,
      }).eq('id', data.rentalId);
      if (clearError) return { error: 'The subscription is cancelled in Stripe, but the rental still shows autopay on. Press Stop again to clear it.' };
      return { ok: true };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

// ─── Driver Portal: pay outstanding balance ───────────────────────────────

// Pays the driver's EXISTING outstanding charges (incl. late fees on them).
// It never creates a new charge: a failed attempt marks those charges failed
// (still owed) instead of adding a phantom "rent" row, and success marks them
// paid. The amount is computed server-side; the client's figure is only a
// confirmation that the driver saw the same balance.
export const payRentalBalance = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string; amountCents: number; environment: StripeEnv }) => {
    if (!Number.isFinite(data.amountCents) || data.amountCents < 50) throw new Error('Amount must be at least $0.50');
    return data;
  })
  .handler(async ({ data, context }): Promise<{ ok: true; paymentIntentId: string } | { error: string }> => {
    const { payRentalBalanceCore } = await import('@/lib/pay-rental-balance.server');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { collectRows, rentalBalance } = await import('@/lib/payment-collection.server');
    const { portalAmountDueCents } = await import('@/lib/driver-overview');
    const { refuseStaffPortalWrite } = await import('@/lib/driver-preview.server');
    return payRentalBalanceCore(data, context.userId, {
      refuseStaff: refuseStaffPortalWrite,
      userDb: context.supabase,
      admin: supabaseAdmin,
      rentalBalance: (async (admin: any, rentalId: string) => {
        const posted = await rentalBalance(admin, rentalId);
        const due = portalAmountDueCents(posted.cents, await ledgerOwedDollars(rentalId));
        return { ...posted, ledgerCents: due };
      }) as any,
      collectRows: collectRows as any,
      stripe: () => createStripeClient(data.environment),
      errorMessage: getStripeErrorMessage,
    });
  });

// ─── Driver Portal: update card (new SetupIntent) ─────────────────────────

export const createRentalSetupSession = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { rentalId: string; returnUrl: string; environment: StripeEnv }) => data)
  .handler(async ({ data, context }): Promise<{ clientSecret: string } | { error: string }> => {
    try {
      const { data: rental } = await (context.supabase as any)
        .from('rentals')
        .select('id, application_id, stripe_customer_id')
        .eq('id', data.rentalId)
        .maybeSingle();
      if (!rental) throw new Error('Rental not found');

      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { data: app } = await supabaseAdmin
        .from('applications')
        .select('id, full_name, email, phone, stripe_customer_id')
        .eq('id', rental.application_id)
        .maybeSingle();
      if (!app) throw new Error('Application not found');

      const stripe = createStripeClient(data.environment);
      const customerId = await findOrCreateStripeCustomer(supabaseAdmin, stripe, app as any);

      const session = await stripe.checkout.sessions.create({
        mode: 'setup',
        ui_mode: 'embedded_page',
        currency: 'usd',
        customer: customerId,
        return_url: data.returnUrl,
        payment_method_types: ['card'],
        // CARD_SETUP_NOT_A_CHARGE: mode setup saves a card. It is not a payment.
        metadata: { applicationId: app.id as string, rentalId: data.rentalId, purpose: 'card_on_file' },
      });
      return { clientSecret: session.client_secret ?? '' };
    } catch (error) {
      return { error: getStripeErrorMessage(error) };
    }
  });

/** Shared-ledger amount owed for one rental, in dollars. Null when the ledger cannot be read. */
async function ledgerOwedDollars(rentalId: string): Promise<number | null> {
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { loadDailyRentPlans } = await import('@/lib/daily-rent-plans.server');
    const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday, rentalLedger } = await import('@/lib/rental-ledger');
    const [{ data: lr }, { data: lp }, plans] = await Promise.all([
      (supabaseAdmin as any).from('rentals').select(LEDGER_RENTAL_COLUMNS).eq('id', rentalId).maybeSingle(),
      (supabaseAdmin as any).from('payments').select(LEDGER_PAYMENT_COLUMNS).eq('rental_id', rentalId).limit(1000),
      loadDailyRentPlans(supabaseAdmin),
    ]);
    if (!lr) return null;
    const { rentalDeals } = await import('@/lib/deal-records.server');
    const ledger = rentalLedger({
      today: ledgerToday(),
      rental: ledgerRentalFromRow(lr),
      payments: ((lp ?? []) as any[]).map(ledgerPaymentFromRow),
      dailyPlan: plans.get(rentalId) ?? null,
      deals: await rentalDeals(supabaseAdmin, [rentalId]),
    });
    return ledger.owedNow;
  } catch {
    return null;
  }
}

/** The portal's Past Due decision from the shared ledger (read only). */
async function ledgerStanding(rentalId: string): Promise<{ owedNow: number; pastDue: boolean } | null> {
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { loadDailyRentPlans } = await import('@/lib/daily-rent-plans.server');
    const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday, rentalLedger, coveredRentIds, overdueRows } = await import('@/lib/rental-ledger');
    const { withoutSupersededCharges } = await import('@/lib/superseded-charges');
    const [{ data: lr }, { data: lp }, plans] = await Promise.all([
      (supabaseAdmin as any).from('rentals').select(LEDGER_RENTAL_COLUMNS).eq('id', rentalId).maybeSingle(),
      (supabaseAdmin as any).from('payments').select(LEDGER_PAYMENT_COLUMNS).eq('rental_id', rentalId).limit(1000),
      loadDailyRentPlans(supabaseAdmin),
    ]);
    if (!lr) return null;
    const today = ledgerToday();
    const payments = withoutSupersededCharges(((lp ?? []) as any[]).map(ledgerPaymentFromRow));
    const plan = plans.get(rentalId) ?? null;
    const { rentalDeals } = await import('@/lib/deal-records.server');
    const { withDealDueDates } = await import('@/lib/deal-schedule');
    const deals = await rentalDeals(supabaseAdmin, [rentalId]);
    const ledger = rentalLedger({ today, rental: ledgerRentalFromRow(lr), payments, dailyPlan: plan, deals });
    const plansMap = new Map(plan ? [[rentalId, plan]] : []);
    // A row an active deal moved is past due only after the deal's date (the same rule as Overdue Now).
    const dealt = withDealDueDates(payments, deals);
    const rows = overdueRows(dealt, coveredRentIds(dealt, plansMap), today);
    return { owedNow: ledger.owedNow, pastDue: ledger.overdueNow > 0.004 || rows.length > 0 };
  } catch {
    return null;
  }
}

// ─── Driver Portal: get rental billing snapshot ───────────────────────────

export type RentalBilling = {
  rentalId: string | null;
  weeklyRate: number;
  /** The daily rate while a daily rent plan is in force, else null. */
  dailyRate?: number | null;
  autopayActive: boolean;
  paymentStatus: string;
  card: { brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null } | null;
  nextChargeDate: string | null;
  outstandingCents: number;
  /**
   * Past due worked out from the rental's payment rows on the shared ledger: true only when
   * something was due before today (ET). rentals.payment_status turns past_due on any failed
   * charge, including one due today, so the portal reads this instead (Dolmar, Dec 15 2026).
   * Undefined when the ledger could not be read.
   */
  pastDue?: boolean;
  /** A payment is in flight or waiting for Stripe to confirm it: no new payment until it settles. */
  processing: boolean;
};

export const getRentalBilling = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data: input }): Promise<RentalBilling> => {
    const { supabase, userId } = await (await import('@/lib/driver-preview.server')).portalScope(context as any, input, 'billing');
    const { data: rental } = await (supabase as any)
      .from('rentals')
      .select('id, weekly_rate, autopay_active, payment_status, card_brand, card_last4, card_exp_month, card_exp_year, stripe_subscription_id, next_payment_due')
      .eq('driver_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!rental) {
      return { rentalId: null, weeklyRate: 0, autopayActive: false, paymentStatus: 'current', card: null, nextChargeDate: null, outstandingCents: 0, processing: false };
    }
    // Posted rows, plus the shared ledger (today's daily rent before a charge exists).
    const { rentalBalance } = await import('@/lib/payment-collection.server');
    const { portalAmountDueCents } = await import('@/lib/driver-overview');
    const { processing, cents: rowCents } = await rentalBalance(supabase, rental.id);
    const standing = await ledgerStanding(rental.id);
    const outstandingCents = portalAmountDueCents(rowCents, standing ? standing.owedNow : null);
    // The shared ledger (rental-ledger.ts, autopay-status.ts), the same Bookings, the
    // renter profile and Payments read: the daily rate while a daily plan is in force,
    // Autopay On, and Next Charge = when Stripe charges the card (never a Due date that
    // has already passed). With autopay off it is the next rent date.
    let dailyRate: number | null = null;
    let autopayActive = Boolean(rental.autopay_active && rental.stripe_subscription_id);
    let nextChargeDate: string | null = autopayActive ? null : rental.next_payment_due ?? null;
    try {
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const { rentalAutopayStatus } = await import('@/lib/autopay-status.server');
      const status = await rentalAutopayStatus(supabaseAdmin, rental.id);
      if (status) {
        dailyRate = status.cadence === 'daily' ? status.dailyRate : null;
        autopayActive = status.autopay;
        nextChargeDate = status.autopay ? status.nextCharge : status.nextRentDue ?? nextChargeDate;
      }
    } catch {
      // No ledger read: the rental row's autopay flag and date stay.
    }
    return {
      rentalId: rental.id,
      weeklyRate: Number(rental.weekly_rate ?? 0),
      dailyRate,
      autopayActive,
      paymentStatus: rental.payment_status ?? 'current',
      ...(standing ? { pastDue: standing.pastDue } : {}),
      card: rental.card_last4 ? {
        brand: rental.card_brand, last4: rental.card_last4, expMonth: rental.card_exp_month, expYear: rental.card_exp_year,
      } : null,
      nextChargeDate,
      outstandingCents,
      processing,
    };
  });
// ─── Driver Portal: Pay Early (next autopay week) ─────────────────────────
// Behind Automations → Pay Early (Portal), Off by default. See pay-early.ts.

export const getPayEarlyOffer = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .inputValidator(previewInput)
  .handler(async ({ context, data }): Promise<import('@/lib/pay-early').PayEarlyOffer> => {
    // View As (staff) never sees a pay button for someone else's card.
    if (data?.previewDriverId) return { show: false, reason: 'off' };
    const { payEarlyOfferFor, payEarlyStripeEnv } = await import('@/lib/pay-early.server');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { collectRows } = await import('@/lib/payment-collection.server');
    return payEarlyOfferFor(context.userId, {
      admin: supabaseAdmin,
      stripe: () => createStripeClient(payEarlyStripeEnv()),
      collectRows: collectRows as any,
    });
  });

export const payRentEarly = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  // Only the week and amount the renter saw. The Stripe mode is the server's (payEarlyStripeEnv);
  // anything else the browser sends is dropped here.
  .inputValidator((data: { dueDate: string; amountCents: number }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data?.dueDate ?? ''))) throw new Error('Invalid week');
    if (!Number.isFinite(data.amountCents) || data.amountCents < 50) throw new Error('Amount must be at least $0.50');
    return { dueDate: String(data.dueDate), amountCents: Math.round(Number(data.amountCents)) };
  })
  .handler(async ({ data, context }) => {
    const { refuseStaffPortalWrite } = await import('@/lib/driver-preview.server');
    await refuseStaffPortalWrite(context.userId);
    const { payRentEarlyCore, payEarlyStripeEnv } = await import('@/lib/pay-early.server');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { collectRows } = await import('@/lib/payment-collection.server');
    return payRentEarlyCore({ dueDate: data.dueDate, amountCents: data.amountCents }, context.userId, {
      admin: supabaseAdmin,
      stripe: () => createStripeClient(payEarlyStripeEnv()),
      collectRows: collectRows as any,
      errorMessage: getStripeErrorMessage,
    });
  });
