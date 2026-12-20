// Phase 3 P2: notice exclusion, already-rented agreement block, Fleet billing
// endpoints, reporting hygiene, waitlist count. Synthetic data only.
//
// Run: bun test scripts/phase3-data-model-admin-api.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

import { isNoticeDocument, isUnsignedRentalAgreement } from "../src/lib/unsigned-agreements";
import { rentedVehicleSendBlocker, VEHICLE_ALREADY_RENTED } from "../src/lib/rented-vehicle-agreements";
import { expireCompetingUnsignedAgreements } from "../src/lib/rented-vehicle-agreements.server";
import { collectedInRange, ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { isNonCashCredit } from "../src/lib/money-rules";
import { passThroughByPayment } from "../src/lib/pass-through";
import { buildPendingSignatures } from "../src/lib/agreement-pending-signatures";
import { fakeDb, KEY, req } from "./fleet-fake-db";

const NOW = new Date("2026-12-19T15:00:00Z");
const APP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const APP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VEH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RENTAL = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PAY = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const env = { FLEET_API_KEY: KEY };

describe("Item 10: notice documents stay out of unsigned rental agreements", () => {
  test("Insurance Cancellation and Lease Termination are notices", () => {
    expect(isNoticeDocument({ source: "standalone", title: "Insurance Cancellation Request" })).toBe(true);
    expect(isNoticeDocument({ source: "rental", title: "Lease Termination Notice" })).toBe(true);
    expect(isNoticeDocument({ source: "standalone", title: "Vehicle Return Agreement", metadata: { documents: { template: "return_agreement" } } })).toBe(true);
    expect(isNoticeDocument({ source: "rental", title: "Rental Agreement" })).toBe(false);
    expect(isNoticeDocument({ source: "rental", title: "Vehicle Swap Addendum To Rental Agreement", metadata: { amendment: { kind: "vehicle_swap" } } })).toBe(false);
  });

  test("unsigned counts keep rental agreements and addenda only", () => {
    const rental = { source: "rental", title: "Rental Agreement", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, voided_at: null };
    const notice = { source: "standalone", title: "Insurance Cancellation Request", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, voided_at: null };
    const expired = { ...rental, token_expires_at: "2026-12-01T00:00:00Z" };
    expect(isUnsignedRentalAgreement(rental, NOW)).toBe(true);
    expect(isUnsignedRentalAgreement(notice, NOW)).toBe(false);
    expect(isUnsignedRentalAgreement(expired, NOW)).toBe(false);
  });

  test("Pending Signatures drops notices", () => {
    const list = buildPendingSignatures({
      now: NOW,
      agreements: [
        { id: "ag-rent", application_id: APP_A, title: "Rental Agreement", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, signer_name: "A", source: "rental" },
        { id: "ag-ins", application_id: APP_A, title: "Insurance Cancellation Request", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, signer_name: "A", source: "standalone" },
      ],
      drivers: [{ id: APP_A, full_name: "Test Renter" }],
    });
    expect(list.rows.map((r) => r.agreementId)).toEqual(["ag-rent"]);
  });
});

describe("Item 11: already-rented vehicle blocks a new agreement", () => {
  test("another renter is refused; the current renter's addendum is allowed", () => {
    const active = [{ id: RENTAL, application_id: APP_A, vehicle_id: VEH, status: "active" }];
    expect(rentedVehicleSendBlocker({ applicationId: APP_B, vehicleId: VEH, activeRentals: active })).toBe(VEHICLE_ALREADY_RENTED);
    expect(rentedVehicleSendBlocker({ applicationId: APP_A, vehicleId: VEH, activeRentals: active })).toBeNull();
    expect(rentedVehicleSendBlocker({ applicationId: APP_B, vehicleId: VEH, activeRentals: active, amendment: { kind: "vehicle_swap" } })).toBeNull();
  });

  test("competing unsigned agreements expire when the car is rented", async () => {
    const db = fakeDb({
      applications: [{ id: APP_A, vehicle_id: VEH }, { id: APP_B, vehicle_id: VEH }],
      agreements: [
        { id: "keep", application_id: APP_A, vehicle_id: VEH, source: "rental", title: "Rental Agreement", status: "signed", signed_at: "2026-12-19T12:00:00Z", sent_at: "2026-12-18T12:00:00Z", voided_at: null },
        { id: "compete", application_id: APP_B, vehicle_id: VEH, source: "rental", title: "Rental Agreement", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, voided_at: null },
        { id: "notice", application_id: APP_B, vehicle_id: VEH, source: "standalone", title: "Insurance Cancellation Request", status: "sent", sent_at: "2026-12-18T12:00:00Z", signed_at: null, voided_at: null },
      ],
      audit_log: [],
    });
    const res = await expireCompetingUnsignedAgreements(db, { vehicleId: VEH, keepApplicationId: APP_A, reason: "vehicle became actively rented" });
    expect(res.expired).toEqual(["compete"]);
    expect(db.state.agreements.find((a) => a.id === "compete")?.status).toBe("voided");
    expect(db.state.agreements.find((a) => a.id === "notice")?.status).toBe("sent");
    expect(db.state.agreements.find((a) => a.id === "keep")?.status).toBe("signed");
  });
});

describe("Item 12: Fleet billing endpoints", () => {
  test("mark-paid is authenticated, idempotent and audited", async () => {
    const { handleFleetMarkPaid } = await import("../src/lib/fleet-billing.server");
    const db = fakeDb({
      payments: [{ id: PAY, status: "overdue", amount: 350, balance_due: 350, notes: null, driver_id: APP_A, rental_id: RENTAL, paid_date: null, payment_method: null }],
      audit_log: [],
    });
    expect((await handleFleetMarkPaid(req({ payment_id: PAY, method: "Zelle", amount: 350, reason: "Zelle received" }, null), { admin: db, env })).status).toBe(401);
    const first = await handleFleetMarkPaid(req({ payment_id: PAY, method: "Zelle", amount: 350, reason: "Zelle received", reference: "Z-1", idempotency_key: "paid-1" }), { admin: db, env });
    expect(first.status).toBe(200);
    expect(db.state.payments[0].status).toBe("paid");
    const second = await handleFleetMarkPaid(req({ payment_id: PAY, method: "Zelle", amount: 350, reason: "Zelle received", idempotency_key: "paid-1" }), { admin: db, env });
    expect(second.status).toBe(200);
    expect(((await second.json()) as any).duplicate).toBe(true);
    expect(db.state.audit_log.some((a) => a.action === "payment.mark_paid_fleet" || a.action === "payment.mark_paid")).toBe(true);
  });

  test("credits write a non-cash credit and stay out of collected cash", async () => {
    const { handleFleetCredits } = await import("../src/lib/fleet-billing.server");
    const db = fakeDb({
      rentals: [{ id: RENTAL, application_id: APP_A, stripe_customer_id: null, stripe_subscription_id: null, next_payment_due: "2026-12-19" }],
      rental_deals: [],
      rental_deal_lines: [],
      rental_deal_events: [],
      renter_credits: [],
      payments: [],
      audit_log: [],
    });
    const res = await handleFleetCredits(req({ rental_id: RENTAL, amount: 50, reason: "Goodwill credit", idempotency_key: "credit-1" }), { admin: db, env });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(isNonCashCredit({ type: "credit", reason: "renter_credit" })).toBe(true);
  });

  test("fee-log splits toll principal from the $4.95 daily fee", async () => {
    const { handleFleetFeeLog } = await import("../src/lib/fleet-billing.server");
    const db = fakeDb({
      rentals: [{ id: RENTAL, application_id: APP_A, vehicle_id: VEH, status: "active" }],
      toll_charges: [],
      payments: [],
      audit_log: [],
    });
    const res = await handleFleetFeeLog(req({ rental_id: RENTAL, kind: "toll", amount: 30.12, idempotency_key: "toll-1" }), { admin: db, env });
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.principal).toBe(30.12);
    expect(body.our_fee).toBe(4.95);
    expect(body.billed).toBe(35.07);
    const again = await handleFleetFeeLog(req({ rental_id: RENTAL, kind: "toll", amount: 30.12, idempotency_key: "toll-1" }), { admin: db, env });
    expect(((await again.json()) as any).duplicate).toBe(true);
  });

  test("ticket fee is $25 and recovery logs as a fee", async () => {
    const { handleFleetFeeLog } = await import("../src/lib/fleet-billing.server");
    const db = fakeDb({
      rentals: [{ id: RENTAL, application_id: APP_A, vehicle_id: VEH, status: "active" }],
      toll_charges: [],
      payments: [],
      audit_log: [],
    });
    const ticket = (await (await handleFleetFeeLog(req({ rental_id: RENTAL, kind: "ticket", amount: 100, reference: "T-9" }), { admin: db, env })).json()) as any;
    expect(ticket.our_fee).toBe(25);
    expect(ticket.billed).toBe(125);
    const rec = (await (await handleFleetFeeLog(req({ rental_id: RENTAL, kind: "recovery", amount: 250, reference: "R-1" }), { admin: db, env })).json()) as any;
    expect(rec.ok).toBe(true);
    expect(rec.billed).toBe(250);
  });

  test("rental-pause stays audited", async () => {
    const src = readFileSync("src/lib/fleet-ops-automation.server.ts", "utf8");
    expect(src).toMatch(/fleetAudit/);
    expect(src).toMatch(/rental.arrangement_paused_fleet/);
    expect(src).toMatch(/rental.arrangement_resumed_fleet/);
  });

  test("late-fee forgiveness migration is documented and not applied from this change", () => {
    const sql = readFileSync("supabase/migrations/20261219180000_late_fee_forgiveness.sql", "utf8");
    expect(sql).toMatch(/NOT APPLIED/);
    expect(readdirSync("supabase/migrations").some((f) => f.includes("late_fee_forgiveness"))).toBe(true);
  });
});

