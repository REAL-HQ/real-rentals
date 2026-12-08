/**
 * Starting an existing reservation (Dec 7 2026). Fakes and in-memory only.
 *  - A Pending Reservation with no insurance reaches the pickup checklist and Activate Rental.
 *  - Insurance Declined is audited, settles the insurance rows and never blocks.
 *  - The insurance-card promotion still needs a real card.
 *  - A paid pickup payment alone never starts a rental.
 *  - A pickup payment matches the reservation by its own Stripe customer / subscription.
 * The database half (same rental id, kept Stripe and autopay fields) is
 * scripts/start-reservation-in-place-postgres.test.ts.
 */
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
import { loadHandover, submitHandover, HANDOVER_OPEN_STATUSES } from "../src/lib/pickup-handover.server";
import { licenseHoldCaption } from "../src/lib/pickup-handover";
import { activationTxBlocker } from "../src/lib/rentals.functions";
import { activationRequirements, driverRequirementBlockers, decideActivation, type DriverReadinessFacts } from "../src/lib/activation-readiness";
import { driverNextStepRequirements } from "../src/lib/driver-next-step-requirements";
import {
  currentInsuranceDecision,
  insuranceDeclinedLabel,
  isInsuranceDeclinedDetail,
  INSURANCE_DECLINED_ACTION,
  INSURANCE_DECLINE_CLEARED_ACTION,
} from "../src/lib/insurance-decision";
import { clearInsuranceDeclined, loadInsuranceDecision, loadInsuranceDecisions, recordInsuranceDeclined } from "../src/lib/insurance-decision.server";
import { promotePendingReservationOnInsuranceCard } from "../src/lib/pending-reservation.server";
import { pickRental, pickRentalByOwnStripeId, type RentalCandidate } from "../src/lib/one-off-payment";
import { recordInvoiceWithoutRental } from "../src/lib/one-off-payment.server";
import { importPaidInvoices, linkRentalOnActivation } from "../src/lib/stripe-link.server";

type Row = Record<string, any>;
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VEH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RES = "11111111-1111-4111-8111-111111111111";

function fakeDb(seed: Record<string, Row[]>, opts: { failInsert?: string } = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let payload: any = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; payload = r; return b; },
      update(p: Row) { op = "update"; payload = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      not() { return b; },
      ilike() { filters.push(() => false); return b; },
      gte() { return b; },
      lte() { return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      limit() { return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const hit = () => state[table]!.filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        if (opts.failInsert === table) return { data: null, error: { code: "XX000", message: "insert refused" } };
        const list = Array.isArray(payload) ? payload : [payload];
        const made = list.map((p) => ({ id: `gen-${nextId++}`, created_at: new Date(Date.UTC(2026, 11, 7, 15, 0, nextId)).toISOString(), ...p }));
        state[table]!.push(...made);
        return { data: single ? made[0] : made, error: null };
      }
      if (op === "update") {
        const h = hit();
        for (const r of h) Object.assign(r, payload);
        return { data: h.map((r) => ({ id: r.id })), error: null };
      }
      const h = hit();
      return single ? { data: h[0] ?? null, error: null } : { data: h, error: null };
    }
    return b;
  }
  return { from, _state: state, rpc: async () => ({ data: null, error: null }) };
}

const manager = { userId: "u1", email: "rep@drivereal.com", role: "team", tier: "manager" as const };
const ON = { enabled: true, override_no_interview: true, override_no_passed_inspection: true };

/** Adam's shape: fee paid and applied, pickup booked and paid, card saved, never an insurance card. */
function pendingWorld(setting: any = ON): Record<string, Row[]> {
  return {
    rentals: [{
      id: RES, status: "pending_reservation", application_id: APP, vehicle_id: VEH, start_date: "2026-12-07",
      reservation_note: JSON.stringify({ reservation_details: 1, pickup_time: "10:30", pickup_location: "Tampa", note: null }),
      weekly_rate: 350, deposit_amount: 0, reservation_deposit_required: true, reservation_deposit_status: "applied",
      card_last4: "4242", card_on_file_at: "2026-12-07T15:30:55Z",
      stripe_customer_id: "cus_NEW", stripe_subscription_id: "sub_NEW", autopay_active: true, next_payment_due: "2026-12-14",
    }],
    applications: [{ id: APP, full_name: "Sam Lee", email: "sam@example.com", weekly_rent: 350, deposit_amount: 0, card_last4: null, stripe_payment_method_id: null, card_on_file_at: null, stripe_customer_id: "cus_OLD" }],
    vehicles: [{ id: VEH, year: 2017, make: "Ford", model: "Fusion", license_plate: "ABC123", weekly_rate: 350, deposit: null, status: "pending_reservation" }],
    condition_media: [{ id: "m1", rental_id: RES, phase: "checkout", caption: licenseHoldCaption(APP) }],
    pickup_handovers: [],
    app_settings: [{ key: "pickup_auto_activate", value: setting }],
    audit_log: [],
    documents: [],
    payments: [],
  };
}

