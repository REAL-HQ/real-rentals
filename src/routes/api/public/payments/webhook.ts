import { createFileRoute } from '@tanstack/react-router';
import { createClient } from '@supabase/supabase-js';
import { type StripeEnv, verifyWebhook, createStripeClient } from '@/lib/stripe.server';
import {
  sendPaymentReceiptEmail as realSendPaymentReceiptEmail, sendPaymentFailedEmail as realSendPaymentFailedEmail,
  sendCardExpiringEmail as realSendCardExpiringEmail, sendTeamPaymentAlertEmail as realSendTeamPaymentAlertEmail,
  sendRentReminderEmail as realSendRentReminderEmail,
} from '@/lib/email.server';
import { setTestEmailSink } from '@/lib/email-test-guard';
import { doubleCollectionMessage } from '@/lib/payment-overlap';
import { customerIdOf, formatUnmatchedWarn, stripeId } from '@/lib/stripe-unmatched';
import { holdIfHeld, type HeldNoticeInput } from '@/lib/held-payment-notices.server';
import { failedInvoiceLink } from '@/lib/failed-payment-link';
import { easternDateOf } from '@/lib/rent-reminders';
import { etToday } from '@/lib/money-rules';
import { dailyRateOf, invoiceBillDay, invoiceCadence, nextDailyDue, rentBellTitle, rentReasonFor } from '@/lib/daily-subscription';
import { isRentLinkReason, rentPeriodOf } from '@/lib/one-off-payment';
import { invoiceDayCovered, outOfBandFromInvoicePayments, outOfBandFromPayload } from '@/lib/invoice-out-of-band';
import { paymentOwed, reportedOwes, standingFromPaymentRow } from '@/lib/rental-owes';
import { isRentRowCovered } from '@/lib/rent-standing';
import { invoicePaymentMethod, stripeChargePaymentMethod } from '@/lib/stripe-payment-method';
import { dueDateOf, extractPaymentReceiptFields, paidDateOf, shouldNotifyRenter } from '@/lib/renter-payments';
import { splitInvoiceRentAndLateFees } from '@/lib/invoice-rent-split';
import { resolveStripePaymentMatch } from '@/lib/renter-payments-match.server';
import { safeReceiptUrl } from '@/lib/payment-received';
import { failedInvoiceWeekCovered, linkOrFlagSubscription, renderWebhookReminder, sendFailedPaymentText, webhookReminderSlot, type SmsSender } from '@/lib/failed-payment-notice.server';
import { COVERED_CHARGE_BELL_TITLE } from '@/lib/rent-period-covered';
import { invoiceText, isTollInvoice, isTollPassthroughInvoice } from '@/lib/toll-invoice';

/**
 * Test seams; the route never sets any of them, so production always uses the
 * real senders. Every email the webhook sends goes through one of these:
 * the renter templates and the team alert by name, and `sendEmail` for the raw
 * staff emails (Reservation Fee Paid, possible double collection) and for any
 * email a module the webhook calls would send (see email-test-guard.ts).
 */
export type WebhookDeps = {
  sendSms?: SmsSender; alert?: (a: any) => Promise<unknown>; now?: Date; stripe?: any;
  welcome?: (admin: any, ref: { rentalId: string | null; applicationId: string | null; reason: string | null }) => Promise<unknown>;
  sendEmail?: (a: any) => Promise<any>;
  sendPaymentReceiptEmail?: typeof realSendPaymentReceiptEmail;
  sendPaymentFailedEmail?: typeof realSendPaymentFailedEmail;
  sendCardExpiringEmail?: typeof realSendCardExpiringEmail;
  sendRentReminderEmail?: typeof realSendRentReminderEmail;
  sendTeamAlert?: typeof realSendTeamPaymentAlertEmail;
};
let webhookDeps: WebhookDeps = {};
const sendPaymentReceiptEmail: typeof realSendPaymentReceiptEmail = (a) => (webhookDeps.sendPaymentReceiptEmail ?? realSendPaymentReceiptEmail)(a);
const sendPaymentFailedEmail: typeof realSendPaymentFailedEmail = (a) => (webhookDeps.sendPaymentFailedEmail ?? realSendPaymentFailedEmail)(a);
const sendCardExpiringEmail: typeof realSendCardExpiringEmail = (a) => (webhookDeps.sendCardExpiringEmail ?? realSendCardExpiringEmail)(a);
const sendRentReminderEmail: typeof realSendRentReminderEmail = (a) => (webhookDeps.sendRentReminderEmail ?? realSendRentReminderEmail)(a);
const sendTeamPaymentAlertEmail: typeof realSendTeamPaymentAlertEmail = (a) => (webhookDeps.sendTeamAlert ?? realSendTeamPaymentAlertEmail)(a);

let _supabase: ReturnType<typeof createClient> | null = null;
let webhookAdmin: any = null;
function getSupabase() {
  if (webhookAdmin) return webhookAdmin;
  if (!_supabase) {
    _supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }
  return _supabase;
}

async function driverForRental(rentalId: string | undefined) {
  if (!rentalId) return null;
  const admin: any = getSupabase();
  const { data } = await admin
    .from('rentals')
    .select('application_id, vehicles:vehicle_id(license_plate), applications:application_id(email, phone, full_name, card_brand, card_last4, card_exp_month, card_exp_year)')
    .eq('id', rentalId)
    .maybeSingle();
  if (!data?.applications?.email) return null;
  return {
    email: data.applications.email as string,
    applicationId: (data.application_id as string | null) ?? null,
    plate: (data.vehicles?.license_plate as string | null) ?? null,
    name: (data.applications.full_name as string | null) ?? null,
    phone: (data.applications.phone as string | null) ?? null,
    brand: data.applications.card_brand as string | null,
    last4: data.applications.card_last4 as string | null,
    expMonth: data.applications.card_exp_month as number | null,
    expYear: data.applications.card_exp_year as number | null,
  };
}

/**
 * A $50 Reservation Fee is paid before any rental exists, so its intent carries
 * applicationId and no rentalId. Without this the renter got no receipt and
 * staff got no email when a lead paid.
 */
async function driverForApplication(applicationId: string | undefined) {
  if (!applicationId || !/^[0-9a-f-]{36}$/i.test(applicationId)) return null;
  const admin: any = getSupabase();
  const { data } = await admin
    .from('applications')
    .select('email, full_name, phone, card_brand, card_last4, card_exp_month, card_exp_year')
    .eq('id', applicationId)
    .maybeSingle();
  if (!data?.email) return null;
  return {
    email: data.email as string,
    applicationId,
    plate: null as string | null,
    name: (data.full_name as string | null) ?? null,
    phone: (data.phone as string | null) ?? null,
    brand: data.card_brand as string | null,
    last4: data.card_last4 as string | null,
    expMonth: data.card_exp_month as number | null,
    expYear: data.card_exp_year as number | null,
  };
}

/** Staff email once per paid Reservation Fee (after the receipt claim, so a replay sends nothing). */
async function alertTeamReservationFeePaid(
  driver: { name: string | null; applicationId?: string | null } | null,
  amount: number,
  applicationId: string | undefined,
) {
  try {
    const { getLeadAlertPrefs, sendEmail: realSendEmail } = await import('@/lib/email.server');
    const sendEmail = webhookDeps.sendEmail ?? realSendEmail;
    const prefs = await getLeadAlertPrefs();
    if (!prefs.recipients.length) return;
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const who = driver?.name || 'A lead';
    const appId = driver?.applicationId ?? applicationId ?? null;
    const link = appId ? `https://drivereal.com/admin?tab=drivers&id=${encodeURIComponent(appId)}` : null;
    await sendEmail({
      to: prefs.recipients,
      subject: `Reservation Fee Paid — $${amount.toFixed(2)} — ${who}`,
      html: `<p><strong>${esc(who)}</strong> paid the $${amount.toFixed(2)} Reservation Fee.</p>${link ? `<p><a href="${link}">Open Their Profile</a></p>` : ''}`,
      track: { workflow: 'reservation_fee_paid' },
    });
  } catch (err) {
    console.error('[payments] reservation fee staff alert failed', err);
  }
}

function cardExpiresSoon(m: number | null, y: number | null): boolean {
  if (!m || !y) return false;
  const now = new Date();
  const soon = new Date(now.getFullYear(), now.getMonth() + 2, 1); // within ~60 days
  const exp = new Date(y, m, 1);
  return exp <= soon;
}

/** Card fields from a Stripe PaymentMethod, as stored on applications/rentals. */
function cardFieldsOf(pm: any) {
  const card = pm?.card;
  return {
    stripe_payment_method_id: pm.id,
    card_brand: card?.brand ?? null,
    card_last4: card?.last4 ?? null,
    card_exp_month: card?.exp_month ?? null,
    card_exp_year: card?.exp_year ?? null,
    card_on_file_at: new Date().toISOString(),
  };
}

/**
 * One-time Checkout or Payment Link with setup_future_usage off_session: save
 * the card on the renter so later off-session charges can reuse it. The
 * Reservation Fee path already did this. Initial payment, Add Driver, and
 * deal Payment Links now do too. Never fails the event.
 *
 * Payment Links cannot attach to an existing Stripe Customer. If Checkout
 * created a different customer, keep the renter's existing customer and try
 * to attach the payment method there. If that fails, do not overwrite the
 * stored payment method with one the existing customer cannot charge.
 */
async function saveCheckoutPaymentCard(session: any, env: StripeEnv) {
  try {
    const piId = stripeId(session.payment_intent);
    if (!piId) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const pi: any = await stripe.paymentIntents.retrieve(piId, { expand: ['payment_method'] });
    let pm: any = pi?.payment_method;
    if (typeof pm === 'string' && stripe.paymentMethods?.retrieve) pm = await stripe.paymentMethods.retrieve(pm);
    if (!pm || typeof pm !== 'object' || !pm.id) return;
    const sessionCustomer = stripeId(session.customer) ?? stripeId(pi.customer);
    const admin: any = getSupabase();
    const rentalId = (session.metadata?.rental_id ?? session.metadata?.rentalId ?? pi.metadata?.rental_id ?? pi.metadata?.rentalId) as string | undefined;
    let applicationId = (session.metadata?.applicationId ?? session.metadata?.lead_id ?? pi.metadata?.applicationId ?? pi.metadata?.lead_id) as string | undefined;
    if (!applicationId && rentalId) {
      const rental = await admin.from('rentals').select('application_id').eq('id', rentalId).maybeSingle();
      applicationId = rental?.data?.application_id ?? undefined;
    }
    if (!applicationId) return;
    const app = await admin.from('applications').select('id, stripe_customer_id').eq('id', applicationId).maybeSingle();
    if (app?.error || !app?.data) return;
    const existingCustomer = (app.data.stripe_customer_id as string | null) ?? null;
    let customerId = sessionCustomer;
    if (existingCustomer && sessionCustomer && existingCustomer !== sessionCustomer) {
      const attached = await attachPaymentMethodToCustomer(stripe, pm.id, existingCustomer);
      if (!attached) return;
      customerId = existingCustomer;
    } else if (existingCustomer && !sessionCustomer) {
      const attached = await attachPaymentMethodToCustomer(stripe, pm.id, existingCustomer);
      if (!attached) return;
      customerId = existingCustomer;
    }
    const fields = { ...(customerId ? { stripe_customer_id: customerId } : {}), ...cardFieldsOf(pm) };
    must(await admin.from('applications').update(fields).eq('id', applicationId));
    if (rentalId) await admin.from('rentals').update(fields).eq('id', rentalId);
    const reason = String(session.metadata?.reason ?? pi.metadata?.reason ?? '');
    await admin.from('notifications').insert({
      driver_id: null,
      title: 'Card Saved',
      body: `${pm.card?.brand ?? 'Card'} ····${pm.card?.last4 ?? ''} saved on file${reason === 'reservation_fee' ? ' (Reservation Fee)' : ''}`,
      kind: 'payment',
      read: false,
    }).select().maybeSingle().then(() => {}, () => {});
  } catch (err) {
    console.error('[webhook] checkout card save failed', err);
  }
}

async function attachPaymentMethodToCustomer(stripe: any, paymentMethodId: string, customerId: string): Promise<boolean> {
  if (!stripe.paymentMethods?.attach) return false;
  try {
    await stripe.paymentMethods.attach(paymentMethodId, { customer: customerId });
    return true;
  } catch {
    try {
      if (stripe.paymentMethods.detach) await stripe.paymentMethods.detach(paymentMethodId);
      await stripe.paymentMethods.attach(paymentMethodId, { customer: customerId });
      return true;
    } catch (err) {
      console.error('[webhook] could not attach payment method to the renter customer', err);
      return false;
    }
  }
}

/**
 * A subscription Checkout built outside the site (FLEET's pickup balance, Dec 15 2026) saves the
 * renter's card only on the subscription. The driver profile reads applications.card_last4, so it
 * showed "Not Saved" while Bookings showed Autopay On. Store the subscription's card on the
 * renter's application and the linked rental: an empty card, or a different card than autopay
 * now charges, is replaced. Never fails the event.
 */
