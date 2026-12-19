// Phase 1 P0 billing integrity: shared balance, late-fee Stripe sync, credits.
// Synthetic data only. No live database or live Stripe.
//
// Run: bun test scripts/billing-balance-integrity.test.ts
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { renterBalance, netBalanceDue } from "../src/lib/renter-balance";
import { reportedOwes, standingFromPaymentRow } from "../src/lib/rental-owes";
import { bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow, collectedInRange } from "../src/lib/rental-ledger";
import { withoutCoveringLumps, collectedOn } from "../src/lib/money-rules";
import { DEFAULT_TEMPLATES, renderReminder, type RentalBillingState } from "../src/lib/rent-reminders";
import { applyLateFees, normalizePolicy } from "../src/lib/late-fees.server";
import { syncInvoiceAdjustments } from "../src/lib/invoice-sync.server";
import type { DealLine, DealRecord } from "../src/lib/deal-schedule";
import { sumDriverRevenue } from "../src/lib/driver-revenue";

const TODAY = "2026-12-19";
const RENTAL = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RENT_ROW = "11111111-1111-4111-8111-111111111111";
const FEE_ROW = "22222222-2222-4222-8222-222222222222";
const SLICE_ROW = "33333333-3333-4333-8333-333333333333";
const LUMP_ROW = "44444444-4444-4444-8444-444444444444";
const PI = "pi_3UoOJUGsNNO50lXb0DX8U8wW";

