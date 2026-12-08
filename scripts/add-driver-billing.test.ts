/**
 * Add Driver weekly billing: start-date rule, roster copy, the Stripe line
 * (one line, proration off, tagged metadata), repeat safety, Scheduled start by the
 * invoice hook, Stop Billing, failures that never undo an approval, the FLEET route
 * and its switch, copy rules and the migration text.
 * Run: bun test scripts/add-driver-billing.test.ts
 * Pure and in-memory. Never reads production env or calls Stripe.
 */
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;
import { fakeDb, KEY, req } from "./fleet-fake-db";
import {
  ADD_DRIVER_BILLING_LABEL,
  ADD_DRIVER_LINE_NAME,
  billingConfirmation,
  billingLine,
  decideBillingStart,
  prepaidThrough,
  prorationCents,
  prorationGapDays,
} from "../src/lib/add-driver-billing";
import { approveAddDriverRequest } from "../src/lib/add-driver-requests.server";
import {
  billApprovedAddDriver,
  settleScheduledAddDriverBilling,
  stopAddDriverBilling,
} from "../src/lib/add-driver-billing.server";
import { handleFleetAddDriverBilling } from "../src/lib/fleet-add-driver-billing.server";
import { AUTOMATIONS, isAutomationOn } from "../src/lib/automation-catalog";

const DAY = 24 * 3600_000;
const APP = "bbbbbbbb-0000-4000-8000-000000000001";
const RENTAL = "cccccccc-0000-4000-8000-000000000001";
const VEH = "dddddddd-0000-4000-8000-000000000001";
const REQ = "eeeeeeee-0000-4000-8000-000000000001";
const STAFF = { userId: "aaaaaaaa-0000-4000-8000-0000000000aa", email: "staff@example.com" };
const SUB = "sub_test_1";
// Paid Nov 27 11:00 AM ET (16:00Z). Approved Nov 28 12:00 PM ET. Prepaid through Dec 4 11:00 AM ET.
const PAID_AT = "2026-11-27T16:00:00.000Z";
const NOW = Date.parse("2026-11-28T17:00:00Z");
const CARD = `${APP}/additional-driver/insurance_card-9.pdf`;

function seed(over: { rental?: Record<string, any>; request?: Record<string, any>; extra?: Record<string, any[]> } = {}) {
  return fakeDb({
    applications: [{ id: APP, full_name: "Pat Renter", status: "active" }],
    vehicles: [{ id: VEH, license_plate: "ABC 123", weekly_rate: 350 }],
    rentals: [{ id: RENTAL, application_id: APP, vehicle_id: VEH, status: "active", start_date: "2026-11-02", stripe_subscription_id: SUB, weekly_rate: 350, ...over.rental }],
    agreements: [],
    rental_additional_drivers: [],
    audit_log: [],
    additional_driver_requests: [
      {
        id: REQ, application_id: APP, rental_id: RENTAL, status: "insurance_pending", full_name: "Sam Driver", dob: "1990-05-01",
        phone: "5555550199", email: "Sam@Example.com", relationship: "Spouse", license_number: "D123-456-789", license_state: "fl",
        license_expiration: "2029-01-01", fee_cents: 10000, paid_at: PAID_AT, created_at: "2026-11-27T15:00:00Z",
        billing_status: "none", roster_driver_id: null, ...over.request,
      },
    ],
    ...over.extra,
  });
}