async function saveSubscriptionCard(session: any, env: StripeEnv, link: any) {
  try {
    const subscriptionId = stripeId(session.subscription);
    const customerId = stripeId(session.customer);
    if (!subscriptionId || session.status === 'expired') return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const sub: any = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['default_payment_method'] });
    let pm: any = sub?.default_payment_method;
    if (typeof pm === 'string' && stripe.paymentMethods?.retrieve) pm = await stripe.paymentMethods.retrieve(pm);
    if (!pm || typeof pm !== 'object' || !pm.card?.last4) return;
    const admin: any = getSupabase();
    const fields = cardFieldsOf(pm);
    const rentalId: string | null = link && (link.kind === 'link' || link.kind === 'already') ? link.rentalId : null;
    let applicationId: string | null = link && (link.kind === 'link' || link.kind === 'already') ? (link.applicationId ?? null) : null;
    if (!applicationId && customerId) {
      const apps = await admin.from('applications').select('id').eq('stripe_customer_id', customerId).limit(2);
      if (!apps?.error && (apps?.data ?? []).length === 1) applicationId = apps.data[0].id;
    }
    const save = async (table: 'applications' | 'rentals', id: string) => {
      const cur = await admin.from(table).select('id, card_last4, stripe_payment_method_id').eq('id', id).maybeSingle();
      if (cur?.error || !cur?.data) return;
      if (cur.data.card_last4 && cur.data.stripe_payment_method_id === pm.id) return;
      await admin.from(table).update(fields).eq('id', id);
    };
    if (applicationId) await save('applications', applicationId);
    if (rentalId) await save('rentals', rentalId);
  } catch (err) {
    console.error('[webhook] subscription card save failed', err);
  }
}

/** A paid Reservation Fee holds the car right away (the cron also catches it on pickup day). */
async function holdReservationAfterFee(pi: any) {
  if (pi?.metadata?.reason !== 'reservation_fee') return;
  const applicationId = pi.metadata?.applicationId as string | undefined;
  if (!applicationId) return;
  try {
    const { paidReservationFee, holdReservationForFee } = await import('@/lib/reservation-fee.server');
    const fee = await paidReservationFee(getSupabase(), applicationId);
    if (fee) {
      const rentalId = await holdReservationForFee(getSupabase(), applicationId, fee);
      const { flagReservationFeePaidWithoutHold, clearReservationFeeNoHoldFlag } = await import("@/lib/reservation-fee-hold.server");
      if (rentalId) await clearReservationFeeNoHoldFlag(getSupabase(), fee.id);
      else await flagReservationFeePaidWithoutHold(getSupabase(), applicationId, fee);
    }
  } catch (e) {
    console.error('[webhook] reservation fee hold failed', e);
  }
}

async function handleCheckoutCompleted(session: any, env: StripeEnv) {
  if (session.mode === 'payment' && session.payment_status === 'paid') {
    await saveCheckoutPaymentCard(session, env);
    // A Payment Link or Dashboard Checkout the app did not create carries no
    // paymentIds/rentalId, so the intent path below cannot record it.
    await recordOneOff({ paymentIntentId: stripeId(session.payment_intent), session }, env, { retryOnError: true });
  }
  if (session.mode === 'subscription' || session.mode === 'payment') {
    // Link the renter's customer / subscription to the rental. The money is
    // recorded from invoice.paid / payment_intent.succeeded, not here.
    const { linkStripeObjectToRental } = await import('@/lib/stripe-link.server');
    const link = await linkStripeObjectToRental(getSupabase(), {
      metadata: session.metadata ?? null,
      clientReferenceId: session.client_reference_id ?? null,
      customerId: stripeId(session.customer),
      subscriptionId: session.mode === 'subscription' ? stripeId(session.subscription) : null,
    });
    if (session.mode === 'subscription') await saveSubscriptionCard(session, env, link);
    return;
  }
  if (session.mode !== 'setup') return;
  const applicationId = session.metadata?.applicationId;
  const rentalId = session.metadata?.rentalId as string | undefined;
  if (!applicationId) return;

  const setupIntentId = typeof session.setup_intent === 'string' ? session.setup_intent : session.setup_intent?.id;
  if (!setupIntentId) return;

  const stripe = createStripeClient(env);
  const si = await stripe.setupIntents.retrieve(setupIntentId, { expand: ['payment_method'] });
  const pm: any = si.payment_method;
  if (!pm || typeof pm === 'string') return;

  const card = pm.card;
  const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
  const cardFields = {
    stripe_payment_method_id: pm.id,
    card_brand: card?.brand ?? null,
    card_last4: card?.last4 ?? null,
    card_exp_month: card?.exp_month ?? null,
    card_exp_year: card?.exp_year ?? null,
    card_on_file_at: new Date().toISOString(),
  };
  const admin: any = getSupabase();
  const existingApp = await admin.from('applications').select('stripe_customer_id').eq('id', applicationId).maybeSingle();
  const keptCustomer = (existingApp?.data?.stripe_customer_id as string | null) || customerId;
  if (keptCustomer && customerId && keptCustomer !== customerId) {
    await attachPaymentMethodToCustomer(stripe, pm.id, keptCustomer);
  }
  await admin
    .from('applications')
    .update({ stripe_customer_id: keptCustomer, ...cardFields })
    .eq('id', applicationId);

  if (rentalId) {
    await admin.from('rentals').update({ stripe_customer_id: keptCustomer, ...cardFields }).eq('id', rentalId);
  }
  // Try to reuse the same customer for any other applications with the same email
  const { data: app } = await admin.from('applications').select('email').eq('id', applicationId).maybeSingle();
  if (app?.email) {
    await admin.from('applications')
      .update({ stripe_customer_id: keptCustomer })
      .eq('email', app.email)
      .is('stripe_customer_id', null);
  }
  await admin.from('notifications').insert({
    driver_id: null,
    title: 'Card Saved',
    body: `${card?.brand ?? 'Card'} ····${card?.last4 ?? ''} saved on file`,
    kind: 'payment',
    read: false,
  }).select().maybeSingle().then(() => {}, () => {});
}

// Payment invariants (see src/lib/payment-collection.server.ts):
//  - A payments row is a charge. Failure leaves it owed (status 'failed'); it
//    is never deleted and never counted as revenue (only 'paid' is).
//  - Nothing moves a row out of 'paid' except a refund.
//  - Duplicate or out-of-order events are no-ops: every write is guarded, and
//    receipts/notifications only fire when a row actually changed.
//  - DB write errors throw → 400 → Stripe retries, rather than being swallowed.

const today = () => etToday();

function must<T extends { error: any }>(res: T): T {
  if (res.error && res.error.code !== '23505') throw new Error(res.error.message);
  return res;
}

