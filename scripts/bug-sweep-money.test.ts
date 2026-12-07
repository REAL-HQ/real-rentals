import { test, expect } from 'bun:test';
import { buildOwnerPnlView, resolvePnlRange } from '../src/lib/owner-pnl-range';
import { etToday, addDays } from '../src/lib/money-rules';
import { verifyWebhook } from '../src/lib/stripe.server';

test('Earnings drops a toll Due row settled by its matching paid row', () => {
 const now = new Date('2026-12-01T04:30:00Z');
 const range = resolvePnlRange({ preset: 'this_month', now });
 if (!range) throw new Error('range missing');
 const base = { vehicleId: null, rentalId: 'r', driverId: 'd', type: 'toll', amount: 135.23, notes: 'plink_ABC', paymentIntentId: null, invoiceId: null, subscriptionId: null };
 const view = buildOwnerPnlView({ directory: { payments: [{ ...base, id: 'due', status: 'pending', balanceDue: 135.23, dueDate: '2026-11-30' }, { ...base, id: 'paid', status: 'paid', netCollected: 135.23, paidDate: '2026-11-30' }], rentals: [], expenses: [], maintenance: [], refunds: [], vehicles: [], people: [], purchases: [] }, charges: [], feeTxns: [], filter: {}, range: { preset: 'this_month', ...range }, today: etToday(now), revenueKnown: true, allTimeRevenueKnown: true });
 expect(view?.receivables.unpaidCents).toBe(0);
});

test('business cutoffs use the Eastern day before UTC midnight rollover', () => {
 const today = etToday(new Date('2026-12-01T04:30:00Z'));
 expect(today).toBe('2026-11-30');
 expect(addDays(today, -90)).toBe('2026-09-01');
});

test('Stripe webhook rejects a nonnumeric timestamp even with a matching HMAC', async () => {
 const old = process.env['PAYMENTS_SANDBOX_WEBHOOK_SECRET'];
 process.env['PAYMENTS_SANDBOX_WEBHOOK_SECRET'] = 'synthetic-only';
 try {
  const body = '{}';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('synthetic-only'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`NaN.${body}`))).toString('hex');
  await expect(verifyWebhook(new Request('http://localhost/webhook', { method: 'POST', body, headers: { 'stripe-signature': `t=NaN,v1=${signature}` } }), 'sandbox')).rejects.toThrow('timestamp');
 } finally { if (old === undefined) delete process.env['PAYMENTS_SANDBOX_WEBHOOK_SECRET']; else process.env['PAYMENTS_SANDBOX_WEBHOOK_SECRET'] = old; }
});