/** A weekly subscription with the rent line. nextRenewal in epoch seconds. */
function fakeStripe(nextRenewalSec: number, opts: { status?: string; failUpdate?: boolean } = {}) {
  const items: any[] = [{ id: "si_rent", price: { unit_amount: 35000 }, current_period_end: nextRenewalSec, metadata: {} }];
  const calls: { update: any[]; del: any[]; retrieve: number; invoiceItems: any[]; invoiceItemDel: string[] } = { update: [], del: [], retrieve: 0, invoiceItems: [], invoiceItemDel: [] };
  const invoiceItems: any[] = [];
  const seenKeys = new Set<string>();
  let n = 0;
  const sub = () => JSON.parse(JSON.stringify({ id: SUB, customer: "cus_test", status: opts.status ?? "active", items: { data: items } }));
  return {
    calls,
    items,
    invoiceItems: {
      list: async (p: any) => ({ data: invoiceItems.filter((i) => (!p.customer || i.customer === p.customer) && (!p.pending || !i.invoice)) }),
      create: async (b: any, o: any) => {
        calls.invoiceItems.push({ body: b, opts: o });
        const key = o?.idempotencyKey as string;
        if (key && seenKeys.has(key)) return invoiceItems.find((i) => i.key === key);
        const row = { id: `ii_${invoiceItems.length + 1}`, key, ...b, invoice: null, metadata: b.metadata ?? {} };
        if (key) seenKeys.add(key);
        invoiceItems.push(row);
        return row;
      },
      del: async (id: string) => { calls.invoiceItemDel.push(id); const i = invoiceItems.findIndex((x) => x.id === id); if (i >= 0) invoiceItems.splice(i, 1); return { id, deleted: true }; },
    },
    invoiceItemRows: invoiceItems,
    products: {
      retrieve: async (id: string) => ({ id, active: true }),
      create: async (b: any) => ({ id: b.id, active: true }),
    },
    subscriptions: {
      retrieve: async () => { calls.retrieve++; return sub(); },
      update: async (_id: string, body: any, o: any) => {
        calls.update.push({ body, opts: o });
        if (opts.failUpdate) throw new Error("stripe down");
        for (const it of body.items) items.push({ id: `si_new_${++n}`, price: { unit_amount: it.price_data.unit_amount }, current_period_end: nextRenewalSec, metadata: it.metadata ?? {} });
        return sub();
      },
    },
    subscriptionItems: {
      del: async (id: string, body: any) => {
        calls.del.push({ id, body });
        const i = items.findIndex((x) => x.id === id);
        if (i < 0) throw Object.assign(new Error("No such subscription_item"), { code: "resource_missing" });
        items.splice(i, 1);
        return { id, deleted: true };
      },
    },
  };
}

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const audits: any[] = [];
const deps = (stripe: any, now = NOW) => ({ stripe, now: () => now, audit: async (_a: any, e: any) => { audits.push(e); } });

// ---- Start rule ---------------------------------------------------------------------

describe("start rule", () => {
  const through = Date.parse(PAID_AT) + 7 * DAY;
  test("prepaid through is paid_at plus seven days", () => {
    expect(prepaidThrough(PAID_AT)).toBe(through);
    expect(prepaidThrough(null)).toBeNull();
  });
  test("a renewal at or after the prepaid week ends adds the line now", () => {
    expect(decideBillingStart({ prepaidThroughMs: through, nextRenewalMs: through + 3 * DAY })).toEqual({ when: "now", firstChargeMs: through + 3 * DAY });
    expect(decideBillingStart({ prepaidThroughMs: through, nextRenewalMs: through }).when).toBe("now");
  });
  test("a renewal inside the prepaid week waits, and the first charge is one renewal later", () => {
    const renewal = through - 2 * DAY;
    expect(decideBillingStart({ prepaidThroughMs: through, nextRenewalMs: renewal })).toEqual({ when: "scheduled", firstChargeMs: renewal + 7 * DAY });
    expect(renewal + 7 * DAY).toBeGreaterThanOrEqual(through);
  });
  test("an unknown renewal waits instead of risking a double bill", () => {
    expect(decideBillingStart({ prepaidThroughMs: through, nextRenewalMs: null }).when).toBe("scheduled");
  });
});

// ---- Approve adds the line ----------------------------------------------------------

