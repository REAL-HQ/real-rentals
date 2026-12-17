// Two bugs found in the Dec 16 2026 audit of Schrita Thomas's rental (plate EC78YX):
//  1. The calendar read the Dec 9 rent row a deal moved to Dec 16 as Paid (the schedule had moved past it) while
//     she still owed it, so Owes, Due This Week, Upcoming and Projected Net disagreed.
//  2. Her $32.62 toll, billed as a one-off Stripe invoice, was recorded as a new Rent row. The toll row and its
//     toll charge stayed Due.
//
// Run: bun test scripts/schrita-calendar-toll.test.ts
import "./test-email-safety.mjs"; // tests never send live email
process.env.NODE_ENV ??= "test";
import { withNoEmail } from "./test-email-senders";
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
import cap from "./fixtures/overdue-live-2026-12-16.json";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import fixture from "./fixtures/schrita-dec16-evening.json";
import { dealsFromRows, type DealLine, type DealRecord } from "@/lib/deal-schedule";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { readDailyPlans } from "@/lib/rent-standing";
import { openDealMovedRows, scheduledItemsForRental } from "@/lib/week-calendar";
import { invoiceText, isTollInvoice, pickOpenTollForInvoice } from "@/lib/toll-invoice";
import { paidInvoiceOf, paymentRowForPaidInvoice } from "@/lib/stripe-link";
import { postVerifiedPaymentWebhook as realPostVerifiedPaymentWebhook } from "../src/routes/api/public/payments/webhook";
const postVerifiedPaymentWebhook = withNoEmail(realPostVerifiedPaymentWebhook);

const C: any = cap;
const S: any = snap;
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const MOVED_ROW = "814f5d5e-15e7-4a6d-b3a2-367434189b3c";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";

// ---- 1. Calendar: a deal-moved row that is still open is not Paid -------------------------------------------------
// scripts/fixtures/schrita-dec16-evening.json: her rows at 6:50 PM ET on Dec 16 (before the data fix). Her rental's
// next payment date is Dec 30, so every older week reads "behind the schedule", which made the moved Dec 9 row Paid.
const F: any = fixture;
const fdeals = dealsFromRows(F.deals, F.lines, F.allocs);
const frental = ledgerRentalFromRow(F.rental);
const before = (F.payments as any[]).map(ledgerPaymentFromRow);
// The approved data fix: the stray rent row and the duplicate failed row are void, the toll row is paid.
const after = before.map((p) => {
  if (p.id!.startsWith("bbe34c98") || p.id!.startsWith("c602ca6a")) return { ...p, status: "void", balanceDue: 0, netCollected: 0 };
  if (p.id!.startsWith("9628a5bf")) return { ...p, status: "paid", balanceDue: 0, netCollected: 32.62, paidDate: "2026-12-16" };
  return p;
});
const cal = (today: string, pays: typeof before) => scheduledItemsForRental({ today, from: "2026-12-13", through: "2026-12-19", rental: frental, payments: pays, dailyPlan: null, deals: fdeals }).items;
const dec16 = (items: ReturnType<typeof cal>) => items.filter((i) => i.date === "2026-12-16");
const sum = (items: { amount: number }[]) => Math.round(items.reduce((t, i) => t + i.amount, 0) * 100) / 100;

