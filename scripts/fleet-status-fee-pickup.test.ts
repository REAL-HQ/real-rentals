// FLEET status: a paid Reservation Fee on a Pending Reservation reads "paid",
// and a stored pickup time on that hold reads as a booked pickup. Fake data only.
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
import { fakeDb, KEY, req } from "./fleet-fake-db";
const s = await import("@/lib/fleet-status.server");

const NOW = new Date("2026-12-09T20:00:00Z"); // 3 PM ET
const L1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const L2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const R1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const R2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const V1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const env = { FLEET_API_KEY: KEY };

const complete = { vehicle_size: "sedan", pickup_date: "2026-12-11", expected_duration: "1-3 months", gig_status: "yes", drive_type: "uber" };
const app = (id: string, extra: Record<string, any> = {}) => ({ id, full_name: `Test ${id.slice(0, 4)}`, email: null, phone: null, status: "approved", vehicle_id: V1, card_on_file_at: "2026-12-09T14:00:00Z", created_at: "2026-12-01T12:00:00Z", deleted_at: null, primary_application_id: null, ...complete, ...extra });
const signed = [{ id: "ag1", status: "signed", sent_at: "2026-12-08T15:00:00Z", signed_at: "2026-12-08T16:00:00Z", created_at: "2026-12-08T15:00:00Z", voided_at: null }];
const bookedNote = JSON.stringify({ reservation_details: 1, pickup_time: "09:30", pickup_location: "Test Lot", note: null });
const pendingNote = JSON.stringify({ reservation_details: 1, pending_reservation: true, pickup_time: null, pickup_location: null, note: null });
const rental = (extra: Record<string, any> = {}) => ({ id: R1, status: "pending_reservation", start_date: "2026-12-11", reservation_note: bookedNote, reservation_deposit_required: true, reservation_deposit_status: "applied", created_at: "2026-12-09T14:00:00Z", ...extra });
const feeRow = (extra: Record<string, any> = {}) => ({ id: "pf1", driver_id: L1, rental_id: R1, type: "reservation", reason: "reservation_fee", status: "paid", amount: 50, paid_date: "2026-12-09", created_at: "2026-12-09T14:00:00Z", ...extra });

const j = (more: Partial<Parameters<typeof s.computeJourney>[0]> = {}) =>
  s.computeJourney({ app: app(L1), docs: [], agreements: signed, rentals: [], payments: [], needsStaff: null, botPause: null, now: NOW, ...more });

describe("pending_reservation with a paid fee and a pickup time", () => {
  test("fee paid, pickup booked, next step is the staff handover (not book_pickup)", () => {
    const r = j({ rentals: [rental()], payments: [feeRow()] });
    expect(r.reservation_fee).toBe("paid");
    expect(r.steps.reservation_fee).toMatchObject({ done: true, state: "paid" });
    expect(r.steps.pickup_booked).toMatchObject({ done: true, date: "2026-12-11", time: "09:30" });
    expect(r.next.step).toBe("pickup");
    expect(r.next.owner).toBe("staff");
    expect(r.next.detail).toContain("2026-12-11 09:30");
    expect(r.rental?.id).toBe(R1);
  });
  test("a pending hold with no pickup time is not a booked pickup (Book Pickup still applies)", () => {
    const r = j({ rentals: [rental({ reservation_note: pendingNote })], payments: [feeRow()] });
    expect(r.reservation_fee).toBe("paid");
    expect(r.steps.pickup_booked).toMatchObject({ done: false, date: null, time: null });
    expect(r.next.step).toBe("book_pickup");
  });
  test("on_hold counts as an open rental with a booked pickup", () => {
    const r = j({ rentals: [rental({ status: "on_hold", reservation_deposit_status: "paid" })] });
    expect(r.reservation_fee).toBe("paid");
    expect(r.steps.pickup_booked.done).toBe(true);
    expect(r.next.step).not.toBe("book_pickup");
  });
  test("a booked hold wins over an older pickup-less one", () => {
    const older = rental({ id: R2, reservation_note: pendingNote, created_at: "2026-12-01T00:00:00Z" });
    const newer = rental({ status: "reserved", created_at: "2026-12-09T15:00:00Z" });
    expect(j({ rentals: [newer, older] }).steps.pickup_booked.done).toBe(true);
    // Booked row older than a pickup-less one still counts.
    const oldBooked = rental({ id: R2, status: "reserved", created_at: "2026-12-01T00:00:00Z" });
    const newPending = rental({ reservation_note: pendingNote });
    expect(j({ rentals: [newPending, oldBooked] }).steps.pickup_booked).toMatchObject({ done: true, date: "2026-12-11", time: "09:30" });
  });
});

describe("reservationFeeState payment fallback", () => {
  const unknownRental = null;
  test("paid row with type reservation counts", () => {
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ reason: null })])).toBe("paid");
  });
  test("paid row with reason reservation_fee counts even under another type", () => {
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ type: "fee" })])).toBe("paid");
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ type: "other" })])).toBe("paid");
  });
  test("legacy deposit rows still count", () => {
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ type: "deposit", reason: null })])).toBe("paid");
  });
  test("unpaid fee rows and paid rent rows do not", () => {
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ status: "pending" })])).toBe("unknown");
    expect(s.reservationFeeState(app(L1), unknownRental, [feeRow({ type: "rent", reason: null })])).toBe("unknown");
  });
  test("a pending_reservation rental with fee status applied reads paid with no payment rows", () => {
    expect(j({ rentals: [rental()] }).reservation_fee).toBe("paid");
  });
});

describe("endpoint and digest", () => {
  const seed = () =>
    fakeDb({
      applications: [app(L1), app(L2)],
      documents: [],
      agreements: [
        { ...signed[0], id: "ag1", application_id: L1 },
        { ...signed[0], id: "ag2", application_id: L2 },
      ],
      rentals: [
        { ...rental(), application_id: L1 },
        { ...rental({ id: R2, reservation_note: pendingNote }), application_id: L2 },
      ],
      payments: [feeRow(), feeRow({ id: "pf2", driver_id: L2, rental_id: R2 })],
      fleet_review_decisions: [],
      fleet_webhook_deliveries: [],
      quo_events: [],
      outbound_messages: [],
      driver_screenings: [],
      app_settings: [],
    });
  test("lead read: fee paid and pickup booked for a pending hold with a time", async () => {
    const res = await s.handleFleetStatus(req({ action: "lead", lead_id: L1 }), { admin: seed(), env, now: () => NOW });
    expect(res.status).toBe(200);
    const { lead } = (await res.json()) as any;
    expect(lead.steps.reservation_fee.state).toBe("paid");
    expect(lead.steps.pickup_booked).toMatchObject({ done: true, date: "2026-12-11", time: "09:30" });
    expect(lead.next.step).not.toBe("book_pickup");
    expect(lead.rental).toMatchObject({ rental_id: R1, status: "pending_reservation" });
  });
  test("digest: the booked pending hold is an upcoming pickup; the pickup-less one is signed with no pickup", async () => {
    const res = await s.handleFleetStatus(req({ action: "digest" }), { admin: seed(), env, now: () => NOW });
    expect(res.status).toBe(200);
    const { digest } = (await res.json()) as any;
    expect(digest.queues.pickups_next_2_days.pickups.map((p: any) => p.rental_id)).toEqual([R1]);
    expect(JSON.stringify(digest.queues.signed_no_pickup)).toContain(L2);
    expect(JSON.stringify(digest.queues.signed_no_pickup)).not.toContain(L1);
  });
});