describe("approve bills automatically", () => {
  test("copies the driver to the roster and adds one $100/Week line, proration off, tagged", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z")); // after Dec 4 11 AM ET
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.ok).toBe(true);
    expect(res.billing.status).toBe("billed");
    expect(res.billing.cents).toBe(10000);

    const roster = db.state.rental_additional_drivers;
    expect(roster.length).toBe(1);
    expect(roster[0]).toMatchObject({ application_id: APP, rental_id: RENTAL, name: "Sam Driver", email: "sam@example.com", license_state: "FL", sms_consent: false, screening_status: "approved" });
    expect(roster[0].stripe_subscription_item_id).toBe("si_new_1");
    expect(roster[0].insurance_added_at ?? null).toBeNull(); // never marks anyone insured on its own
    expect(roster[0].signed_at ?? null).toBeNull();

    expect(stripe.calls.update.length).toBe(1);
    const call = stripe.calls.update[0];
    expect(call.body.proration_behavior).toBe("none");
    const item = call.body.items[0];
    expect(item.price_data).toMatchObject({ currency: "usd", unit_amount: 10000, recurring: { interval: "week" }, product: "add_driver_weekly" });
    expect(item.metadata).toMatchObject({
      rental_id: RENTAL, lead_id: APP, reason: "add_driver", renter: "Pat Renter", plate: "ABC123", add_driver_request_id: REQ,
    });
    expect(item.metadata.for_date).toBe("2026-12-06"); // first charge, Eastern date
    expect(stripe.calls.del.length).toBe(0);

    const r = db.state.additional_driver_requests[0];
    expect(r).toMatchObject({ status: "approved", billing_status: "billed", roster_driver_id: roster[0].id });
    expect(r.billed_at).toBeTruthy();
    expect(audits.some((a) => a.action === "add_driver.billed")).toBe(true);
  });

  test("a repeat Bill Weekly adopts the existing line and never adds a second", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    const again = await billApprovedAddDriver(db, STAFF, REQ, deps(stripe));
    expect(again.status).toBe("billed");
    expect(stripe.calls.update.length).toBe(1);
    expect(stripe.items.filter((i) => i.metadata.add_driver_request_id === REQ).length).toBe(1);
    expect(db.state.rental_additional_drivers.length).toBe(1);
  });

  test("a renewal inside the prepaid week is Scheduled: nothing is added to Stripe yet", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-11-30T16:00:00Z")); // before Dec 4
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.billing.status).toBe("scheduled");
    expect(res.billing.firstChargeMs).toBe(Date.parse("2026-12-07T16:00:00Z"));
    expect(stripe.calls.update.length).toBe(0);
    const r = db.state.additional_driver_requests[0];
    expect(r.billing_status).toBe("scheduled");
    expect(r.billing_start_at).toBe(new Date(Date.parse(PAID_AT) + 7 * DAY).toISOString());
  });

  test("the first rent invoice created after the approval adds the line; an older invoice does not", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-11-30T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    const decided = Date.parse(db.state.additional_driver_requests[0].decided_at);
    const old = await settleScheduledAddDriverBilling(db, { id: "in_old", subscription: SUB, created: Math.floor((decided - DAY) / 1000) }, deps(stripe));
    expect(old.settled).toEqual([]);
    expect(stripe.calls.update.length).toBe(0);
    // Newer API shape: the subscription id sits under parent.subscription_details.
    const renewal = { id: "in_renewal", parent: { subscription_details: { subscription: SUB } }, created: Math.floor((decided + 2 * DAY) / 1000) };
    const settled = await settleScheduledAddDriverBilling(db, renewal, deps(stripe, decided + 2 * DAY));
    expect(settled.settled).toEqual([REQ]);
    expect(stripe.calls.update.length).toBe(1);
    expect(db.state.additional_driver_requests[0].billing_status).toBe("billed");
    // invoice.paid and invoice.payment_succeeded both fire: the second adds nothing.
    await settleScheduledAddDriverBilling(db, renewal, deps(stripe, decided + 2 * DAY));
    expect(stripe.calls.update.length).toBe(1);
    expect(stripe.items.filter((i) => i.metadata.add_driver_request_id === REQ).length).toBe(1);
  });

  test("an invoice on a different subscription changes nothing", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-11-30T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    const decided = Date.parse(db.state.additional_driver_requests[0].decided_at);
    const r = await settleScheduledAddDriverBilling(db, { id: "in_x", subscription: "sub_other", created: Math.floor((decided + DAY) / 1000) }, deps(stripe));
    expect(r.settled).toEqual([]);
    expect(stripe.calls.update.length).toBe(0);
  });
});

// ---- Failures never undo the approval -----------------------------------------------

