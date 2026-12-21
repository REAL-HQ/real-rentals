// renter_credit_sync must never push already-used, settled, stripe_sync=not_needed,
// or prior-period credits onto a later Stripe subscription invoice.
// Adam Waez, CZ07DA, Dec 21 2026: last week's prorated-deal credits ($100 ant +
// $50 car wash, due Dec 16, deal through Dec 20, stripe_sync not_needed, Dec 16
// rent already paid) were applied to the Dec 21 $350 draft invoice.
// Synthetic ids. No live database or live Stripe.
//
// Run: bun test scripts/renter-credit-sync.test.ts
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import {
  CREDIT_ITEM_REASON,
  dealCreditBlocked,
  invoiceBillingDay,
  loadCreditDollars,
  settleExpiredPaidDeals,
  syncRentalInvoice,
} from "../src/lib/invoice-sync.server";
import { dealLineFromRow, dealsFromRows, type DealLine, type DealRecord } from "../src/lib/deal-schedule";

const RENTAL = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEAL = "173a3372-f554-5a4b-9cda-6a09452bf505";
const WAIVE = "4755b059-84b8-5f62-9a8a-2f84bad6bcfc";
const PRORATE = "c01be577-0b59-5bb6-b6fe-8e56e25de929";
const ANT = "56fb5527-ade4-5edd-a10a-aac6dbc9c3ae";
const WASH = "6d1cda21-04cd-54ef-8b99-e5a8f187321a";
const PAY_DEC16 = "4096ec4c-9e3c-4661-b3ff-e376c9398925";
const INV = "in_1Up8YBGsNNO50lXbPgHKoZhr";
const CUS = "cus_adam";
const SUB = "sub_adam";
const TODAY = "2026-12-21";
const CREATED = Math.floor(Date.parse("2026-12-21T17:00:00Z") / 1000);

function fakeDb(seed: Record<string, any[]>) {
  const state: Record<string, any[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let payload: any = null;
    let single = false;
    const f: ((r: any) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: any) => { op = "insert"; payload = r; return q; },
      update: (r: any) => { op = "update"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      limit: () => q,
      order: () => q,
      maybeSingle: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table];
      if (op === "insert") {
        const r = { id: `${table}-${rows.length + 1}`, ...payload };
        rows.push(r);
        return { data: [r], error: null };
      }
      const m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") {
        for (const r of m) Object.assign(r, payload);
        return { data: m, error: null };
      }
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state };
}

function fakeStripe(invoice: Record<string, unknown>, prior: any[] = []) {
  const items: any[] = [];
  const invoices: any[] = [{ customer: CUS, metadata: {}, lines: { data: [] }, amount_due: 35000, ...invoice }, ...prior];
  return {
    items,
    invoices,
    invoicesApi: {
      list: async (q: any) => ({
        data: invoices.filter((i) => (!q.status || i.status === q.status) && (!q.customer || i.customer === q.customer)),
      }),
    },
    get invoices() { return this.invoicesApi; },
    invoiceItems: {
      list: async (q: any) => ({ data: items.filter((i) => !q.invoice || i.invoice === q.invoice) }),
      create: async (p: any) => {
        const row = { id: "il_" + items.length, ...p };
        items.push(row);
        return row;
      },
    },
    creditNotes: { create: async (p: any) => ({ id: "cn_1", ...p }) },
  };
}

function adamDealRows(stripeSync = "not_needed") {
  return {
    rental_deals: [{
      id: DEAL, rental_id: RENTAL, title: "Prorated Week", status: "active", agreed_on: "2026-12-15",
      effective_from: "2026-12-14", effective_through: "2026-12-20", approved_by: "Dolmar",
      created_by_actor: "admin", source: "admin_ui", stripe_sync: stripeSync, settled_at: null,
    }],
    rental_deal_lines: [
      { id: WAIVE, deal_id: DEAL, rental_id: RENTAL, kind: "waive_days", applies_from: "2026-12-14", applies_through: "2026-12-15", sort: 0 },
      { id: PRORATE, deal_id: DEAL, rental_id: RENTAL, kind: "prorate", applies_from: "2026-12-16", applies_through: "2026-12-20", due_on: "2026-12-16", daily_rate_cents: 5000, days: 5, sort: 1 },
      { id: ANT, deal_id: DEAL, rental_id: RENTAL, kind: "credit", amount_cents: 10000, due_on: "2026-12-16", credit_reason: "Ant Issue", sort: 2 },
      { id: WASH, deal_id: DEAL, rental_id: RENTAL, kind: "credit", amount_cents: 5000, due_on: "2026-12-16", credit_reason: "Car Wash", sort: 3 },
    ],
    rental_deal_allocations: [] as any[],
    payments: [{
      id: PAY_DEC16, rental_id: RENTAL, type: "rent", status: "paid", amount: 100, net_collected: 100,
      due_date: "2026-12-16", paid_date: "2026-12-16",
    }],
    renter_credits: [] as any[],
  };
}