describe("calendar: a deal-moved open row is not Paid early", () => {
  test("her moved Dec 9 rent (Move Due to Dec 16, still open) is Due on Dec 16, never Paid", () => {
    for (const pays of [before, after]) {
      const rent = dec16(cal("2026-12-16", pays)).filter((i) => i.kind === "rent");
      expect(rent.length).toBe(2);
      expect(rent.every((i) => i.status === "due")).toBe(true);
      expect(sum(rent)).toBe(700);
    }
  });

  test("Dec 16 adds up to the deal: $350 + $350 rent, $150 late fees, the toll", () => {
    const items = dec16(cal("2026-12-16", after));
    expect(items.map((i) => [i.kind, i.amount, i.status]).sort()).toEqual([["fee", 150, "due"], ["rent", 350, "due"], ["rent", 350, "due"], ["toll", 32.62, "paid"]].sort());
    expect(sum(items.filter((i) => i.status !== "paid"))).toBe(850);
  });

  test("the day after, the same open row is Overdue, not Paid", () => {
    const rent = dec16(cal("2026-12-17", after)).filter((i) => i.kind === "rent");
    expect(rent.every((i) => i.status === "overdue")).toBe(true);
  });

  test("openDealMovedRows names the row only while it still owes money", () => {
    const rows = new Map(before.map((p) => [p.id!, p]));
    expect([...openDealMovedRows(fdeals, SCHRITA, rows)]).toEqual([MOVED_ROW]);
    const paid = new Map(rows);
    paid.set(MOVED_ROW, { ...rows.get(MOVED_ROW)!, status: "paid", balanceDue: 0 });
    expect([...openDealMovedRows(fdeals, SCHRITA, paid)]).toEqual([]);
    const zero = new Map(rows);
    zero.set(MOVED_ROW, { ...rows.get(MOVED_ROW)!, balanceDue: 0 });
    expect([...openDealMovedRows(fdeals, SCHRITA, zero)]).toEqual([]);
    expect([...openDealMovedRows(fdeals, SCHRITA, new Map())]).toEqual([]);
  });

  test("once the moved row is paid, the calendar reads it Paid", () => {
    const paidRows = after.map((p) => (p.id === MOVED_ROW ? { ...p, status: "paid", balanceDue: 0, netCollected: 350, paidDate: "2026-12-16" } : p));
    const rent = dec16(cal("2026-12-16", paidRows)).filter((i) => i.kind === "rent");
    expect(rent.some((i) => i.status === "overdue")).toBe(false);
    expect(rent.filter((i) => i.status === "paid").length).toBeGreaterThan(0);
  });

  test("a rental with no deal is untouched", () => {
    const other = (C.rentals as any[]).find((r) => r.id !== SCHRITA && r.status === "active");
    const r = ledgerRentalFromRow(other);
    const pays = (C.payments as any[]).filter((p) => p.rental_id === other.id).map(ledgerPaymentFromRow);
    const a = scheduledItemsForRental({ today: "2026-12-16", from: "2026-12-01", through: "2026-12-31", rental: r, payments: pays, dailyPlan: null, deals: null });
    const b = scheduledItemsForRental({ today: "2026-12-16", from: "2026-12-01", through: "2026-12-31", rental: r, payments: pays, dailyPlan: null, deals: [] });
    expect(a.items).toEqual(b.items);
  });
});

describe("calendar: Adam's waived Dec 14 week is unaffected", () => {
  const line = (o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine => ({ dealId: "deal-a", rentalId: ADAM, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o });
  const adamDeal: DealRecord = {
    id: "deal-a", rentalId: ADAM, title: "Deal", status: "active", agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", allocations: [],
    lines: [
      line({ id: "a1", kind: "waive_days", appliesFrom: "2026-12-14", appliesThrough: "2026-12-15" }),
      line({ id: "a2", kind: "prorate", appliesFrom: "2026-12-16", appliesThrough: "2026-12-20", dueOn: "2026-12-16", dailyRateCents: 5000, label: "Rent" }),
    ],
  };
  const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === ADAM));
  const payments = S.payments.filter((p: any) => p.rental_id === ADAM && !p.id.startsWith("4096ec4c")).map(ledgerPaymentFromRow);
  const items = scheduledItemsForRental({ today: "2026-12-15", from: "2026-12-13", through: "2026-12-26", rental, payments, dailyPlan: null, deals: [adamDeal] }).items;
  test("nothing on Dec 14 or 15, Rent on Dec 16 and Dec 21 still Due", () => {
    expect(items.filter((i) => i.date === "2026-12-14" || i.date === "2026-12-15")).toEqual([]);
    expect(items.filter((i) => i.date === "2026-12-16" || i.date === "2026-12-21").every((i) => i.status === "due")).toBe(true);
  });
  test("a waive or prorate line never counts as a moved row", () => {
    expect([...openDealMovedRows([adamDeal], ADAM, new Map(payments.map((p) => [p.id!, p])))]).toEqual([]);
  });
});