function failureReasonStillSet(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

async function customerLinked(admin: any, customerId: string | null): Promise<boolean> {
  if (!customerId) return false;
  const rental = await admin.from('rentals').select('id').eq('stripe_customer_id', customerId).limit(1);
  if (rental.error) throw new Error(rental.error.message);
  if (rental.data?.length) return true;
  const application = await admin.from('applications').select('id').eq('stripe_customer_id', customerId).limit(1);
  if (application.error) throw new Error(application.error.message);
  return !!application.data?.length;
}

/** A log line must not turn a delivered event into a retry. */
async function warnUnmatchedInvoice(admin: any, invoice: any, status: 'paid' | 'failed', subscriptionId: string | null) {
  try {
    // Warned even when the customer is on an application: a linked customer with no
    // single rental is exactly the case staff must see (Dec 15 2026).
    const customerId = customerIdOf(invoice);
    const raw = status === 'paid'
      ? Number(invoice?.amount_paid ?? invoice?.amount_due ?? 0)
      : Number(invoice?.amount_due ?? invoice?.amount_paid ?? 0);
    console.warn(formatUnmatchedWarn({
      invoiceId: stripeId(invoice?.id),
      subscriptionId,
      customerId,
      amountCents: Number.isFinite(raw) ? Math.round(raw) : null,
      status,
    }));
  } catch {
    // Logging reads the directory. A down database, or a console that throws,
    // still leaves the event delivered.
  }
}

/**
 * Kept so a payment-intent log cannot fail the request. The payment-intent
 * handler does not call it: that extra warning is not part of the base flow.
 */
export async function warnUnmatchedPayment(admin: any, pi: any, status: 'paid' | 'failed') {
  try {
    const customerId = customerIdOf(pi);
    if (await customerLinked(admin, customerId)) return;
    const raw = Number(pi?.amount ?? 0);
    console.warn(formatUnmatchedWarn({
      paymentIntentId: stripeId(pi?.id),
      customerId,
      amountCents: Number.isFinite(raw) ? Math.round(raw) : null,
      status,
    }));
  } catch {
    // Same rule as the invoice log.
  }
}

/** ET day a PaymentIntent succeeded: latest_charge.created (expanded), else the event's created, else today ET. */
function succeededPaidDay(pi: any, eventCreated?: unknown): string {
  const charge = pi?.latest_charge;
  const chargeCreated = charge && typeof charge === 'object' ? Number(charge.created) : NaN;
  if (Number.isFinite(chargeCreated) && chargeCreated > 0) return easternDateOf(chargeCreated);
  const ev = Number(eventCreated);
  if (Number.isFinite(ev) && ev > 0) return easternDateOf(ev);
  return today();
}

async function upsertPaymentFromPaymentIntent(pi: any, status: 'paid' | 'failed', env: StripeEnv = 'live', eventCreated?: unknown) {
  // A declined card inside the Add Driver Checkout is not a failed rent payment:
  // the $100 stays owed on its own row, the renter can try again in Checkout,
  // and the rental, its payment status and the failure notices are untouched.
  if (status === 'failed' && pi?.metadata?.reason === 'add_driver') return;
  const admin: any = getSupabase();
  const rentalId = pi.metadata?.rentalId as string | undefined;
  const reason = (pi.metadata?.reason as string | undefined) ?? 'other';
  const amount = Number(pi.amount ?? 0) / 100;
  const failure = (pi.last_payment_error?.message as string | undefined)?.slice(0, 500) ?? 'Payment failed';
  const ids = String(pi.metadata?.paymentIds ?? '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  // The day Stripe actually collected the money, in ET. pi.created is when the intent was
  // first created, so a charge that failed and was retried days later (Regina's two $50
  // payments, first tried Dec 24 and Dec 25, collected Dec 27 12:18 AM ET) was dated on the
  // first attempt. Use the succeeded charge's time when it is expanded, else the
  // payment_intent.succeeded event's time, else today ET. Never the stale pi.created.
  const paidDay = succeededPaidDay(pi, eventCreated);
  // Which collection attempt this intent was (set by collectRows). Older intents have none.
  const attemptNo = Number(pi.metadata?.attempt);

  let changed = 0;
  let noticeIds = ids;
  let manualIds: string[] = [];
  if (ids.length) {
    // Charges created by our own collection flow. The rows already exist.
    if (status === 'paid') {
      const prior = must(await admin.from('payments').select('id, status, failure_reason').in('id', ids));
      const alreadyPaid = (prior.data ?? []).filter((row: any) => row.status === 'paid');
      const alreadyPaidIds = alreadyPaid.map((row: any) => row.id as string);
      // Staff marked these paid while the failure reason was still set.
      // Keep that manual record. Status, paid_date, and failure_reason stay.
      // The receipt claim below still includes them, once.
      manualIds = alreadyPaid.filter((row: any) => failureReasonStillSet(row.failure_reason)).map((row: any) => row.id as string);
      const openIds = ids.filter((id) => !alreadyPaidIds.includes(id));
      if (openIds.length) {
        const r = must(await admin.from('payments')
          .update({ status: 'paid', paid_date: paidDay, balance_due: 0, failure_reason: null, ...(ids.length === 1 ? { stripe_payment_intent_id: pi.id } : {}) })
          .in('id', openIds).neq('status', 'paid').neq('status', 'refunded').select('id'));
        changed = r.data?.length ?? 0;
      }
      noticeIds = ids;
    } else {
      // Stale guard: a single charge that has since been retried points at a
      // newer intent; a late failure for the old one must not touch it.
      // A failure never reopens a charge staff voided or waived.
      let q = admin.from('payments').update({ status: 'failed', failure_reason: failure })
        .in('id', ids).neq('status', 'paid').neq('status', 'refunded').neq('status', 'void').neq('status', 'waived');
      if (ids.length === 1) q = q.or(`stripe_payment_intent_id.is.null,stripe_payment_intent_id.eq.${pi.id}`);
      // A late or repeated failure for an earlier attempt must not mark rows failed while a newer
      // attempt is in flight on them: that would let a further attempt start (a double charge).
      if (Number.isInteger(attemptNo) && attemptNo > 0) q = q.eq('attempt_count', attemptNo);
      const r = must(await q.select('id'));
      changed = r.data?.length ?? 0;
    }
  } else {
    // Intents created elsewhere (legacy): keyed by intent id, inserted once.
    let { data: existing } = await admin.from('payments').select('id').eq('stripe_payment_intent_id', pi.id).maybeSingle();
    // A payment deal link (metadata.rentalId, amount = the deal total): the deal row is marked
    // paid and the deal week gets its own paid row (payment-deal-settle.server.ts). Checked on
    // every paid event, including replays, so a step that failed partway is finished.
    const dealSettled = status === 'paid' && !!rentalId
      ? (await (await import('@/lib/payment-deal-settle.server')).settlePaymentDealIntent(admin, pi, today())).handled
      : false;
    let customSettled = false;
    if (dealSettled) {
      changed = 1;
    } else if (status === 'paid') {
      // Custom Payment Link (payment_row_ids / custom_balance): settle the named
      // rows here so the legacy insert never writes a standalone fee. Fallback
      // oldest-open-balance for links without those keys stays in recordOneOff.
      const { reconcileCustomPayment, shouldReconcileCustom } = await import("@/lib/custom-payment-link.server");
      if (shouldReconcileCustom(pi.metadata ?? {})) {
        const stripe = webhookDeps.stripe ?? createStripeClient(env);
        const reconciled = await reconcileCustomPayment(admin, stripe, { paymentIntentId: pi.id, paymentIntent: pi, rentalId: rentalId ?? (pi.metadata?.rental_id as string | undefined) ?? null });
        if (reconciled.handled) {
          customSettled = true;
          changed = 1;
          existing = existing ?? { id: reconciled.paidRowIds[0] ?? pi.id };
        } else {
          customSettled = true;
        }
      }
    }
    if (dealSettled || customSettled) {
      // Deal or custom-balance reconcile already wrote the ledger.
    } else if (existing) {
      let q = admin.from('payments').update(status === 'paid'
        ? { status: 'paid', paid_date: paidDay, balance_due: 0, failure_reason: null }
        : { status: 'failed', failure_reason: failure }).eq('id', existing.id).neq('status', 'paid').neq('status', 'refunded');
      if (status !== 'paid') q = q.neq('status', 'void').neq('status', 'waived');
      const r = must(await q.select('id'));
      changed = r.data?.length ?? 0;
    } else if (rentalId) {
      const { data: r } = await admin.from('rentals').select('application_id, vehicle_id').eq('id', rentalId).maybeSingle();
      const ins = must(await admin.from('payments').insert({
        rental_id: rentalId,
        driver_id: r?.application_id ?? null,
        vehicle_id: r?.vehicle_id ?? null,
        amount,
        balance_due: status === 'paid' ? 0 : amount,
        type: isRentLinkReason(reason) ? 'rent' : reason === 'late_fee' ? 'late_fee' : 'other',
        reason,
        // The day or first week the link names. Absent when the link doesn't say.
        ...(isRentLinkReason(reason) && rentPeriodOf(pi) ? { due_date: rentPeriodOf(pi) } : {}),
        status,
        failure_reason: status === 'failed' ? failure : null,
        stripe_payment_intent_id: pi.id,
        paid_date: status === 'paid' ? paidDay : null,
      }).select('id'));
      changed = ins.data?.length ?? 0; // 0 when a duplicate event lost the insert race
    }
  }
  // A payment on a deal line's link (metadata.dealLineId): applied to that line on the deal record
  // (deal-settle.server.ts). Every paid event, replays included; unique keys keep it to one allocation.
  if (status === 'paid' && pi?.metadata?.dealLineId) {
    try {
      const row = ids.length === 1
        ? { id: ids[0] }
        : (await admin.from('payments').select('id').eq('stripe_payment_intent_id', pi.id).maybeSingle()).data;
      const { settleDealLinePayment } = await import('@/lib/deal-settle.server');
      await settleDealLinePayment(admin, { metadata: pi.metadata, amountCents: Number(pi.amount_received ?? pi.amount ?? 0), paymentId: row?.id ?? null, rentalId: rentalId ?? null });
    } catch (e) {
      console.error('deal line settle failed', pi.id, e instanceof Error ? e.message : e);
    }
  }

  // Driver notice, exactly once per outcome. Our own collection flow usually
  // settles the row before this event arrives (so `changed` is 0), yet the
  // driver still needs a receipt. Claim the notice atomically instead: only
  // rows currently IN this outcome, and not already notified for it, qualify.
  // A duplicate event, or a stale failure for a charge now paid, claims none.
  const target = ids.length
    ? noticeIds
    : ((await admin.from('payments').select('id').eq('stripe_payment_intent_id', pi.id)).data ?? []).map((r: any) => r.id);
  if (!target.length) return;
  let claim = admin.from('payments').update({ notified_status: status })
    .in('id', target).eq('status', status)
    .or(`notified_status.is.null,notified_status.neq.${status}`);
  if (status === 'failed' && ids.length === 1) claim = claim.eq('stripe_payment_intent_id', pi.id);
  const claimed = must(await claim.select('id'));
  if (!claimed.data?.length) return; // already notified / stale — no second email
  const claimedIds = new Set((claimed.data ?? []).map((row: any) => row.id as string));
  // What a held notice needs to be retried later: references only.
  const notice = (kind: HeldNoticeInput['kind']): HeldNoticeInput => ({
    kind, sourceRef: String(pi.id), rentalId: rentalId ?? null, paymentIds: [...claimedIds] as string[],
    outcome: status, amount, reason,
  });
  const overlapHit = manualIds.some((id) => claimedIds.has(id));
  void changed;

  // A FLEET card charge (fleet-charge-card.server.ts) that declines is reported to FLEET, not the
  // renter: no renter failure notice, and a toll / fee decline never marks the rental past due
  // (renter status is rent only).
  const fleetCharge = pi?.metadata?.source === 'fleet_charge';
  const rentLike = reason === 'rent' || reason === 'late_fee' || isRentLinkReason(reason);
  if (status === 'failed' && rentalId && (!fleetCharge || rentLike)) {
    const today = easternDateOf(Math.floor((webhookDeps.now ?? new Date()).getTime() / 1000));
    const dueRows = claimedIds.size
      ? ((await admin.from('payments').select('due_date').in('id', [...claimedIds])).data ?? [])
      : [];
    // Due today is not past due until that ET day ends.
    if (dueRows.some((row: { due_date?: string | null }) => String(row.due_date ?? '').slice(0, 10) < today)) {
      must(await admin.from('rentals').update({ payment_status: 'past_due' }).eq('id', rentalId));
    }
  }

  await admin.from('notifications').insert({
    title: status === 'paid' ? 'Payment Received' : 'Payment Failed',
    body: `$${amount.toFixed(2)} — ${reason.replace('_', ' ')}`,
    kind: 'payment',
    read: false,
  }).then(() => {}, () => {});

  // Add Driver adds no renter email: no app receipt for its $100 (Dolmar, Nov 28 2026).
  const driver = reason === 'add_driver' ? null : (await driverForRental(rentalId))
    ?? (reason === 'reservation_fee' ? await driverForApplication(pi.metadata?.applicationId as string | undefined) : null);
  if (status === 'paid' && reason === 'reservation_fee') {
    await alertTeamReservationFeePaid(driver, amount, pi.metadata?.applicationId as string | undefined);
  }
  if (driver) {
    if (status === 'paid') {
      const sendReceipt = () => sendPaymentReceiptEmail({
        to: driver.email, firstName: driver.name, amount, reason,
        brand: driver.brand, last4: driver.last4,
      });
      // A manual row that Stripe also collected used to return 200 with no
      // mail. Keep that status if the receipt send fails. A replay claims
      // nothing, so it cannot send a second notice.
      let receipt: Awaited<ReturnType<typeof sendReceipt>> | undefined;
      if (overlapHit && changed === 0) {
        try { receipt = await sendReceipt(); } catch (err) { console.error('[payments] overlap receipt failed', err); }
      } else {
        receipt = await sendReceipt();
      }
      await holdIfHeld(admin, receipt, notice('payment_receipt'));
      if (cardExpiresSoon(driver.expMonth, driver.expYear)) {
        const card = await sendCardExpiringEmail({
          to: driver.email, firstName: driver.name,
          brand: driver.brand, last4: driver.last4,
          expMonth: driver.expMonth!, expYear: driver.expYear!,
        });
        await holdIfHeld(admin, card, notice('card_expiring'));
      }
    } else if (fleetCharge) {
      console.info('[payments] FLEET card charge declined: no renter notice', { rental: rentalId });
    } else {
      const { activePaymentPause } = await import('@/lib/payment-text-pause.server');
      const pause = await activePaymentPause(admin, rentalId);
      if (pause === 'unavailable' || pause.paused) {
        console.info('[payments] failed-payment email paused', { rental: rentalId });
      } else {
      const failedNotice = await sendPaymentFailedEmail({
        to: driver.email, firstName: driver.name, amount, reason,
        brand: driver.brand, last4: driver.last4,
        dueDate: isRentLinkReason(reason) ? rentPeriodOf(pi) : null,
      });
      await holdIfHeld(admin, failedNotice, notice('payment_failed'));
      }
    }
  }
  if (status !== 'paid') await alertTeamPaymentFailed(driver, amount, reason, rentalId, notice('payment_team_alert'));
  if (overlapHit) await alertPossibleDoubleCollection(amount);
}

async function alertPossibleDoubleCollection(amount: number): Promise<void> {
  const message = doubleCollectionMessage(amount);
  try {
    const { getLeadAlertPrefs, sendEmail: realSendEmail } = await import('@/lib/email.server');
    const sendEmail = webhookDeps.sendEmail ?? realSendEmail;
    const prefs = await getLeadAlertPrefs();
    if (!prefs.recipients.length) return;
    await sendEmail({
      to: prefs.recipients,
      subject: message,
      html: `<p>${message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`,
      track: { workflow: 'payment_overlap' },
    });
  } catch (err) {
    console.error('[payments] double-collection alert failed', err);
  }
}


function subscriptionIdOfInvoice(invoice: any): string | null {
  const raw = typeof invoice.subscription === 'string' ? invoice.subscription
    : invoice.subscription?.id ?? invoice.parent?.subscription_details?.subscription;
  return typeof raw === 'string' ? raw : null;
}

/** The date a weekly (or daily) invoice bills: the Eastern day Stripe created it. */
function invoiceDueDay(invoice: any): string | null {
  return invoice.created ? easternDateOf(Number(invoice.created)) : invoice.period_start ? etToday(new Date(invoice.period_start * 1000)) : dueDateOf(invoice);
}

/**
 * Was this paid invoice marked paid outside Stripe (Dashboard "Add an external payment", paid
 * out of band)? Read from the payload when it says, else from Stripe's invoice payments (the
 * events leave that list out). Real shape: see invoice-out-of-band.ts. A failed read is "no",
 * so the normal path runs as before.
 */
/** 2026 invoices omit payment_intent and charge. Read them from InvoicePayments. */
async function receiptsWithInvoicePayment(invoice: any, env: StripeEnv) {
  const receipts = extractPaymentReceiptFields(invoice);
  if ((receipts.stripe_payment_intent_id && receipts.stripe_charge_id) || !invoice?.id) return receipts;
  try {
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const list = await stripe.invoicePayments?.list?.({ invoice: String(invoice.id), limit: 10 });
    const paid = (list?.data ?? []).find((row: any) => row?.status === 'paid') ?? (list?.data ?? [])[0];
    const intent = typeof paid?.payment?.payment_intent === 'string' ? paid.payment.payment_intent : paid?.payment?.payment_intent?.id ?? null;
    let charge = typeof paid?.payment?.charge === 'string' ? paid.payment.charge : paid?.payment?.charge?.id ?? null;
    if (intent && !charge && stripe.paymentIntents?.retrieve) {
      const pi = await stripe.paymentIntents.retrieve(intent);
      charge = typeof pi?.latest_charge === 'string' ? pi.latest_charge : pi?.latest_charge?.id ?? null;
    }
    return {
      ...receipts,
      stripe_payment_intent_id: receipts.stripe_payment_intent_id ?? intent,
      stripe_charge_id: receipts.stripe_charge_id ?? charge,
    };
  } catch (err) {
    console.error('[payments] invoice payment lookup failed', err);
    return receipts;
  }
}

async function invoiceWithLines(invoice: any, env: StripeEnv) {
  if (Array.isArray(invoice?.lines?.data) && invoice.lines.data.length) return invoice;
  if (!invoice?.id) return invoice;
  try {
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    return await stripe.invoices.retrieve(String(invoice.id), { expand: ['lines'] });
  } catch {
    return invoice;
  }
}

async function invoicePaidOutOfBand(invoice: any, env: StripeEnv): Promise<boolean> {
  try {
    const fromPayload = outOfBandFromPayload(invoice);
    if (fromPayload != null) return fromPayload;
    const named = extractPaymentReceiptFields(invoice);
    if (named.stripe_charge_id || named.stripe_payment_intent_id) return false;
    if (!invoice?.id) return false;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const list = await stripe.invoicePayments?.list?.({ invoice: String(invoice.id), limit: 10 });
    return outOfBandFromInvoicePayments(list?.data ?? []);
  } catch (err) {
    console.error('[payments] out-of-band check failed', err);
    return false;
  }
}

const LEDGER_PAY_COLS = 'id, type, reason, notes, status, amount, balance_due, late_fees, due_date, paid_date, stripe_invoice_id';

/**
 * An out-of-band invoice for a day (daily plan) or week the renter already paid on other rows
 * (a Payment Link, cash; a multi-day row counts for every day it pays). The money is on those
 * rows once, so this invoice's own row is closed as void (a failed or pending row is voided,
 * never flipped to paid) or written as void when there is none. Returns true when handled.
 */
async function closeOutOfBandInvoiceIfCovered(admin: any, invoice: any, who: { rentalId: string; driverId: string | null; vehicleId: string | null }): Promise<boolean> {
  if (!invoice?.id) return false;
  const invoiceDue = invoiceDueDay(invoice);
  if (!invoiceDue) return false;
  const amount = Number(invoice.amount_paid ?? invoice.amount_due ?? 0) / 100;
  const rows = ((must(await admin.from('payments').select(LEDGER_PAY_COLS).eq('rental_id', who.rentalId))).data ?? []) as any[];
  const { loadDailyRentPlans } = await import('@/lib/daily-rent-plans.server');
  const plan = (await loadDailyRentPlans(admin)).get(who.rentalId) ?? null;
  const payments = rows.map((r) => ({ ...standingFromPaymentRow(r), stripeInvoiceId: r.stripe_invoice_id ?? null }));
  if (!invoiceDayCovered({ invoiceId: String(invoice.id), invoiceDue, amount, payments, dailyPlan: plan })) return false;
  const note = `Invoice ${invoice.id} (${invoiceDue}) was marked paid out of band in Stripe. That rent was already paid on another row, so this row is closed as void and the payment is counted once. No receipt sent.`;
  const own = rows.find((r) => r.stripe_invoice_id === invoice.id) ?? null;
  if (own) {
    const st = String(own.status ?? '').toLowerCase();
    if (st !== 'void' && st !== 'paid' && st !== 'refunded' && st !== 'partially_refunded') {
      must(await admin.from('payments').update({ status: 'void', balance_due: 0, late_fees: 0, failure_reason: null, notified_status: 'paid', notes: `${String(own.notes ?? '').trim()} ${note}`.trim().slice(0, 2000) })
        .eq('id', own.id).neq('status', 'paid').neq('status', 'refunded').select('id'));
    }
    return true;
  }
  must(await admin.from('payments').insert({
    rental_id: who.rentalId,
    driver_id: who.driverId,
    vehicle_id: who.vehicleId,
    amount,
    balance_due: 0,
    type: 'rent',
    reason: 'rent',
    status: 'void',
    notified_status: 'paid',
    due_date: invoiceDue,
    stripe_invoice_id: invoice.id,
    stripe_subscription_id: subscriptionIdOfInvoice(invoice),
    stripe_customer_id: customerIdOf(invoice),
    notes: note,
  }));
  return true;
}

/**
 * The rental's payment status read from its whole payment history with the shared ledger
 * (rental-owes.ts reportedOwes, rent-standing.ts coverage): Past Due while any row is overdue
 * or a failed row is still owed and not covered by other paid rows, else Current. Used after an
 * out-of-band invoice, so marking one day paid never shows Current while another day failed.
 */
async function refreshPaymentStatusFromLedger(admin: any, rentalId: string): Promise<void> {
  try {
    const [rowsRes, rentalRes] = await Promise.all([
      admin.from('payments').select(LEDGER_PAY_COLS).eq('rental_id', rentalId),
      admin.from('rentals').select('id, status, weekly_rate, next_payment_due, balance_due_cents, autopay_active, stripe_subscription_id, start_date, end_date').eq('id', rentalId).maybeSingle(),
    ]);
    if (rowsRes?.error || rentalRes?.error || !rentalRes?.data) return;
    const rows = (rowsRes.data ?? []) as any[];
    const { loadDailyRentPlans } = await import('@/lib/daily-rent-plans.server');
    const plan = (await loadDailyRentPlans(admin)).get(rentalId) ?? null;
    const today = easternDateOf(Math.floor((webhookDeps.now ?? new Date()).getTime() / 1000));
    const standing = rows.map(standingFromPaymentRow);
    const reported = reportedOwes({ today, payments: standing, rental: rentalRes.data, dailyPlan: plan });
    const stillFailed = rows.some((r, i) => ['failed', 'overdue', 'past_due', 'late'].includes(String(r.status ?? '').toLowerCase())
      && paymentOwed(r) > 0.004
      && String(r.due_date ?? '').slice(0, 10) < today
      && !isRentRowCovered(standing[i], standing, { dailyPlan: plan }));
    const next = reported.overdue_owed > 0.004 || stillFailed ? 'past_due' : 'current';
    must(await admin.from('rentals').update({ payment_status: next }).eq('id', rentalId));
  } catch (err) {
    console.error('[payments] payment status refresh failed', err);
  }
}

/**
 * A failed weekly invoice for a week the renter already paid another way (an early or
 * one-time payment, cash): the site's ledger (invoiceDayCovered, the same rule as the
 * balance) or the paid rows for that week (rent-period-covered.ts) cover it. Never the
 * invoice's own row. A read error counts as not covered (the usual notices go out).
 */
async function failedWeekAlreadyPaid(admin: any, invoice: any, rentalId: string): Promise<boolean> {
  try {
    const invoiceDue = invoiceDueDay(invoice);
    const amount = Number(invoice?.amount_due ?? 0) / 100;
    const res = await admin.from('payments').select(LEDGER_PAY_COLS).eq('rental_id', rentalId);
    if (!res?.error && invoiceDue) {
      const payments = ((res.data ?? []) as any[]).map((r) => ({ ...standingFromPaymentRow(r), stripeInvoiceId: r.stripe_invoice_id ?? null }));
      if (invoiceDayCovered({ invoiceId: String(invoice.id), invoiceDue, amount, payments })) return true;
    }
  } catch {
    // fall through to the paid-rows check
  }
  return (await failedInvoiceWeekCovered(admin, rentalId, invoice)) === true;
}

/**
 * Automations → Hold Paid Week Invoice (off by default). Stripe drafted a weekly renewal for a
 * week the site already shows paid (Pay Early that could not move autopay, or a staff one-time
 * link): set the draft to not finalize on its own so the card is not charged, and tell staff.
 * Never marks it paid or voids it; staff decide. Never throws.
 */
async function holdDraftForPaidWeek(invoice: any, env: StripeEnv): Promise<void> {
  try {
    if (!invoice?.id || invoice.status !== 'draft' || invoice.billing_reason !== 'subscription_cycle') return;
    if (!(Number(invoice.amount_due ?? 0) > 0) || invoiceCadence(invoice) === 'daily') return;
    const admin: any = getSupabase();
    const { gateFor, loadAutomationControls } = await import('@/lib/automation-controls.server');
    if (gateFor(await loadAutomationControls(admin), 'paid_week_invoice_hold') !== 'send') return;
    const subscriptionId = subscriptionIdOfInvoice(invoice);
    if (!subscriptionId) return;
    const rental = ((await admin.from('rentals').select('id').eq('stripe_subscription_id', subscriptionId).eq('status', 'active').limit(1)).data ?? [])[0];
    if (!rental) return;
    if (!(await failedWeekAlreadyPaid(admin, invoice, rental.id))) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    await stripe.invoices.update(invoice.id, { auto_advance: false });
    await admin.from('notifications').insert({
      title: 'Paid Week Invoice Held',
      body: `Stripe drafted $${(Number(invoice.amount_due) / 100).toFixed(2)} for the week of ${bellDate(invoiceDueDay(invoice))}, which is already paid. It will not charge on its own. Void it or mark it paid outside Stripe.`,
      kind: 'payment',
      read: false,
    }).then(() => {}, () => {});
  } catch (err) {
    console.error('[payments] paid-week draft hold failed', err);
  }
}

/**
 * Automations → Prepaid Week Skips Autopay. Stripe drafted a weekly renewal for a week
 * the site already shows paid by a one-time link: mark it paid out of band (no charge).
 * True when the draft was settled. Never throws.
 */
async function settlePrepaidDraft(invoice: any, env: StripeEnv): Promise<boolean> {
  try {
    if (!invoice?.id || invoice.status !== 'draft' || invoice.billing_reason !== 'subscription_cycle') return false;
    if (!(Number(invoice.amount_due ?? 0) > 0) || invoiceCadence(invoice) === 'daily') return false;
    const subscriptionId = subscriptionIdOfInvoice(invoice);
    if (!subscriptionId) return false;
    const admin: any = getSupabase();
    const rental = ((await admin.from('rentals').select('id').eq('stripe_subscription_id', subscriptionId).eq('status', 'active').limit(1)).data ?? [])[0];
    if (!rental) return false;
    const { applyPrepaidCycle } = await import('@/lib/prepaid-cycle.server');
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const res = await applyPrepaidCycle(admin, stripe, { rentalId: rental.id, paymentId: null });
    return res.status === 'applied' && res.settled && res.plan.settleInvoiceId === invoice.id;
  } catch (err) {
    console.error('[payments] prepaid draft settle failed', err);
    return false;
  }
}

/**
 * Draft renewal invoices can still take lines. Put open late fees on and take
 * renter credits off before Stripe finalizes and charges. Never throws.
 */
async function syncDraftInvoiceAdjustments(invoice: any, env: StripeEnv): Promise<void> {
  try {
    if (!invoice?.id || invoice.status !== 'draft') return;
    const subscriptionId = subscriptionIdOfInvoice(invoice);
    if (!subscriptionId) return;
    const admin: any = getSupabase();
    const rental = ((await admin.from('rentals').select('id, application_id, stripe_customer_id, stripe_subscription_id, status').eq('stripe_subscription_id', subscriptionId).eq('status', 'active').limit(1)).data ?? [])[0];
    if (!rental) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const { easternToday } = await import('@/lib/late-fees.server');
    const today = easternToday();
    const pays = await admin.from('payments').select('type, status, amount, balance_due, late_fees, due_date').eq('rental_id', rental.id);
    let lateFeesOwed = 0;
    let dueDate = today;
    for (const p of (pays?.data ?? []) as any[]) {
      const st = String(p.status ?? '').toLowerCase();
      if (['paid', 'void', 'voided', 'waived', 'refunded', 'cancelled', 'canceled'].includes(st)) continue;
      const due = String(p.due_date ?? '').slice(0, 10);
      if (due && due >= today) continue;
      if (String(p.type ?? 'rent') === 'rent') lateFeesOwed += Math.max(0, Number(p.late_fees ?? 0));
      else if (String(p.type ?? '') === 'late_fee') lateFeesOwed += Math.max(0, Number(p.balance_due ?? p.amount ?? 0));
      if (due && due < dueDate) dueDate = due;
    }
    const { lateFeesWaivedForRental } = await import('@/lib/fee-waiver.server');
    if (await lateFeesWaivedForRental(admin, rental.id, today)) lateFeesOwed = 0;
    const { syncRentalInvoice } = await import('@/lib/invoice-sync.server');
    await syncRentalInvoice(admin, stripe, rental, { today, dueDate, lateFeesOwed: Math.round(lateFeesOwed * 100) / 100, invoice });
  } catch (err) {
    console.error('[payments] draft invoice credit/late-fee sync failed', err);
  }
}

function bellDate(iso: string | null): string {
  if (!iso) return 'an earlier week';
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const INVOICE_ROW_COLS = 'id, status, stripe_invoice_id, stripe_invoice_number, stripe_hosted_invoice_url, stripe_invoice_pdf_url, stripe_receipt_url, stripe_charge_id, stripe_customer_id, stripe_payment_intent_id, stripe_subscription_id, stripe_paid_at';

/** Payment rows already holding this invoice, its payment intent, or its charge (each unique). */
async function existingInvoicePayments(admin: any, invoice: any, receipts: { stripe_payment_intent_id?: string | null; stripe_charge_id?: string | null }): Promise<any[]> {
  const rows = new Map<string, any>();
  const add = (res: any) => { for (const row of (must(res).data ?? []) as any[]) rows.set(row.id, row); };
  if (invoice?.id) add(await admin.from('payments').select(INVOICE_ROW_COLS).eq('stripe_invoice_id', invoice.id));
  if (receipts.stripe_payment_intent_id) add(await admin.from('payments').select(INVOICE_ROW_COLS).eq('stripe_payment_intent_id', receipts.stripe_payment_intent_id));
  if (receipts.stripe_charge_id) add(await admin.from('payments').select(INVOICE_ROW_COLS).eq('stripe_charge_id', receipts.stripe_charge_id));
  return [...rows.values()];
}

/** The Stripe columns an invoice can fill on its payments row. */
function receiptValues(invoice: any, receipts: ReturnType<typeof extractPaymentReceiptFields>, subscriptionId: string | null): Record<string, unknown> {
  return {
    stripe_invoice_id: invoice?.id ?? null,
    stripe_invoice_number: receipts.stripe_invoice_number,
    stripe_hosted_invoice_url: receipts.stripe_hosted_invoice_url,
    stripe_invoice_pdf_url: receipts.stripe_invoice_pdf_url,
    stripe_receipt_url: receipts.stripe_receipt_url,
    stripe_charge_id: receipts.stripe_charge_id,
    stripe_customer_id: receipts.stripe_customer_id,
    stripe_payment_intent_id: receipts.stripe_payment_intent_id,
    stripe_subscription_id: subscriptionId,
    stripe_paid_at: receipts.stripe_paid_at,
  };
}

/** Write only columns that are empty on the row and known now. Never clears a stored id. */
async function fillPaymentNulls(admin: any, rows: any[], values: Record<string, unknown>): Promise<void> {
  for (const row of rows) {
    // Only Stripe id and link columns, never status, amount or dates owned by the app.
    const stripeIdFill: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!key.startsWith('stripe_')) continue;
      if (value == null || value === '') continue;
      if (row[key] == null || row[key] === '') stripeIdFill[key] = value;
    }
    if (Object.keys(stripeIdFill).length) must(await admin.from('payments').update(stripeIdFill).eq('id', row.id));
  }
}

/** The first invoice of a subscription, paid while its matched rental is reserved or waiting on pickup. */
function pickupBalanceInvoice(invoice: any, match: { rentalId: string | null; ambiguous: boolean; rentalStatus?: string | null }): boolean {
  if (String(invoice?.billing_reason ?? '') !== 'subscription_create') return false;
  if (!match.rentalId || match.ambiguous) return false;
  const status = String(match.rentalStatus ?? '').toLowerCase();
  return status !== '' && status !== 'active';
}

function invoiceDiscountCents(invoice: any): number {
  const list: any[] = Array.isArray(invoice?.total_discount_amounts) ? invoice.total_discount_amounts : [];
  return list.reduce((sum, d) => sum + (Number.isFinite(Number(d?.amount)) ? Number(d.amount) : 0), 0);
}

/** Same reason text staff and FLEET use for the pickup balance (rows d5e6e703, d2abee22). */
function pickupBalanceReason(invoice: any): string {
  const off = invoiceDiscountCents(invoice);
  const dollars = off % 100 === 0 ? String(off / 100) : (off / 100).toFixed(2);
  return off > 0 ? 'Week 1 rent balance due at pickup (applied $' + dollars + ' reservation fee)' : 'Week 1 rent balance due at pickup';
}

function pickupBalanceNote(invoice: any, subscriptionId: string | null): string {
  const num = invoice?.number ? ' ' + invoice.number : '';
  return 'Recorded from Stripe (subscription ' + (subscriptionId ?? 'unknown') + ' first invoice' + num + '); rental was not active yet, so no renter notice was sent.';
}


/**
 * A paid rent invoice whose payments row was already paid before invoice.paid ran
 * (payment_intent.succeeded lands about a second earlier on daily invoices and marks
 * the row paid), or a replay. Still bring the rental in step: next_payment_due moves
 * to the day after the billed day (daily) or period end + 7 (weekly), forward only,
 * and payment_status is read from the whole ledger. Idempotent: safe for either
 * event order and for duplicate deliveries. Never throws.
 */
async function syncRentalAfterPaidInvoice(admin: any, rentalId: string | null | undefined, invoice: any): Promise<void> {
  if (!rentalId || !invoice) return;
  try {
    const { nextDueAfterPaidInvoice, forwardOnlyNextDue } = await import('@/lib/webhook-rental-sync');
    const candidate = nextDueAfterPaidInvoice(invoice);
    if (candidate) {
      const cur = must(await admin.from('rentals').select('id, next_payment_due').eq('id', rentalId).maybeSingle());
      if (cur.data) {
        const next = forwardOnlyNextDue(cur.data.next_payment_due, candidate);
        if (next) must(await admin.from('rentals').update({ next_payment_due: next }).eq('id', rentalId));
      }
    }
    if (invoiceCadence(invoice) === 'daily') {
      const { ensureDailyPlanForCharge } = await import('@/lib/daily-rent-plans.server');
      await ensureDailyPlanForCharge(admin, { rentalId, rate: dailyRateOf(invoice), day: invoiceBillDay(invoice), subscriptionId: subscriptionIdOfInvoice(invoice) });
    }
    await refreshPaymentStatusFromLedger(admin, rentalId);
  } catch (err) {
    console.error('[payments] rental sync after paid invoice failed', err);
  }
}

/**
 * payment_intent.succeeded settled rows: when a settled row is a subscription
 * invoice's rent row, sync its rental the same way invoice.paid does. The invoice
 * is read from Stripe for its cadence and period. Never throws.
 */
async function syncRentalsForSettledIntent(pi: any, env: StripeEnv): Promise<void> {
  try {
    const admin: any = getSupabase();
    const ids = String(pi?.metadata?.paymentIds ?? '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
    const cols = 'id, rental_id, type, status, stripe_invoice_id';
    const found = new Map<string, any>();
    if (ids.length) for (const row of (must(await admin.from('payments').select(cols).in('id', ids)).data ?? []) as any[]) found.set(row.id, row);
    if (pi?.id) for (const row of (must(await admin.from('payments').select(cols).eq('stripe_payment_intent_id', pi.id)).data ?? []) as any[]) found.set(row.id, row);
    const rows = [...found.values()].filter((row) => row.rental_id && row.stripe_invoice_id && String(row.status) === 'paid' && String(row.type ?? 'rent') === 'rent');
    if (!rows.length) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const done = new Set<string>();
    for (const row of rows) {
      const key = `${row.rental_id}|${row.stripe_invoice_id}`;
      if (done.has(key)) continue;
      done.add(key);
      const invoice = await stripe.invoices.retrieve(String(row.stripe_invoice_id), { expand: ['lines'] });
      if (!invoice || String(invoice.status ?? 'paid') !== 'paid') continue;
      const { isLateFeeAddonInvoice } = await import('@/lib/webhook-rental-sync');
      if (isLateFeeAddonInvoice(invoice)) continue;
      await syncRentalAfterPaidInvoice(admin, row.rental_id, invoice);
    }
  } catch (err) {
    console.error('[payments] rental sync after payment intent failed', err);
  }
}

/**
 * A separate late-fee-only invoice (metadata reason late_fee_addon, e.g. Heather
 * Bell B2GPF4RB-0005) was paid. Never a rent row. Recorded the way the ledger counts
 * separately paid late fees: one paid row of type late_fee, keyed by the invoice id
 * (unique), so duplicate events and the matching payment_intent never insert twice.
 * The referenced rent row's late_fees (line metadata payment_row) drops by the paid
 * amount, never below 0, and its balance_due drops by the same amount, so the fee is
 * not owed twice. Returns true when the invoice was a late-fee add-on.
 */
async function settleLateFeeAddonInvoice(invoice: any, receipts: ReturnType<typeof extractPaymentReceiptFields>, matchedRentalId: string | null): Promise<boolean> {
  const sync = await import('@/lib/webhook-rental-sync');
  if (!sync.isLateFeeAddonInvoice(invoice)) return false;
  const admin: any = getSupabase();
  const invoiceId = String(invoice.id);
  const targetId = sync.lateFeeAddonTargetRow(invoice);
  const TARGET_COLS = 'id, rental_id, driver_id, vehicle_id, type, status, amount, late_fees, balance_due, due_date, notes, stripe_invoice_id';
  let target: any = null;
  if (targetId) target = must(await admin.from('payments').select(TARGET_COLS).eq('id', targetId).maybeSingle()).data ?? null;
  // Add-on invoices made by invoice-sync carry no payment_row, only rental_id and due_date
  // (Damon Sykes WTQPN3BV-0018, Jan 2 2027). Find the row that holds the fee by rental and the
  // rent week it belongs to, so the paid fee comes off that row instead of staying owed.
  if (!target) {
    const rid = sync.lateFeeAddonRentalId(invoice) ?? matchedRentalId;
    const due = sync.lateFeeAddonDueDate(invoice);
    if (rid && due) {
      const rows = must(await admin.from('payments').select(TARGET_COLS).eq('rental_id', rid).eq('due_date', due)).data ?? [];
      target = sync.pickLateFeeAddonTarget(rows, invoiceId);
    }
  }
  const rentalId = target?.rental_id ?? sync.lateFeeAddonRentalId(invoice) ?? matchedRentalId;
  if (!rentalId) {
    console.error('[payments] late fee add-on invoice has no rental', invoiceId);
    return true;
  }
  const paid = sync.lateFeeAddonPaidDollars(invoice);
  const existing = must(await admin.from('payments').select('id').eq('stripe_invoice_id', invoiceId).limit(1)).data ?? [];
  const marker = `late_fee_addon:${invoiceId}`;
  // The fee already sits on its own open late_fee row (split off when its rent was paid first):
  // that row is the fee, so it becomes paid. No second row, so the fee is counted once.
  if (target && String(target.type ?? '') === 'late_fee') {
    if (!existing.length && !['paid', 'refunded', 'void', 'waived'].includes(String(target.status ?? ''))) {
      const owed = Math.max(0, Number(target.balance_due ?? target.amount ?? 0));
      const left = Math.max(0, Math.round((owed - paid) * 100) / 100);
      must(await admin.from('payments').update({
        balance_due: left,
        ...(left <= 0.004 ? { status: 'paid', notified_status: 'paid', paid_date: paidDateOf(invoice, receipts) ?? today() } : {}),
        notes: `${String(target.notes ?? '').trim()} [${marker} paid ${paid.toFixed(2)}]`.trim().slice(0, 2000),
        stripe_invoice_id: invoiceId,
        stripe_invoice_number: invoice.number ?? null,
        ...(receipts.stripe_payment_intent_id ? { stripe_payment_intent_id: receipts.stripe_payment_intent_id } : {}),
        ...(receipts.stripe_charge_id ? { stripe_charge_id: receipts.stripe_charge_id } : {}),
      }).eq('id', target.id).neq('status', 'paid').neq('status', 'refunded'));
    }
    await refreshPaymentStatusFromLedger(admin, rentalId);
    return true;
  }
  if (!existing.length) {
    const rental = must(await admin.from('rentals').select('application_id, vehicle_id').eq('id', rentalId).maybeSingle()).data;
    const ins = await admin.from('payments').insert({
      rental_id: rentalId,
      driver_id: target?.driver_id ?? rental?.application_id ?? null,
      vehicle_id: target?.vehicle_id ?? rental?.vehicle_id ?? null,
      type: 'late_fee',
      reason: 'Late Fee',
      amount: paid,
      late_fees: 0,
      balance_due: 0,
      status: 'paid',
      notified_status: 'paid',
      due_date: target?.due_date ?? (String(invoice?.metadata?.due_date ?? '').slice(0, 10) || null),
      paid_date: paidDateOf(invoice, receipts) ?? today(),
      notes: `Late fees paid on their own by Stripe invoice ${invoice.number ?? invoiceId}${target ? ` for payment row ${target.id}` : ''}. ${marker}`,
      stripe_invoice_id: invoiceId,
      stripe_invoice_number: invoice.number ?? null,
      ...(receipts.stripe_payment_intent_id ? { stripe_payment_intent_id: receipts.stripe_payment_intent_id } : {}),
      ...(receipts.stripe_charge_id ? { stripe_charge_id: receipts.stripe_charge_id } : {}),
    });
    // A duplicate delivery that lost the insert race hits the unique invoice index: already recorded.
    if (ins?.error && String(ins.error.code ?? '') !== '23505') throw new Error(ins.error.message ?? 'late fee insert failed');
  }
  // Take the paid fees off the referenced row once (the marker on its notes).
  if (target && paid > 0 && !String(target.notes ?? '').includes(marker)) {
    const before = Math.max(0, Number(target.late_fees ?? 0));
    const applied = Math.min(before, paid);
    if (applied > 0) {
      const patch: Record<string, unknown> = {
        late_fees: Math.round((before - applied) * 100) / 100,
        notes: `${String(target.notes ?? '').trim()} [${marker} paid ${applied.toFixed(2)}]`.trim().slice(0, 2000),
      };
      if (target.balance_due != null && target.balance_due !== '') patch.balance_due = Math.max(0, Math.round((Number(target.balance_due) - applied) * 100) / 100);
      must(await admin.from('payments').update(patch).eq('id', target.id).neq('status', 'paid').neq('status', 'refunded'));
    }
  }
  await refreshPaymentStatusFromLedger(admin, rentalId);
  return true;
}

/**
 * Before a paid rent invoice closes its row: late fees on that row beyond what the invoice
 * itself billed move to one open late_fee row (same rental, same rent week), so the rent row
 * is paid and the unpaid fee is still owed. Once per row (marker late_fee_split:<row id>).
 * When the add-on invoice is paid, settleLateFeeAddonInvoice marks that row paid.
 */
async function splitUncollectedLateFees(admin: any, invoice: any, coveredFees: number): Promise<void> {
  const rows = must(await admin.from('payments').select('id, rental_id, driver_id, vehicle_id, type, status, late_fees, due_date')
    .eq('stripe_invoice_id', invoice.id).neq('status', 'paid').neq('status', 'refunded')).data ?? [];
  const { uncollectedLateFees } = await import('@/lib/webhook-rental-sync');
  for (const row of rows as any[]) {
    if (['void', 'waived'].includes(String(row.status ?? '')) || !row.rental_id) continue;
    const fee = uncollectedLateFees(row.late_fees, coveredFees);
    if (fee <= 0) continue;
    const marker = `late_fee_split:${row.id}`;
    const prior = must(await admin.from('payments').select('id, notes').eq('rental_id', row.rental_id).eq('type', 'late_fee')).data ?? [];
    if ((prior as any[]).some((p) => String(p.notes ?? '').includes(marker))) continue;
    must(await admin.from('payments').insert({
      rental_id: row.rental_id,
      driver_id: row.driver_id ?? null,
      vehicle_id: row.vehicle_id ?? null,
      type: 'late_fee',
      reason: 'Late Fee',
      amount: fee,
      late_fees: 0,
      balance_due: fee,
      status: 'overdue',
      due_date: row.due_date ?? null,
      notes: `Late fees for the ${row.due_date ?? ''} rent week, still owed after Stripe invoice ${invoice.number ?? invoice.id} paid the rent. ${marker}`,
    }));
  }
}

/** payment_intent.succeeded for a late-fee add-on invoice: settle it the same way. Never throws. */
async function settleLateFeeAddonFromIntent(pi: any, env: StripeEnv): Promise<void> {
  try {
    if (!pi?.id) return;
    // App-created collection intents name their rows; they never pay a late-fee add-on invoice.
    if (pi?.metadata?.paymentIds || pi?.metadata?.rentalId) return;
    const admin: any = getSupabase();
    const already = must(await admin.from('payments').select('id, type, stripe_invoice_id').eq('stripe_payment_intent_id', pi.id).limit(1)).data ?? [];
    if (already.some((r: any) => String(r.type) === 'late_fee')) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    if (!stripe.invoicePayments?.list) return;
    const list = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: String(pi.id) }, limit: 1 });
    const invRef = list?.data?.[0]?.invoice;
    const invId = typeof invRef === 'string' ? invRef : invRef?.id;
    if (!invId) return;
    const invoice = await stripe.invoices.retrieve(String(invId), { expand: ['lines'] });
    const { isLateFeeAddonInvoice } = await import('@/lib/webhook-rental-sync');
    if (!isLateFeeAddonInvoice(invoice) || String(invoice.status) !== 'paid') return;
    const receipts = await receiptsWithInvoicePayment(invoice, env);
    await settleLateFeeAddonInvoice(invoice, { ...receipts, stripe_payment_intent_id: receipts.stripe_payment_intent_id ?? String(pi.id) }, null);
  } catch (err) {
    console.error('[payments] late fee add-on intent check failed', err);
  }
}

