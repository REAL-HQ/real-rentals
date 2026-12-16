// Payment deals (src/lib/payment-deal.ts) and the webhook settle for a deal link
// (src/lib/payment-deal-settle.server.ts). Synthetic data shaped like Schrita's Dec 16 2026 deal.
import { describe, expect, test } from "bun:test";
import { parsePaymentDeal, paymentDealDue, effectiveDueDate, withPaymentDealDates } from "../src/lib/payment-deal";
import { settlePaymentDealIntent } from "../src/lib/payment-deal-settle.server";
import { rentalLedger } from "../src/lib/rental-ledger";
import { tollChargePill } from "../src/lib/toll-charge-deadlines";
import { rentalStatusText } from "../src/lib/active-rentals";

const TAG = "[payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00]";
const RENTAL = "rental-1";

describe("payment-deal parsing", () => {
  test("reads the tag and its amounts", () => {
    expect(parsePaymentDeal("Deal notes\n" + TAG + " moved")).toEqual({ due: "2026-12-16", rent: 700, fees: 150, total: 850 });
  });
  test("no tag, or a malformed tag, is null", () => {
    expect(parsePaymentDeal(null)).toBeNull();
    expect(parsePaymentDeal("[late-fee-deal total=500.00 fees=150.00 date=2026-12-13]")).toBeNull();
    expect(parsePaymentDeal("[payment-deal due=Dec 16]")).toBeNull();
  });
  test("the last tag wins", () => {
    expect(parsePaymentDeal(TAG + " [payment-deal due=2026-12-18 total=850.00]")?.due).toBe("2026-12-18");
  });
  test("a deal only moves a row later than its own due date", () => {
    expect(paymentDealDue({ notes: TAG, due_date: "2026-12-09" })).toBe("2026-12-16");
    expect(paymentDealDue({ notes: TAG, dueDate: "2026-12-09" })).toBe("2026-12-16");
    expect(paymentDealDue({ notes: TAG, due_date: "2026-12-16" })).toBeNull();
    expect(paymentDealDue({ notes: TAG, due_date: "2026-12-20" })).toBeNull();
    expect(paymentDealDue({ notes: "none", due_date: "2026-12-09" })).toBeNull();
    // A closed row no longer carries the deal date.
    for (const status of ["paid", "void", "waived", "refunded", "cancelled"]) expect(paymentDealDue({ notes: TAG, due_date: "2026-12-09", status })).toBeNull();
    expect(paymentDealDue({ notes: TAG, due_date: "2026-12-09", status: "overdue" })).toBe("2026-12-16");
  });
  test("effective due date and mapped rows", () => {
    expect(effectiveDueDate({ notes: TAG, due_date: "2026-12-09" })).toBe("2026-12-16");
    expect(effectiveDueDate({ notes: null, due_date: "2026-12-09" })).toBe("2026-12-09");
    const rows = withPaymentDealDates([{ notes: TAG, due_date: "2026-12-09" }, { notes: TAG, dueDate: "2026-12-09" }, { notes: "", due_date: "2026-12-01" }]);
    expect(rows[0]!.due_date).toBe("2026-12-16");
    expect(rows[1]!.dueDate).toBe("2026-12-16");
    expect(rows[2]!.due_date).toBe("2026-12-01");
  });
});