function currentDealRows() {
  const dealId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const creditId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  return {
    rental_deals: [{
      id: dealId, rental_id: RENTAL, title: "This Week Credit", status: "active", agreed_on: "2026-12-21",
      effective_from: "2026-12-21", effective_through: "2026-12-27", approved_by: "Dolmar",
      created_by_actor: "admin", source: "admin_ui", stripe_sync: "applied", settled_at: null,
    }],
    rental_deal_lines: [
      { id: creditId, deal_id: dealId, rental_id: RENTAL, kind: "credit", amount_cents: 5000, due_on: "2026-12-21", credit_reason: "Tow", sort: 0 },
    ],
    rental_deal_allocations: [] as any[],
    payments: [{
      id: PAY_DEC16, rental_id: RENTAL, type: "rent", status: "paid", amount: 100, net_collected: 100,
      due_date: "2026-12-16", paid_date: "2026-12-16",
    }],
    renter_credits: [] as any[],
    creditId,
  };
}

const draftInvoice = { id: INV, status: "draft", created: CREATED, customer: CUS, subscription: SUB };
const rental = { id: RENTAL, application_id: APP, stripe_customer_id: CUS, stripe_subscription_id: SUB };

function adamRecord(stripeSync = "not_needed"): DealRecord {
  const rows = adamDealRows(stripeSync);
  return dealsFromRows(rows.rental_deals, rows.rental_deal_lines, rows.rental_deal_allocations)[0]!;
}

describe("invoice billing day is Eastern", () => {
  test("Dec 21 2026 noon ET is 2026-12-21, even when period_start is the prior week", () => {
    expect(invoiceBillingDay({ created: CREATED, period_start: Math.floor(Date.parse("2026-12-14T17:00:00Z") / 1000) })).toBe("2026-12-21");
  });
});

describe("Adam Dec 21: prior-period credits stay off the $350 invoice", () => {
  test("pure guard blocks not_needed, prior-period, and already-paid credits", () => {
    const deal = adamRecord("not_needed");
    const payments = adamDealRows().payments;
    const ant = deal.lines.find((l) => l.id === ANT)!;
    expect(dealCreditBlocked(deal, ant, payments, "2026-12-21", new Set())).toBe(true);
    const enabled = adamRecord("applied");
    const enabledAnt = enabled.lines.find((l) => l.id === ANT)!;
    expect(dealCreditBlocked(enabled, enabledAnt, payments, "2026-12-21", new Set())).toBe(true);
    expect(dealCreditBlocked(enabled, enabledAnt, [], "2026-12-21", new Set())).toBe(true);
  });

  test("loadCreditDollars returns $0 for Adam's live deal state", async () => {
    const db = fakeDb(adamDealRows());
    const stripe = fakeStripe(draftInvoice);
    const credit = await loadCreditDollars(db, RENTAL, APP, {
      billingDay: TODAY, today: TODAY, stripe, customerId: CUS, currentInvoiceId: INV,
    });
    expect(credit.dollars).toBe(0);
  });

  test("syncRentalInvoice pushes 0 discount onto the Dec 21 draft", async () => {
    const db = fakeDb(adamDealRows());
    const stripe = fakeStripe(draftInvoice);
    const r = await syncRentalInvoice(db, stripe, rental, { today: TODAY, dueDate: TODAY, lateFeesOwed: 0, invoice: draftInvoice });
    expect(r.creditApplied).toBe(0);
    expect(stripe.items.filter((i) => i.metadata?.reason === CREDIT_ITEM_REASON)).toHaveLength(0);
    expect(stripe.items.reduce((t, i) => t + Number(i.amount ?? 0), 0)).toBe(0);
  });

  test("even with Stripe sync enabled, last week's paid credits stay off this week's invoice", async () => {
    const db = fakeDb(adamDealRows("applied"));
    const stripe = fakeStripe(draftInvoice);
    const r = await syncRentalInvoice(db, stripe, rental, { today: TODAY, dueDate: TODAY, lateFeesOwed: 0, invoice: draftInvoice });
    expect(r.creditApplied).toBe(0);
    expect(stripe.items.filter((i) => Number(i.amount) < 0)).toHaveLength(0);
  });

  test("allocated credits are not pushed again", async () => {
    const seed = adamDealRows("applied");
    seed.payments = [];
    seed.rental_deals[0]!.effective_through = "2026-12-27";
    seed.rental_deal_lines = seed.rental_deal_lines.map((l) => (l.kind === "credit" ? { ...l, due_on: "2026-12-21" } : l));
    seed.rental_deal_allocations = [
      { line_id: ANT, payment_id: PAY_DEC16, amount_cents: 10000 },
      { line_id: WASH, payment_id: PAY_DEC16, amount_cents: 5000 },
    ];
    const db = fakeDb(seed);
    const credit = await loadCreditDollars(db, RENTAL, APP, { billingDay: TODAY, today: TODAY });
    expect(credit.dollars).toBe(0);
  });

  test("a credit already on a paid Stripe invoice is not pushed again", async () => {
    const seed = currentDealRows();
    const db = fakeDb(seed);
    const prior = [{
      id: "in_prior_paid", status: "paid", customer: CUS,
      lines: { data: [{ amount: -5000, metadata: { reason: CREDIT_ITEM_REASON, rental_id: RENTAL, credit_key: seed.creditId } }] },
    }];
    const stripe = fakeStripe(draftInvoice, prior);
    const credit = await loadCreditDollars(db, RENTAL, APP, {
      billingDay: TODAY, today: TODAY, stripe, customerId: CUS, currentInvoiceId: INV,
    });
    expect(credit.dollars).toBe(0);
  });
});