async function upsertPaymentFromInvoice(invoice: any, status: 'paid' | 'failed', opts: { outOfBand?: boolean; env?: StripeEnv } = {}) {
  // Paid outside Stripe: no receipt, no welcome, never a second paid row for a paid day,
  // and the rental's status comes from the whole ledger (invoice-out-of-band.ts).
  const outOfBand = status === 'paid' && opts.outOfBand === true;
  const { ignoredZeroOrTrialInvoice } = await import('@/lib/zero-rent-invoice');
  // A $0 trial or subscription anchor collected nothing. Log only: no rent row,
  // no next_payment_due, no payment_status, no receipt, no staff notice.
  if (status === 'paid' && ignoredZeroOrTrialInvoice(invoice)) return;
  const admin: any = getSupabase();
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  const env = opts.env ?? 'live';
  const receipts = await receiptsWithInvoicePayment(invoice, env);
  invoice = await invoiceWithLines(invoice, env);
  // A separate late-fee-only invoice pays late fees, never rent: one paid late_fee row, never a rent row.
  // Before matching, so a closed rental's invoice is still applied to its own row.
  if (status === 'paid' && await settleLateFeeAddonInvoice(invoice, receipts, null)) return;
  // A failed or unpaid late-fee add-on invoice is not rent. Its late fee is already
  // on the rent row it belongs to (payments.late_fees), so never insert a rent row
  // for it and never change that rent row (Damon Sykes, Jan 1 2027: add-on
  // WTQPN3BV-0017 failed and was stored as a second $50 rent row).
  if (status !== 'paid') {
    const { isLateFeeAddonInvoice } = await import('@/lib/webhook-rental-sync');
    if (isLateFeeAddonInvoice(invoice)) return;
  }
  // 1. Stripe auto-link (PR 360): tie this customer / subscription to its
  // rental by metadata (rentalId / applicationId), then by customer id. Only
  // fills empty columns; a different subscription is never overwritten.
  const { linkStripeObjectToRental } = await import('@/lib/stripe-link.server');
  await linkStripeObjectToRental(admin, {
    metadata: { ...(invoice.parent?.subscription_details?.metadata ?? {}), ...(invoice.metadata ?? {}) },
    customerId: customerIdOf(invoice),
    subscriptionId,
  });
  // 2. Receipt matcher (PR 356): subscription, customer, application metadata,
  // prior payments. 3. Subscription Matching by contact (off by default).
  const match = await resolveStripePaymentMatch(admin, invoice, {
    afterSubscriptionMiss: subscriptionId
      ? async () => {
          await linkOrFlagSubscription(admin, invoice, subscriptionId, status, { alert: webhookDeps.alert });
        }
      : undefined,
  });
  // An invoice we cannot tie to any rental or application is not written as a
  // payments row until a single active rental matches by customer, email,
  // phone or billing name. Otherwise it is queued for staff and warned.
  // A paid invoice is never stored as an application-only row (rental_id null) or on a
  // guessed rental: it is tied to exactly one rental, or it goes to Unmatched Payments
  // (Kameron's $300 pickup, Dec 15 2026). A row that already exists for this invoice,
  // payment intent or charge only has its empty Stripe columns filled.
  const guessed = match.ambiguous && (match.via === 'customer_application' || match.via === 'application_metadata');
  if ((!match.rentalId && !match.driverId) || (status === 'paid' && (!match.rentalId || guessed))) {
    if (status === "paid") {
      const prior = await existingInvoicePayments(admin, invoice, receipts);
      if (prior.length) {
        await fillPaymentNulls(admin, prior, receiptValues(invoice, receipts, subscriptionId));
        return;
      }
      const { recordInvoiceWithoutRental } = await import("@/lib/one-off-payment.server");
      const saved = await recordInvoiceWithoutRental(admin, invoice, guessed && match.rentalId ? { queueAs: 'ambiguous' } : {});
      if (saved.recorded) return;
    }
    await warnUnmatchedInvoice(admin, invoice, status, subscriptionId);
    return;
  }
  // First invoice of a pickup subscription paid while the rental is still reserved: the
  // Week 1 pickup balance. Stored paid with no renter notices; activation stays manual.
  const pickup = status === 'paid' && pickupBalanceInvoice(invoice, match);
  // A toll invoice is the toll's money: recorded without the weekly rent receipt, reminders or failure notices.
  // Paid or failed alike: a declined toll invoice (James Smith Jr, $66.47 toll, Jan 1 2027) was recorded as a
  // failed Rent row and sent the rent Payment Failed text and overdue email, with the $50/day late fee warning.
  const tollInvoice = !!match.rentalId && (isTollInvoice(invoice) || isTollPassthroughInvoice(invoice));
  const notify = !pickup && !tollInvoice && shouldNotifyRenter(match);
  const rental = match.rentalId
    ? { id: match.rentalId, application_id: match.driverId, vehicle_id: match.vehicleId }
    : null;

  // The week's (or day's) rent is owed whether or not the card worked.
  // Late-fee lines stay in late_fees so the calendar and Upcoming count the full bill.
  const split = splitInvoiceRentAndLateFees(invoice);
  const owed = split.total || Number(invoice.amount_due ?? invoice.amount_paid ?? 0) / 100;
  const amount = split.rent || (status === 'paid' ? Number(invoice.amount_paid ?? invoice.amount_due ?? 0) / 100 : Number(invoice.amount_due ?? invoice.amount_paid ?? 0) / 100);
  const lateFees = split.lateFees;
  // Daily autopay (a price billed every day): next due is the next ET day, and
  // every notice says daily rent. Weekly invoices keep the old behavior.
  const cadence = invoiceCadence(invoice);
  const rentReason = rentReasonFor(cadence);
  const failure = cadence === 'daily' ? 'Daily rent charge failed' : 'Weekly rent charge failed';

  // An invoice staff marked paid out of band for a week the renter already paid another way
  // (a Payment Link, cash) is closed against that paid row, never recorded a second time.
  if (outOfBand && rental && await closeOutOfBandInvoiceIfCovered(admin, invoice, { rentalId: rental.id, driverId: rental.application_id ?? null, vehicleId: rental.vehicle_id ?? null })) {
    await refreshPaymentStatusFromLedger(admin, rental.id);
    return;
  }

  // The same money already recorded under another id (a payment intent or charge on a row
  // with no or a different invoice id): fill that row's empty Stripe columns, never a second row.
  {
    const prior = (await existingInvoicePayments(admin, invoice, receipts)).filter((row) => row.stripe_invoice_id !== invoice.id);
    if (prior.length) {
      await fillPaymentNulls(admin, prior, receiptValues(invoice, receipts, subscriptionId));
      if (status === 'paid' && rental && prior.some((row) => String(row.status) === 'paid')) await syncRentalAfterPaidInvoice(admin, rental.id, invoice);
      return;
    }
  }

  // A one-off invoice for a toll (not a subscription week) pays the toll, never rent: it settles the open toll
  // row of the same amount and marks that toll charge paid. With no single open row to settle, the money is
  // still recorded as a Toll row below, not as Rent (Schrita's $32.62 toll, Dec 16 2026).
  if (status === 'paid' && tollInvoice && rental) {
    const { settleTollInvoice } = await import('@/lib/toll-invoice.server');
    const settled = await settleTollInvoice(admin, rental.id, {
      invoiceId: String(invoice.id),
      amountCents: Math.round(amount * 100),
      text: invoiceText(invoice),
      paidDate: paidDateOf(invoice, receipts) ?? today(),
      paymentMethod: invoicePaymentMethod(invoice),
      stripeFields: receiptValues(invoice, receipts, subscriptionId),
    });
    if (settled) return;
  }

  // One row per invoice (unique index). A duplicate insert is ignored.
  // Matched rentals stay on the existing pending → paid/failed notice path.
  // Application-only, unmatched, or ambiguous rows are stored as a terminal
  // status with notified_status already set so they cannot trigger receipts,
  // rent reminders, late fees, or staff payment notices.
  must(await admin.from('payments').insert({
    rental_id: match.rentalId,
    driver_id: match.driverId,
    vehicle_id: match.vehicleId,
    amount,
    late_fees: lateFees,
    balance_due: status === 'paid' ? 0 : owed,
    type: tollInvoice ? 'toll' : 'rent',
    reason: tollInvoice ? 'toll' : pickup ? pickupBalanceReason(invoice) : 'rent',
    ...(pickup ? { notes: pickupBalanceNote(invoice, subscriptionId) } : {}),
    status: notify ? 'pending' : (status === 'paid' ? 'paid' : 'failed'),
    notified_status: notify ? null : status,
    failure_reason: !notify && status === 'failed' ? failure : null,
    paid_date: !notify && status === 'paid' ? paidDateOf(invoice, receipts) : null,
    payment_method: invoicePaymentMethod(invoice),
    // The week this invoice bills starts when Stripe created it (ET), the same
    // date the rent reminders and late-fee waivers use. invoice.period_start is
    // the previous period for renewals, which made weeks look days later.
    due_date: invoiceDueDay(invoice),
    stripe_invoice_id: invoice.id,
    stripe_subscription_id: subscriptionId,
    stripe_invoice_number: receipts.stripe_invoice_number,
    stripe_hosted_invoice_url: receipts.stripe_hosted_invoice_url,
    stripe_invoice_pdf_url: receipts.stripe_invoice_pdf_url,
    stripe_receipt_url: receipts.stripe_receipt_url,
    stripe_charge_id: receipts.stripe_charge_id,
    stripe_customer_id: receipts.stripe_customer_id,
    stripe_payment_intent_id: receipts.stripe_payment_intent_id,
    stripe_paid_at: status === 'paid' ? receipts.stripe_paid_at : null,
  }));

  // Fill receipt links on a replay without changing status or notified_status.
  // Nulls only: a replay whose payload lacks an id (2026 invoices carry no payment
  // intent or charge) never clears one already stored.
  await fillPaymentNulls(admin, await existingInvoicePayments(admin, invoice, { stripe_payment_intent_id: null, stripe_charge_id: null }), receiptValues(invoice, receipts, subscriptionId));

  // Application-only (paid before activation), ambiguous, or another
  // subscription: stored without notices; activation attaches it later.
  if (!notify || !rental) return;

  // A rent-only invoice paid while its row still holds a late fee the invoice did not bill
  // (the fee is on a separate add-on invoice): the rent is paid, the fee stays owed on its own
  // open late_fee row, never hidden by a $0 balance (Damon Sykes, Jan 2 2027).
  if (status === 'paid') await splitUncollectedLateFees(admin, invoice, lateFees);
  const patch = status === 'paid'
    ? { status: 'paid', paid_date: paidDateOf(invoice, receipts) ?? today(), balance_due: 0, amount, late_fees: lateFees, failure_reason: null, stripe_paid_at: receipts.stripe_paid_at, ...(receipts.stripe_payment_intent_id ? { stripe_payment_intent_id: receipts.stripe_payment_intent_id } : {}), ...(receipts.stripe_charge_id ? { stripe_charge_id: receipts.stripe_charge_id } : {}), ...(outOfBand ? { notified_status: 'paid' } : {}) }
    // attempt_count is ours (collectRows' idempotency keys); Stripe's invoice retry count never
    // overwrites it, or a later attempt could reuse an old key.
    // This path already skips paid/refunded/void/waived rows, so clearing
    // stripe_paid_at here only removes a stamp that was never a real payment.
    : { status: 'failed', failure_reason: failure, stripe_paid_at: null, amount, late_fees: lateFees, balance_due: owed };
  let q = admin.from('payments').update(patch)
    .eq('stripe_invoice_id', invoice.id)
    .neq('status', 'paid').neq('status', 'refunded');
  // A failed retry never reopens a charge staff voided or waived, and never fails a row that
  // our own collection has claimed (pending with an attempt time): that attempt is still unsettled.
  // A row moved to Collections stays there: a failed retry never makes it 'failed' again, so no
  // payment-failed email, text or team alert goes out for a Collections debt. (Paid still applies.)
  if (status !== 'paid') q = q.neq('status', 'void').neq('status', 'waived').neq('status', 'collections').or('status.neq.pending,last_attempt_at.is.null');
  const r = must(await q.select('id'));
  if (!(r.data?.length)) {
    // The row was already paid, usually because staff marked a failed invoice
    // paid in cash. Keep that manual record: do not clear failure_reason, do
    // not change status or paid_date, and do not store a payment intent.
    // Claim the notice once, then send one Payment Received email and one
    // staff alert. A replay claims nothing.
    if (status === 'paid' && !outOfBand) {
      const prior = must(await admin.from('payments').select('id, failure_reason').eq('stripe_invoice_id', invoice.id).eq('status', 'paid'));
      const manualIds = (prior.data ?? []).filter((row: any) => failureReasonStillSet(row.failure_reason)).map((row: any) => row.id as string);
      if (manualIds.length) {
        const claimed = must(await admin.from('payments').update({ notified_status: 'paid' })
          .in('id', manualIds).eq('status', 'paid')
          .or('notified_status.is.null,notified_status.neq.paid')
          .select('id'));
        if (claimed.data?.length) {
          try {
            await admin.from('notifications').insert({
              title: 'Payment Received',
              body: `$${amount.toFixed(2)} — rent`,
              kind: 'payment',
              read: false,
            });
            const driver = await driverForRental(rental.id);
            if (driver) {
              const res = await sendPaymentReceiptEmail({
                to: driver.email, firstName: driver.name, amount, reason: rentReason,
                brand: driver.brand, last4: driver.last4,
              });
              await holdIfHeld(admin, res, { kind: 'payment_receipt', sourceRef: String(invoice.id), rentalId: rental.id, paymentIds: (claimed.data ?? []).map((x: any) => x.id), outcome: 'paid', amount, reason: rentReason });
            }
            await alertPossibleDoubleCollection(amount);
          } catch (err) {
            console.error('[payments] overlap notice failed', err);
          }
        }
      }
    }
    if (status === 'paid') await syncRentalAfterPaidInvoice(admin, rental.id, invoice);
    return;
  }

  // A failed invoice row stays "failed", so a replayed invoice.payment_failed
  // matches it again. Claim the failure notice per Stripe attempt: a replay
  // (same attempt) or a late older attempt claims nothing, while Stripe's next
  // retry attempt (a genuinely new failure) claims and notifies once.
  // Zero-padded so text order = attempt order; plain 'failed' (charge path)
  // sorts below every attempt key.
  if (status !== 'paid') {
    const attempt = Math.max(1, Math.min(9999, Math.trunc(Number(invoice.attempt_count) || 1)));
    const key = `failed:a${String(attempt).padStart(4, '0')}`;
    const claimed = must(await admin.from('payments').update({ notified_status: key })
      .in('id', (r.data ?? []).map((x: any) => x.id)).eq('status', 'failed')
      .or(`notified_status.is.null,notified_status.lt.${key}`)
      .select('id'));
    if (!claimed.data?.length) return;
  }

  // A declined renewal for a week already paid another way: no renter email or text,
  // no team failure alert, and the rental is not set Past Due. Staff get one bell per
  // Stripe attempt to void the invoice or mark it paid outside Stripe.
  const weekCovered = status !== 'paid' && cadence !== 'daily' && await failedWeekAlreadyPaid(admin, invoice, rental.id);
  if (weekCovered) {
    await refreshPaymentStatusFromLedger(admin, rental.id);
    await admin.from('notifications').insert({
      title: COVERED_CHARGE_BELL_TITLE,
      body: `Stripe tried to charge $${amount.toFixed(2)} for the week of ${bellDate(invoiceDueDay(invoice))}, which is already paid. The charge failed. No text or email went to the renter. Void the invoice or mark it paid outside Stripe.`,
      kind: 'payment',
      read: false,
    }).then(() => {}, () => {});
    return;
  }

  if (cadence === 'daily') {
    // Paid through the day this invoice billed: due the next ET day. Never
    // moves the date back (a late retry of an older day's invoice).
    const next = status === 'paid' ? nextDailyDue(invoice) : null;
    if (outOfBand) await refreshPaymentStatusFromLedger(admin, rental.id);
    else {
      const today = easternDateOf(Math.floor((webhookDeps.now ?? new Date()).getTime() / 1000));
      const due = invoiceDueDay(invoice);
      const nextStatus = status === 'paid' ? 'current' : due && due < today ? 'past_due' : 'current';
      must(await admin.from('rentals').update({ payment_status: nextStatus }).eq('id', rental.id));
    }
    if (next) {
      must(await admin.from('rentals').update({ next_payment_due: next })
        .eq('id', rental.id).or(`next_payment_due.is.null,next_payment_due.lt.${next}`));
    }
    if (status === 'paid') {
      // Bookings Due, balances, late fees and reminders read daily rent from
      // the rental's daily plan; start one if none is in force.
      const { ensureDailyPlanForCharge } = await import('@/lib/daily-rent-plans.server');
      await ensureDailyPlanForCharge(admin, { rentalId: rental.id, rate: dailyRateOf(invoice), day: invoiceBillDay(invoice), subscriptionId });
    }
  } else {
    const rentalPatch = {
      ...(outOfBand ? {} : { payment_status: status === 'paid' || !(invoiceDueDay(invoice) && invoiceDueDay(invoice)! < easternDateOf(Math.floor((webhookDeps.now ?? new Date()).getTime() / 1000))) ? 'current' : 'past_due' }),
      ...(status === 'paid' && invoice.period_end
        ? { next_payment_due: etToday(new Date((invoice.period_end + 7 * 24 * 60 * 60) * 1000)) }
        : {}),
    };
    if (Object.keys(rentalPatch).length) must(await admin.from('rentals').update(rentalPatch).eq('id', rental.id));
    if (outOfBand) await refreshPaymentStatusFromLedger(admin, rental.id);
  }

  await admin.from('notifications').insert({
    title: rentBellTitle(cadence, status),
    body: cadence === 'daily' && status !== 'paid'
      ? `$${amount.toFixed(2)} daily rent did not go through. No automatic text or email went to the renter.`
      : `$${amount.toFixed(2)} ${rentReason}`,
    kind: 'payment',
    read: false,
  }).then(() => {}, () => {});

  const invNotice = (kind: HeldNoticeInput['kind']): HeldNoticeInput => ({
    kind, sourceRef: String(invoice.id), rentalId: rental.id, paymentIds: (r.data ?? []).map((x: any) => x.id),
    outcome: status, amount, reason: rentReason,
  });
  const driver = await driverForRental(rental.id);
  if (driver) {
    if (status === 'paid') {
      // Paid outside Stripe: the renter already has their receipt from the real payment.
      if (outOfBand) return;
      const receipt = await sendPaymentReceiptEmail({
        to: driver.email, firstName: driver.name, amount, reason: rentReason,
        brand: driver.brand, last4: driver.last4,
      });
      await holdIfHeld(admin, receipt, invNotice('payment_receipt'));
      if (cardExpiresSoon(driver.expMonth, driver.expYear)) {
        const card = await sendCardExpiringEmail({
          to: driver.email, firstName: driver.name,
          brand: driver.brand, last4: driver.last4,
          expMonth: driver.expMonth!, expYear: driver.expYear!,
        });
        await holdIfHeld(admin, card, invNotice('card_expiring'));
      }
    } else if (cadence !== 'daily') {
      // A failed daily charge sends the renter nothing automatically: staff get
      // the bell above and the team alert below, and follow up by hand.
      // The failed invoice's own page, never a generic payment link: paying
      // it settles this week on the SAME subscription (no second one).
      // Shares the rent-reminder ledger: if today's reminder email for this
      // week already went out, send nothing; with Rent Reminder: Overdue on,
      // the email uses that editable template (with the late fee).
      // A payment deal (staff or FLEET) pauses this renter's automatic notices.
      const { activePaymentPause } = await import('@/lib/payment-text-pause.server');
      const pause = await activePaymentPause(admin, rental.id, webhookDeps.now ?? new Date());
      const slot = pause === 'unavailable' || pause.paused
        ? ({ kind: 'taken' } as const)
        : await webhookReminderSlot(admin, rental.id, invoice, 'email', webhookDeps.now ?? new Date());
      const link = failedInvoiceLink(invoice);
      let rendered: Awaited<ReturnType<typeof renderWebhookReminder>> = null;
      if (slot.kind === 'claimed' && slot.useReminderTemplate && link) {
        rendered = await renderWebhookReminder(admin, slot, {
          invoice, amount, rentalId: rental.id, applicationId: rental.application_id ?? null,
          firstName: driver.name ?? null, phone: driver.phone ?? null,
        }, link, webhookDeps.now ?? new Date());
      }
      if (slot.kind !== 'taken') {
        const failed = rendered && slot.kind === 'claimed'
          ? await sendRentReminderEmail({
              to: driver.email, subject: rendered.subject, text: rendered.email, link: rendered.link,
              linkLabel: rendered.linkLabel, workflow: slot.ledgerStage === 'overdue' ? 'rent_reminder_overdue' : 'rent_reminder_daily',
            })
          : await sendPaymentFailedEmail({
              to: driver.email, firstName: driver.name, amount, reason: rentReason,
              brand: driver.brand, last4: driver.last4,
              payInvoiceUrl: link,
              dueDate: invoiceDueDay(invoice),
            });
        await holdIfHeld(admin, failed, invNotice('payment_failed'));
      }
    }
  }
  if (status !== 'paid' && cadence !== 'daily') {
    // Automations → Payment Failed Text (off by default). Same claim as above,
    // so one text per Stripe attempt. Never for a daily charge (staff follow up).
    const text = await sendFailedPaymentText(admin, {
      invoice, amount, rentalId: rental.id, vehicleId: rental.vehicle_id ?? null,
      applicationId: rental.application_id ?? null,
      firstName: driver?.name ?? null, phone: driver?.phone ?? null,
    }, { sendSms: webhookDeps.sendSms, now: webhookDeps.now });
    if (!text.sent && text.reason !== 'off') console.info('[payments] failed-payment text not sent', { invoice: invoice.id, reason: text.reason });
  }
  if (status !== 'paid') await alertTeamPaymentFailed(driver, amount, rentReason, rental.id, invNotice('payment_team_alert'));
}