describe("ledger under an open deal", () => {
  const rental: any = { id: RENTAL, status: "active", startDate: "2026-11-02", endDate: null, weeklyRate: 350, nextPaymentDue: "2026-12-09", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0 };
  const payments: any[] = [
    { id: "deal-row", rentalId: RENTAL, type: "rent", status: "overdue", amount: 350, balanceDue: 500, lateFees: 150, dueDate: "2026-12-09", paidDate: null, notes: TAG },
    { id: "toll-row", rentalId: RENTAL, type: "toll", status: "unpaid", amount: 32.62, balanceDue: 32.62, lateFees: 0, dueDate: "2026-12-16", paidDate: null, notes: "Toll" },
  ];
  test("Dec 15: due Dec 16, nothing overdue", () => {
    const l = rentalLedger({ today: "2026-12-15", rental, payments } as any);
    expect(l.overdueNow).toBe(0);
    expect(l.nextDue).toEqual({ date: "2026-12-16", amount: 882.62 });
    // Every next-due field agrees: the Bookings Due column and the portal Next Payment.
    expect(l.nextRentDue).toBe("2026-12-16");
    expect(l.upcoming).toEqual({ date: "2026-12-16", amount: 882.62 });
    expect(l.overdueDays ?? 0).toBe(0);
    expect(l.owedNow).toBe(532.62);
  });
  test("Dec 16: due today is not overdue until the ET day ends", () => {
    const l = rentalLedger({ today: "2026-12-16", rental, payments } as any);
    expect(l.owedNow).toBe(882.62);
    expect(l.overdueNow).toBe(0);
    expect(l.rentStatus).toBe("due_today");
    expect(l.nextRentDue).toBe("2026-12-16");
    expect(l.overdueDays ?? 0).toBe(0);
  });
  test("Dec 17: overdue", () => {
    const l = rentalLedger({ today: "2026-12-17", rental, payments } as any);
    expect(l.overdueNow).toBe(882.62);
    expect(l.overdueDays).toBe(1);
  });
});

// Minimal in-memory stand-in for the Supabase admin client.
function fakeAdmin(seed: Record<string, any[]>, opts: { failInsertOnce?: boolean } = {}) {
  const db: Record<string, any[]> = JSON.parse(JSON.stringify(seed));
  let failInsert = !!opts.failInsertOnce;
  const from = (table: string) => {
    db[table] ??= [];
    const filters: ((r: any) => boolean)[] = [];
    let op: "select" | "update" | "insert" = "select";
    let patch: any = null;
    let rows: any[] = [];
    const run = () => {
      if (op === "insert") {
        if (failInsert && table === "payments") { failInsert = false; return { data: null, error: { message: "insert failed", code: "XX000" } }; }
        const r = { id: "new-" + (db[table]!.length + 1), ...rows[0] };
        if (r.stripe_payment_intent_id && db[table]!.some((x) => x.stripe_payment_intent_id === r.stripe_payment_intent_id)) return { data: null, error: { message: "dup", code: "23505" } };
        db[table]!.push(r);
        return { data: [{ id: r.id }], error: null };
      }
      const hit = db[table]!.filter((r) => filters.every((f) => f(r)));
      if (op === "update") for (const r of hit) Object.assign(r, patch);
      return { data: hit.map((r) => ({ ...r })), error: null };
    };
    const q: any = {
      select: () => q,
      update: (p: any) => { op = "update"; patch = p; return q; },
      insert: (r: any) => { op = "insert"; rows = [r]; return q; },
      eq: (k: string, v: any) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: any[]) => { filters.push((r) => vs.includes(r[k])); return q; },
      ilike: (k: string, pat: string) => { const needle = pat.replace(/%/g, "").toLowerCase(); filters.push((r) => String(r[k] ?? "").toLowerCase().includes(needle)); return q; },
      limit: () => q,
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej),
    };
    return q;
  };
  return { db, from };
}

const seed = () => ({
  payments: [
    { id: "814f5d5e", rental_id: RENTAL, type: "rent", status: "overdue", amount: 350, balance_due: 500, late_fees: 150, due_date: "2026-12-09", paid_date: null, notes: TAG, stripe_invoice_id: "in_deal", stripe_payment_intent_id: null },
    { id: "toll", rental_id: RENTAL, type: "toll", status: "unpaid", amount: 32.62, balance_due: 32.62, late_fees: 0, due_date: "2026-12-16", notes: "Toll" },
  ],
  rentals: [{ id: RENTAL, application_id: "app-1", vehicle_id: "veh-1", stripe_customer_id: "cus_1", next_payment_due: "2026-12-09", payment_status: "past_due" }],
  notifications: [],
});
const pi = { id: "pi_deal", amount_received: 85000, metadata: { rentalId: RENTAL, reason: "dec16_combined_payment" }, created: Date.UTC(2026, 11, 16, 15) / 1000, latest_charge: "ch_deal", customer: "cus_1" };

