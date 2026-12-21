// $50 Reservation Fee and Late Pickup Release (Dolmar, t299s1618).
// Network refused; fake database and fake Stripe. Both switches OFF by default.
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
const rf = await import("@/lib/reservation-fee");
const rfs = await import("@/lib/reservation-fee.server");
const lp = await import("@/lib/late-pickup.server");
const fa = await import("@/lib/fleet-agreement.server");
const ir = await import("@/lib/insurance-rate");
const cat = await import("@/lib/automation-catalog");

type Row = Record<string, any>;
let seq = 0;
function fakeDb(seed: Record<string, Row[]> = {}, opts: { missing?: string[]; uniqueKey?: string[] } = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q, insert: (r: Row) => { op = "insert"; payload = r; return q; }, update: (r: Row) => { op = "update"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      ilike: (c: string, v: string) => { const re = new RegExp("^" + String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i"); f.push((r) => re.test(String(r[c] ?? ""))); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; }, lt: (c: string, v: any) => { f.push((r) => Number(r[c] ?? 0) < v); return q; },
      limit: () => q, order: () => q,
      maybeSingle: () => { single = true; return q; }, single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      if (opts.missing?.includes(table) || (table === "license_dmv_checks" && !("license_dmv_checks" in seed))) return { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } };
      const rows = state[table];
      if (op === "insert") {
        if ((opts.uniqueKey ?? ["renter_reminder_sends"]).includes(table) && rows.some((r) => r.key === payload.key)) return { data: null, error: { code: "23505", message: "duplicate key" } };
        const row = { id: `${table}-${++seq}`, attempt_count: 0, ...payload }; rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      const m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") { for (const r of m) Object.assign(r, payload); return { data: m.map((r) => ({ ...r })), error: null }; }
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state };
}
const ON = { enabled: true, amount: 50 };
const PREP = JSON.stringify({ reservation: { mode: "required", amount: 50 } });
const BODY = "… Reservation Fee: $50, applied to your first payment …";
function stripe(mode: "ok" | "decline" | "unknown" = "ok") {
  const calls: any[] = []; const credits: any[] = []; const sessions: any[] = [];
  return {
    calls, credits,
    paymentIntents: { create: async (a: any, o: any) => {
      calls.push({ a, o });
      if (mode === "decline") throw Object.assign(new Error("Your card was declined."), { type: "StripeCardError", code: "card_declined", statusCode: 402 });
      if (mode === "unknown") throw new Error("socket hang up");
      return { id: "pi_1", status: "succeeded" };
    } },
    sessions,
    checkout: { sessions: { create: async (a: any, o: any) => { sessions.push({ a, o }); return { id: `cs_${sessions.length}`, url: `https://checkout.stripe.com/c/pay/cs_${sessions.length}` }; } } },
    customers: { createBalanceTransaction: async (c: string, a: any, o: any) => { credits.push({ c, a, o }); return { id: "cbtxn_1" }; } },
  };
}
const seed = (o: { card?: boolean; customer?: boolean; body?: string; prep?: string | null } = {}) => ({
  agreements: [{ id: "ag1", application_id: "app1", status: "signed", body: o.body ?? BODY, merge_data: o.prep === null ? {} : { _prep: o.prep ?? PREP }, vehicle_id: "v1" }],
  applications: [{ id: "app1", full_name: "Test Renter", email: "t@example.com", phone: "+15555550100", status: "approved", vehicle_id: "v1", stripe_customer_id: o.card === false && o.customer === false ? null : "cus_1", stripe_payment_method_id: o.card === false ? null : "pm_1", card_last4: "4242" }],
  rentals: [] as Row[], payments: [] as Row[],
});
const noAudit = { audit: async () => {} };

describe("Reservation Fee switch", () => {
  test("OFF with no row, a malformed row or a non-true value; $50 default", () => {
    expect(rf.readReservationFeeSettings(null)).toEqual({ enabled: false, amount: 50 });
    expect(rf.readReservationFeeSettings({ enabled: "true" }).enabled).toBe(false);
    expect(rf.readReservationFeeSettings({ enabled: true, amount: 9999 })).toEqual({ enabled: true, amount: 50 });
  });
  test("charged only when the signed agreement records AND prints a Reservation Fee", () => {
    expect(rf.signedReservationFee({ body: BODY, merge_data: { _prep: PREP } })).toBe(50);
    expect(rf.signedReservationFee({ body: "no fee wording", merge_data: { _prep: PREP } })).toBeNull();
    expect(rf.signedReservationFee({ body: BODY, merge_data: {} })).toBeNull();
    expect(rf.signedReservationFee({ body: BODY, merge_data: { _prep: JSON.stringify({ reservation: { mode: "none" } }) } })).toBeNull();
  });
});

describe("charge after signing", () => {
  test("switch off: nothing written, no Stripe call", async () => {
    const db = fakeDb(seed()); const s = stripe();
    expect((await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: { enabled: false, amount: 50 }, stripe: s, ...noAudit })).status).toBe("off");
    expect(db.state.payments.length + s.calls.length).toBe(0);
  });
  test("agreement without fee wording: never charged", async () => {
    const db = fakeDb(seed({ body: "Rent is weekly." })); const s = stripe();
    expect((await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: s, ...noAudit })).status).toBe("no_fee_on_agreement");
    expect(s.calls.length).toBe(0);
  });
  test("no card on file (the normal case, t309u): card collected AFTER signing by Stripe Checkout that saves it on file; no off-session charge", async () => {
    const db = fakeDb({ ...seed({ card: false }), rentals: [{ id: "r1", application_id: "app1", status: "reserved", reservation_deposit_status: "pending" }] }); const s = stripe();
    const o = await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: s, ...noAudit });
    expect(o.status).toBe("checkout");
    expect(s.calls.length).toBe(0);
    expect(s.sessions.length).toBe(1);
    const a = s.sessions[0].a;
    expect(a).toMatchObject({ mode: "payment", customer: "cus_1", payment_intent_data: { setup_future_usage: "off_session", metadata: { reason: "reservation_fee", applicationId: "app1", agreementId: "ag1" } } });
    expect(a.line_items[0].price_data).toMatchObject({ unit_amount: 5000, currency: "usd", product_data: { name: "Reservation Fee (applied to your first week)" } });
    expect(a.payment_intent_data.metadata.paymentIds).toBe(db.state.payments[0].id);
    // Benefits recap on the hosted checkout (left side description + above the Pay button).
    expect(a.line_items[0].price_data.product_data.description).toBe("Car For Gig Work · Any Gig Platform · Insurance Included · Unlimited Miles · Maintenance Included · Repair Swaps");
    expect(a.custom_text.submit.message).toBe("Your $50 Reservation Fee holds your car and is applied to your first week's rent. You get: Car For Gig Work, Any Gig Platform, Insurance Included, Unlimited Miles, Maintenance Included, and Repair Swaps.");
    const recap = `${a.line_items[0].price_data.product_data.description} ${a.custom_text.submit.message}`;
    expect(recap).not.toMatch(/refund|deposit|review|broker|carrier|text a real person/i);
    expect(a.custom_text.submit.message.length).toBeLessThanOrEqual(1200);
    expect(db.state.payments[0]).toMatchObject({ type: "reservation", reason: "reservation_fee", amount: 50, status: "unpaid" });
    expect(db.state.rentals[0].reservation_deposit_status).toBe("pending"); // not held until paid
    expect(db.state.agreements[0].metadata.reservation_fee_checkout.url).toBe((o as any).url);
    expect(rf.reservationFeePayLink(o)).toEqual({ url: (o as any).url, amount: 50 });
    expect(rf.reservationFeeEmailLine(o)).toBe("Next step: pay your $50.00 Reservation Fee by card with the button below. It is applied in full to your first week, and the card you use is saved on file for your rental balance. Your car is held as soon as it is paid. This link is for your rental and expires within 24 hours.");
    // A re-run never makes a second checkout or charges.
    const again = await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: s, ...noAudit });
    expect(again).toMatchObject({ status: "checkout", url: (o as any).url });
    expect(s.sessions.length + s.calls.length).toBe(1);
  });
  test("no card and card payments not configured: row recorded unpaid, nothing charged", async () => {
    const db = fakeDb(seed({ card: false })); 
    const o = await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: null, ...noAudit });
    expect(o.status).toBe("no_card");
    expect(db.state.payments[0]).toMatchObject({ type: "reservation", reason: "reservation_fee", amount: 50, status: "unpaid" });
  });
  test("the payments webhook saves the Reservation Fee card on file and holds the car once paid", () => {
    const wh = readFileSync("src/routes/api/public/payments/webhook.ts", "utf8");
    expect(wh).toMatch(/session\.mode === 'payment' && session\.payment_status === 'paid'[\s\S]*saveCheckoutPaymentCard/);
    expect(wh).toContain("reservation_fee");
    expect(wh).toMatch(/upsertPaymentFromPaymentIntent\(event\.data\.object, 'paid', env\);\s*await holdReservationAfterFee/);
    expect(readFileSync("src/lib/email.server.ts", "utf8")).toMatch(/Reservation Fee<\/a>/);
    expect(readFileSync("src/lib/email.server.ts", "utf8")).toMatch(/feeUnpaid \? "One Last Step: Reserve Your Car" : "Agreement Signed — You're All Set"/);
  });
  test("the Reservation Fee is never called a deposit in renter copy (t309u)", () => {
    const lines = [
      rf.reservationFeeEmailLine({ status: "paid", amount: 50, paymentId: "p", last4: "4242" }),
      rf.reservationFeeEmailLine({ status: "pending", amount: 50, paymentId: "p", last4: null }),
      rf.reservationFeeEmailLine({ status: "checkout", amount: 50, paymentId: "p", url: "https://x" }),
      lp.latePickupSms({ time: "10:00", feeKept: 50 }),
      lp.latePickupEmail({ firstName: "T", time: "10:00", feeKept: 50 }).html,
      ir.fleetQuoteText({ vehicle: "Car", weekly: 300, surcharge: 0, deposit: 0, startDate: "2026-11-20", location: "the shop", reservationFee: 50 }).replace("no security deposit", ""),
    ];
    for (const l of lines) expect(String(l)).not.toMatch(/deposit/i);
  });
  test("a returning renter with a saved card still gets the Stripe link; the saved card is never charged (card t315s1710)", async () => {
    const db = fakeDb({ ...seed(), rentals: [{ id: "r1", application_id: "app1", status: "reserved", reservation_deposit_status: "pending" }] }); const s = stripe();
    const o = await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: s, ...noAudit });
    expect(o.status).toBe("checkout");
    expect(s.calls.length).toBe(0); // no off-session PaymentIntent
    expect(s.sessions.length).toBe(1);
    expect(s.sessions[0].a).toMatchObject({ mode: "payment", customer: "cus_1", payment_intent_data: { setup_future_usage: "off_session" } });
    expect(db.state.rentals[0].reservation_deposit_status).toBe("pending");
    expect(readFileSync("src/lib/reservation-fee.server.ts", "utf8")).not.toMatch(/off_session: true/);
  });
  test("a fee already paid holds the car and is never charged again", async () => {
    const db = fakeDb({ ...seed(), rentals: [{ id: "r1", application_id: "app1", status: "reserved", reservation_deposit_status: "pending" }], payments: [{ id: "p1", driver_id: "app1", type: "reservation", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1" }] }); const s = stripe();
    const o = await rfs.chargeReservationFeeAfterSigning(db, "ag1", { settings: ON, stripe: s, ...noAudit });
    expect(o.status).toBe("already_paid");
    expect(s.calls.length + s.sessions.length).toBe(0);
    expect(db.state.rentals[0]).toMatchObject({ reservation_deposit_status: "applied", reservation_deposit_amount: 50 });
  });
});

describe("week 1 credit", () => {
  test("paid fee: counted toward week 1 once in the app, with no Stripe customer balance", async () => {
    const db = fakeDb({ rentals: [{ id: "r1", application_id: "app1", stripe_customer_id: "cus_1", status: "active" }], payments: [{ id: "p1", driver_id: "app1", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1" }] });
    const s = stripe();
    expect((await rfs.applyReservationFeeCredit(db, "r1", { settings: ON, stripe: s, ...noAudit })).status).toBe("credited");
    expect(s.credits).toEqual([]);
    expect(db.state.payments[0]).toMatchObject({ rental_id: "r1" });
    expect(db.state.payments[0].notes).toContain("credited_week1:r1");
    expect(db.state.payments[0].notes).toContain("week1_credit_app:r1");
    expect((await rfs.applyReservationFeeCredit(db, "r1", { settings: ON, stripe: s, ...noAudit })).status).toBe("already");
    expect(s.credits).toEqual([]);
  });
  test("an autopay renter with a saved customer still gets no Stripe balance at activation", async () => {
    const db = fakeDb({ rentals: [{ id: "r1", application_id: "app1", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1", status: "active" }], payments: [{ id: "p1", driver_id: "app1", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1" }] });
    const s = stripe();
    expect((await rfs.applyReservationFeeCredit(db, "r1", { settings: ON, stripe: s, ...noAudit })).status).toBe("credited");
    expect(s.credits).toEqual([]);
    expect(readFileSync("src/lib/reservation-fee-core.server.ts", "utf8")).not.toMatch(/createBalanceTransaction/);
  });
  test("a fee kept for a missed pickup is never credited or reused", async () => {
    const db = fakeDb({ rentals: [{ id: "r1", application_id: "app1", stripe_customer_id: "cus_1" }], payments: [{ id: "p1", driver_id: "app1", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1 kept:late_pickup:r0" }] });
    expect((await rfs.applyReservationFeeCredit(db, "r1", { settings: ON, stripe: stripe(), ...noAudit })).status).toBe("none");
    expect(await rfs.paidReservationFee(db, "app1")).toBeNull();
  });
  test("switch off: no credit", async () => {
    expect((await rfs.applyReservationFeeCredit(fakeDb(), "r1", { settings: { enabled: false, amount: 50 }, stripe: stripe(), ...noAudit })).status).toBe("off");
  });
});

describe("FLEET wiring", () => {
  test("agreement prep only when the switch is on", () => {
    expect(fa.fleetAgreementPrep({ enabled: false, amount: 50 }, 0)).toMatchObject({ reservation: { mode: "not_required" }, damageWaiver: "declined", payment: { schedule: "weekly", method: "Card Autopay" } });
    expect(fa.fleetAgreementPrep(ON, 0)).toMatchObject({ reservation: { mode: "required", amount: 50 }, deposit: { mode: "none" } });
    expect(fa.fleetAgreementPrep(ON, 250)).toMatchObject({ deposit: { mode: "required", amount: 250 } });
  });
  test("quote text names the fee only when it is on", () => {
    const base = { vehicle: "2021 Toyota Camry", weekly: 300, surcharge: 0, deposit: 0, startDate: "2026-11-20", location: "the shop" };
    expect(ir.fleetQuoteText(base)).not.toMatch(/Reservation Fee/);
    expect(ir.fleetQuoteText({ ...base, reservationFee: 50 })).toMatch(/After you sign, you'll pay a \$50 Reservation Fee by card to hold the car\. It is applied to your first week, and that card is saved on file for your rental balance\./);
    expect(ir.fleetQuoteText({ ...base, deposit: 250 })).toMatch(/\$250 security deposit/);
  });
  test("FLEET pickup booking requires the fee; signing charges before the pay link", () => {
    expect(readFileSync("src/lib/fleet-pickup.server.ts", "utf8")).toMatch(/requireReservationFee: true/);
    const ag = readFileSync("src/lib/agreements.functions.ts", "utf8");
    expect(ag.indexOf("chargeReservationFeeAfterSigning")).toBeGreaterThan(-1);
    expect(ag.indexOf("chargeReservationFeeAfterSigning")).toBeLessThan(ag.indexOf("createInitialPaymentLink"));
    expect(readFileSync("src/lib/rentals.functions.ts", "utf8")).toMatch(/applyReservationFeeCredit/);
  });
});

describe("late pickup release", () => {
  // Pickup 10:00 ET on 2026-11-20 = 15:00Z.
  const at = (iso: string) => () => new Date(iso);
  const lateSeed = (extra: Record<string, Row[]> = {}, rental: Row = {}) => ({
    rentals: [{ id: "r1", status: "reserved", application_id: "app1", vehicle_id: "v1", start_date: "2026-11-20", reservation_note: JSON.stringify({ reservation_details: 1, pickup_time: "10:00", pickup_location: "the shop" }), ...rental }],
    vehicles: [{ id: "v1", status: "reserved" }],
    applications: [{ id: "app1", full_name: "Test Renter", email: "t@example.com", phone: "+15555550100", status: "approved", vehicle_id: "v1" }],
    payments: [{ id: "p1", driver_id: "app1", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1" }],
    renter_reminder_sends: [], ...extra,
  });
  const io = () => { const sms: any[] = []; const emails: any[] = []; const alerts: any[] = []; const audits: any[] = [];
    return { sms, emails, alerts, audits, sendSms: async (a: any) => { sms.push(a); return { ok: true }; }, sendEmail: async (a: any) => { emails.push(a); return { ok: true }; }, teamAlert: async (_: any, a: any) => { alerts.push(a); return { status: "sent" }; }, audit: async (e: any) => { audits.push(e); }, feeEnabled: true, activeSubscriptionForRental: async () => null }; };
  const actor = { userId: "u1", email: "owner@example.com", role: "owner" };
  const flagged = async (extra: Record<string, Row[]> = {}, rental: Row = {}) => {
    const db = fakeDb(lateSeed(extra, rental)); const x = io();
    await lp.runLatePickups(db, { ...x, gate: "send", now: at("2026-11-20T15:31:00Z") });
    return { db, x };
  };

  test("is a default-OFF automation", () => {
    expect(cat.AUTOMATIONS.find((a: any) => a.key === "late_pickup_release")?.defaultOn).toBe(false);
  });
  test("switch off: nothing flagged", async () => {
    const db = fakeDb(lateSeed()); const x = io();
    await lp.runLatePickups(db, { ...x, gate: "off", now: at("2026-11-20T15:35:00Z") });
    expect(db.state.rentals[0].status).toBe("reserved");
    expect(db.state.renter_reminder_sends).toHaveLength(0);
    expect(x.sms.length + x.alerts.length).toBe(0);
  });
  test("the window is 30 minutes (Dolmar t309u)", () => {
    expect(lp.LATE_MINUTES).toBe(30);
  });
  test("14 and 29 minutes late: nothing flagged", async () => {
    const db = fakeDb(lateSeed()); const x = io();
    for (const t of ["2026-11-20T15:14:00Z", "2026-11-20T15:16:00Z", "2026-11-20T15:29:00Z"]) await lp.runLatePickups(db, { ...x, gate: "send", now: at(t) });
    expect(db.state.renter_reminder_sends).toHaveLength(0);
    expect(x.sms.length + x.alerts.length).toBe(0);
  });
  test("30+ minutes, no checklist: flagged for review once; nothing released, no fee kept, no renter text (Dolmar Nov 30 2026)", async () => {
    const { db, x } = await flagged();
    expect(db.state.rentals[0].status).toBe("reserved");
    expect(db.state.vehicles[0].status).toBe("reserved");
    expect(db.state.applications[0].vehicle_id).toBe("v1");
    expect(db.state.payments[0].notes).toBe("reservation_fee:ag1");
    expect(db.state.renter_reminder_sends[0]).toMatchObject({ key: "late_release:r1", status: "review" });
    expect(x.sms.length + x.emails.length).toBe(0);
    expect(x.alerts.map((a) => a.kind)).toEqual(["late_pickup"]);
    expect(x.alerts[0].title).toMatch(/^LATE PICKUP REVIEW: .+ - Approve Or Keep$/);
    expect(x.alerts[0].lines.join(" ")).toMatch(/Nothing was released and the renter was not texted/);
    expect(JSON.stringify(x.alerts)).not.toMatch(/5555550100/);
    expect(x.audits.map((a) => a.action)).toEqual(["reservation.late_pickup_review"]);
    await lp.runLatePickups(db, { ...x, gate: "send", now: at("2026-11-20T15:36:00Z") });
    expect(x.alerts.length).toBe(1);
    expect(db.state.renter_reminder_sends).toHaveLength(1);
  });
  test("never flags a rental already picked up or paid with autopay", async () => {
    const cases: [Record<string, Row[]>, Row, any][] = [
      [{ pickup_handovers: [{ rental_id: "r1" }] }, {}, null],
      [{}, { stripe_subscription_id: "sub_1" }, null],
      [{}, { autopay_active: true }, null],
      [{ payments: [{ id: "p1", driver_id: "app1", reason: "reservation_fee", status: "paid", amount: 50, notes: "reservation_fee:ag1" }, { id: "p2", rental_id: "r1", type: "rent", reason: "Week 1 rent", status: "paid", amount: 300 }] }, {}, null],
      [{}, {}, async () => "sub_live"],
    ];
    for (const [extra, rental, subFn] of cases) {
      const db = fakeDb(lateSeed(extra, rental)); const x = io();
      const out = await lp.runLatePickups(db, { ...x, ...(subFn ? { activeSubscriptionForRental: subFn } : {}), gate: "send", now: at("2026-11-20T15:31:00Z") });
      expect(out.outcomes[0]).toMatchObject({ rental_id: "r1", status: "skipped" });
      expect(db.state.renter_reminder_sends).toHaveLength(0);
      expect(db.state.rentals[0].status).toBe("reserved");
      expect(x.sms.length + x.alerts.length).toBe(0);
    }
  });
  test("approved release (Manager/Owner): car Available, fee kept, renter text only when asked; once", async () => {
    const { db, x } = await flagged();
    const res = await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "owner@example.com (owner, Bookings)", notifyRenter: true }, { ...x, now: at("2026-11-20T15:40:00Z") });
    expect(res).toMatchObject({ status: "released", feeKept: 50, renter: "sms" });
    expect(db.state.rentals[0].status).toBe("cancelled");
    expect(db.state.vehicles[0].status).toBe("available");
    expect(db.state.applications[0].vehicle_id).toBeNull();
    expect(db.state.payments[0].notes).toMatch(/kept:late_pickup:r1/);
    expect(db.state.renter_credits ?? []).toHaveLength(0);
    expect(db.state.renter_reminder_sends[0].status).toBe("released");
    expect(x.sms[0].body).toBe("Real Rentals: We missed you! We held your car until 30 minutes after your 10:00 AM ET pickup, and it has now been released. Your $50 Reservation Fee is non-refundable for a missed pickup. Still want a car? Reply here or call (888) 833-8280 to rebook. Reply STOP to opt out.");
    expect(x.audits.find((a) => a.action === "reservation.released_late_pickup")?.metadata).toMatchObject({ automatic: false, approved_by: "owner@example.com (owner, Bookings)" });
    expect((await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, x)).status).toBe("already");
    expect(x.sms.length).toBe(1);
    expect(lp.latePickupEmail({ firstName: "T", time: "10:00", feeKept: 50 }).html).toMatch(/until 30 minutes after your 10:00 AM ET pickup/);
  });
  test("approved release without Text Renter: released, no renter message", async () => {
    const { db, x } = await flagged();
    const res = await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "Dolmar (via FLEET)", notifyRenter: false }, { ...x, now: at("2026-11-20T15:40:00Z") });
    expect(res).toMatchObject({ status: "released", renter: "not_requested" });
    expect(db.state.rentals[0].status).toBe("cancelled");
    expect(x.sms.length + x.emails.length).toBe(0);
  });
  test("no release without a review, and none once the renter picked up or paid", async () => {
    const db = fakeDb(lateSeed()); const x = io();
    expect(await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, x)).toMatchObject({ status: "blocked", code: "no_review" });
    const f = await flagged();
    f.db.state.rentals[0].stripe_subscription_id = "sub_1";
    expect(await lp.approveLatePickupRelease(f.db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, f.x)).toMatchObject({ status: "blocked", code: "paid_or_picked_up" });
    expect(f.db.state.rentals[0].status).toBe("reserved");
    expect(f.db.state.renter_reminder_sends[0].status).toBe("review");
    const g = await flagged();
    g.db.state.rentals[0].status = "active";
    expect(await lp.approveLatePickupRelease(g.db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, g.x)).toMatchObject({ status: "blocked", code: "not_reserved" });
    expect(f.x.sms.length + g.x.sms.length).toBe(0);
  });
  test("Keep Reservation closes the review with nothing changed; a later approval is refused", async () => {
    const { db, x } = await flagged();
    expect(await lp.keepLatePickupReservation(db, { rentalId: "r1", actor, decidedBy: "rep", note: "on the way" }, x)).toMatchObject({ status: "kept" });
    expect(db.state.renter_reminder_sends[0].status).toBe("kept");
    expect(db.state.rentals[0].status).toBe("reserved");
    expect(await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, x)).toMatchObject({ status: "blocked", code: "decided" });
    expect(await lp.latePickupReview(db, "r1")).toMatchObject({ status: "kept" });
  });
  test("automatic credit mode saves a credit after an approved release; the renter text does not mention it", async () => {
    const { db, x } = await flagged();
    await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, { ...x, now: at("2026-11-20T15:31:00Z"), creditPolicy: { mode: "auto", days: 90 } });
    expect(db.state.renter_credits).toHaveLength(1);
    expect(db.state.renter_credits[0]).toMatchObject({ application_id: "app1", source_payment_id: "p1", amount: 50, status: "available" });
    expect(Date.parse(db.state.renter_credits[0].expires_at) - Date.parse("2026-11-20T15:31:00Z")).toBe(90 * 86_400_000);
    expect(db.state.payments[0].notes).toMatch(/credit:next_rental:r1/);
    expect(x.sms[0].body).not.toMatch(/credit/i);
  });
  test("staff are texting the renter (staff-text pause): approved release sends no renter text", async () => {
    const { db, x } = await flagged({ bot_text_pauses: [{ phone_key: "5555550100", paused_until: "2026-11-21T15:00:00Z", cleared_at: null }] });
    const res = await lp.approveLatePickupRelease(db, { rentalId: "r1", actor, approvedBy: "x", notifyRenter: true }, { ...x, now: at("2026-11-20T15:31:00Z") });
    expect(res).toMatchObject({ status: "released", renter: "paused_staff_texting" });
    expect(x.sms.length + x.emails.length).toBe(0);
  });
  test("team alert table missing: held, nothing flagged", async () => {
    const db = fakeDb(lateSeed(), { missing: ["team_alert_sends"] }); const x = io();
    const { teamAlert, ...rest } = x;
    await lp.runLatePickups(db, { ...rest, gate: "send", now: at("2026-11-20T15:35:00Z") });
    expect(db.state.renter_reminder_sends).toHaveLength(0);
    expect(db.state.rentals[0].status).toBe("reserved");
  });
  test("no claim table: nothing flagged", async () => {
    const db = fakeDb(lateSeed(), { missing: ["renter_reminder_sends"] }); const x = io();
    const out = await lp.runLatePickups(db, { ...x, gate: "send", now: at("2026-11-20T15:35:00Z") });
    expect(out.ok).toBe(false);
    expect(db.state.rentals[0].status).toBe("reserved");
  });
  test("fee paid after booking: reservation marked held", async () => {
    const s = lateSeed(); s.rentals[0] = { ...s.rentals[0], reservation_deposit_required: true, reservation_deposit_status: "pending" };
    const db = fakeDb(s); const x = io();
    const out = await lp.runLatePickups(db, { ...x, gate: "off", now: at("2026-11-20T13:00:00Z") });
    expect(out.outcomes).toEqual([{ rental_id: "r1", status: "fee_hold" }]);
    expect(db.state.rentals[0].reservation_deposit_status).toBe("applied");
  });
  test("the job itself never cancels, keeps a fee or texts a renter", () => {
    const src = readFileSync("src/lib/late-pickup.server.ts", "utf8");
    const job = src.slice(src.indexOf("export async function runLatePickups"), src.indexOf("export type LateDecisionActor"));
    expect(job).not.toMatch(/status: "cancelled"/);
    expect(job).not.toMatch(/kept:late_pickup/);
    expect(job).not.toMatch(/sendRenterSms|sendRenterEmail/);
  });
  test("FLEET: release needs a named Manager/Owner approval and an explicit notify_renter", async () => {
    const KEY = "k".repeat(40);
    const req = (body: any, method = "POST") => new Request("https://x/api/public/fleet/late-pickup-review", { method, headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined });
    const { db, x } = await flagged();
    const deps = { ...x, admin: db, env: { FLEET_API_KEY: KEY }, now: at("2026-11-20T15:40:00Z") };
    const list = await (await lp.handleFleetLatePickupReview(req(null, "GET"), deps)).json();
    expect(list.reviews.map((r: any) => r.rental_id)).toEqual(["r1"]);
    expect(JSON.stringify(list)).not.toMatch(/5555550100/);
    expect((await lp.handleFleetLatePickupReview(req({ rental_id: "00000000-0000-4000-8000-000000000001", decision: "release", notify_renter: false }), deps)).status).toBe(400);
    const db2 = fakeDb(lateSeed({}, { id: "00000000-0000-4000-8000-000000000001" }));
    await lp.runLatePickups(db2, { ...x, gate: "send", now: at("2026-11-20T15:31:00Z") });
    const deps2 = { ...deps, admin: db2 };
    expect((await lp.handleFleetLatePickupReview(req({ rental_id: "00000000-0000-4000-8000-000000000001", decision: "release", approved_by: "Dolmar, FLEET chat 10:40 AM ET" }), deps2)).status).toBe(400);
    const ok = await lp.handleFleetLatePickupReview(req({ rental_id: "00000000-0000-4000-8000-000000000001", decision: "release", approved_by: "Dolmar, FLEET chat 10:40 AM ET", notify_renter: false }), deps2);
    expect(ok.status).toBe(200);
    expect(db2.state.rentals[0].status).toBe("cancelled");
    expect(x.sms.length).toBe(0);
  });
});
