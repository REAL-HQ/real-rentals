/**
 * Multi-assign until paid (Dolmar, Dec 26 2026): the same available car may be
 * assigned to several approved applicants, each may get an agreement, and the
 * car locks only when the first renter signs AND pays the $50 Reservation Fee.
 *   1. Signing alone never voids or expires the other agreements on the car.
 *   2. Signing submit checks the live hold (not only the Car Taken mark).
 *   3. The signing page shows Car No Longer Available for a car someone paid for.
 *   4. Admin and FLEET send-agreement refuse a paid-reserved car (409 car_taken).
 *   5. Staff vehicle assignment refuses only a paid-reserved or rented car.
 * Run: bun test scripts/multi-assign-until-paid.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
delete process.env.STRIPE_SECRET_KEY;
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

const RVA = await import("../src/lib/rented-vehicle-agreements");
const RVAS = await import("../src/lib/rented-vehicle-agreements.server");
const { signingCarTaken } = await import("../src/lib/agreements.functions");
const { carTakenRefusal } = await import("../src/lib/first-to-pay.server");
const { assignableVehicles } = await import("../src/lib/fleet-assign.server");
const FTP = await import("../src/lib/first-to-pay");
const fleetSend = await import("../src/lib/fleet-agreement.server");

type Row = Record<string, any>;
let seq = 0;
const HOLDING = ["pending_reservation", "reserved", "on_hold", "active"];

/** Fake PostgREST (same shape as scripts/first-to-pay.test.ts) with the one-hold-per-car index. */
function fakeDb(seed: Record<string, Row[]> = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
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
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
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
        if (table === "rentals" && HOLDING.includes(row.status) && rows.some((r) => r.vehicle_id === row.vehicle_id && HOLDING.includes(r.status))) {
          return { data: null, error: { code: "23505", message: "rentals_one_holding_per_vehicle_idx" } };
        }
        rows.push(row);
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

const CAR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const SENT = "2026-12-26T15:00:00.000Z";

/** One available car assigned to three approved applicants, each with an agreement out. */
function world() {
  const app = (id: string) => ({ id, status: "approved", vehicle_id: CAR, deleted_at: null, weekly_rent: 350 });
  const ag = (id: string, appId: string, status = "sent") => ({ id, application_id: appId, vehicle_id: CAR, rental_id: null, source: null, status, sent_at: SENT, created_at: SENT, signed_at: status === "signed" ? SENT : null, voided_at: null, token_expires_at: null, metadata: {} });
  return {
    applications: [app(A), app(B), app(C)],
    vehicles: [{ id: CAR, status: "available", archived_at: null, weekly_rate: 350, deposit: 0, year: 2019, make: "Ford", model: "Fusion", license_plate: "TEST01", vin: "3FA6P0H71KR000000", created_at: "2026-10-01T00:00:00Z" }],
    agreements: [ag("agA", A), ag("agB", B), ag("agC", C)],
    rentals: [] as Row[],
  };
}
const ag = (db: any, id: string) => db.state.agreements.find((r: Row) => r.id === id);
/** B signs and pays: the Reservation Fee hold inserts B's holding rental. */
function bPays(db: any, status = "pending_reservation") {
  ag(db, "agB").status = "signed";
  db.state.rentals.push({ id: "rB", application_id: B, vehicle_id: CAR, status });
}

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
function fnBody(file: string, name: string): string {
  const s = src(file);
  const at = s.indexOf(name);
  expect(at).toBeGreaterThan(-1);
  return s.slice(at, at + 6000);
}

describe("1. signing alone never kicks out the other assigned applicants", () => {
  test("completeSigning no longer expires competing agreements on sign", () => {
    const esign = src("src/lib/esign.server.ts");
    expect(esign).not.toContain("expireCompetingUnsignedAgreements");
    expect(esign).not.toContain("another renter signed the rental agreement");
  });
  test("competing agreements are still handled when the car is paid (First To Pay) or goes out on rent", () => {
    expect(src("src/lib/rentals.functions.ts")).toContain("expireCompetingUnsignedAgreements");
    expect(src("src/lib/reservation-fee.server.ts")).toMatch(/settleAfterHold\(admin, rentalId\)/);
  });
  test("A signs: B and C stay open and can still sign; the car is still assignable", async () => {
    const db = fakeDb(world());
    ag(db, "agA").status = "signed";
    expect(ag(db, "agB").status).toBe("sent");
    expect(ag(db, "agC").status).toBe("sent");
    expect(await signingCarTaken(db, ag(db, "agB"))).toBe(false);
    expect(await signingCarTaken(db, ag(db, "agC"))).toBe(false);
    expect((await assignableVehicles(db)).map((c: any) => c.vehicle_id)).toEqual([CAR]);
  });
});

describe("2. signing submit checks the live hold", () => {
  test("another renter paid: refused even before the Car Taken mark lands", async () => {
    const db = fakeDb(world());
    bPays(db);
    expect(FTP.isCarTaken(ag(db, "agA"))).toBe(false); // no mark yet
    expect(await signingCarTaken(db, ag(db, "agA"))).toBe(true);
    expect(await signingCarTaken(db, ag(db, "agC"))).toBe(true);
    expect(await signingCarTaken(db, ag(db, "agB"))).toBe(false); // the payer
    expect(await carTakenRefusal(db, ag(db, "agA"))).toBe("car_taken");
  });
  test("every holding status (reserved, on hold, active) refuses others", async () => {
    for (const s of ["reserved", "on_hold", "active"]) {
      const db = fakeDb(world());
      bPays(db, s);
      expect(await signingCarTaken(db, ag(db, "agA"))).toBe(true);
    }
  });
  test("Car Taken mark still refuses; standalone documents only honor the mark", async () => {
    const db = fakeDb(world());
    bPays(db);
    expect(await signingCarTaken(db, { ...ag(db, "agA"), source: "standalone" })).toBe(false);
    expect(await signingCarTaken(db, { ...ag(db, "agA"), source: "standalone", metadata: { car_taken: { at: SENT, vehicle_id: CAR } } })).toBe(true);
    expect(await signingCarTaken(db, null)).toBe(false);
  });
  test("signAgreement and signMyAgreement load vehicle_id and run the live check", () => {
    const sign = fnBody("src/lib/agreements.functions.ts", "export const signAgreement");
    expect(sign).toContain("id,application_id,vehicle_id,body,source,status,token_expires_at,metadata");
    expect(sign).toContain("id,application_id,vehicle_id,body,status,source,token_expires_at,metadata");
    expect(sign).toContain("await refuseCarTaken(supabaseAdmin, ag)");
    const mine = fnBody("src/lib/agreements.functions.ts", "export const signMyAgreement");
    expect(mine).toContain("id,status,application_id,vehicle_id,body,source,token_expires_at,metadata");
    expect(mine).toContain("await refuseCarTaken(supabaseAdmin, own)");
    expect(src("src/lib/agreements.functions.ts")).toMatch(/async function refuseCarTaken\(admin: any, ag: unknown\)[\s\S]{0,200}signingCarTaken\(admin/);
  });
});

describe("3. signing page load", () => {
  test("getAgreementByToken returns car_taken for a car another renter paid for", () => {
    const view = fnBody("src/lib/agreements.functions.ts", "export const getAgreementByToken");
    expect(view).toContain("id,application_id,vehicle_id,title,body,status");
    expect(view).toMatch(/ag\.status !== "signed" && \(await signingCarTaken\(supabaseAdmin, ag as any\)\)\)[\s\S]{0,120}car_taken: true/);
    // Returned before the view is marked opened.
    expect(view.indexOf("car_taken: true")).toBeLessThan(view.indexOf('update({ status: "viewed"'));
  });
  test("the page shows the Car Taken message instead of the form", () => {
    const page = src("src/routes/sign.$token.tsx");
    expect(page).toContain("agreement.car_taken && !done");
    expect(page).toContain("{CAR_TAKEN_SIGN_MESSAGE}");
    expect(page.indexOf("agreement.car_taken && !done")).toBeLessThan(page.indexOf("<SigningPanel"));
  });
});

describe("4. new agreements on an already-reserved car", () => {
  test("pure: reserved blocks others, never the holder, never an addendum", () => {
    const held = [{ application_id: B, vehicle_id: CAR, status: "pending_reservation" }];
    expect(RVA.reservedVehicleSendBlocker({ applicationId: A, vehicleId: CAR, holdingRentals: held })).toBe(RVA.VEHICLE_ALREADY_RESERVED);
    expect(RVA.reservedVehicleSendBlocker({ applicationId: B, vehicleId: CAR, holdingRentals: held })).toBeNull();
    expect(RVA.reservedVehicleSendBlocker({ applicationId: A, vehicleId: CAR, holdingRentals: held, amendment: { kind: "vehicle_swap" } })).toBeNull();
    expect(RVA.reservedVehicleSendBlocker({ applicationId: A, vehicleId: CAR, holdingRentals: [{ ...held[0], status: "active" }] })).toBeNull(); // Rented blocker covers it
  });
  test("server: unpaid agreements never block; a paid hold does", async () => {
    const db = fakeDb(world());
    expect(await RVAS.reservedVehicleAgreementBlocker(db, { applicationId: A, vehicleId: CAR })).toBeNull();
    expect(await RVAS.rentedVehicleAgreementBlocker(db, { applicationId: A, vehicleId: CAR })).toBeNull();
    bPays(db);
    expect(await RVAS.reservedVehicleAgreementBlocker(db, { applicationId: A, vehicleId: CAR })).toBe(RVA.VEHICLE_ALREADY_RESERVED);
    expect(await RVAS.reservedVehicleAgreementBlocker(db, { applicationId: B, vehicleId: CAR })).toBeNull();
  });
  test("prepareAgreement adds Vehicle Already Reserved next to Vehicle Already Rented", () => {
    const s = src("src/lib/agreements.functions.ts");
    expect(s).toContain('label: "Vehicle Already Rented", why: rented');
    expect(s).toContain('label: "Vehicle Already Reserved", why: reserved');
  });
  const KEY = "k".repeat(40);
  const conf = { confirmed_at: "2026-12-26T15:04:00-05:00", channel: "call", call_id: "ACcall1", summary: "Confirmed $350/week, no deposit, pickup Mon.", weekly_rate: 350, deposit: 0, start_date: "2026-12-28", vehicle_id: CAR };
  async function send(label: string) {
    const issued: any[] = [];
    const db = fakeDb({ applications: [{ id: A, status: "approved", full_name: "Test Renter", email: "t@example.com", deleted_at: null }], agreement_terms_confirmations: [] });
    const res = await fleetSend.handleFleetSendAgreement(new Request("https://drivereal.com/api/public/fleet/send-agreement", {
      method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ lead_id: A, terms_confirmation: conf }),
    }), {
      admin: db, env: { FLEET_API_KEY: KEY }, now: () => new Date("2026-12-26T21:00:00Z"), audit: async () => {},
      check: async () => ({ blockers: [{ field: "vehicle_id", label, why: label === "Vehicle Already Reserved" ? RVA.VEHICLE_ALREADY_RESERVED : RVA.VEHICLE_ALREADY_RENTED }], weeklyRate: 350, reservationFee: 50, deposit: 0, startDate: "2026-12-28", vehicleId: CAR, vehicleLabel: "2019 Ford Fusion" }),
      hasOpenOrSigned: async () => false,
      dncSuppressed: async () => false,
      issue: async () => { issued.push(1); return { id: "agr-1", url: "https://drivereal.com/sign/X", delivery: { email: "sent", sms: "sent", delivered: true } }; },
    } as any);
    return { status: res.status, body: await res.json(), issued };
  }
  test("FLEET send-agreement: 409 status car_taken, nothing sent", async () => {
    for (const label of ["Vehicle Already Reserved", "Vehicle Already Rented"]) {
      const r = await send(label);
      expect(r.status).toBe(409);
      expect(r.body.status).toBe("car_taken");
      expect(r.body.ok).toBe(false);
      expect(r.issued.length).toBe(0);
    }
  });
});

