// A due row a separate paid row already settled is shown and counted nowhere
// (t893u, t894u, Nov 30 2026). Damon's $135.23 FDOT toll was paid through its
// Payment Link and recorded as a new Paid row, while the toll row posted before
// the link stayed Due: the Payments list showed both, and Due This Week,
// Outstanding and Collected This Week's expected amount counted it.
//
// Run: bun test scripts/paid-supersedes-due.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  collectedViaLinkOf,
  pickOpenChargeToSettle,
  referenceNumbersOf,
  supersededChargeIds,
  supersededChargePairs,
  withoutSupersededCharges,
} from "../src/lib/superseded-charges";
import { buildPaymentsSummary, countsAsOwed, isOverdueRow, rowOwed } from "../src/lib/payments-summary";
import {
  bookingBalance,
  buildLedgerSnapshot,
  coveredRentIds,
  expectedInRange,
  fleetOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  rentalLedger,
  rowsOwedTotal,
} from "../src/lib/rental-ledger";
import { buildPortalPaymentHistory } from "../src/lib/portal-payment-history";
import { isHiddenFromAll } from "../src/lib/payments-quick-tabs";

const now = new Date("2026-11-30T19:30:00Z"); // 2:30 PM ET Mon Nov 30
const today = "2026-11-30";
const rental = { id: "D", status: "active", next_payment_due: "2026-12-03", weekly_rate: 350, autopay_active: false, stripe_subscription_id: null, start_date: "2026-10-17", end_date: null };
const base = { rental_id: "D", driver_id: "A", vehicle_id: "V" };

/** The toll posted before the link went out (f7e0d59c, still Due). */
const openToll = (over: Record<string, unknown> = {}) => ({
  ...base, id: "open-toll", type: "toll", status: "current", amount: "135.23", balance_due: "135.23", net_collected: "0",
  due_date: "2026-11-30", paid_date: null, created_at: "2026-11-29T13:03:21Z",
  reason: "Toll: FDOT Toll-By-Plate 1738655670 (Oct 17-27) + $25 Processing Fee",
  notes: "Toll: FDOT Toll-By-Plate 1738655670 (mail scan 29797561, plate CZ06DA): $110.23 toll + $25.00 processing fee. Billed via Stripe Payment Link plink_NEW (https://buy.stripe.com/x), which replaced plink_OLD.",
  ...over,
});
/** The row the Stripe recorder wrote when the link was paid (2fa93c6b). */
const paidToll = (over: Record<string, unknown> = {}) => ({
  ...base, id: "paid-toll", type: "toll", status: "paid", amount: "135.23", balance_due: "0.00", net_collected: "135.23",
  due_date: "2026-11-30", paid_date: "2026-11-30", created_at: "2026-11-30T18:17:44Z",
  reason: "REAL RENTALS toll: Damon Sykes, CZ06DA, FDOT inv 1738655670 $110.23 + $25 processing fee",
  notes: "Recorded from Stripe (payment link plink_NEW, checkout cs_live_x); matched by metadata. $110.23 toll + $25.00 processing fee.",
  stripe_payment_intent_id: "pi_x",
  ...over,
});
const rentPaid = { ...base, id: "rent-26", type: "rent", reason: "rent", status: "paid", amount: "450.00", balance_due: "0", net_collected: "450.00", due_date: "2026-11-26", paid_date: "2026-11-29", created_at: "2026-11-29T12:17:45Z" };