// Staff copy of a failed charge. Runs only after the notice claim above, so a
// replayed event never re-alerts. A send failure never fails the webhook.
async function alertTeamPaymentFailed(
  driver: { name: string | null; applicationId?: string | null; plate?: string | null } | null,
  amount: number,
  reason: string,
  rentalId: string | undefined,
  held?: HeldNoticeInput,
) {
  try {
    const res = await sendTeamPaymentAlertEmail({
      event: 'failed', driverName: driver?.name ?? null, amount, reason,
      applicationId: driver?.applicationId ?? null, plate: driver?.plate ?? null, rentalId: rentalId ?? null,
    });
    if (held) await holdIfHeld(getSupabase(), res, held);
  } catch (err) {
    console.error('[payments] team failure alert failed', err);
  }
}

/**
 * Money returned. The original charge row keeps its gross amount; refunded_amount
 * follows Stripe's cumulative amount_refunded (provider truth), so duplicate or
 * out-of-order events are idempotent and can never lower it. net_collected
 * (amount − refunded_amount) is what reports count. Only a full refund flips
 * the status to 'refunded'. Each Stripe refund is logged once in payment_refunds.
 */
async function handleChargeRefunded(charge: any) {
  const admin: any = getSupabase();
  const piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!piId) return;
  // Single charge: matched by pointer. Combined balance payment: by metadata.paymentIds.
  let ids: string[] = String(charge.metadata?.paymentIds ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!ids.length) {
    const { data } = await admin.from('payments').select('id').eq('stripe_payment_intent_id', piId);
    ids = (data ?? []).map((r: any) => r.id);
  }
  if (!ids.length) return;
  const refunds = (charge.refunds?.data ?? []).map((r: any) => ({ id: r.id, amount: Number(r.amount ?? 0) / 100, status: r.status ?? null }));
  must(await admin.rpc('apply_payment_refund', {
    _payment_ids: ids,
    _cumulative: Number(charge.amount_refunded ?? 0) / 100,
    _refunds: refunds,
    _charge_id: charge.id ?? null,
    _pi: piId,
  }));
  try {
    const { data: fees } = await admin.from('payments').select('id,driver_id,reason,status,refunded_amount').in('id', ids);
    const { releasePendingReservation } = await import('@/lib/pending-reservation.server');
    for (const fee of (fees ?? []) as any[]) {
      if (String(fee.reason ?? '') !== 'reservation_fee') continue;
      if (fee.status !== 'refunded' && !(Number(fee.refunded_amount ?? 0) > 0)) continue;
      if (fee.driver_id) await releasePendingReservation(admin, { applicationId: fee.driver_id, reason: 'fee_refunded' });
    }
  } catch (err) {
    console.error('[webhook] pending reservation release failed', err);
  }
}