describe("a Pending Reservation with no insurance can be handed over", () => {
  test("the checklist opens for pending_reservation and still refuses a closed reservation", async () => {
    expect([...HANDOVER_OPEN_STATUSES]).toEqual(["reserved", "pending_reservation"]);
    const db = fakeDb(pendingWorld());
    const view = await loadHandover(db, manager, RES, { readiness: async () => ({ blockers: [] }) });
    expect(view).toMatchObject({ rentalId: RES, pickupDate: "2026-12-07", pickupTime: "10:30", canActivate: true });
    for (const status of ["cancelled", "closed", "on_hold"]) {
      const closed = pendingWorld();
      closed.rentals![0]!.status = status;
      expect(await loadHandover(fakeDb(closed), manager, RES, { readiness: async () => ({ blockers: [] }) })).toEqual({ error: "This reservation is no longer open." });
    }
  });

  test("submitting the checklist starts it through the one Activate Rental path, for the same car and renter", async () => {
    const db = fakeDb(pendingWorld());
    const calls: any[] = [];
    const r = await submitHandover(db, manager, { rentalId: RES, odometer: 199456, fuelLevel: "F", renterSignatureName: "Sam Lee", renterAgreed: true }, {
      readiness: async () => ({ blockers: [] }),
      // The database converts the reservation in place and returns its own id.
      activate: async (_actor, i) => (calls.push(i), { ok: true, rentalId: RES }),
      now: () => new Date("2026-12-07T16:00:00Z"),
    });
    expect(r).toMatchObject({ ok: true, activation: "activated", rentalId: RES });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ applicationId: APP, vehicleId: VEH, weeklyRate: 350, startDate: "2026-12-07", pickupMileage: 199456 });
    expect(db._state.pickup_handovers![0]).toMatchObject({ rental_id: RES, activation_status: "activated", activated_rental_id: RES });
    // The checklist itself writes no rental and no payment.
    expect(db._state.rentals).toHaveLength(1);
    expect(db._state.payments).toHaveLength(0);
  });

  test("a closed reservation cannot be submitted", async () => {
    const world = pendingWorld();
    world.rentals![0]!.status = "cancelled";
    const r = await submitHandover(fakeDb(world), manager, { rentalId: RES, odometer: 1, fuelLevel: "F", renterSignatureName: "Sam Lee", renterAgreed: true }, {
      readiness: async () => ({ blockers: [] }), activate: async () => ({ ok: true, rentalId: RES }),
    });
    expect(r).toEqual({ ok: false, error: "This reservation is no longer open." });
  });

  test("Activate Rental: nothing in readiness looks at the reservation's status, and the refusal before the database update is clear", () => {
    const rentals = readFileSync("src/lib/rentals.functions.ts", "utf8");
    const readiness = rentals.slice(rentals.indexOf("export async function evaluateReadiness"), rentals.indexOf("export const getActivationReadiness"));
    expect(readiness).not.toMatch(/pending_reservation|"reserved"/);
    const before = activationTxBlocker('duplicate key value violates unique constraint "rentals_one_holding_per_vehicle_idx"');
    expect(before?.code).toBe("vehicle_busy");
    expect(before?.message).toContain("Start Reservation In Place");
    expect(before?.message).toContain("Nothing was changed");
    expect(activationTxBlocker("vehicle_held")?.message).toContain("held by another reservation");
  });
});

const baseFacts = (over: Partial<DriverReadinessFacts> = {}): DriverReadinessFacts => ({
  status: "approved",
  agreements: [],
  documents: [],
  interviewCompletedAt: "2026-12-01T00:00:00Z",
  insurance: { status: "missing", exceptionAllowed: true, settingPresent: true, settingReadable: true },
  hasPassedInspection: true,
  evidence: {},
  ...over,
});