describe("the shared rule (superseded-charges.ts)", () => {
  test("Damon's pair: the Due toll is superseded by the Paid one, by Payment Link", () => {
    expect(collectedViaLinkOf(paidToll())).toBe("plink_NEW");
    expect(supersededChargePairs([openToll(), paidToll()])).toEqual([{ openId: "open-toll", paidId: "paid-toll", by: "payment_link" }]);
  });
  test("camelCase ledger rows read the same", () => {
    expect([...supersededChargeIds([openToll(), paidToll()].map((p) => ledgerPaymentFromRow(p)))]).toEqual(["open-toll"]);
  });
  test("same due date and amount without a link match too, when paid after the charge was posted", () => {
    const o = openToll({ notes: "Toll posted by staff." }), p = paidToll({ notes: "Recorded from Stripe (checkout cs_live_y); matched by email." });
    expect(supersededChargePairs([o, p])[0]?.by).toBe("same_due_date");
    expect(supersededChargeIds([o, p]).size).toBe(1);
  });
  test("a payment written before the charge was posted does not close it", () => {
    const o = openToll({ notes: "Toll posted by staff.", created_at: "2026-11-30T20:00:00Z" });
    expect(supersededChargeIds([o, paidToll({ notes: "Paid in person." })]).size).toBe(0);
  });
  test("a different amount, kind, rental or reference number is a different charge", () => {
    const p = paidToll({ notes: "Recorded from Stripe; matched by email." });
    const o = { notes: "Toll posted by staff." };
    expect(supersededChargeIds([openToll({ ...o, amount: "135.24", balance_due: "135.24" }), p]).size).toBe(0);
    expect(supersededChargeIds([openToll({ ...o, type: "damage" }), p]).size).toBe(0);
    expect(supersededChargeIds([openToll({ ...o, rental_id: "OTHER" }), p]).size).toBe(0);
    expect(supersededChargeIds([openToll({ ...o, reason: "Toll: FDOT Toll-By-Plate 1799999999" }), p]).size).toBe(0);
  });
  test("one payment closes one charge: two identical open tolls and one payment leave one Due", () => {
    const a = openToll({ id: "a", notes: "Toll posted.", created_at: "2026-11-29T10:00:00Z" });
    const b = openToll({ id: "b", notes: "Toll posted.", created_at: "2026-11-29T11:00:00Z" });
    const ids = supersededChargeIds([a, b, paidToll({ notes: "Recorded from Stripe; matched by email." })]);
    expect([...ids]).toEqual(["a"]);
  });
  test("a fully refunded payment does not close the charge; rent is left to the rent rules", () => {
    expect(supersededChargeIds([openToll(), paidToll({ status: "refunded" })]).size).toBe(0);
    const openRent = { ...base, id: "r", type: "rent", status: "current", amount: "350", balance_due: "350", due_date: "2026-11-30", created_at: "2026-11-29T00:00:00Z" };
    expect(supersededChargeIds([openRent, { ...openRent, id: "rp", status: "paid", created_at: "2026-11-30T00:00:00Z" }]).size).toBe(0);
  });
  test("void, waived and Collections rows are never superseded (nothing to hide)", () => {
    for (const status of ["void", "waived", "collections", "paid"]) expect(supersededChargeIds([openToll({ status }), paidToll()]).size).toBe(0);
  });
  test("reference numbers skip Stripe ids", () => {
    expect(referenceNumbersOf({ notes: "plink_1Uh7ZeGsNNO50lXblya9s70b pi_3UhZ8vGsNNO50lXb1t0AjDYS FDOT 1738655670" })).toEqual(["1738655670"]);
  });
});

describe("every Payments card, with and without the stale row", () => {
  const rows = [openToll(), paidToll(), rentPaid];
  const summary = (payments: any[], collectionItems: any = null) =>
    buildPaymentsSummary({ payments, coveredIds: new Set(), rentals: [rental] as any, collectionItems, now });

  test("Due This Week: Tolls $135.23 drop out (the paid row is not due)", () => {
    const s = summary(rows);
    expect(s.dueThisWeek.byKind.toll).toBe(0);
    expect(s.dueThisWeek.total).toBe(350); // Dec 3 rent only
    expect(s.dueThisWeek.items.some((i) => i.kind === "toll")).toBe(false);
    // The same as if the stale row had never existed.
    expect(s.dueThisWeek).toEqual(summary([paidToll(), rentPaid]).dueThisWeek);
  });
  test("Collected This Week: the toll is collected once at the full amount the renter paid", () => {
    const s = summary(rows);
    expect(s.collectedThisWeek.collectedByKind.toll).toBe(135.23);
    expect(s.collectedThisWeek.expectedByKind.toll).toBe(135.23);
    expect(s.collectedThisWeek).toEqual(summary([paidToll(), rentPaid]).collectedThisWeek);
  });
  test("Overdue Now: a stale toll due last week is not overdue once paid", () => {
    const late = [openToll({ due_date: "2026-11-24", created_at: "2026-11-20T00:00:00Z" }), paidToll(), rentPaid];
    const s = summary(late);
    expect(s.overdue.total).toBe(0);
    expect(s.overdue.renters).toBe(0);
    // Still overdue when nothing paid it.
    expect(summary([openToll({ due_date: "2026-11-24", created_at: "2026-11-20T00:00:00Z" }), rentPaid]).overdue.total).toBe(135.23);
  });
  test("In Collections: unchanged by a paid-plus-stale pair", () => {
    const items = [{ application_id: "A", amount: 100, amount_paid: 0, status: "open" }];
    expect(summary(rows, items).inCollections).toEqual(summary([paidToll(), rentPaid], items).inCollections);
  });
  test("Failed Payments: a failed charge later paid by link is not a failure", () => {
    const failed = openToll({ status: "failed", failure_reason: "card_declined", last_attempt_at: "2026-11-30T15:00:00Z" });
    expect(summary([failed, paidToll()]).failedRecent.count).toBe(0);
  });
  test("Outstanding: the panel's owed rule over the panel's rows reads $0 for the pair", () => {
    const live = withoutSupersededCharges(rows);
    const covered = coveredRentIds(live.map((p) => ledgerPaymentFromRow(p as any)));
    expect(live.filter((p) => countsAsOwed(p as any, covered)).reduce((s, p) => s + rowOwed(p as any), 0)).toBe(0);
    expect(live.filter((p) => isOverdueRow(p as any)).length).toBe(0);
    // Before: the raw rows counted $135.23.
    expect(rows.filter((p) => countsAsOwed(p as any, covered)).reduce((s, p) => s + rowOwed(p as any), 0)).toBe(135.23);
  });
});