describe("billing problems", () => {
  test("no weekly subscription: still Approved, Needs Retry with a plain reason, nothing sent to Stripe", async () => {
    const db = seed({ rental: { stripe_subscription_id: null } });
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.ok).toBe(true);
    expect(res.billing.status).toBe("failed");
    expect(res.billing.note).toMatch(/No Weekly Subscription/);
    expect(db.state.additional_driver_requests[0]).toMatchObject({ status: "approved", billing_status: "failed" });
    expect(stripe.calls.update.length).toBe(0);
  });
  test("Stripe down: Approved, Needs Retry, and Bill Weekly works once Stripe is back", async () => {
    const db = seed();
    const bad = fakeStripe(sec("2026-12-06T16:00:00Z"), { failUpdate: true });
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(bad));
    expect(res.billing.status).toBe("failed");
    expect(db.state.additional_driver_requests[0].status).toBe("approved");
    const good = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const retry = await billApprovedAddDriver(db, STAFF, REQ, deps(good));
    expect(retry.status).toBe("billed");
    expect(good.calls.update.length).toBe(1);
    expect(db.state.rental_additional_drivers.length).toBe(1); // no duplicate roster row
  });
  test("a canceled subscription is never billed", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"), { status: "canceled" });
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.billing.status).toBe("failed");
    expect(res.billing.note).toMatch(/Not Active/);
    expect(stripe.calls.update.length).toBe(0);
  });
  test("a weekly rate that already includes the driver's fee is refused, so it cannot bill twice", async () => {
    const db = seed({ rental: { weekly_rate: 450 } }); // vehicle $350 + one $100 driver already inside
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.billing.status).toBe("failed");
    expect(res.billing.note).toMatch(/Included In Weekly Rate/);
    expect(stripe.calls.update.length).toBe(0);
  });
  test("a roster refusal (blacklist, under 23) stops the approval and nothing is billed", async () => {
    const db = seed();
    const realFrom = db.from;
    (db as any).from = (t: string) => {
      const q: any = realFrom(t);
      if (t !== "rental_additional_drivers") return q;
      const insert = q.insert;
      q.insert = (p: any) => { insert(p); return { select: () => ({ single: async () => ({ data: null, error: { message: "additional_driver_blacklisted" } }) }) }; };
      return q;
    };
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await expect(approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe))).rejects.toThrow("This driver can't be added.");
    expect(db.state.additional_driver_requests[0].status).toBe("insurance_pending");
    expect(stripe.calls.update.length).toBe(0);
  });
  test("an existing live roster row for the same person is reused, not duplicated", async () => {
    const db = seed({ extra: { rental_additional_drivers: [{ id: "roster-existing", application_id: APP, rental_id: RENTAL, name: "Sam Driver", email: "sam@example.com", license_number: "D123-456-789", screening_status: "pending", removed_at: null }] } });
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(db.state.rental_additional_drivers.length).toBe(1);
    expect(db.state.rental_additional_drivers[0]).toMatchObject({ id: "roster-existing", screening_status: "approved", stripe_subscription_item_id: "si_new_1" });
  });
  test("billing columns missing: approval still works and says billing setup is not finished", async () => {
    const db = seed();
    const realFrom = db.from;
    (db as any).from = (t: string) => {
      const q: any = realFrom(t);
      if (t !== "additional_driver_requests") return q;
      const select = q.select;
      q.select = (cols?: string) => {
        if (cols && /billing_status/.test(cols)) {
          const miss: any = { eq: () => miss, maybeSingle: () => miss, in: () => miss, then: (res: any) => Promise.resolve({ data: null, error: { message: "column additional_driver_requests.billing_status does not exist" } }).then(res) };
          return miss;
        }
        return select(cols);
      };
      return q;
    };
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.ok).toBe(true);
    expect(res.billing.status).toBe("failed");
    expect(res.billing.note).toMatch(/setup is not finished/i);
    expect(stripe.calls.update.length).toBe(0);
  });
});

// ---- Stop Billing -------------------------------------------------------------------

describe("stop billing", () => {
  test("deletes the line with proration off, removes the driver, and is safe to repeat", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    const out = await stopAddDriverBilling(db, STAFF, REQ, deps(stripe));
    expect(out.status).toBe("stopped");
    expect(stripe.calls.del).toEqual([{ id: "si_new_1", body: { proration_behavior: "none" } }]);
    expect(stripe.items.map((i) => i.id)).toEqual(["si_rent"]);
    expect(db.state.rental_additional_drivers[0]).toMatchObject({ screening_status: "removed", stripe_subscription_item_id: null });
    expect(db.state.rental_additional_drivers[0].removed_at).toBeTruthy();
    expect(db.state.additional_driver_requests[0].billing_status).toBe("stopped");
    const again = await stopAddDriverBilling(db, STAFF, REQ, deps(stripe));
    expect(again.status).toBe("stopped");
    expect(stripe.calls.del.length).toBe(1);
  });
  test("a line Stripe no longer has counts as removed", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    stripe.items.splice(1, 1); // removed in the Stripe dashboard
    const out = await stopAddDriverBilling(db, STAFF, REQ, deps(stripe));
    expect(out.status).toBe("stopped");
  });
  test("a Scheduled request can be stopped before any line exists", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-11-30T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    const out = await stopAddDriverBilling(db, STAFF, REQ, deps(stripe));
    expect(out.status).toBe("stopped");
    expect(stripe.calls.del.length).toBe(0);
    // The invoice hook then finds nothing to add.
    const decided = Date.parse(db.state.additional_driver_requests[0].decided_at);
    const r = await settleScheduledAddDriverBilling(db, { id: "in_1", subscription: SUB, created: Math.floor((decided + DAY) / 1000) }, deps(stripe));
    expect(r.settled).toEqual([]);
  });
  test("a Stripe error leaves everything as it was", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    stripe.subscriptionItems.del = async () => { throw new Error("stripe down"); };
    await expect(stopAddDriverBilling(db, STAFF, REQ, deps(stripe))).rejects.toThrow(/Nothing changed/);
    expect(db.state.additional_driver_requests[0].billing_status).toBe("billed");
    expect(db.state.rental_additional_drivers[0].stripe_subscription_item_id).toBe("si_new_1");
  });
});