function line(o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine {
  return { dealId: "deal-damon", rentalId: RENTAL, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o };
}
function deal(lines: DealLine[]): DealRecord {
  return { id: "deal-damon", rentalId: RENTAL, title: "Late Fee Deal", status: "active", agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", lines, allocations: [] };
}

const damonRental = ledgerRentalFromRow({
  id: RENTAL, status: "active", start_date: "2026-10-15", weekly_rate: 350,
  next_payment_due: "2026-12-24", autopay_active: true, stripe_subscription_id: "sub_DAMON",
});

/** After the $650 Payment Link settled Dec 17 rent, $100 late fees on that row, and the $200 late-fee row. */
function damonSettledRows() {
  return [
    { id: RENT_ROW, rental_id: RENTAL, driver_id: APP, type: "rent", status: "paid", amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, due_date: "2026-12-17", paid_date: TODAY, stripe_payment_intent_id: PI, notes: `Paid ${TODAY} by $650.00 Stripe payment (PaymentIntent ${PI})` },
    { id: SLICE_ROW, rental_id: RENTAL, driver_id: APP, type: "late_fee", status: "paid", amount: 100, balance_due: 0, late_fees: 0, net_collected: 100, due_date: "2026-12-17", paid_date: TODAY, notes: `Late fees paid ${TODAY} with PaymentIntent ${PI} on rent row ${RENT_ROW}.` },
    { id: FEE_ROW, rental_id: RENTAL, driver_id: APP, type: "late_fee", status: "paid", amount: 200, balance_due: 0, late_fees: 0, net_collected: 200, due_date: "2026-12-18", paid_date: TODAY, notes: `Paid ${TODAY} by $650.00 Stripe payment (PaymentIntent ${PI})` },
  ];
}

const lateFeeDeal = deal([
  line({ id: "line-fee-200", kind: "late_fee_set", dueOn: "2026-12-19", targetDueDate: "2026-12-10", amountCents: 20000, label: "Late Fees" }),
]);

describe("Item 3: Admin UI and Fleet API share one balance", () => {
  test("Damon Dec 19: $0 owed, no phantom $200 late fee, empty open_rows, Fleet matches Bookings", () => {
    const payments = damonSettledRows().map(ledgerPaymentFromRow);
    const admin = bookingBalance({ today: TODAY, rental: damonRental, payments, deals: [lateFeeDeal] });
    const shared = renterBalance({ today: TODAY, rental: damonRental, payments, deals: [lateFeeDeal] });
    const fleet = reportedOwes({
      today: TODAY,
      payments: damonSettledRows().map(standingFromPaymentRow),
      rental: { id: RENTAL, status: "active", weekly_rate: 350, next_payment_due: "2026-12-24", start_date: "2026-10-15", autopay_active: true, stripe_subscription_id: "sub_DAMON" },
      deals: [lateFeeDeal],
    });
    expect(admin).toBe(0);
    expect(shared.total_owed).toBe(0);
    expect(shared.late_fees_owed).toBe(0);
    expect(shared.overdue_owed).toBe(0);
    expect(shared.open_rows).toEqual([]);
    expect(shared.payment_status).toBe("current");
    expect(fleet.total_owed).toBe(shared.total_owed);
    expect(fleet.late_fees_owed).toBe(shared.late_fees_owed);
    expect(fleet.overdue_owed).toBe(shared.overdue_owed);
    expect(fleet.upcoming?.amount ?? 0).not.toBe(200);
    expect(shared.upcoming?.amount ?? 350).toBe(350);
  });

  test("open_rows empty never leaves a phantom total_owed", () => {
    const shared = renterBalance({
      today: TODAY,
      rental: damonRental,
      payments: damonSettledRows().map(ledgerPaymentFromRow),
      deals: [lateFeeDeal],
    });
    if (shared.open_rows.length === 0) expect(shared.total_owed).toBe(0);
  });

  test("the $650 lump is not counted with the $350 + $100 + $200 paid rows", () => {
    const rows = [
      ...damonSettledRows(),
      { id: LUMP_ROW, rental_id: RENTAL, driver_id: APP, type: "fee", reason: "custom_balance", status: "paid", amount: 650, net_collected: 650, due_date: TODAY, paid_date: TODAY, stripe_payment_intent_id: PI, notes: "Payment Link" },
    ];
    const kept = withoutCoveringLumps(rows);
    expect(kept.some((r) => r.id === LUMP_ROW)).toBe(false);
    const collected = collectedInRange(kept.map(ledgerPaymentFromRow), TODAY, TODAY);
    expect(collected.total).toBe(650);
    expect(sumDriverRevenue(rows.map((r) => ({ ...r, status: "paid" })))[APP]).toBe(650);
  });
});

describe("Item 4: nightly late fees hit the ledger and Stripe, once", () => {
  const POLICY = normalizePolicy({ enabled: true, grace_days: 0, flat_fee: 0, daily_fee: 50, max_fee: 0, rent_only: true });
  const R2 = "99999999-9999-4999-8999-999999999999";

  function fakeDb(seed: Record<string, any[]>) {
    const state: Record<string, any[]> = JSON.parse(JSON.stringify(seed));
    function from(table: string) {
      state[table] ??= [];
      let op = "select"; let payload: any = null; let single = false;
      const f: ((r: any) => boolean)[] = [];
      const q: any = {
        select: () => q, insert: (r: any) => { op = "insert"; payload = r; return q; }, update: (r: any) => { op = "update"; payload = r; return q; },
        eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
        neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
        in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
        lt: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") < String(v)); return q; },
        is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
        limit: () => q, order: () => q, maybeSingle: () => { single = true; return q; },
        then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
      };
      function run() {
        const rows = state[table];
        if (op === "insert") { const r = { id: `${table}-${rows.length + 1}`, ...payload }; rows.push(r); return { data: [r], error: null }; }
        let m = rows.filter((r) => f.every((x) => x(r)));
        if (op === "update") { for (const r of m) Object.assign(r, payload); return { data: m, error: null }; }
        return { data: single ? m[0] ?? null : m, error: null };
      }
      return q;
    }
    return { from, state };
  }

  function fakeStripe(invoice: { id: string; status: string }) {
    const calls: any[] = [];
    const items: any[] = [];
    const invoices: any[] = [{ ...invoice, customer: "cus_1", metadata: {}, lines: { data: [] } }];
    return {
      calls, items, invoices,
      invoicesApi: true,
      invoices: {
        list: async (q: any) => { calls.push(["invoices.list", q]); return { data: invoices.filter((i) => !q.status || i.status === q.status) }; },
        create: async (p: any) => { calls.push(["invoices.create", p]); const inv = { id: "in_addon_" + invoices.length, status: "draft", ...p }; invoices.push(inv); return inv; },
        finalizeInvoice: async (id: string) => { calls.push(["invoices.finalizeInvoice", id]); const inv = invoices.find((i) => i.id === id); if (inv) inv.status = "open"; return inv; },
        retrieve: async (id: string) => invoices.find((i) => i.id === id) ?? { id, status: invoice.status },
      },
      invoiceItems: {
        list: async (q: any) => { calls.push(["invoiceItems.list", q]); return { data: items.filter((i) => !q.invoice || i.invoice === q.invoice) }; },
        create: async (p: any, o: any) => { calls.push(["invoiceItems.create", p, o]); const row = { id: "ii_" + items.length, ...p }; items.push(row); return row; },
      },
      creditNotes: {
        create: async (p: any, o: any) => { calls.push(["creditNotes.create", p, o]); return { id: "cn_1", ...p }; },
      },
    };
  }

  test("due today is never overdue: no late fee on the due date", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: R2, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-19", status: "failed", late_fee_applied_through: null }],
      rentals: [{ id: R2, status: "active", end_date: null, stripe_customer_id: "cus_1" }],
      rent_late_fee_waivers: [], payment_text_pauses: [], rent_reminder_log: [], return_checklists: [],
    });
    const stripe = fakeStripe({ id: "in_draft", status: "draft" });
    const r = await applyLateFees("2026-12-19", { admin: db, policy: POLICY, stripe });
    expect(r.totalAdded).toBe(0);
    expect(db.state.payments[0].late_fees).toBe(0);
    expect(stripe.calls.filter((c) => c[0] === "invoiceItems.create")).toHaveLength(0);
  });

  test("the day after, $50 lands on the ledger and on a draft invoice; a re-run adds nothing", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: R2, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-18", status: "failed", late_fee_applied_through: null }],
      rentals: [{ id: R2, status: "active", end_date: null, application_id: APP, stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" }],
      rent_late_fee_waivers: [], payment_text_pauses: [], rent_reminder_log: [], return_checklists: [],
    });
    const stripe = fakeStripe({ id: "in_draft", status: "draft" });
    const first = await applyLateFees("2026-12-19", { admin: db, policy: POLICY, stripe });
    expect(first.totalAdded).toBe(50);
    expect(db.state.payments[0].late_fees).toBe(50);
    const feeItems = stripe.items.filter((i) => i.metadata?.reason === "late_fee_sync");
    expect(feeItems).toHaveLength(1);
    expect(feeItems[0].amount).toBe(5000);
    const second = await applyLateFees("2026-12-19", { admin: db, policy: POLICY, stripe });
    expect(second.totalAdded).toBe(0);
    expect(db.state.payments[0].late_fees).toBe(50);
    expect(stripe.items.filter((i) => i.metadata?.reason === "late_fee_sync")).toHaveLength(1);
  });

  test("a waiver keeps the fee off the ledger and off Stripe", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: R2, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-17", status: "failed", late_fee_applied_through: null }],
      rentals: [{ id: R2, status: "active", end_date: null, stripe_customer_id: "cus_1" }],
      rent_late_fee_waivers: [{ rental_id: R2, due_date: "2026-12-17", waived_through: null }],
      payment_text_pauses: [], rent_reminder_log: [], return_checklists: [],
    });
    const stripe = fakeStripe({ id: "in_draft", status: "draft" });
    const r = await applyLateFees("2026-12-19", { admin: db, policy: POLICY, stripe });
    expect(r.totalAdded).toBe(0);
    expect(stripe.items.filter((i) => Number(i.amount) > 0)).toHaveLength(0);
  });

  test("an open payment-deal pause adds no fee", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: R2, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-17", status: "failed", late_fee_applied_through: null }],
      rentals: [{ id: R2, status: "active", end_date: null, stripe_customer_id: "cus_1" }],
      rent_late_fee_waivers: [],
      payment_text_pauses: [{ rental_id: R2, starts_at: "2026-12-17T12:00:00Z", created_at: "2026-12-17T12:00:00Z", pause_until: "2026-12-22T04:59:59Z", cancelled_at: null }],
      rent_reminder_log: [], return_checklists: [],
    });
    const r = await applyLateFees("2026-12-19", { admin: db, policy: POLICY });
    expect(r.totalAdded).toBe(0);
    expect(r.pausedDeal).toBe(1);
  });

  test("a finalized open invoice gets a late-fee add-on, not a rewritten rent invoice", async () => {
    const stripe = fakeStripe({ id: "in_open", status: "open" });
    const first = await syncInvoiceAdjustments(stripe, {
      customerId: "cus_1", rentalId: R2, dueDate: "2026-12-17", throughDate: "2026-12-19", lateFeesOwed: 100,
    });
    expect(first.lateFeeAdded).toBe(100);
    expect(first.addonInvoiceId).toBeTruthy();
    expect(stripe.calls.some((c) => c[0] === "invoices.create")).toBe(true);
    const second = await syncInvoiceAdjustments(stripe, {
      customerId: "cus_1", rentalId: R2, dueDate: "2026-12-17", throughDate: "2026-12-19", lateFeesOwed: 100,
    });
    expect(second.lateFeeAdded).toBe(0);
    expect(stripe.calls.filter((c) => c[0] === "invoices.create")).toHaveLength(1);
  });
});