describe("ledger helpers apply the rule themselves (Overview, Bookings, FLEET, renter portal)", () => {
  const lr = ledgerRentalFromRow(rental);
  const lp = [openToll(), paidToll(), rentPaid].map((p) => ledgerPaymentFromRow(p as any));
  test("rentalLedger: no toll charge, owes nothing", () => {
    const l = rentalLedger({ today, rental: lr, payments: lp });
    expect(l.owedByKind.toll).toBe(0);
    expect(l.charges.some((c) => c.kind === "toll")).toBe(false);
  });
  test("buildLedgerSnapshot (Overview, FLEET status): Due This Week, expected and owed", () => {
    const s = buildLedgerSnapshot({ today, rentals: [lr], payments: lp });
    expect(s.dueThisWeek.byKind.toll).toBe(0);
    expect(s.thisWeek.expected.byKind.toll).toBe(135.23);
    expect(s.owedNow).toBe(0);
  });
  test("expectedInRange, fleetOverdue, rowsOwedTotal and bookingBalance", () => {
    expect(expectedInRange({ rental: lr, payments: lp, from: "2026-11-29", through: "2026-12-05" }).byKind.toll).toBe(135.23);
    const late = [openToll({ due_date: "2026-11-24", created_at: "2026-11-20T00:00:00Z" }), paidToll()].map((p) => ledgerPaymentFromRow(p as any));
    expect(fleetOverdue([], late, new Set(), today).total).toBe(0);
    expect(rowsOwedTotal(lp)).toBe(0);
    expect(bookingBalance({ today, rental: { ...lr, status: "ended" }, payments: lp })).toBe(0);
  });
  test("renter portal history: one toll row, nothing owed", () => {
    const h = buildPortalPaymentHistory({ rows: [openToll(), paidToll()] as any, truncated: false });
    expect(h.charges.length).toBe(1);
    expect(h.balanceDueCents).toBe(0);
  });
});