describe("settlePaymentDealIntent", () => {
  test("marks the deal row paid, writes the deal week row, moves next due, notifies once", async () => {
    const a = fakeAdmin(seed());
    const out = await settlePaymentDealIntent(a, pi, "2026-12-16");
    expect(out.handled).toBe(true);
    const deal = a.db.payments!.find((r) => r.id === "814f5d5e");
    expect(deal.status).toBe("paid");
    expect(deal.amount).toBe(350);
    expect(deal.late_fees).toBe(150);
    expect(deal.balance_due).toBe(0);
    expect(deal.net_collected).toBe(500);
    expect(deal.notes).toContain("pi_deal");
    const week = a.db.payments!.filter((r) => r.reason === "Payment Deal");
    expect(week.length).toBe(1);
    expect(week[0].amount).toBe(350);
    expect(week[0].due_date).toBe("2026-12-16");
    expect(week[0].stripe_payment_intent_id).toBe("pi_deal");
    expect(week[0].notes).toContain("pi_deal");
    expect(a.db.payments!.some((r) => r.status === "void" && r.id === "814f5d5e")).toBe(false);
    expect(a.db.payments!.find((r) => r.id === "toll").status).toBe("unpaid");
    expect(a.db.rentals![0].next_payment_due).toBe("2026-12-23");
    expect(a.db.rentals![0].payment_status).toBe("current");
    expect(a.db.notifications!.length).toBe(1);
    expect(a.db.notifications![0].body).toContain("paid_out_of_band");
    // Replay after success writes nothing new.
    await settlePaymentDealIntent(a, pi, "2026-12-16");
    expect(a.db.payments!.length).toBe(3);
    expect(a.db.notifications!.length).toBe(1);
  });
  test("a replay after the week row insert failed finishes the deal", async () => {
    const a = fakeAdmin(seed(), { failInsertOnce: true });
    await expect(settlePaymentDealIntent(a, pi, "2026-12-16")).rejects.toThrow();
    expect(a.db.payments!.find((r) => r.id === "814f5d5e").status).toBe("paid");
    const out = await settlePaymentDealIntent(a, pi, "2026-12-16");
    expect(out.handled).toBe(true);
    expect(a.db.payments!.filter((r) => r.reason === "Payment Deal").length).toBe(1);
    expect(a.db.rentals![0].next_payment_due).toBe("2026-12-23");
    expect(a.db.notifications!.length).toBe(1);
  });
  test("a different amount or a rental without a deal is left to the normal path", async () => {
    const a = fakeAdmin(seed());
    expect((await settlePaymentDealIntent(a, { ...pi, amount_received: 35000 }, "2026-12-16")).handled).toBe(false);
    expect((await settlePaymentDealIntent(a, { ...pi, metadata: {} }, "2026-12-16")).handled).toBe(false);
    expect(a.db.payments!.length).toBe(2);
  });
});

describe("due-today labels", () => {
  test("Bookings status chip reads Due Today on the due date", () => {
    expect(rentalStatusText({ overdueDays: 0, nextPaymentDue: "2026-12-16" } as any, "2026-12-16")).toBe("Due Today");
    expect(rentalStatusText({ overdueDays: 0, nextPaymentDue: "2026-12-16" } as any, "2026-12-15")).toBe("Current");
  });
  test("Tolls & Citations pill: grey until the Pay By day ends, then red", () => {
    const toll = { status: "unpaid", renterPayBy: "2026-12-16" };
    expect(tollChargePill(toll, "2026-12-15")).toEqual({ label: "Due", status: "due_today" });
    expect(tollChargePill(toll, "2026-12-16")).toEqual({ label: "Due Today", status: "due_today" });
    expect(tollChargePill(toll, "2026-12-17")).toEqual({ label: "Unpaid", status: "overdue" });
    expect(tollChargePill({ status: "overdue", renterPayBy: "2026-12-16" }, "2026-12-17")).toEqual({ label: "Overdue", status: "overdue" });
    expect(tollChargePill({ status: "paid", renterPayBy: "2026-12-16" }, "2026-12-17")).toBeNull();
    expect(tollChargePill({ status: "unpaid", renterPayBy: null }, "2026-12-17")).toBeNull();
  });
});