describe("Item 5: credits reduce the invoice and reminders quote the net balance", () => {
  test("Lisette: $77.95 credit on a draft invoice leaves $272.05, not $350", async () => {
    const calls: any[] = [];
    const items: any[] = [];
    const stripe = {
      invoices: {
        list: async () => ({ data: [{ id: "in_lisette", status: "draft", customer: "cus_l", amount_due: 35000 }] }),
        retrieve: async () => ({ id: "in_lisette", status: "draft" }),
      },
      invoiceItems: {
        list: async () => ({ data: items }),
        create: async (p: any) => { calls.push(p); items.push({ id: "ii_c", ...p }); return items[0]; },
      },
    };
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: "cus_l", rentalId: "lisette", dueDate: "2026-12-17", throughDate: "2026-12-17",
      lateFeesOwed: 0, creditDollars: 77.95, creditKey: "tow+lyft",
    });
    expect(r.creditApplied).toBe(77.95);
    expect(calls[0].amount).toBe(-7795);
    const again = await syncInvoiceAdjustments(stripe, {
      customerId: "cus_l", rentalId: "lisette", dueDate: "2026-12-17", throughDate: "2026-12-17",
      lateFeesOwed: 0, creditDollars: 77.95, creditKey: "tow+lyft",
    });
    expect(again.creditApplied).toBe(0);
  });

  test("an open invoice takes the credit as a credit note", async () => {
    const calls: any[] = [];
    const stripe = {
      invoices: { list: async () => ({ data: [{ id: "in_open", status: "open", customer: "cus_l" }] }) },
      invoiceItems: { list: async () => ({ data: [] }) },
      creditNotes: { create: async (p: any) => { calls.push(p); return { id: "cn_1" }; } },
    };
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: "cus_l", rentalId: "lisette", dueDate: "2026-12-17", throughDate: "2026-12-17",
      lateFeesOwed: 0, creditDollars: 77.95, creditKey: "tow+lyft",
    });
    expect(r.creditApplied).toBe(77.95);
    expect(calls[0].amount).toBe(7795);
  });

  test("reminder SMS quotes $272.05 and never mentions autopay, automatic charges, or a card on file", () => {
    const state: RentalBillingState = {
      rentalId: "lisette", applicationId: APP, firstName: "Lisette Ponce", phone: "8135550100", email: "l@example.com",
      weeklyRate: 350, mode: "stripe", dueDate: "2026-12-18", owing: false, rentOwed: 272.05, netDue: 272.05,
      invoiceUrl: "https://invoice.stripe.com/i/acct_1TwBPNGsNNO50lXb/live_test_lisette",
    };
    const rendered = renderReminder(DEFAULT_TEMPLATES, "due_tomorrow", state, new Date("2026-12-17T16:00:00Z"));
    expect(rendered).toBeTruthy();
    expect(rendered!.sms).toContain("$272.05");
    expect(rendered!.sms).not.toContain("$350");
    expect(rendered!.sms.toLowerCase()).not.toMatch(/autopay|automatic|card on file/);
    expect(rendered!.sms).not.toContain("—");
    expect(rendered!.email.toLowerCase()).not.toMatch(/autopay|automatic|card on file/);
    expect(rendered!.email).not.toContain("—");
  });

  test("non-cash credits stay out of collected cash totals", () => {
    expect(collectedOn({ status: "paid", paid_date: "2026-12-15", amount: 50, net_collected: 50, type: "credit", reason: "credit" })).toBeNull();
    const cash = collectedInRange([
      ledgerPaymentFromRow({ id: "cash", type: "rent", status: "paid", amount: 100, net_collected: 100, paid_date: "2026-12-15", due_date: "2026-12-15" }),
      ledgerPaymentFromRow({ id: "cred", type: "credit", reason: "credit", status: "paid", amount: 50, net_collected: 50, paid_date: "2026-12-15", due_date: "2026-12-15" }),
    ], "2026-12-15", "2026-12-15");
    expect(cash.total).toBe(100);
  });

  test("netBalanceDue prefers the credited ledger amount", () => {
    const rental = ledgerRentalFromRow({ id: "lisette", status: "active", weekly_rate: 350, next_payment_due: "2026-12-18", start_date: "2026-11-01" });
    const payments = [ledgerPaymentFromRow({ id: "inv", rental_id: "lisette", type: "rent", status: "failed", amount: 272.05, balance_due: 272.05, due_date: "2026-12-18", stripe_invoice_id: "in_lisette" })];
    const bal = renterBalance({ today: "2026-12-17", rental, payments });
    expect(netBalanceDue(bal)).toBe(272.05);
  });
});