// ---- 2. A paid toll invoice settles the toll row and toll charge, never a Rent row ---------------------------------
const TOLL_ROW = "9628a5bf-1cb8-4f01-a5e2-97b7002d77a1";
const TOLL_CHARGE = "853c15a8-77e0-4706-b61c-3247ea85aed6";
const RENTAL = SCHRITA;
const APP = "2c116b29-a87a-414f-be41-266941b008e1";
const tollInvoice = (over: Record<string, any> = {}) => ({
  id: "in_toll_1", object: "invoice", status: "paid", billing_reason: "manual", collection_method: "charge_automatically",
  customer: "cus_sch", amount_due: 3262, amount_paid: 3262, created: 1781641676, subscription: null, metadata: {}, description: null,
  customer_email: "renter@example.test",
  lines: { data: [{ amount: 3262, description: "FDOT toll EC78YX (Nov 2-15)" }] },
  status_transitions: { paid_at: 1781641673 }, ...over,
});

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let inserted: Row | Row[] | null = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; inserted = r; return b; },
      upsert(r: Row) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      or() { return b; }, gte() { return b; }, lte() { return b; }, gt() { return b; },
      maybeSingle() { single = true; return b; }, single() { single = true; return b; },
      limit() { return b; }, order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const match = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const incoming = Array.isArray(inserted) ? inserted : [inserted];
        if (table === "payments" && incoming.some((r) => r?.stripe_invoice_id && state.payments.some((p) => p.stripe_invoice_id === r.stripe_invoice_id))) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const rows = incoming.map((r) => ({ id: `gen-${nextId++}`, ...r }));
        state[table].push(...rows);
        return { data: single ? rows[0] : rows, error: null };
      }
      if (op === "update") {
        const hit = match();
        for (const r of hit) Object.assign(r, patch);
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      const hit = match();
      return single ? { data: hit[0] ?? null, error: null } : { data: hit, error: null };
    }
    return b;
  }
  return { from, rpc: async () => ({ data: null, error: null }), _state: state };
}