/** customer.subscription.created: link a new subscription to its rental by metadata or customer. */
async function handleSubscriptionCreated(sub: any) {
  const { linkStripeObjectToRental } = await import('@/lib/stripe-link.server');
  await linkStripeObjectToRental(getSupabase(), {
    metadata: sub.metadata ?? null,
    customerId: stripeId(sub.customer),
    subscriptionId: typeof sub.id === 'string' ? sub.id : null,
  });
  // Next Charge (autopay-status.ts): the trial end or period end, on the rental it just linked.
  const { syncAutopayNextCharge } = await import('@/lib/autopay-status.server');
  await syncAutopayNextCharge(getSupabase(), sub);
}

async function handleSubscriptionUpdated(sub: any) {
  const admin: any = getSupabase();
  const { autopayActiveFromSubscription, nextChargeOnFromSubscription } = await import('@/lib/autopay-status');
  await admin.from('rentals').update({
    // On for active, trialing, and past_due (Stripe is still retrying). Off when
    // canceled, expired, paused, or no longer collecting. See autopayActiveFromSubscription.
    autopay_active: autopayActiveFromSubscription(sub),
    // Next Charge follows Stripe: trial end, then each period end; null once it stops charging.
    autopay_next_charge_on: nextChargeOnFromSubscription(sub),
    ...(sub.status === 'canceled' ? { stripe_subscription_id: null } : {}),
  }).eq('stripe_subscription_id', sub.id);
}