describe("Item 13: reporting hygiene and waitlist", () => {
  test("non-cash credits are not collected cash", () => {
    const rows = [
      ledgerPaymentFromRow({ id: "p1", status: "paid", type: "rent", amount: 350, net_collected: 350, paid_date: "2026-12-19" }),
      ledgerPaymentFromRow({ id: "p2", status: "paid", type: "credit", reason: "non_cash_credit", amount: 50, net_collected: 50, paid_date: "2026-12-19" }),
    ];
    expect(collectedInRange(rows, "2026-12-19", "2026-12-19").total).toBe(350);
  });

  test("toll principal is not revenue; only the fee counts", () => {
    const rows = [
      { id: "p-toll", status: "paid", type: "toll", amount: 32.62, net_collected: 32.62, paid_date: "2026-12-19" },
    ];
    const links = passThroughByPayment([{ id: "t1", paymentId: "p-toll", vehicleId: VEH, chargeType: "toll", amount: 30.12, adminFee: 2.5 }], rows);
    expect(collectedInRange(rows.map((r) => ledgerPaymentFromRow(r)), "2026-12-19", "2026-12-19", links).total).toBe(2.5);
  });

  test("Fleet digest exposes waitlist count and ignores notice agreements", async () => {
    const s = await import("../src/lib/fleet-status.server");
    const db = fakeDb({
      applications: [
        { id: APP_A, full_name: "Renter A", status: "approved", vehicle_id: VEH, created_at: "2026-12-01T00:00:00Z", deleted_at: null, primary_application_id: null, insurance_status: "pending" },
      ],
      documents: [],
      agreements: [
        { id: "ag2", application_id: APP_A, status: "sent", sent_at: "2026-12-18T15:00:00Z", created_at: "2026-12-18T15:00:00Z", voided_at: null, source: "rental", title: "Rental Agreement" },
        { id: "ag-ins", application_id: APP_A, status: "sent", sent_at: "2026-12-18T15:00:00Z", created_at: "2026-12-18T15:00:00Z", voided_at: null, source: "standalone", title: "Insurance Cancellation Request" },
      ],
      rentals: [],
      payments: [],
      fleet_review_decisions: [],
      fleet_webhook_deliveries: [],
      waitlist: [{ id: "w1", status: "waiting" }, { id: "w2", status: "waiting" }, { id: "w3", status: "promoted" }],
      application_waitlist_holds: [{ id: "h1", application_id: APP_A, removed_at: null }],
      quo_events: [],
      outbound_messages: [],
      driver_screenings: [],
      app_settings: [],
    });
    const res = await s.handleFleetStatus(req({ action: "digest" }), { admin: db, env, now: () => NOW });
    expect(res.status).toBe(200);
    const { digest } = (await res.json()) as any;
    expect(digest.queues.agreements_unsigned.count).toBe(1);
    expect(digest.queues.agreements_unsigned.agreements[0].agreement_id).toBe("ag2");
    expect(digest.waitlist.count).toBe(2);
    expect(digest.waitlist.approved_queue).toBe(1);
  });
});