describe("5. staff vehicle assignment", () => {
  test("the same available car may go to several applicants until someone pays", async () => {
    const db = fakeDb(world());
    await RVAS.assertVehicleAssignable(db, { applicationId: A, vehicleId: CAR });
    await RVAS.assertVehicleAssignable(db, { applicationId: C, vehicleId: CAR });
  });
  test("refused once another renter paid to reserve or is renting it; the holder is fine", async () => {
    const db = fakeDb(world());
    bPays(db);
    await expect(RVAS.assertVehicleAssignable(db, { applicationId: A, vehicleId: CAR })).rejects.toThrow(RVA.ASSIGN_VEHICLE_RESERVED);
    await RVAS.assertVehicleAssignable(db, { applicationId: B, vehicleId: CAR });
    expect((await assignableVehicles(db)).length).toBe(0);
    const rented = fakeDb(world());
    bPays(rented, "active");
    await expect(RVAS.assertVehicleAssignable(rented, { applicationId: A, vehicleId: CAR })).rejects.toThrow(RVA.ASSIGN_VEHICLE_RENTED);
  });
  test("a read failure refuses instead of writing blind", async () => {
    const broken = { from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, limit: () => q, then: (res: any) => Promise.resolve({ data: null, error: { message: "down" } }).then(res) }; return q; } };
    await expect(RVAS.assertVehicleAssignable(broken, { applicationId: A, vehicleId: CAR })).rejects.toThrow(/Could not check/);
  });
  test("driver profile save and Available Cars board run the check", () => {
    const life = src("src/lib/application-lifecycle.functions.ts");
    expect(life).toContain("id,status,contacted_at,notes,vehicle_id");
    expect(life).toMatch(/patch\.vehicle_id !== [\s\S]{0,200}assertVehicleAssignable\(supabaseAdmin, \{ applicationId: data\.id, vehicleId: patch\.vehicle_id \}\)/);
    expect(life.indexOf("assertVehicleAssignable(")).toBeLessThan(life.indexOf(".update(patch)"));
    expect(src("src/lib/available-cars.functions.ts")).toContain("assertVehicleAssignable(sb, { applicationId: data.driverId, vehicleId: data.vehicleId })");
  });
});