/**
 * invoice.paid on a subscription: re-read the subscription so Next Charge moves to
 * the new period end even if customer.subscription.updated arrives late or not at all.
 * Never fails the event.
 */
async function refreshNextChargeAfterInvoice(invoice: any, env: StripeEnv) {
  try {
    const subscriptionId = subscriptionIdOfInvoice(invoice);
    if (!subscriptionId) return;
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const { syncAutopayNextCharge } = await import('@/lib/autopay-status.server');
    await syncAutopayNextCharge(getSupabase(), sub);
  } catch (err) {
    console.error('[webhook] next charge refresh failed', err);
  }
}

/**
 * One-off payments the app did not create (Payment Links, Dashboard Checkout,
 * manual charges): record them against exactly one rental, or warn staff.
 * App-created and invoice payments are skipped inside.
 */
async function recordOneOff(
  input: { paymentIntentId: string | null; session?: any; charge?: any; paymentIntent?: any },
  env: StripeEnv,
  opts: { retryOnError: boolean },
) {
  if (!input.paymentIntentId) return;
  try {
    const { recordOneOffPayment } = await import('@/lib/one-off-payment.server');
    const stripe = webhookDeps.stripe ?? createStripeClient(env);
    const admin: any = getSupabase();
    await recordOneOffPayment(admin, stripe, input, { warn: (pi) => warnUnmatchedPayment(admin, pi, 'paid') });
  } catch (err) {
    // checkout.session.completed retries (500) so a Payment Link is never lost.
    // The intent/charge events also reach invoice and app payments, which
    // must keep returning 200 when this extra read fails; they only log.
    if (opts.retryOnError) throw err;
    console.error('[webhook] one-off payment check failed', err);
  }
}