describe("Insurance Declined", () => {
  test("is written to the audit log with who, when, reason and whose decision", async () => {
    const db = fakeDb({ applications: [{ id: APP, full_name: "Sam Lee" }], rentals: [{ id: RES, application_id: APP, status: "pending_reservation", created_at: "2026-12-06T00:00:00Z" }], audit_log: [] });
    const d = await recordInsuranceDeclined(db, manager, { applicationId: APP, decidedBy: "renter", reason: "  Has no policy and  does not want one " });
    expect(d).toMatchObject({ decidedBy: "renter", reason: "Has no policy and does not want one", rentalId: RES, byEmail: "rep@drivereal.com" });
    expect(db._state.audit_log).toHaveLength(1);
    expect(db._state.audit_log![0]).toMatchObject({
      action: "rental.insurance_declined", actor_user_id: "u1", actor_email: "rep@drivereal.com", actor_role: "team",
      entity_type: "application", entity_id: APP,
      metadata: { application_id: APP, rental_id: RES, decided_by: "renter", reason: "Has no policy and does not want one" },
    });
    expect(db._state.audit_log![0]!.created_at).toBeTruthy();
    // Only the audit row: the reservation is untouched and nothing is charged or refunded.
    expect(db._state.rentals![0]!.status).toBe("pending_reservation");
    expect(await loadInsuranceDecision(db, APP)).toMatchObject({ decidedBy: "renter" });
    expect(insuranceDeclinedLabel(d)).toBe("Insurance: Declined (Renter)");
  });

  test("needs a reason and a valid decision maker, and never claims a decision that was not saved", async () => {
    const seed = { applications: [{ id: APP, full_name: "Sam Lee" }], rentals: [], audit_log: [] };
    await expect(recordInsuranceDeclined(fakeDb(seed), manager, { applicationId: APP, decidedBy: "renter", reason: " " })).rejects.toThrow("Add A Short Reason.");
    await expect(recordInsuranceDeclined(fakeDb(seed), manager, { applicationId: APP, decidedBy: "insurer", reason: "No policy" })).rejects.toThrow("Renter Or Company");
    await expect(recordInsuranceDeclined(fakeDb(seed), manager, { applicationId: "missing", decidedBy: "company", reason: "No policy" })).rejects.toThrow("Renter Not Found.");
    const failing = fakeDb(seed, { failInsert: "audit_log" });
    await expect(recordInsuranceDeclined(failing, manager, { applicationId: APP, decidedBy: "company", reason: "No policy" })).rejects.toThrow("Nothing Was Changed");
    expect(await loadInsuranceDecision(failing, APP)).toBeNull();
  });

  test("the newest audit row decides; removing it brings the insurance steps back", async () => {
    const rows = [
      { action: INSURANCE_DECLINED_ACTION, created_at: "2026-12-07T10:00:00Z", metadata: { decided_by: "renter", reason: "a" } },
      { action: INSURANCE_DECLINE_CLEARED_ACTION, created_at: "2026-12-07T11:00:00Z", metadata: {} },
    ];
    expect(currentInsuranceDecision(rows)).toBeNull();
    expect(currentInsuranceDecision([...rows, { action: INSURANCE_DECLINED_ACTION, created_at: "2026-12-07T12:00:00Z", metadata: { decided_by: "company", reason: "b" } }])?.decidedBy).toBe("company");
    expect(currentInsuranceDecision([{ action: INSURANCE_DECLINED_ACTION, created_at: "2026-12-07T12:00:00Z", metadata: { decided_by: "someone" } }])).toBeNull();
    const db = fakeDb({ applications: [{ id: APP, full_name: "Sam Lee" }], rentals: [], audit_log: [] });
    await recordInsuranceDeclined(db, manager, { applicationId: APP, decidedBy: "company", reason: "Company decision" });
    await clearInsuranceDeclined(db, manager, { applicationId: APP, reason: "Recorded by mistake" });
    expect(db._state.audit_log!.map((r) => r.action)).toEqual(["rental.insurance_declined", "rental.insurance_decline_cleared"]);
    expect(await loadInsuranceDecision(db, APP)).toBeNull();
    // A failed read never reads as declined.
    const broken: any = { from: () => { throw new Error("down"); } };
    expect((await loadInsuranceDecisions(broken, [APP])).size).toBe(0);
  });

  test("settles the insurance rows as a deliberate choice, never as verified, and is never a blocker", () => {
    const without = activationRequirements(baseFacts());
    const withDecision = activationRequirements(baseFacts({ insuranceDecision: { decidedBy: "renter" } }));
    const get = (list: typeof without, key: string) => list.find((r) => r.key === key)!;
    expect(get(without, "insurance_verified")).toMatchObject({ label: "Insurance Verified", met: false, detail: "No Insurance Document" });
    expect(get(without, "insurance_quote").met).toBe(false);
    expect(get(withDecision, "insurance_verified")).toMatchObject({ label: "Insurance: Declined (Renter)", met: true, detail: "Declined (Renter)", enforcement: "advisory" });
    expect(get(withDecision, "insurance_quote")).toMatchObject({ met: true, detail: "Declined (Renter)" });
    expect(get(withDecision, "insurance_document")).toMatchObject({ met: true, detail: "Declined (Renter)" });
    expect(isInsuranceDeclinedDetail(get(withDecision, "insurance_verified").detail)).toBe(true);
    expect(JSON.stringify(withDecision)).not.toContain('"Insurance Verified"');
    // Every other row is identical, and the blockers are the same with or without it.
    const strip = (list: typeof without) => list.filter((r) => !r.key.startsWith("insurance"));
    expect(strip(withDecision)).toEqual(strip(without));
    expect(driverRequirementBlockers(baseFacts({ insuranceDecision: { decidedBy: "company" } }))).toEqual(driverRequirementBlockers(baseFacts()));
    expect(driverRequirementBlockers(baseFacts()).some((b) => /insurance/i.test(b.code))).toBe(false);
    expect(decideActivation({ blockers: [], insurance: baseFacts().insurance }, {}).ok).toBe(true);
    // The profile's Next Step list keeps its "Insurance Setup" row name.
    expect(driverNextStepRequirements(withDecision, "applied").find((r) => r.key === "insurance_verified")).toMatchObject({ label: "Insurance Setup", met: true, detail: "Declined (Renter)" });
  });

  test("existing insurance flow: a verified renter still reads Insurance Verified, and promotion to Reserved still needs a real card", async () => {
    const verified = activationRequirements(baseFacts({ insurance: { status: "verified", exceptionAllowed: false, settingPresent: true, settingReadable: true }, insuranceDecision: { decidedBy: "renter" } }));
    expect(verified.find((r) => r.key === "insurance_verified")).toMatchObject({ label: "Insurance Verified", met: true, detail: "Verified" });
    const db = fakeDb({
      rentals: [{ id: RES, application_id: APP, vehicle_id: VEH, status: "pending_reservation" }],
      documents: [{ id: "d0", driver_id: APP, category: "insurance", label: "Insurance (from application)", is_current: true, review_status: "uploaded" }],
      audit_log: [{ action: INSURANCE_DECLINED_ACTION, entity_type: "application", entity_id: APP, created_at: "2026-12-07T10:00:00Z", metadata: { decided_by: "renter", reason: "x" } }],
    });
    expect(await promotePendingReservationOnInsuranceCard(db, APP)).toBeNull();
    expect(db._state.rentals![0]!.status).toBe("pending_reservation");
    const src = readFileSync("src/lib/pending-reservation.server.ts", "utf8");
    const promote = src.slice(src.indexOf("export async function promotePendingReservationOnInsuranceCard"), src.indexOf("/** Cancel a pending hold"));
    expect(promote).toContain("if (!(await hasIssuedInsuranceCard(admin, applicationId))) return null;");
    expect(promote).not.toContain("insurance-decision");
  });

  test("Reservations list and the waiting alert use the decision", () => {
    const panel = readFileSync("src/components/admin/ReservationsPanel.tsx", "utf8");
    expect(panel).toContain("{row.insuranceDeclined ?? WAITING_ON_INSURANCE_CARD}");
    const pending = readFileSync("src/lib/pending-reservation.server.ts", "utf8");
    expect(pending).toMatch(/const declined = !!\(await loadInsuranceDecision\(admin, applicationId\)\);\s+if \(!declined\) try \{/);
    const rentals = readFileSync("src/lib/rentals.functions.ts", "utf8");
    expect(rentals).toContain('if (!insuranceDecision && (app.insurance_status === "none" || app.insurance_status === "expired"))');
    const fns = readFileSync("src/lib/insurance-decision.functions.ts", "utf8");
    expect(fns.match(/requireManager\(context\.userId\)/g)).toHaveLength(2);
  });
});

const invoice = (over: Row = {}) => ({
  id: "in_TESTpickup01", status: "paid", amount_paid: 30000, amount_due: 30000, currency: "usd", created: 1796657400,
  status_transitions: { paid_at: 1796657400 }, customer: "cus_NEW", subscription: "sub_NEW", customer_email: null, customer_name: null, metadata: {},
  ...over,
});

describe("a paid pickup payment", () => {
  test("lands on the reservation by its own subscription or Stripe customer instead of the unmatched queue", async () => {
    for (const inv of [invoice(), invoice({ id: "in_TESTpickup02", subscription: null })]) {
      const db = fakeDb(pendingWorld());
      const saved = await recordInvoiceWithoutRental(db, inv);
      expect(saved.recorded).toBe(true);
      const paid = db._state.payments!.filter((p) => p.stripe_invoice_id === inv.id);
      expect(paid).toHaveLength(1);
      expect(paid[0]).toMatchObject({ rental_id: RES, driver_id: APP, status: "paid", amount: 300, stripe_customer_id: "cus_NEW" });
      expect(paid[0]!.notes).toContain(inv.subscription ? "matched by subscription" : "matched by customer");
      expect(db._state.unmatched_stripe_payments ?? []).toHaveLength(0);
    }
  });

  test("alone never starts the rental", async () => {
    const db = fakeDb(pendingWorld());
    await recordInvoiceWithoutRental(db, invoice());
    expect(db._state.rentals).toHaveLength(1);
    expect(db._state.rentals![0]!.status).toBe("pending_reservation");
    expect(db._state.vehicles![0]!.status).toBe("pending_reservation");
    expect(db._state.audit_log!.some((r) => r.action === "rental.activated")).toBe(false);
    // The activation-time Stripe link refuses a rental that staff have not started.
    expect((await linkRentalOnActivation(db, {} as any, RES)).error).toBe("rental_not_active");
    // No payment path can reach the activation transaction: only Activate Rental and the checklist call it.
    for (const file of [
      "src/routes/api/public/payments/webhook.ts", "src/lib/one-off-payment.server.ts", "src/lib/payment-received.server.ts",
      "src/lib/payment-collection.server.ts", "src/lib/stripe-link.server.ts", "src/lib/reservation-fee-hold.server.ts",
      "src/lib/pending-reservation.server.ts", "src/lib/unmatched-payments.server.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/activate_rental_(checked_)?tx|activateRentalCore|submitHandover/);
      // No write sets a rental active (a Stripe list filter on "active" is not a write).
      expect(src).not.toMatch(/\.(update|insert|upsert)\(\{[^}]*status:\s*["']active["']/);
    }
    const callers = ["src/lib/rentals.functions.ts"];
    for (const file of callers) expect(readFileSync(file, "utf8")).toContain('rpc("activate_rental_checked_tx"');
  });

  test("matching rules: one active rental wins, one reservation is used only when nothing is active, two is ambiguous", () => {
    const c = (id: string, status: string): RentalCandidate => ({ id, application_id: APP, vehicle_id: VEH, status });
    expect(pickRentalByOwnStripeId([c("a", "pending_reservation")])).toEqual({ rental: c("a", "pending_reservation"), ambiguous: false });
    expect(pickRentalByOwnStripeId([c("a", "reserved"), c("b", "active")]).rental?.id).toBe("b");
    expect(pickRentalByOwnStripeId([c("a", "reserved"), c("b", "pending_reservation")])).toEqual({ rental: null, ambiguous: true });
    expect(pickRentalByOwnStripeId([c("a", "cancelled"), c("b", "closed"), c("c", "on_hold")])).toEqual({ rental: null, ambiguous: false });
    // Email, phone and name matches are unchanged: active rentals only.
    expect(pickRental([c("a", "pending_reservation")], { explicit: false })).toEqual({ rental: null, ambiguous: false });
  });

  test("an invoice staff already tied to a payment is not recorded a second time when the rental starts", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: RES, amount: 300, status: "paid", stripe_invoice_id: null }],
      unmatched_stripe_payments: [{ id: "u1", stripe_invoice_id: "in_TESTpickup01", status: "assigned", payment_id: "p1" }],
    });
    const paid = [{ id: "in_TESTpickup01", createdOn: "2026-12-07", amountPaid: 300 } as any];
    const out = await importPaidInvoices(db, { id: RES, application_id: APP, vehicle_id: VEH }, paid);
    expect(out).toMatchObject({ inserted: 0, skipped: 1 });
    expect(db._state.payments).toHaveLength(1);
  });
});
