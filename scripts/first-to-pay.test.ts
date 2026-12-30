/**
 * First To Pay (Dolmar, Nov 29 2026, t842u): several agreements may be out on
 * one car; the first Reservation Fee wins; the others become Car Taken and
 * (switch on) get one text inside 8 AM to 9 PM ET. A late payer keeps a paid
 * fee and is flagged for staff, never given the car and never auto-refunded.
 * Run: bun test scripts/first-to-pay.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
delete process.env.STRIPE_SECRET_KEY;
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

const FTP = await import("../src/lib/first-to-pay");
const { settleCarTaken, processCarTakenNotices, carTakenRefusal } = await import("../src/lib/first-to-pay.server");
const { holdReservationForFee, chargeReservationFeeAfterSigning } = await import("../src/lib/reservation-fee.server");
const { flagReservationFeePaidWithoutHold } = await import("../src/lib/reservation-fee-hold.server");
const { assignableVehicles } = await import("../src/lib/fleet-assign.server");
const { createReservationCore } = await import("../src/lib/reservations.functions");
const { AUTOMATIONS, isDefaultOff } = await import("../src/lib/automation-catalog");
const { isBotOutreachKind } = await import("../src/lib/staff-text-pause.server");
const { staffReservationFeeLinkResult } = await import("../src/lib/reservation-fee");
const { hasOpenOrSignedAgreement } = await import("../src/lib/agreements.functions");

type Row = Record<string, any>;
let seq = 0;
const HOLDING = ["pending_reservation", "reserved", "on_hold", "active"];

/** Fake PostgREST with the two unique indexes this feature relies on. */
function fakeDb(seed: Record<string, Row[]> = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  const conflicts: string[] = [];
  const flags = { oldSourceCheck: false };
  function violates(table: string, row: Row, rows: Row[], self?: Row): string | null {
    if (table === "rentals" && HOLDING.includes(row.status) && rows.some((r) => r !== self && r.vehicle_id === row.vehicle_id && HOLDING.includes(r.status))) return "rentals_one_holding_per_vehicle_idx";
    if (table === "application_waitlist_holds" && !row.removed_at && rows.some((r) => r !== self && !r.removed_at && r.application_id === row.application_id)) return "application_waitlist_holds_one_active";
    if (table === "waitlist_car_available_jobs" && rows.some((r) => r !== self && r.application_id === row.application_id && r.opening_key === row.opening_key)) return "waitlist_car_available_jobs_one_per_opening";
    if (table === "car_taken_notice_jobs" && rows.some((r) => r !== self && r.agreement_id === row.agreement_id)) return "car_taken_notice_jobs_one_per_agreement";
    return null;
  }
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let payload: any = null;
    let single = false;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: Row) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      upsert: (r: Row) => { op = "insert"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      lte: (c: string, v: any) => { f.push((r) => String(r[c]) <= String(v)); return q; },
      gte: (c: string, v: any) => { f.push((r) => String(r[c]) >= String(v)); return q; },
      limit: () => q,
      order: () => q,
      maybeSingle: () => { single = true; return q; },
      single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table];
      if (op === "insert") {
        const row = { id: payload.id ?? `${table}-${++seq}`, ...payload };
        if (table === "application_waitlist_holds" && flags.oldSourceCheck && !["manual", "auto_capacity"].includes(row.source ?? "manual")) {
          return { data: null, error: { code: "23514", message: 'new row for relation "application_waitlist_holds" violates check constraint "application_waitlist_holds_source_check"' } };
        }
        const bad = violates(table, row, rows);
        if (bad) { conflicts.push(bad); return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "${bad}"` } }; }
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      const m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") {
        for (const r of m) {
          const next = { ...r, ...payload };
          const bad = violates(table, next, rows, r);
          if (bad) { conflicts.push(bad); return { data: null, error: { code: "23505", message: bad } }; }
        }
        for (const r of m) Object.assign(r, payload);
        return { data: m.map((r) => ({ ...r })), error: null };
      }
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state, conflicts, flags };
}

const CAR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAR2 = "abababab-abab-4bab-8bab-abababababab";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const UA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const UB = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1";
const UC = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const SENT = "2026-11-28T15:00:00.000Z";
const DAY = new Date("2026-11-29T17:00:00.000Z"); // 12 PM ET
const NIGHT = new Date("2026-11-30T03:30:00.000Z"); // 10:30 PM ET Nov 29
const NEXT_8AM = "2026-11-30T13:00:00.000Z"; // 8 AM ET Nov 30
const PREP = JSON.stringify({ reservation: { mode: "required", amount: 50 } });

function world(opts: { switchOn?: boolean; extraCar?: boolean; paid?: string[] } = {}) {
  const paid = new Set(opts.paid ?? []);
  const app = (id: string, user: string, name: string, phone: string) => ({ id, status: "approved", user_id: user, full_name: name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, phone, sms_consent: true, vehicle_id: CAR, deleted_at: null, weekly_rent: 350 });
  const ag = (id: string, appId: string) => ({ id, application_id: appId, vehicle_id: CAR, rental_id: null, status: "signed", sent_at: SENT, created_at: SENT, signed_at: SENT, voided_at: null, body: "Reservation Fee $50", merge_data: { _prep: PREP }, metadata: { reservation_fee_checkout: { session_id: `cs_${id}`, payment_id: `pay-${id}`, url: "https://checkout.stripe.com/x", created_at: SENT } } });
  const fee = (id: string, appId: string) => ({ id: `pay-${id}`, driver_id: appId, vehicle_id: CAR, type: "reservation", reason: "reservation_fee", status: paid.has(appId) ? "paid" : "unpaid", amount: 50, notes: `reservation_fee:${id}`, rental_id: null, refunded_amount: 0, created_at: SENT });
  return {
    applications: [app(A, UA, "Alex Rivera", "8135550101"), app(B, UB, "Bea Long", "8135550102"), app(C, UC, "Cy Moss", "8135550103")],
    vehicles: [
      { id: CAR, status: "available", archived_at: null, weekly_rate: 350, deposit: 0, year: 2019, make: "Ford", model: "Fusion", license_plate: "TEST01", vin: "3FA6P0H71KR000000", created_at: "2026-10-01T00:00:00Z" },
      ...(opts.extraCar ? [{ id: CAR2, status: "available", archived_at: null, weekly_rate: 350, deposit: 0, year: 2020, make: "Toyota", model: "Camry", license_plate: "TEST02", vin: "4T1B11HK0LU000000", created_at: "2026-10-02T00:00:00Z" }] : []),
    ],
    agreements: [ag("agA", A), ag("agB", B), ag("agC", C)],
    payments: [fee("agA", A), fee("agB", B), fee("agC", C)],
    rentals: [] as Row[],
    documents: [] as Row[],
    car_taken_notice_jobs: [] as Row[],
    app_settings: [
      { key: "reservation_fee_auto", value: { enabled: true, amount: 50 } },
      { key: "automation_controls", value: { off: { booking_login_email: { at: "x", by: null } }, on: opts.switchOn ? { car_taken_notice: { at: "x", by: null } } : {} } },
    ],
    audit_log: [] as Row[],
    notifications: [] as Row[],
  };
}

const NO_STRIPE = { stripe: null } as const;
const nameOf = (db: any, id: string) => db.state.applications.find((a: any) => a.id === id)?.full_name ?? null;

describe("the text", () => {
  test("Dolmar's approved Car Taken text (Dec 29 2026): first name, first come first served, no position, STOP line", () => {
    const named = FTP.carTakenSms("Bea Hart");
    const none = FTP.carTakenSms(null);
    expect(named).toBe("Hi Bea, it's Real Rentals. Sorry, the car you applied for was just rented by someone else. Good news: we're adding more cars and SUVs soon. If you're still interested, we'll keep you on our waitlist and text you when one is ready. It's first come, first served, so the first approved renter to sign and pay the $50 reservation fee gets it, and that fee goes toward your first week's rent. Reply STOP to opt out.");
    expect(none.startsWith("Hi there, it's Real Rentals.")).toBe(true);
    for (const t of [named, none]) {
      expect(t).not.toMatch(/deposit|\u2014|kill|GPS|tracker|Progressive|Geico|broker|TEST01|autopay|card on file|#\s?\d|first in line|waitlist order/i);
      expect(t.endsWith("Reply STOP to opt out.")).toBe(true);
    }
  });
});

describe("guards no longer force a void", () => {
  test("FLEET can assign a car another Approved applicant already has on an agreement", async () => {
    const db = fakeDb(world());
    const cars = await assignableVehicles(db, { exceptApplicationId: C });
    expect(cars.map((c: any) => c.vehicle_id)).toContain(CAR);
  });

  test("a car with a holding rental is still not assignable", async () => {
    const db = fakeDb(world());
    db.state.rentals.push({ id: "r1", vehicle_id: CAR, application_id: A, status: "pending_reservation" });
    expect((await assignableVehicles(db)).map((c: any) => c.vehicle_id)).not.toContain(CAR);
  });

  test("staff cannot Reserve the car for someone unpaid while other agreements are out on it", async () => {
    const db = fakeDb(world());
    await expect(createReservationCore(db as any, { applicationId: A, vehicleId: CAR, pickupDate: "2026-12-02", pickupTime: "10:00", pickupLocation: "3500 E Hillsborough Ave, Tampa, FL" }))
      .rejects.toThrow(FTP.OTHER_AGREEMENTS_OUT_MESSAGE);
  });
});

describe("race: two payments at the same moment", () => {
  test("exactly one wins; the other gets no car and its paid fee is flagged, not refunded", async () => {
    const db = fakeDb(world({ paid: [A, B] }));
    const [ra, rb] = await Promise.all([
      holdReservationForFee(db, A, { id: "pay-agA", amount: 50 }),
      holdReservationForFee(db, B, { id: "pay-agB", amount: 50 }),
    ]);
    const holding = db.state.rentals.filter((r) => r.vehicle_id === CAR && HOLDING.includes(r.status));
    expect(holding).toHaveLength(1);
    expect([ra, rb].filter(Boolean)).toHaveLength(1);
    const winner = ra ? A : B;
    const loser = ra ? B : A;
    expect(holding[0].application_id).toBe(winner);

    const notes: any[] = [];
    const flagged = await flagReservationFeePaidWithoutHold(db, loser, { id: loser === A ? "pay-agA" : "pay-agB", amount: 50 }, async (_a, n) => { notes.push(n); });
    expect(flagged.flagged).toBe(true);
    const loserFee = db.state.payments.find((p) => p.driver_id === loser)!;
    expect(loserFee.status).toBe("paid");
    expect(loserFee.refunded_amount).toBe(0);
    expect(notes[0].title).toBe("Reservation Fee Paid After Car Taken");
    expect(notes[0].body).toContain("nothing was refunded");
    expect(db.state.audit_log.some((r) => r.action === "reservation_fee.paid_without_hold" && r.metadata.reason === "car_taken")).toBe(true);
  });

  test("the database guard is what decides when both get past the app checks", async () => {
    const db = fakeDb(world({ paid: [A, B] }));
    // B's insurance card is on file, so B's hold is Reserved while A's is Pending:
    // the old per-status indexes would let both in; the holding index does not.
    db.state.documents.push({ id: "d1", driver_id: B, category: "insurance", label: "Insurance ID Card", is_current: true, review_status: "pending" });
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const ins = await db.from("rentals").insert({ vehicle_id: CAR, application_id: B, driver_id: UB, status: "reserved" }).select("id").single();
    expect(ins.error?.code).toBe("23505");
    expect(db.conflicts).toContain("rentals_one_holding_per_vehicle_idx");
  });
});

describe("after the winner pays", () => {
  test("others are marked Car Taken (not voided), freed, links turned off; switch Off queues no text", async () => {
    const db = fakeDb(world({ paid: [A] }));
    const rid = await holdReservationForFee(db, A, { id: "pay-agA", amount: 50 });
    expect(rid).toBeTruthy();
    for (const id of ["agB", "agC"]) {
      const ag = db.state.agreements.find((a) => a.id === id)!;
      expect(ag.status).toBe("signed");
      expect(FTP.carTakenMark(ag)).toMatchObject({ vehicle_id: CAR, winner_application_id: A, winner_rental_id: rid });
    }
    expect(FTP.isCarTaken(db.state.agreements.find((a) => a.id === "agA"))).toBe(false);
    expect(db.state.applications.find((a) => a.id === B)!.vehicle_id).toBeNull();
    expect(db.state.applications.find((a) => a.id === A)!.vehicle_id).toBe(CAR);
    expect(db.state.payments.find((p) => p.id === "pay-agB")!.status).toBe("expired");
    expect(db.state.car_taken_notice_jobs).toHaveLength(0);
    expect(db.state.audit_log.filter((r) => r.action === "agreement.car_taken")).toHaveLength(2);
  });

  test("switch On queues one text per holder; a re-run queues nothing twice", async () => {
    const db = fakeDb(world({ switchOn: true }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const sent: any[] = [];
    const sendSms = async (_a: any, m: any) => { sent.push(m); return true; };
    const first = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms });
    expect(first.marked.sort()).toEqual(["agB", "agC"]);
    expect(first.queued).toBe(2);
    expect(db.state.car_taken_notice_jobs).toHaveLength(2);
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toBe(FTP.carTakenSms(nameOf(db, sent[0].applicationId)));
    const again = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms });
    expect(again.queued).toBe(0);
    expect(db.state.car_taken_notice_jobs).toHaveLength(2);
    expect(sent).toHaveLength(2);
  });

  test("the Car Taken text never names another car or plate", async () => {
    const db = fakeDb(world({ switchOn: true, extraCar: true }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const sent: any[] = [];
    await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms: async (_a, m) => { sent.push(m); return true; } });
    expect(sent[0].body).toBe(FTP.carTakenSms(nameOf(db, sent[0].applicationId)));
    expect(sent[0].body).not.toContain("TEST02");
  });

  test("no text for someone without consent or who already paid", async () => {
    const db = fakeDb(world({ switchOn: true, paid: [C] }));
    db.state.applications.find((a) => a.id === B)!.sms_consent = false;
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const r = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendNow: false });
    expect(r.queued).toBe(0);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(["fee_paid", "no_sms_consent"]);
    expect(db.state.payments.find((p) => p.id === "pay-agC")!.status).toBe("paid");
  });

  test("an open Checkout is expired; a completed one is left for the webhook", async () => {
    const db = fakeDb(world({ switchOn: true }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const expired: string[] = [];
    const stripe = { checkout: { sessions: { retrieve: async (id: string) => ({ status: id === "cs_agC" ? "complete" : "open" }), expire: async (id: string) => { expired.push(id); return {}; } } } };
    const r = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, stripe, sendNow: false });
    expect(expired).toEqual(["cs_agB"]);
    expect(db.state.payments.find((p) => p.id === "pay-agC")!.status).toBe("unpaid");
    expect(r.skipped.find((s) => s.agreementId === "agC")?.reason).toBe("fee_paid");
  });

  test("a car that is not held by the named winner settles nothing", async () => {
    const db = fakeDb(world({ switchOn: true }));
    const r = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: null }, { now: DAY, ...NO_STRIPE });
    expect(r.marked).toEqual([]);
    expect(db.state.agreements.every((a) => !FTP.isCarTaken(a))).toBe(true);
  });
});

describe("send window", () => {
  test("after 9 PM ET the text is held until 8 AM ET, then sent once", async () => {
    const db = fakeDb(world({ switchOn: true }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const sent: any[] = [];
    const sendSms = async (_a: any, m: any) => { sent.push(m); return true; };
    await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: NIGHT, ...NO_STRIPE, sendSms });
    expect(sent).toHaveLength(0);
    expect(db.state.car_taken_notice_jobs.map((j) => j.scheduled_for)).toEqual([NEXT_8AM, NEXT_8AM]);

    const late = await processCarTakenNotices(db, { now: NIGHT, sendSms, gate: "send" });
    expect(late.sent).toBe(0);
    const morning = new Date("2026-11-30T13:05:00.000Z");
    const out = await processCarTakenNotices(db, { now: morning, sendSms, gate: "send" });
    expect(out.sent).toBe(2);
    expect(sent).toHaveLength(2);
    expect(db.state.car_taken_notice_jobs.every((j) => j.sent_at && j.body === FTP.carTakenSms(nameOf(db, j.application_id)))).toBe(true);
    const twice = await processCarTakenNotices(db, { now: morning, sendSms, gate: "send" });
    expect(twice.sent).toBe(0);
  });

  test("a due job found outside hours is moved to 8 AM, not sent", async () => {
    const db = fakeDb({ car_taken_notice_jobs: [{ id: "j1", agreement_id: "agB", application_id: B, vehicle_id: CAR, scheduled_for: "2026-11-29T20:00:00.000Z", sent_at: null, cancelled_at: null }] });
    const early = new Date("2026-11-30T11:00:00.000Z"); // 6 AM ET
    const sent: any[] = [];
    const out = await processCarTakenNotices(db, { now: early, gate: "send", sendSms: async (_a, m) => { sent.push(m); return true; } });
    expect(out.deferred).toBe(1);
    expect(sent).toHaveLength(0);
    expect(db.state.car_taken_notice_jobs[0].scheduled_for).toBe(NEXT_8AM);
  });

  test("switch Off at send time sends nothing", async () => {
    const db = fakeDb({ car_taken_notice_jobs: [{ id: "j1", agreement_id: "agB", application_id: B, vehicle_id: CAR, scheduled_for: SENT, sent_at: null, cancelled_at: null }] });
    const out = await processCarTakenNotices(db, { now: DAY, gate: "off", sendSms: async () => { throw new Error("sent while off"); } });
    expect(out.sent).toBe(0);
    expect(db.state.car_taken_notice_jobs[0].sent_at).toBeNull();
  });
});

describe("a Car Taken agreement cannot collect a fee or be signed", () => {
  test("no Reservation Fee link once the car is held by someone else", async () => {
    const db = fakeDb(world({ paid: [A] }));
    await holdReservationForFee(db, A, { id: "pay-agA", amount: 50 });
    const before = db.state.payments.length;
    const out = await chargeReservationFeeAfterSigning(db, "agB", { stripe: null });
    expect(out.status).toBe("car_taken");
    expect(staffReservationFeeLinkResult(out)).toEqual({ ok: false, message: FTP.CAR_TAKEN_FEE_MESSAGE });
    expect(db.state.payments.length).toBe(before);
    expect(await carTakenRefusal(db, db.state.agreements.find((a) => a.id === "agA")!)).toBeNull();
  });

  test("a Car Taken applicant can be sent an updated agreement; no sign reminders or resends", async () => {
    const db = fakeDb(world({ paid: [A] }));
    expect(await hasOpenOrSignedAgreement(db, B)).toBe(true);
    await holdReservationForFee(db, A, { id: "pay-agA", amount: 50 });
    expect(await hasOpenOrSignedAgreement(db, B)).toBe(false);
    expect(await hasOpenOrSignedAgreement(db, A)).toBe(true);
    expect(readFileSync("src/lib/renter-reminders.server.ts", "utf8")).toContain("if (a.metadata?.car_taken) continue;");
    expect(readFileSync("src/lib/fleet-resend-link.server.ts", "utf8")).toContain('status: "car_taken"');
  });

  test("sign handlers refuse a Car Taken agreement; FLEET link returns 409", () => {
    const src = readFileSync("src/lib/agreements.functions.ts", "utf8");
    expect(src.match(/await refuseCarTaken\(/g)?.length).toBe(2);
    expect(src).toContain('fee.status === "car_taken"');
    expect(readFileSync("src/lib/fleet-reservation-fee-link.server.ts", "utf8")).toContain('link.status === "car_taken" ? 409');
    expect(FTP.CAR_TAKEN_SIGN_MESSAGE).not.toMatch(/\u2014|deposit/);
  });
});

describe("staff view and switch", () => {
  test("Same Car summary shows the winner, Car Taken and dates like Dec 24, 2026", () => {
    const s = FTP.summarizeSameCar({
      agreements: [
        { id: "agA", application_id: A, vehicle_id: CAR, status: "signed", sent_at: SENT, rental_id: null, metadata: {} },
        { id: "agB", application_id: B, vehicle_id: CAR, status: "viewed", sent_at: "2026-11-28T16:00:00Z", rental_id: null, metadata: { car_taken: { at: SENT, vehicle_id: CAR } } },
        { id: "agC", application_id: C, vehicle_id: CAR, status: "sent", sent_at: "2026-11-28T17:00:00Z", rental_id: null, metadata: {} },
        { id: "old", application_id: "x", vehicle_id: CAR, status: "signed", sent_at: "2026-06-01T00:00:00Z", rental_id: "r-old", metadata: {} },
        { id: "amend", application_id: A, vehicle_id: CAR, status: "sent", sent_at: SENT, rental_id: null, metadata: { amendment: { kind: "rate" } } },
      ],
      names: { [A]: "Alex Rivera", [B]: "Bea Long", [C]: "Cy Moss" },
      winnerApplicationId: A,
      now: DAY,
    });
    expect(s.show).toBe(true);
    expect(s.count).toBe(3);
    expect(s.rows.map((r) => [r.name, r.state])).toEqual([["Alex Rivera", "Won"], ["Bea Long", "Car Taken"], ["Cy Moss", "Sent"]]);
    expect(s.rows[0].sentLabel).toBe("Nov 28, 2026");
    expect(FTP.summarizeSameCar({ agreements: [{ id: "x", application_id: A, vehicle_id: CAR, status: "sent", sent_at: SENT, metadata: {} }], names: {}, winnerApplicationId: null, now: DAY }).show).toBe(false);
  });

  test("Back Office > Automations has Car Taken Text, Off by default, with name and no-name previews", () => {
    const def = AUTOMATIONS.find((a) => a.key === FTP.CAR_TAKEN_AUTOMATION_KEY)!;
    expect(def.title).toBe("Car Taken Text");
    expect(isDefaultOff(def.key)).toBe(true);
    expect(def.smsPreviews?.map((p) => p.body)).toEqual([FTP.carTakenSms("Jordan Smith"), FTP.carTakenSms(null)]);
    expect(isBotOutreachKind(FTP.CAR_TAKEN_SMS_KIND)).toBe(true);
    expect(readFileSync("src/routes/api/public/cron/automations.ts", "utf8")).toContain("processCarTakenNotices");
    expect(readFileSync("src/components/admin/AutomationsCatalog.tsx", "utf8")).toContain("data-sms-preview");
  });

  test("migration drops the one-applicant-per-car index and adds the holding index and queue", () => {
    const sql = readFileSync("supabase/migrations/20261129220000_first_to_pay_reservations.sql", "utf8");
    expect(sql).toContain("DROP INDEX IF EXISTS public.applications_one_approved_per_vehicle");
    expect(sql).toContain("rentals_one_holding_per_vehicle_idx");
    expect(sql).toContain("car_taken_notice_jobs_one_per_agreement");
  });
});

// ---- Car Taken waitlist follow-up (Dolmar, Dec 29 2026) ----------------------
const WT = await import("../src/lib/waitlist-texts");
const FC = await import("../src/lib/fleet-capacity");
const { queueCarAvailableTexts, processCarAvailableTexts } = await import("../src/lib/fleet-capacity.server");

describe("waitlist text templates", () => {
  test("fills {First Name} with the first name, or Hi there with none", () => {
    expect(WT.fillWaitlistText(WT.CAR_TAKEN_TEXT_DEFAULT, "  Selena Levene-Burke ")).toMatch(/^Hi Selena, it's Real Rentals\. Sorry/);
    expect(WT.fillWaitlistText(WT.CAR_TAKEN_TEXT_DEFAULT, "")).toMatch(/^Hi there, it's Real Rentals\. Sorry/);
    expect(WT.fillWaitlistText(WT.CAR_TAKEN_TEXT_DEFAULT, null)).toMatch(/^Hi there, it's Real Rentals\./);
    expect(WT.fillWaitlistText(WT.CAR_AVAILABLE_TEXT_DEFAULT, "Tim Lawrence")).toBe("Hi Tim, it's Real Rentals. Good news: a car just opened up! It's first come, first served, so the first approved renter to sign and pay the $50 reservation fee gets it, and that fee goes toward your first week's rent. Reply here if you're still interested and we'll send your agreement. Reply STOP to opt out.");
  });
  test("a saved template is used; a bad one falls back to the default", () => {
    const saved = "Hi {First Name}, it's Real Rentals. That car is gone, sorry. Reply STOP to opt out.";
    expect(FTP.carTakenSms("Anis Denden", saved)).toBe("Hi Anis, it's Real Rentals. That car is gone, sorry. Reply STOP to opt out.");
    expect(FTP.carTakenSms("Anis Denden", "You're #2 in line. Reply STOP to opt out.")).toBe(FTP.carTakenSms("Anis Denden"));
    expect(WT.mergeWaitlistTextTemplates({ carTaken: saved, carAvailable: "no stop line" })).toEqual({ carTaken: saved, carAvailable: WT.CAR_AVAILABLE_TEXT_DEFAULT });
  });
  test("save rules refuse a position, autopay, an em dash, a missing STOP line or an unknown token", () => {
    expect(WT.waitlistTextProblem(WT.CAR_TAKEN_TEXT_DEFAULT)).toBeNull();
    expect(WT.waitlistTextProblem(WT.CAR_AVAILABLE_TEXT_DEFAULT)).toBeNull();
    expect(WT.waitlistTextProblem("You're #3. Reply STOP to opt out.")).toMatch(/position/);
    expect(WT.waitlistTextProblem("You're first in line. Reply STOP to opt out.")).toMatch(/position/);
    expect(WT.waitlistTextProblem("Autopay is on. Reply STOP to opt out.")).toMatch(/autopay/);
    expect(WT.waitlistTextProblem("Hi \u2014 there. Reply STOP to opt out.")).toMatch(/em dash/);
    expect(WT.waitlistTextProblem("Hi there.")).toMatch(/STOP/);
    expect(WT.waitlistTextProblem("Hi {first_name}. Reply STOP to opt out.")).toMatch(/Unknown token/);
  });
  test("processCarTakenNotices uses the saved Car Taken template with the first name", async () => {
    const db = fakeDb(world({ switchOn: true }));
    db.state.app_settings.push({ key: WT.WAITLIST_TEXT_TEMPLATES_KEY, value: { carTaken: "Hi {First Name}, it's Real Rentals. Custom. Reply STOP to opt out." } });
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const sent: any[] = [];
    await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms: async (_a, m) => { sent.push(m); return true; } });
    expect(sent.map((m) => m.body).sort()).toEqual(["Hi Bea, it's Real Rentals. Custom. Reply STOP to opt out.", "Hi Cy, it's Real Rentals. Custom. Reply STOP to opt out."]);
  });
});

describe("Car Taken applicants join the waitlist", () => {
  test("each loser gets one car_taken hold, stays Approved, no joined notice; a re-run adds nothing", async () => {
    const db = fakeDb(world({ switchOn: false }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const r = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE });
    expect(r.waitlisted.sort()).toEqual([B, C]);
    const holds = db.state.application_waitlist_holds;
    expect(holds.map((h) => [h.application_id, h.source, h.added_by ?? null]).sort()).toEqual([[B, "car_taken", null], [C, "car_taken", null]]);
    expect(holds.some((h) => h.application_id === A)).toBe(false);
    expect(db.state.applications.filter((a) => a.id !== A).every((a) => a.status === "approved")).toBe(true);
    expect(db.state.waitlist_notice_jobs ?? []).toHaveLength(0);
    const again = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE });
    expect(again.waitlisted).toEqual([]);
    expect(db.state.application_waitlist_holds).toHaveLength(2);
  });
  test("an open hold or a holding rental is never doubled", async () => {
    const db = fakeDb(world({ switchOn: false }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    db.state.application_waitlist_holds = [{ id: "h-b", application_id: B, source: "manual", added_by: UA, removed_at: null }];
    db.state.rentals.push({ id: "r-c", vehicle_id: CAR2, application_id: C, driver_id: UC, status: "reserved" });
    const out = await (await import("../src/lib/first-to-pay.server")).enrollCarTakenWaitlist(db, B, DAY);
    expect(out).toBe("already_held");
    expect(await (await import("../src/lib/first-to-pay.server")).enrollCarTakenWaitlist(db, C, DAY)).toBe("renting");
    expect(db.state.application_waitlist_holds).toHaveLength(1);
  });
  test("before the migration the CHECK refuses car_taken: logged, falls back to auto_capacity", async () => {
    const db = fakeDb(world({ switchOn: false }));
    db.flags.oldSourceCheck = true;
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const r = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE });
    expect(r.waitlisted.sort()).toEqual([B, C]);
    expect(db.state.application_waitlist_holds.every((h) => h.source === "auto_capacity")).toBe(true);
  });
});

describe("Car Available text to the waitlist", () => {
  const ON = { switchOn: false };
  function wl() {
    const db = fakeDb(world(ON));
    db.state.application_waitlist_holds = [
      { id: "h-b", application_id: B, source: "car_taken", added_by: null, removed_at: null },
      { id: "h-c", application_id: C, source: "auto_capacity", added_by: null, removed_at: null },
      { id: "h-a", application_id: A, source: "manual", added_by: UA, removed_at: "2026-11-01T00:00:00Z", removed_by: UA },
    ];
    db.state.waitlist_car_available_jobs = [];
    return db;
  }
  test("switch is a new Automations card, Off by default, with no-position previews", () => {
    const def = AUTOMATIONS.find((a) => a.key === FC.WAITLIST_CAR_AVAILABLE_AUTOMATION_KEY)!;
    expect(def.title).toBe("Waitlist Car Available Text");
    expect(isDefaultOff(def.key)).toBe(true);
    expect(def.smsPreviews?.map((p) => p.body)).toEqual([WT.fillWaitlistText(WT.CAR_AVAILABLE_TEXT_DEFAULT, "Jordan Smith"), WT.fillWaitlistText(WT.CAR_AVAILABLE_TEXT_DEFAULT, null)]);
    expect(isBotOutreachKind(FC.WAITLIST_CAR_AVAILABLE_SMS_KIND)).toBe(true);
    expect(readFileSync("src/routes/api/public/cron/automations.ts", "utf8")).toContain("processCarAvailableTexts");
  });
  test("switch Off: nothing queued or sent", async () => {
    const db = wl();
    const out = await queueCarAvailableTexts(db, { openingKey: "car:1", now: DAY, gate: "off", sendSms: async () => { throw new Error("sent while off"); } });
    expect(out.queued).toBe(0);
    expect(db.state.waitlist_car_available_jobs).toHaveLength(0);
    const p = await processCarAvailableTexts(db, { now: DAY, gate: "off" });
    expect(p.sent).toBe(0);
  });
  test("everyone with an open hold gets one text at once; the same opening never resends", async () => {
    const db = wl();
    const sent: any[] = [];
    const sendSms = async (_a: any, m: any) => { sent.push(m); return true; };
    const first = await queueCarAvailableTexts(db, { openingKey: "car:1", vehicleId: CAR, now: DAY, gate: "send", sendSms });
    expect(first.queued).toBe(2);
    expect(sent.map((m) => m.applicationId).sort()).toEqual([B, C]);
    expect(sent.find((m) => m.applicationId === B).body).toBe(WT.fillWaitlistText(WT.CAR_AVAILABLE_TEXT_DEFAULT, "Bea Long"));
    const again = await queueCarAvailableTexts(db, { openingKey: "car:1", vehicleId: CAR, now: DAY, gate: "send", sendSms });
    expect(again.queued).toBe(0);
    expect(again.skipped.map((x) => x.reason)).toEqual(["already_queued", "already_queued"]);
    expect(await processCarAvailableTexts(db, { now: DAY, gate: "send", sendSms })).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(2);
    for (const m of sent) expect(m.body).not.toMatch(/#\s?\d|first in line|waitlist order|position/i);
  });
  test("no consent or already renting is skipped; at night it waits for 8 AM ET", async () => {
    const db = wl();
    db.state.applications.find((a) => a.id === B)!.sms_consent = false;
    const sent: any[] = [];
    const sendSms = async (_a: any, m: any) => { sent.push(m); return true; };
    const out = await queueCarAvailableTexts(db, { openingKey: "car:2", now: NIGHT, gate: "send", sendSms });
    expect(out.skipped.map((x) => x.reason)).toEqual(["no_sms_consent"]);
    expect(sent).toHaveLength(0);
    expect(db.state.waitlist_car_available_jobs.map((j) => j.scheduled_for)).toEqual([NEXT_8AM]);
    const morning = new Date("2026-11-30T13:05:00.000Z");
    expect((await processCarAvailableTexts(db, { now: morning, gate: "send", sendSms })).sent).toBe(1);
    db.state.rentals.push({ id: "r-c", vehicle_id: CAR, application_id: C, driver_id: UC, status: "active" });
    const next = await queueCarAvailableTexts(db, { openingKey: "car:3", now: DAY, gate: "send", sendSms });
    expect(next.skipped.map((x) => x.reason).sort()).toEqual(["no_sms_consent", "renting"]);
  });
  test("missing table (migration not applied) queues nothing and does not throw", async () => {
    const db = wl();
    const real = db.from;
    (db as any).from = (t: string) => t === "waitlist_car_available_jobs"
      ? { insert: () => Promise.resolve({ data: null, error: { code: "42P01", message: 'relation "waitlist_car_available_jobs" does not exist' } }) }
      : real(t);
    const out = await queueCarAvailableTexts(db, { openingKey: "car:4", now: DAY, gate: "send", sendSms: async () => true });
    expect(out.queued).toBe(0);
    expect(out.skipped.every((x) => x.reason === "migration_missing")).toBe(true);
  });
});

describe("first come, first served everywhere", () => {
  test("no renter text, preview or card note gives a waitlist position", () => {
    const texts = [
      WT.CAR_TAKEN_TEXT_DEFAULT, WT.CAR_AVAILABLE_TEXT_DEFAULT,
      FTP.carTakenSms("Jordan Smith"), FTP.carTakenSms(null),
      FC.waitlistJoinedSms(4), FC.waitlistJoinedPlain(4),
      FC.waitlistJoinedEmailHtml({ fullName: "Jo Ann", position: 4, companyPhone: "x" }).html.replace(/<[^>]+>/g, " ").replace(/&#\d+;/g, "'"),
      ...AUTOMATIONS.flatMap((a) => (a.smsPreviews ?? []).map((p) => p.body)),
    ];
    for (const t of texts) expect(t).not.toMatch(/#\s?\d|first in line|waitlist order|spot number/i);
    for (const key of ["car_taken_notice", "waitlist_joined_notice", "waitlist_car_available"]) {
      const def = AUTOMATIONS.find((a) => a.key === key)!;
      expect(def.note ?? "").not.toMatch(/spot number|#\s?\d|waitlist order/i);
    }
    expect(FC.vehicleAvailableAlertCopy({ vehicleLabel: "Car", count: 2, waitlist: [{ position: 1, name: "A B" }, { position: 2, name: "C D" }] }).lines.join(" ")).not.toMatch(/#\d/);
  });
});