describe("legitimate current-period credits still apply", () => {
  test("unconsumed current-period credit with Stripe sync enabled reduces the draft by $50", async () => {
    const seed = currentDealRows();
    const db = fakeDb(seed);
    const stripe = fakeStripe(draftInvoice);
    const loaded = await loadCreditDollars(db, RENTAL, APP, {
      billingDay: TODAY, today: TODAY, stripe, customerId: CUS, currentInvoiceId: INV,
    });
    expect(loaded.dollars).toBe(50);
    expect(loaded.key).toBe(seed.creditId);
    const r = await syncRentalInvoice(db, stripe, rental, { today: TODAY, dueDate: TODAY, lateFeesOwed: 0, invoice: draftInvoice });
    expect(r.creditApplied).toBe(50);
    const items = stripe.items.filter((i) => i.metadata?.reason === CREDIT_ITEM_REASON);
    expect(items).toHaveLength(1);
    expect(items[0].amount).toBe(-5000);
    expect(items[0].metadata.credit_key).toBe(seed.creditId);
  });

  test("available renter_credits still apply; applied or consumed ones do not", async () => {
    const db = fakeDb({
      rental_deals: [], rental_deal_lines: [], rental_deal_allocations: [], payments: [],
      renter_credits: [
        { id: "cred-open", application_id: APP, amount: 25, status: "available", expires_at: null, applied_at: null, applied_to_payment_id: null, applied_to_rental_id: null },
        { id: "cred-used", application_id: APP, amount: 40, status: "available", expires_at: null, applied_at: "2026-12-16T00:00:00Z", applied_to_payment_id: PAY_DEC16, applied_to_rental_id: RENTAL },
      ],
    });
    const open = await loadCreditDollars(db, RENTAL, APP, { billingDay: TODAY, today: TODAY });
    expect(open.dollars).toBe(25);
    expect(open.key).toBe("cred-open");

    const stripe = fakeStripe(draftInvoice, [{
      id: "in_old", status: "paid", customer: CUS,
      lines: { data: [{ amount: -2500, metadata: { reason: CREDIT_ITEM_REASON, credit_key: "cred-open" } }] },
    }]);
    const consumed = await loadCreditDollars(db, RENTAL, APP, {
      billingDay: TODAY, today: TODAY, stripe, customerId: CUS, currentInvoiceId: INV,
    });
    expect(consumed.dollars).toBe(0);
  });
});

describe("expired paid deals settle so later invoices cannot reuse them", () => {
  test("Adam's paid prorated week is marked settled on Dec 21", async () => {
    const db = fakeDb(adamDealRows());
    const ids = await settleExpiredPaidDeals(db, RENTAL, TODAY);
    expect(ids).toEqual([DEAL]);
    expect(db.state.rental_deals[0]).toMatchObject({ status: "settled" });
    expect(db.state.rental_deals[0].settled_at).toBeTruthy();
  });

  test("an unpaid expired deal stays active", async () => {
    const seed = adamDealRows();
    seed.payments = [{ ...seed.payments[0], status: "unpaid", paid_date: null, net_collected: 0 }];
    const db = fakeDb(seed);
    expect(await settleExpiredPaidDeals(db, RENTAL, TODAY)).toEqual([]);
    expect(db.state.rental_deals[0].status).toBe("active");
  });
});

describe("deal line parser still reads Adam's credit rows", () => {
  test("due_on and amount_cents survive the row mapper", () => {
    const line = dealLineFromRow(adamDealRows().rental_deal_lines[2]!);
    expect(line).toMatchObject({ id: ANT, kind: "credit", amountCents: 10000, dueOn: "2026-12-16" } satisfies Partial<DealLine>);
  });
});