/**
 * Store the Stripe receipt link, and the charge's payment method when the
 * row does not have one yet, on rows paid by a PaymentIntent (the Reservation
 * Fee, collection-flow charges). Invoices already carry theirs
 * (extractPaymentReceiptFields). charge.succeeded is not subscribed on the
 * live endpoint, so the charge is read from the intent. Fills nulls only and
 * never fails the event.
 */
async function fillIntentReceipt(pi: any, env: StripeEnv) {
  try {
    if (!pi?.id) return;
    let charge: any = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
    const chargeId = typeof pi.latest_charge === 'string' ? pi.latest_charge : charge?.id ?? null;
    if (!charge && chargeId) {
      const stripe = webhookDeps.stripe ?? createStripeClient(env);
      charge = await stripe.charges.retrieve(chargeId);
    }
    const receipt = safeReceiptUrl(charge?.receipt_url);
    const method = stripeChargePaymentMethod(charge);
    if (!receipt && !method) return;
    const admin: any = getSupabase();
    const chargeRef = charge?.id ?? chargeId;
    const ids = String(pi.metadata?.paymentIds ?? '').split(',').map((x: string) => x.trim()).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x));
    // Receipt link only: never status, amount or paid_date, and never over a stored link.
    if (receipt) {
      await admin.from('payments').update({ stripe_receipt_url: receipt, stripe_charge_id: chargeRef }).eq('stripe_payment_intent_id', pi.id).is('stripe_receipt_url', null);
      if (ids.length) await admin.from('payments').update({ stripe_receipt_url: receipt, stripe_charge_id: chargeRef }).in('id', ids).is('stripe_receipt_url', null);
    }
    // Method only where it is still blank, including when the charge has no receipt URL.
    if (method) {
      await admin.from('payments').update({ payment_method: method }).eq('stripe_payment_intent_id', pi.id).is('payment_method', null);
      if (ids.length) await admin.from('payments').update({ payment_method: method }).in('id', ids).is('payment_method', null);
    }
  } catch (err) {
    console.error('[webhook] receipt link fill failed', err);
  }
}

/**
 * The pickup payment just landed: the one Driver Portal welcome may now go
 * (portal-welcome.server.ts decides: picked up, paid, pending, never sent).
 * Never for the Reservation Fee. Never fails the event.
 */
async function welcomeAfterPaid(ref: { invoiceId?: string | null; paymentIntentId?: string | null; paymentIds?: string[]; rentalId?: string | null; reason?: string | null }) {
  try {
    if (String(ref.reason ?? '').toLowerCase() === 'reservation_fee') return;
    const admin: any = getSupabase();
    const pairs = new Map<string, { rentalId: string | null; applicationId: string | null }>();
    const add = (row: any) => {
      if (!row || String(row.reason ?? '').toLowerCase() === 'reservation_fee') return;
      pairs.set(`${row.rental_id ?? ''}|${row.driver_id ?? ''}`, { rentalId: row.rental_id ?? null, applicationId: row.driver_id ?? null });
    };
    const cols = 'rental_id,driver_id,reason,status';
    if (ref.invoiceId) ((await admin.from('payments').select(cols).eq('stripe_invoice_id', ref.invoiceId).eq('status', 'paid')).data ?? []).forEach(add);
    if (ref.paymentIntentId) ((await admin.from('payments').select(cols).eq('stripe_payment_intent_id', ref.paymentIntentId).eq('status', 'paid')).data ?? []).forEach(add);
    if (ref.paymentIds?.length) ((await admin.from('payments').select(cols).in('id', ref.paymentIds).eq('status', 'paid')).data ?? []).forEach(add);
    if (!pairs.size && ref.rentalId) pairs.set(ref.rentalId, { rentalId: ref.rentalId, applicationId: null });
    if (!pairs.size) return;
    const welcome = webhookDeps.welcome ?? (await import('@/lib/portal-welcome.server')).maybeWelcomeAfterPayment;
    for (const pair of pairs.values()) await welcome(admin, { ...pair, reason: ref.reason ?? null });
  } catch (err) {
    console.error('[webhook] portal welcome failed', err);
  }
}

/** A paid intent with no app metadata that the intent path left without a row. */
function unownedIntent(pi: any): boolean {
  const m = pi?.metadata ?? {};
  // rental_id (snake_case, FLEET's Payment Links) is not read by the intent
  // path, so the one-off recorder must still see it.
  // applicationId / agreementId alone are not ownership: the intent path writes
  // nothing without paymentIds or rentalId (FLEET pickup links, Nov 27 2026).
  // Custom balance links carry rentalId plus payment_row_ids; the one-off
  // recorder still has to see them so checkout and intent events agree.
  if (m.payment_row_ids || m.reason === 'custom_balance') return true;
  return !m.paymentIds && !m.rentalId && m.reason !== 'reservation_fee';
}

async function handleVerifiedPaymentEvent(event: { type: string; created?: number; data: { object: any } }, env: StripeEnv) {
  switch (event.type) {
    case 'checkout.session.completed':
      await handleCheckoutCompleted(event.data.object, env);
      break;
    case 'payment_intent.succeeded':
      await upsertPaymentFromPaymentIntent(event.data.object, 'paid', env, event.created);
      await syncRentalsForSettledIntent(event.data.object, env);
      await settleLateFeeAddonFromIntent(event.data.object, env);
      await holdReservationAfterFee(event.data.object);
      if (event.data.object?.metadata?.reason === 'add_driver') {
        // Moves the Add Driver request to Paid once its $100 row is paid. Never throws.
        const { settleAddDriverPayment } = await import('@/lib/add-driver-requests.server');
        await settleAddDriverPayment(getSupabase(), event.data.object);
      }
      await fillIntentReceipt(event.data.object, env);
      // The renter already has their portal; an Add Driver payment never sends a welcome.
      if (event.data.object?.metadata?.reason !== 'add_driver') await welcomeAfterPaid({
        paymentIntentId: stripeId(event.data.object?.id),
        paymentIds: String(event.data.object?.metadata?.paymentIds ?? '').split(',').map((x: string) => x.trim()).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x)),
        rentalId: (event.data.object?.metadata?.rentalId as string | undefined) ?? null,
        reason: (event.data.object?.metadata?.reason as string | undefined) ?? null,
      });
      if (unownedIntent(event.data.object)) {
        await recordOneOff({ paymentIntentId: stripeId(event.data.object?.id), paymentIntent: event.data.object }, env, { retryOnError: false });
      }
      break;
    case 'charge.succeeded':
      if (event.data.object?.paid && unownedIntent(event.data.object)) {
        await recordOneOff({ paymentIntentId: stripeId(event.data.object?.payment_intent), charge: event.data.object }, env, { retryOnError: false });
      }
      break;
    case 'payment_intent.payment_failed':
      await upsertPaymentFromPaymentIntent(event.data.object, 'failed', env);
      break;
    case 'invoice.paid':
    case 'invoice.payment_succeeded': {
      const { ignoredZeroOrTrialInvoice } = await import('@/lib/zero-rent-invoice');
      if (ignoredZeroOrTrialInvoice(event.data.object)) {
        console.info('[payments] ignored zero or trial invoice', event.data.object?.id ?? null);
        break;
      }
      const outOfBand = await invoicePaidOutOfBand(event.data.object, env);
      await upsertPaymentFromInvoice(event.data.object, 'paid', { outOfBand, env });
      await refreshNextChargeAfterInvoice(event.data.object, env);
      // Marked paid outside Stripe: no portal welcome either (no email from a bookkeeping step).
      if (!outOfBand) await welcomeAfterPaid({ invoiceId: stripeId(event.data.object?.id) });
      // Add Driver weekly line: a request approved before this renewal starts billing after it. Never throws.
      {
        const { settleScheduledAddDriverBilling } = await import('@/lib/add-driver-billing.server');
        await settleScheduledAddDriverBilling(getSupabase(), event.data.object, { env, ...(webhookDeps.stripe ? { stripe: webhookDeps.stripe } : {}) });
      }
      break;
    }
    case 'invoice.created':
      await holdDraftForPaidWeek(event.data.object, env);
      // A renewal for a week already paid by link: marked paid out of band, so no late
      // fee or credit lines go on it. Switch Off by default (prepaid-cycle.ts).
      if (!(await settlePrepaidDraft(event.data.object, env))) await syncDraftInvoiceAdjustments(event.data.object, env);
      break;
    case 'invoice.payment_failed':
      await upsertPaymentFromInvoice(event.data.object, 'failed', { env });
      // A failed charge moves the subscription to past_due. Stripe is still
      // retrying, so Autopay stays On (Schrita & Regina, Dec 2 2026).
      await refreshNextChargeAfterInvoice(event.data.object, env);
      try {
        const subscriptionId = subscriptionIdOfInvoice(event.data.object);
        if (subscriptionId) {
          const stripe = webhookDeps.stripe ?? createStripeClient(env);
          const sub = await stripe.subscriptions.retrieve(subscriptionId);
          await handleSubscriptionUpdated(sub);
        }
      } catch (err) {
        console.error('[webhook] past_due autopay sync failed', err);
      }
      break;
    case 'charge.refunded':
      await handleChargeRefunded(event.data.object);
      break;
    case 'customer.subscription.created':
      await handleSubscriptionCreated(event.data.object);
      break;
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await handleSubscriptionUpdated(event.data.object);
      break;
    default:
      break;
  }
}

/**
 * One dispatch for a verified event. Tests pass a mocked database; the route
 * passes null and uses the service client. Processing throws become 500 so
 * Stripe retries. Signature failures on the route stay 400. A caught unmatched
 * log stays 200.
 */
export async function postVerifiedPaymentWebhook(
  event: { type: string; created?: number; data: { object: any } },
  admin: any,
  env: StripeEnv = 'live',
  deps: WebhookDeps = {},
): Promise<Response> {
  const previous = webhookAdmin;
  const previousDeps = webhookDeps;
  webhookAdmin = admin;
  webhookDeps = deps;
  // Tests only: emails sent by modules the webhook calls go to the same spy.
  const previousSink = deps.sendEmail ? setTestEmailSink(deps.sendEmail) : undefined;
  try {
    await handleVerifiedPaymentEvent(event, env);
    return Response.json({ received: true });
  } catch (e) {
    console.error('Webhook error:', e);
    // Processing failures are retryable. Stripe retries 5xx and drops 4xx, so a
    // transient database error must not be acknowledged as a client error.
    return new Response('Webhook error', { status: 500 });
  } finally {
    webhookAdmin = previous;
    webhookDeps = previousDeps;
    if (deps.sendEmail) setTestEmailSink(previousSink ?? null);
  }
}

export const Route = createFileRoute('/api/public/payments/webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawEnv = new URL(request.url).searchParams.get('env');
        if (rawEnv !== 'sandbox' && rawEnv !== 'live') {
          return Response.json({ received: true, ignored: 'invalid env' });
        }
        const env: StripeEnv = rawEnv;
        try {
          const event = await verifyWebhook(request, env);
          return await postVerifiedPaymentWebhook(event, null, env);
        } catch (e) {
          console.error('Webhook error:', e);
          return new Response('Webhook error', { status: 400 });
        }
      },
    },
  },
});