// ---- FLEET route --------------------------------------------------------------------

describe("FLEET add driver billing", () => {
  const env = { FLEET_API_KEY: KEY };
  const fleetDeps = (db: any, stripe: any, gate: "send" | "off" | "held" = "send") => ({ admin: db, env, gate: async () => gate, billing: { stripe, now: () => NOW }, audit: async () => {} });
  const approved = () => seed({ request: { status: "approved", decided_at: "2026-11-28T17:00:00Z", insurance_card_path: CARD } });

  test("refuses without the key", async () => {
    const db = approved();
    const res = await handleFleetAddDriverBilling(req({ action: "status", request_id: REQ }, null), fleetDeps(db, fakeStripe(1)));
    expect(res.status).toBe(401);
  });
  test("status is readable while the switch is Off", async () => {
    const db = approved();
    const res = await handleFleetAddDriverBilling(req({ action: "status", rental_id: RENTAL }), fleetDeps(db, fakeStripe(1), "off"));
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.requests[0]).toMatchObject({ request_id: REQ, billing_status: "none", amount_cents: 10000 });
  });
  test("add and remove are refused while the switch is Off, and change nothing", async () => {
    const db = approved();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    for (const action of ["add", "remove"]) {
      const res = await handleFleetAddDriverBilling(req({ action, request_id: REQ }), fleetDeps(db, stripe, "off"));
      expect(res.status).toBe(409);
      expect(((await res.json()) as any).reason).toBe("switched_off");
    }
    expect(stripe.calls.update.length + stripe.calls.del.length).toBe(0);
  });
  test("add by rental_id bills the one approved request; a repeat says there is nothing to add", async () => {
    const db = approved();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const res = await handleFleetAddDriverBilling(req({ action: "add", rental_id: RENTAL }), fleetDeps(db, stripe));
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body).toMatchObject({ ok: true, request_id: REQ, billing: { status: "billed", amount_cents: 10000, first_charge_on: "2026-12-06" } });
    expect(body.message).toMatch(/\$100\/Week added to weekly billing/);
    const again = await handleFleetAddDriverBilling(req({ action: "add", rental_id: RENTAL }), fleetDeps(db, stripe));
    expect(again.status).toBe(409);
    expect(((await again.json()) as any).reason).toBe("nothing_to_do");
    expect(stripe.calls.update.length).toBe(1);
  });
  test("remove stops the charge", async () => {
    const db = approved();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    await handleFleetAddDriverBilling(req({ action: "add", request_id: REQ }), fleetDeps(db, stripe));
    const res = await handleFleetAddDriverBilling(req({ action: "remove", request_id: REQ }), fleetDeps(db, stripe));
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).billing.status).toBe("stopped");
    expect(stripe.items.map((i) => i.id)).toEqual(["si_rent"]);
  });
  test("a request that is not approved is not billed", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const res = await handleFleetAddDriverBilling(req({ action: "add", request_id: REQ }), fleetDeps(db, stripe));
    expect(res.status).toBe(404);
    expect(stripe.calls.update.length).toBe(0);
  });
  test("bad input is refused", async () => {
    const db = approved();
    expect((await handleFleetAddDriverBilling(req({ action: "charge", request_id: REQ }), fleetDeps(db, fakeStripe(1)))).status).toBe(400);
    expect((await handleFleetAddDriverBilling(req({ action: "add", request_id: "nope" }), fleetDeps(db, fakeStripe(1)))).status).toBe(400);
    expect((await handleFleetAddDriverBilling(req({ action: "add" }), fleetDeps(db, fakeStripe(1)))).status).toBe(400);
  });
  test("the switch is catalogued, Off by default, and the route file exists", () => {
    const def = AUTOMATIONS.find((a) => a.key === "fleet_add_driver_billing");
    expect(def?.defaultOn).toBe(false);
    expect(def?.channels).toEqual([]);
    expect(isAutomationOn({ off: {}, on: {} }, "fleet_add_driver_billing")).toBe(false);
    expect(isAutomationOn({ off: {}, on: { fleet_add_driver_billing: { at: "x", by: "y" } } }, "fleet_add_driver_billing")).toBe(true);
    const route = readFileSync(new URL("../src/routes/api/public/fleet/add-driver-billing.ts", import.meta.url), "utf8");
    expect(route).toContain("/api/public/fleet/add-driver-billing");
  });
});