const seed = (extraPayments: Row[] = []) => ({
  app_settings: [],
  rentals: [{ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", stripe_customer_id: "cus_sch", stripe_subscription_id: "sub_sch", weekly_rate: 350, applications: { email: "renter@example.test", phone: "", full_name: "Test Renter" }, vehicles: { license_plate: "EC78YX" } }],
  applications: [{ id: APP, email: "renter@example.test", phone: "", full_name: "Test Renter", stripe_customer_id: "cus_sch" }],
  payments: [
    { id: TOLL_ROW, rental_id: RENTAL, driver_id: APP, type: "toll", reason: "toll", status: "unpaid", amount: 32.62, balance_due: 32.62, due_date: "2026-12-16", stripe_invoice_id: null, notes: "Toll: FDOT Toll-By-Plate notice 30031934 (plate EC78YX)." },
    ...extraPayments,
  ],
  toll_charges: [{ id: TOLL_CHARGE, rental_id: RENTAL, payment_id: TOLL_ROW, status: "unpaid", amount: 30.12, admin_fee: 2.5, reference_number: "30031934" }],
  notifications: [],
});
const paidEvent = (inv: Row) => ({ type: "invoice.paid", data: { object: inv } });

describe("a toll invoice is the toll's money", () => {
  test("recognised: a one-off invoice naming a toll; a subscription week or a rent invoice is not", () => {
    const inv = tollInvoice();
    expect(invoiceText(inv)).toContain("FDOT toll EC78YX");
    expect(isTollInvoice(inv)).toBe(true);
    expect(isTollInvoice(tollInvoice({ description: "FDOT toll", lines: { data: [] } }))).toBe(true);
    expect(isTollInvoice(tollInvoice({ billing_reason: "subscription_cycle", subscription: "sub_sch" }))).toBe(false);
    expect(isTollInvoice(tollInvoice({ subscription: "sub_sch" }))).toBe(false);
    expect(isTollInvoice(tollInvoice({ lines: { data: [{ description: "Weekly Rent" }] } }))).toBe(false);
    expect(isTollInvoice(null)).toBe(false);
  });

  test("webhook: the paid invoice settles the toll row and marks the toll charge paid; no Rent row is written", async () => {
    const db = fakeDb(seed());
    const res = await postVerifiedPaymentWebhook(paidEvent(tollInvoice()), db, "live");
    expect(res.status).toBe(200);
    const pays = db._state.payments;
    expect(pays.length).toBe(1);
    expect(pays.filter((p) => p.type === "rent").length).toBe(0);
    expect(pays[0]).toMatchObject({ id: TOLL_ROW, type: "toll", status: "paid", balance_due: 0, stripe_invoice_id: "in_toll_1", notified_status: "paid", failure_reason: null });
    expect(pays[0].paid_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pays[0].notes).toContain("settled on this toll");
    expect(db._state.toll_charges[0]).toMatchObject({ id: TOLL_CHARGE, status: "paid", payment_id: TOLL_ROW });
    expect(db._state.notifications.filter((n: Row) => /rent/i.test(String(n.title))).length).toBe(0);
  });

  test("webhook: a replayed event changes nothing and never writes a Rent row", async () => {
    const db = fakeDb(seed());
    await postVerifiedPaymentWebhook(paidEvent(tollInvoice()), db, "live");
    const after = JSON.parse(JSON.stringify(db._state));
    await postVerifiedPaymentWebhook(paidEvent(tollInvoice()), db, "live");
    await postVerifiedPaymentWebhook({ type: "invoice.payment_succeeded", data: { object: tollInvoice() } }, db, "live");
    expect(db._state.payments).toEqual(after.payments);
    expect(db._state.toll_charges).toEqual(after.toll_charges);
  });

  test("webhook: no open toll of that amount still records Toll, not Rent", async () => {
    const db = fakeDb(seed());
    await postVerifiedPaymentWebhook(paidEvent(tollInvoice({ id: "in_toll_2", amount_paid: 1111, amount_due: 1111, lines: { data: [{ description: "FDOT toll EC78YX (Dec 1-5)" }] } })), db, "live");
    const added = db._state.payments.find((p) => p.stripe_invoice_id === "in_toll_2")!;
    expect(added).toMatchObject({ type: "toll", reason: "toll", status: "paid", amount: 11.11, notified_status: "paid" });
    expect(db._state.payments.filter((p) => p.type === "rent").length).toBe(0);
    expect(db._state.payments.find((p) => p.id === TOLL_ROW)!.status).toBe("unpaid");
    expect(db._state.toll_charges[0].status).toBe("unpaid");
  });

  test("webhook: a weekly rent invoice for the same amount still records Rent and leaves the toll alone", async () => {
    const db = fakeDb(seed());
    const rent = { id: "in_rent_1", status: "paid", billing_reason: "subscription_cycle", subscription: "sub_sch", customer: "cus_sch", amount_due: 3262, amount_paid: 3262, created: 1781641676, lines: { data: [{ description: "Weekly Rent" }] }, status_transitions: { paid_at: 1781641673 } };
    await postVerifiedPaymentWebhook(paidEvent(rent), db, "live");
    expect(db._state.payments.find((p) => p.stripe_invoice_id === "in_rent_1")).toMatchObject({ type: "rent" });
    expect(db._state.payments.find((p) => p.id === TOLL_ROW)!.status).toBe("unpaid");
    expect(db._state.toll_charges[0].status).toBe("unpaid");
  });

  test("webhook: a void or already-paid toll row is never reopened or settled twice", async () => {
    const db = fakeDb(seed());
    db._state.payments[0].status = "void";
    await postVerifiedPaymentWebhook(paidEvent(tollInvoice()), db, "live");
    expect(db._state.payments.find((p) => p.id === TOLL_ROW)!.status).toBe("void");
    expect(db._state.payments.filter((p) => p.type === "rent").length).toBe(0);
    expect(db._state.toll_charges[0].status).toBe("unpaid");
  });

  test("picker: two open tolls of the same amount are told apart by notice number, else none is picked", () => {
    const row = (id: string, notes: string) => ({ id, rental_id: RENTAL, type: "toll", reason: "toll", status: "unpaid", amount: 32.62, balance_due: 32.62, notes });
    const rows = [row("t1", "FDOT notice 30031934"), row("t2", "FDOT notice 30099999")];
    expect((pickOpenTollForInvoice(rows, { rentalId: RENTAL, amountCents: 3262, text: "FDOT toll notice 30099999" }) as any)?.id).toBe("t2");
    expect(pickOpenTollForInvoice(rows, { rentalId: RENTAL, amountCents: 3262, text: "FDOT toll" })).toBeNull();
    expect(pickOpenTollForInvoice(rows, { rentalId: RENTAL, amountCents: 3263, text: "FDOT toll" })).toBeNull();
    expect(pickOpenTollForInvoice(rows, { rentalId: "other", amountCents: 3262, text: "FDOT toll" })).toBeNull();
  });

  test("sync and import: a toll invoice is flagged and its row is Toll, never Rent; rent reminders ignore it", () => {
    const paid = paidInvoiceOf(tollInvoice())!;
    expect(paid.toll?.text).toContain("FDOT toll");
    const row = paymentRowForPaidInvoice(paid, { id: RENTAL, application_id: APP, vehicle_id: null });
    expect(row).toMatchObject({ type: "toll", reason: "toll", stripe_invoice_id: "in_toll_1", amount: 32.62 });
    const rent = paidInvoiceOf(tollInvoice({ billing_reason: "subscription_cycle", subscription: "sub_sch", lines: { data: [{ description: "Weekly Rent" }] } }))!;
    expect(rent.toll).toBeUndefined();
    expect(paymentRowForPaidInvoice(rent, { id: RENTAL, application_id: APP, vehicle_id: null })).toMatchObject({ type: "rent", reason: "rent" });
  });
});
