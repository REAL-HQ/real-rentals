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
  function violates(table: string, row: Row, rows: Row[], self?: Row): string | null {
    if (table === "rentals" && HOLDING.includes(row.status) && rows.some((r) => r !== self && r.vehicle_id === row.vehicle_id && HOLDING.includes(r.status))) return "rentals_one_holding_per_vehicle_idx";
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
  return { from, state, conflicts };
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

describe("the text", () => {
  test("both variants: plain, Reservation Fee, signed Real Rentals, no dashes, no insurer, no plate", () => {
    const withCars = FTP.carTakenSms(1);
    const noCars = FTP.carTakenSms(0);
    const many = FTP.carTakenSms(3);
    expect(withCars).toBe("Real Rentals: Uh oh! Another driver beat you to it and paid the Reservation Fee first, so the car in your agreement is now reserved. But don't worry, we have another car available for you! If you still want to move forward and reserve it, just reply to this text and we'll send you an updated agreement. Don't let this one get away! Once the Reservation Fee is paid, we set up insurance in your name and schedule your pickup. Reply STOP to opt out.");
    expect(noCars).toBe("Real Rentals: Uh oh! Another driver beat you to it and paid the Reservation Fee first, so the car in your agreement is now reserved. We don't have another car open right now. If you still want to move forward, just reply to this text and we'll send you an updated agreement as soon as a car opens up. Be ready to move fast next time! Once the Reservation Fee is paid, we set up insurance in your name and schedule your pickup. Reply STOP to opt out.");
    expect(many).toContain("we have 3 other cars available for you!");
    expect(many).toContain("reserve one of them, just reply to this text");
    // Says someone else paid first and nothing about who; fits in 3 text segments (153 characters each).
    expect(withCars).toContain("Another driver beat you to it and paid the Reservation Fee first");
    for (const t of [withCars, noCars, many]) {
      expect(t.startsWith("Real Rentals:")).toBe(true);
      expect(t).toContain("Reservation Fee");
      expect(t).not.toMatch(/deposit|\u2014|\u2013|kill|GPS|tracker|Progressive|Geico|broker|TEST01/i);
      expect(t.length).toBeLessThanOrEqual(459);
    }
    expect(noCars).not.toContain("another car available");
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
    expect(sent[0].body).toBe(FTP.carTakenSms(0));
    const again = await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms });
    expect(again.queued).toBe(0);
    expect(db.state.car_taken_notice_jobs).toHaveLength(2);
    expect(sent).toHaveLength(2);
  });

  test("the other-car line appears when another car is Available", async () => {
    const db = fakeDb(world({ switchOn: true, extraCar: true }));
    db.state.rentals.push({ id: "r-a", vehicle_id: CAR, application_id: A, driver_id: UA, status: "pending_reservation" });
    const sent: any[] = [];
    await settleCarTaken(db, { vehicleId: CAR, winnerApplicationId: A, winnerRentalId: "r-a" }, { now: DAY, ...NO_STRIPE, sendSms: async (_a, m) => { sent.push(m); return true; } });
    expect(sent[0].body).toBe(FTP.carTakenSms(1));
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
    const out = await processCarTakenNotices(db, { now: morning, sendSms, gate: "send", countOtherCars: async () => 0 });
    expect(out.sent).toBe(2);
    expect(sent).toHaveLength(2);
    expect(db.state.car_taken_notice_jobs.every((j) => j.sent_at && j.body === FTP.carTakenSms(0))).toBe(true);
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

  test("Back Office > Automations has Car Taken Text, Off by default, with both texts", () => {
    const def = AUTOMATIONS.find((a) => a.key === FTP.CAR_TAKEN_AUTOMATION_KEY)!;
    expect(def.title).toBe("Car Taken Text");
    expect(isDefaultOff(def.key)).toBe(true);
    expect(def.smsPreviews?.map((p) => p.body)).toEqual([FTP.carTakenSms(1), FTP.carTakenSms(0)]);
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