// ---- Wiring, copy and migration -----------------------------------------------------

describe("wiring and copy", () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  test("the payments webhook adds Scheduled lines after a paid invoice", () => {
    const hook = src("../src/routes/api/public/payments/webhook.ts");
    const at = hook.indexOf("settleScheduledAddDriverBilling");
    expect(at).toBeGreaterThan(hook.indexOf("await upsertPaymentFromInvoice(event.data.object, 'paid')"));
    expect(hook.slice(at - 400, at)).toContain("welcomeAfterPaid({ invoiceId");
    expect(hook.slice(at, at + 260)).toContain("env,");
  });
  test("confirmation copy says what was billed; no em dash, no deposit, no insurer, no by hand", () => {
    const outs = [
      billingConfirmation({ status: "billed", cents: 10000, firstChargeMs: Date.parse("2026-12-06T16:00:00Z"), note: null }),
      billingConfirmation({ status: "scheduled", cents: 10000, firstChargeMs: Date.parse("2026-12-07T16:00:00Z"), note: null }),
      billingConfirmation({ status: "failed", cents: 10000, firstChargeMs: null, note: "No Weekly Subscription. Nothing Billed." }),
      billingConfirmation({ status: "stopped", cents: 10000, firstChargeMs: null, note: null }),
      billingLine({ status: "billed", cents: 10000, note: null }),
      billingLine({ status: "scheduled", cents: 10000, note: null, startAtMs: Date.parse("2026-12-04T16:00:00Z") }),
      ...Object.values(ADD_DRIVER_BILLING_LABEL),
    ].join(" | ");
    expect(outs).toContain("$100/Week added to weekly billing, first charge Dec 6");
    expect(outs).toContain("starts with the first charge after the prepaid week, Dec 7");
    expect(outs).not.toMatch(/—|–|deposit|insur|by hand/i);
    for (const l of Object.values(ADD_DRIVER_BILLING_LABEL)) expect(l.split(" ").length).toBeLessThanOrEqual(2);
  });
  test("migration is unique, additive and not applied", () => {
    const sql = src("../supabase/migrations/20261128190000_add_driver_billing.sql");
    expect(sql).toMatch(/NOT APPLIED/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS billing_status text NOT NULL DEFAULT 'none'/);
    expect(sql).toMatch(/CHECK \(billing_status IN \('none', 'billed', 'scheduled', 'failed', 'stopped'\)\)/);
    expect(sql).not.toMatch(/DROP TABLE|DELETE FROM|UPDATE public\./i);
    expect(sql).not.toMatch(/deposit|—/i);
  });
});

describe("subscription lines use a product id (Stripe rejects product_data on subscriptions)", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  test("neither weekly driver line passes product_data", () => {
    for (const f of ["../src/lib/additional-drivers.server.ts", "../src/lib/add-driver-billing.server.ts"]) {
      const src = read(f);
      expect(src).not.toMatch(/recurring:\s*\{\s*interval:\s*"week"\s*\},\s*product_data/);
      expect(src).toContain("product:");
    }
  });
  test("the roster custom-price branch creates or reuses a fixed product", async () => {
    const { ensureWeeklyProduct } = await import("../src/lib/stripe-weekly-product.server");
    const made: any[] = [];
    const missing = Object.assign(new Error("No such product"), { code: "resource_missing" });
    const fresh = { products: { retrieve: async () => { throw missing; }, create: async (b: any) => { made.push(b); return b; }, update: async () => ({}) } };
    expect(await ensureWeeklyProduct(fresh, "additional_driver_weekly", "Additional Driver", "k")).toBe("additional_driver_weekly");
    expect(made).toEqual([{ id: "additional_driver_weekly", name: "Additional Driver", metadata: { kind: "k" } }]);
    // Reused when present; re-activated when archived.
    const updates: any[] = [];
    const have = { products: { retrieve: async (id: string) => ({ id, active: false }), create: async () => { throw new Error("no create"); }, update: async (id: string, b: any) => { updates.push([id, b]); return {}; } } };
    expect(await ensureWeeklyProduct(have, "p", "n", "k")).toBe("p");
    expect(updates).toEqual([["p", { active: true }]]);
    // A lost race falls back to the product the other request made.
    let n = 0;
    const race = { products: { retrieve: async (id: string) => { if (n++ === 0) throw missing; return { id, active: true }; }, create: async () => { throw new Error("already exists"); }, update: async () => ({}) } };
    expect(await ensureWeeklyProduct(race, "p", "n", "k")).toBe("p");
    // Any other Stripe error is not swallowed.
    const down = { products: { retrieve: async () => { throw new Error("stripe down"); }, create: async () => ({}), update: async () => ({}) } };
    await expect(ensureWeeklyProduct(down, "p", "n", "k")).rejects.toThrow("stripe down");
  });
});