describe("an incoming payment settles the charge row instead of adding one", () => {
  const incoming = { rentalId: "D", driverId: "A", type: "toll", amountCents: 13523, paymentLinkId: "plink_NEW", text: ["REAL RENTALS toll: Damon Sykes, CZ06DA, FDOT inv 1738655670", "toll", "29797561 FDOT inv 1738655670"] };
  test("picks Damon's open toll by Payment Link", () => {
    expect(pickOpenChargeToSettle([openToll()], incoming)).toEqual({ row: openToll(), by: "payment_link" });
  });
  test("by reference number when the link is not on the row", () => {
    expect(pickOpenChargeToSettle([openToll({ notes: "Posted." })], { ...incoming, paymentLinkId: "plink_OTHER" })?.by).toBe("reference");
  });
  test("nothing on a guess: wrong amount, rent, ambiguous rows or no shared reference", () => {
    expect(pickOpenChargeToSettle([openToll()], { ...incoming, amountCents: 13500 })).toBeNull();
    expect(pickOpenChargeToSettle([openToll()], { ...incoming, type: "rent" })).toBeNull();
    expect(pickOpenChargeToSettle([openToll({ id: "a" }), openToll({ id: "b" })], incoming)).toBeNull();
    expect(pickOpenChargeToSettle([openToll({ notes: "Posted.", reason: "Toll 1700000001" })], { ...incoming, paymentLinkId: null })).toBeNull();
  });

  test("insertMatchedOneOff updates the open row to Paid and inserts nothing", async () => {
    const { insertMatchedOneOff } = await import("../src/lib/one-off-payment.server");
    const calls: { op: string; table: string; values?: any; filters: [string, string, unknown][] }[] = [];
    const store = [openToll()];
    const admin = {
      from(table: string) {
        const call = { op: "select", table, values: undefined as any, filters: [] as [string, string, unknown][] };
        calls.push(call);
        const q: any = {
          select() { return q; },
          insert(v: any) { call.op = "insert"; call.values = v; return q; },
          update(v: any) { call.op = "update"; call.values = v; return q; },
          eq(k: string, v: unknown) { call.filters.push(["eq", k, v]); return q; },
          in(k: string, v: unknown) { call.filters.push(["in", k, v]); return q; },
          is(k: string, v: unknown) { call.filters.push(["is", k, v]); return q; },
          ilike(k: string, v: unknown) { call.filters.push(["ilike", k, v]); return q; },
          then(res: any, rej: any) {
            let out: any = { data: [], error: null };
            if (table === "payments" && call.op === "select") out = { data: store, error: null };
            if (table === "payments" && call.op === "update") out = { data: [{ id: "open-toll" }], error: null };
            if (table === "payments" && call.op === "insert") out = { data: [{ id: "new-row" }], error: null };
            if (table === "toll_charges" && call.op === "select") out = { data: [{ id: "tc", status: "billed", payment_id: null, reference_number: "29797561 FDOT inv 1738655670", rental_id: "D", stripe_payment_link_id: "plink_NEW" }], error: null };
            if (table === "toll_charges" && call.op === "update") out = { data: [{ id: "tc" }], error: null };
            return Promise.resolve(out).then(res, rej);
          },
        };
        return q;
      },
    };
    const id: any = {
      paymentIntentId: "pi_x", chargeId: "ch_x", sessionId: "cs_live_x", paymentLinkId: "plink_NEW", invoiceId: null, rentalId: "D",
      applicationIds: [], plates: ["CZ06DA"], forDate: "2026-10-17..2026-10-27", weeks: [], renterName: "Damon T Sykes", customerIds: [], emails: [], phones: [], billingNames: [],
      amountCents: 13523, currency: "usd", paidAt: Math.floor(Date.parse("2026-11-30T18:17:40Z") / 1000),
      purpose: "REAL RENTALS toll: Damon Sykes, CZ06DA, FDOT inv 1738655670 $110.23 + $25 processing fee", reason: "toll", receiptUrl: null, paymentMethod: "link", notice: "29797561 FDOT inv 1738655670",
    };
    const out = await insertMatchedOneOff(admin, id, { id: "D", application_id: "A", vehicle_id: "V", status: "active" }, "metadata");
    expect(out).toEqual({ paymentId: "open-toll", inserted: true });
    expect(calls.some((c) => c.table === "payments" && c.op === "insert")).toBe(false);
    const upd = calls.find((c) => c.table === "payments" && c.op === "update")!;
    expect(upd.values.status).toBe("paid");
    expect(upd.values.balance_due).toBe(0);
    expect(upd.values.paid_date).toBe("2026-11-30");
    expect(upd.values.stripe_payment_intent_id).toBe("pi_x");
    expect(upd.filters).toContainEqual(["eq", "id", "open-toll"]);
    expect(upd.filters).toContainEqual(["eq", "status", "current"]);
    expect(upd.filters).toContainEqual(["is", "stripe_payment_intent_id", null]);
    // The toll charge links to the settled row.
    const tc = calls.find((c) => c.table === "toll_charges" && c.op === "update")!;
    expect(tc.values).toEqual({ status: "paid", payment_id: "open-toll" });
  });
});

describe("Void rows are off the All tab, still under Filters > Void", () => {
  test("isHiddenFromAll", () => {
    expect(isHiddenFromAll({ status: "void" })).toBe(true);
    expect(isHiddenFromAll({ status: "paid" })).toBe(false);
    expect(isHiddenFromAll({ status: "current" })).toBe(false);
  });
  test("PaymentsPanel: All skips Void, Void is a status filter, every view reads the live rows", () => {
    const src = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain('? ledgerPayments.filter((p) => !isHiddenFromAll(p))');
    expect(src).toMatch(/"waived",\n  "void",\n\] as const;/);
    expect(src).toContain("const livePayments = useMemo(() => withoutSupersededCharges(payments), [payments]);");
    expect(src).toContain("buildPaymentsSummary({ payments: livePayments as any");
    expect(src).toContain("coveredRentIds(livePayments.map(");
  });
});