// ---- Proration of the gap days ($100 / 7 per day, one combined renewal invoice) ----------

describe("proration of the gap days", () => {
  const through = Date.parse(PAID_AT) + 7 * DAY; // Dec 4, 11 AM ET
  test("math: cents come from days x $100 / 7, rounded once on the total", () => {
    expect(prorationCents(0, 10000)).toBe(0);
    expect(prorationCents(1, 10000)).toBe(1429);
    expect(prorationCents(2, 10000)).toBe(2857);
    expect(prorationCents(3, 10000)).toBe(4286);
    expect(prorationCents(6, 10000)).toBe(8571);
    // Rounded once, not per day: 6 x $14.29 would be $85.74.
    expect(prorationCents(6, 10000)).not.toBe(6 * 1429);
  });
  test("gap days are Eastern calendar days from the prepaid end to the first charge; outside 1 to 6 means none", () => {
    expect(prorationGapDays(through, through + 3 * 3600_000)).toBe(0); // same Eastern day
    expect(prorationGapDays(through, through + DAY)).toBe(1);
    expect(prorationGapDays(through, through + 6 * DAY)).toBe(6);
    expect(prorationGapDays(through, through + 7 * DAY)).toBe(0); // a whole later cycle, never billed here
    expect(prorationGapDays(through, through - DAY)).toBe(0);
  });

  const run = async (renewalIso: string) => {
    const db = seed();
    const stripe = fakeStripe(sec(renewalIso));
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    return { db, stripe, res };
  };

  test("gap 0: the renewal is the day the paid week ends, so nothing is prorated", async () => {
    const { stripe, res, db } = await run("2026-12-04T20:00:00Z");
    expect(res.billing.status).toBe("billed");
    expect(stripe.calls.invoiceItems.length).toBe(0);
    expect(res.billing.prorationCents ?? 0).toBe(0);
    expect(db.state.additional_driver_requests[0].billing_note ?? null).toBeNull();
  });
  test("gap 1 day: $14.29 is added to the renewal invoice", async () => {
    const { stripe, res, db } = await run("2026-12-05T16:00:00Z");
    expect(stripe.calls.invoiceItems.length).toBe(1);
    const b = stripe.calls.invoiceItems[0].body;
    expect(b).toMatchObject({ customer: "cus_test", subscription: SUB, amount: 1429, currency: "usd", description: "Add Driver Proration, 1 Day" });
    expect(res.billing).toMatchObject({ prorationCents: 1429, prorationDays: 1 });
    expect(db.state.additional_driver_requests[0].billing_note).toBe("Prorated $14.29 for 1 day.");
  });
  test("gap 6 days: $85.71 is added, tagged with all required metadata", async () => {
    const { stripe, res } = await run("2026-12-10T16:00:00Z");
    expect(stripe.calls.invoiceItems.length).toBe(1);
    const b = stripe.calls.invoiceItems[0].body;
    expect(b.amount).toBe(8571);
    expect(b.metadata).toMatchObject({
      rental_id: RENTAL, lead_id: APP, reason: "add_driver_proration", renter: "Pat Renter", plate: "ABC123",
      add_driver_request_id: REQ, proration_days: "6", for_date: "2026-12-10",
    });
    expect(b.metadata.additional_driver_id).toBeTruthy();
    expect(res.billing).toMatchObject({ prorationCents: 8571, prorationDays: 6 });
    // The weekly line itself is unchanged: $100, proration off.
    expect(stripe.calls.update[0].body.proration_behavior).toBe("none");
    expect(stripe.calls.update[0].body.items[0].price_data.unit_amount).toBe(10000);
  });
  test("idempotent: a repeat Bill Weekly, a retry and a replayed webhook never prorate twice", async () => {
    const { db, stripe } = await run("2026-12-06T16:00:00Z");
    expect(stripe.calls.invoiceItems.length).toBe(1);
    await billApprovedAddDriver(db, STAFF, REQ, deps(stripe));
    await billApprovedAddDriver(db, STAFF, REQ, deps(stripe));
    expect(stripe.invoiceItemRows.length).toBe(1);
    expect(stripe.calls.invoiceItems.length).toBe(1);
  });
  test("a Stripe retry of the same create reuses the first item (idempotency key)", async () => {
    const { stripe } = await run("2026-12-06T16:00:00Z");
    const first = stripe.calls.invoiceItems[0];
    expect(first.opts.idempotencyKey).toBe(`add-driver-prorate:${REQ}`);
    await stripe.invoiceItems.create(first.body, first.opts);
    expect(stripe.invoiceItemRows.length).toBe(1);
  });
  test("a failed gap charge never blocks the weekly line; the repeat press adds it once", async () => {
    const db = seed();
    const stripe = fakeStripe(sec("2026-12-06T16:00:00Z"));
    const real = stripe.invoiceItems.create;
    let boom = true;
    stripe.invoiceItems.create = async (b: any, o: any) => { if (boom) throw new Error("stripe blip"); return real(b, o); };
    const res = await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(res.billing.status).toBe("billed");
    expect(res.billing.prorationCents ?? 0).toBe(0);
    boom = false;
    const again = await billApprovedAddDriver(db, STAFF, REQ, deps(stripe));
    expect(again.prorationCents).toBe(2857);
    expect(stripe.invoiceItemRows.length).toBe(1);
  });
  test("Scheduled: the gap is billed when the invoice hook adds the line (first charge is the next renewal)", async () => {
    const db = seed();
    // Renewal Nov 30 is inside the prepaid week; the line starts after it, first charge Dec 7.
    const stripe = fakeStripe(sec("2026-11-30T16:00:00Z"));
    await approveAddDriverRequest(db, STAFF, REQ, { insuranceCardPath: CARD }, deps(stripe));
    expect(stripe.calls.invoiceItems.length).toBe(0);
    // After the Nov 30 renewal Stripe moves the period end to Dec 7.
    for (const i of stripe.items) i.current_period_end = sec("2026-12-07T16:00:00Z");
    const decided = Date.parse(db.state.additional_driver_requests[0].decided_at);
    await settleScheduledAddDriverBilling(db, { id: "in_r", subscription: SUB, created: Math.floor((decided + 2 * DAY) / 1000) }, deps(stripe, decided + 2 * DAY));
    expect(stripe.calls.invoiceItems.length).toBe(1);
    expect(stripe.calls.invoiceItems[0].body.amount).toBe(4286); // Dec 4 -> Dec 7 = 3 days
    expect(db.state.additional_driver_requests[0].billing_note).toBe("Prorated $42.86 for 3 days.");
  });
  test("Stop Billing removes a gap charge that has not been invoiced yet, and leaves an invoiced one alone", async () => {
    const { db, stripe } = await run("2026-12-06T16:00:00Z");
    await stopAddDriverBilling(db, STAFF, REQ, deps(stripe));
    expect(stripe.calls.invoiceItemDel.length).toBe(1);
    expect(stripe.invoiceItemRows.length).toBe(0);
    const again = await run("2026-12-06T16:00:00Z");
    again.stripe.invoiceItemRows[0].invoice = "in_done";
    await stopAddDriverBilling(again.db, STAFF, REQ, deps(again.stripe));
    expect(again.stripe.calls.invoiceItemDel.length).toBe(0);
  });
  test("staff copy states the proration", () => {
    const text = billingConfirmation({ status: "billed", cents: 10000, firstChargeMs: Date.parse("2026-12-06T16:00:00Z"), note: null, prorationCents: 2857, prorationDays: 2 });
    expect(text).toContain("Prorated $28.57 for 2 days added to that charge.");
    expect(text).not.toMatch(/—|deposit/i);
    expect(billingConfirmation({ status: "scheduled", cents: 10000, firstChargeMs: null, note: null })).toContain("billed by the day");
    expect(billingLine({ status: "billed", cents: 10000, note: "Prorated $28.57 for 2 days.", startAtMs: null })).toBe("$100/Week on weekly billing. Prorated $28.57 for 2 days.");
  });
});
