// Phase 7: the Stripe plan, the owner's Approve, idempotent apply, the link registry and the stray link check.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { scheduledItemsForRental } from "@/lib/week-calendar";
import { dealFromForm, type DealForm } from "@/lib/deal-form";
import { planStripeActions } from "@/lib/deal-stripe-plan";
import { applyStripePlan, listStrayLinks } from "@/lib/deal-stripe.server";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const form: DealForm = { rentalId: ADAM, agreedOn: "2026-12-14", approvedBy: "Dolmar", lines: [
  { type: "waive_days", from: "2026-12-14", through: "2026-12-15" },
  { type: "prorate", from: "2026-12-16", through: "2026-12-20", dailyRate: "50", due: "2026-12-16" },
  { type: "credit", amount: "100", reason: "Ant Issue", due: "2026-12-16" },
  { type: "credit", amount: "50", reason: "Car Wash", due: "2026-12-16" },
  { type: "rate_change", newRate: "375", from: "2027-01-04" },
] };
const deal = dealFromForm(form, { dealId: "D1", lineId: (i) => "L" + (i + 1) });
const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === ADAM));
const payments = S.payments.filter((p: any) => p.rental_id === ADAM && !p.id.startsWith("4096ec4c")).map(ledgerPaymentFromRow);
const { overlay } = scheduledItemsForRental({ today: TODAY, from: "2026-12-01", through: "2027-01-20", rental, payments, deals: [deal] });
const plan = (sub: string | null) => planStripeActions({ deal, items: overlay!.items.filter((i) => i.date >= TODAY), removed: overlay!.removed, subscriptionId: sub });

describe("Stripe plan for Adam's deal", () => {
  test("pause the Dec 14 bill, one $100 link for Dec 16 after credits, the new price from Jan 4", () => {
    const p = plan("sub_test");
    expect(p.actions.map((a) => [a.kind, a.amountCents ?? null, a.date ?? null, a.idempotencyKey])).toEqual([
      ["pause_collection", null, "2026-12-16", "deal:D1:pause_collection:L1"],
      ["payment_link", 10000, "2026-12-16", "deal:D1:payment_link:L2:2026-12-16"],
      ["price_update", 37500, "2027-01-04", "deal:D1:price_update:L5"],
    ]);
    expect(p.actions.map((a) => a.label)).toContain("Payment link $100.00 for Dec 16, 2026");
  });
  test("credits never become a Stripe customer balance", () => {
    expect(plan("sub_test").actions.some((a) => a.lineId === "L3" || a.lineId === "L4")).toBe(false);
    const code = readFileSync("src/lib/deal-stripe.server.ts", "utf8");
    expect(code).not.toMatch(/balanceTransactions|customers\.update|createBalanceTransaction/);
  });
  test("no subscription: nothing to pause or reprice, said plainly", () => {
    const p = plan(null);
    expect(p.actions.map((a) => a.kind)).toEqual(["payment_link"]);
    expect(p.warnings.length).toBe(2);
  });
});

function fakeAdmin(links: any[] = [{ id: "old1", provider_kind: "payment_link", stripe_id: "plink_old" }]) {
  const log: any[] = [];
  const from = (table: string) => {
    const st: any = { table, op: "select" };
    const b: any = {
      select: () => b, eq: () => b, in: () => b, is: () => b, limit: () => b,
      update: (row: any) => { log.push([table, "update", row]); st.op = "update"; return b; },
      insert: (row: any) => { log.push([table, "insert", row]); st.op = "insert"; return b; },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (f: any) => f(table === "rental_payment_links" && st.op === "select" ? { data: links, error: null } : { data: [], error: null }),
    };
    return b;
  };
  return { admin: { from }, log };
}
function fakeStripe(failOn?: string) {
  const calls: any[] = [];
  const rec = (name: string) => async (...args: any[]) => {
    calls.push([name, ...args]);
    if (failOn === name) throw new Error("card_declined");
    if (name === "prices.create") return { id: "price_1" };
    if (name === "paymentLinks.create") return { id: "plink_new", url: "https://pay.example/new" };
    if (name === "subscriptions.retrieve") return { items: { data: [{ id: "si_1", price: { product: "prod_1" } }] } };
    if (name === "paymentLinks.list") return { data: [{ id: "plink_new", active: true, metadata: { rentalId: ADAM } }, { id: "plink_stray", active: true, url: "https://pay.example/x", metadata: { rentalId: ADAM } }, { id: "plink_other", active: true, metadata: {} }] };
    if (name === "checkout.sessions.list") return { data: [{ id: "cs_stray", status: "open", metadata: { rentalId: ADAM } }] };
    return {};
  };
  return {
    calls,
    stripe: {
      subscriptions: { retrieve: rec("subscriptions.retrieve"), update: rec("subscriptions.update") },
      invoices: { voidInvoice: rec("invoices.voidInvoice") },
      prices: { create: rec("prices.create") },
      paymentLinks: { create: rec("paymentLinks.create"), update: rec("paymentLinks.update"), list: rec("paymentLinks.list") },
      checkout: { sessions: { expire: rec("checkout.sessions.expire"), list: rec("checkout.sessions.list") } },
    } as any,
  };
}

describe("apply after the owner approves", () => {
  test("every call carries its idempotency key; the old link is turned off before the new one", async () => {
    const { admin, log } = fakeAdmin();
    const { stripe, calls } = fakeStripe();
    const r = await applyStripePlan({ admin, stripe, dealId: "D1", rentalId: ADAM, subscriptionId: "sub_test", plan: plan("sub_test"), actor: "owner", actorUser: null, chargeMeta: async (reason: string, forDate: string | null) => ({ rental_id: ADAM, rentalId: ADAM, lead_id: "L0", reason, for_date: forDate ?? "2026-12-16", renter: "Test Renter", plate: "TEST01" }) });
    expect(r).toEqual({ ok: true, done: 3 });
    const names = calls.map((c) => c[0]);
    expect(names).toEqual(["subscriptions.update", "paymentLinks.update", "prices.create", "paymentLinks.create", "subscriptions.retrieve", "subscriptions.update"]);
    expect(calls[0][3]).toEqual({ idempotencyKey: "deal:D1:pause_collection:L1" });
    expect(calls[1]).toEqual(["paymentLinks.update", "plink_old", { active: false }]);
    expect(calls[3][1].metadata).toMatchObject({ rentalId: ADAM, dealId: "D1", dealLineId: "L2", forDate: "2026-12-16", rental_id: ADAM, lead_id: "L0", reason: "rent", plate: "TEST01" });
    expect(calls[3][1].payment_intent_data.metadata).toMatchObject({ dealLineId: "L2", rental_id: ADAM, for_date: "2026-12-16" });
    expect(calls[3][1].payment_intent_data.setup_future_usage).toBe("off_session");
    expect(calls[3][1].customer_creation).toBe("always");
    expect(calls[5][2]).toMatchObject({ proration_behavior: "none" });
    expect(log.filter((l) => l[0] === "rental_deals").map((l) => l[2].stripe_sync)).toEqual(["approved", "applied"]);
    expect(log.some((l) => l[0] === "rental_payment_links" && l[1] === "insert" && l[2].stripe_id === "plink_new")).toBe(true);
  });
  test("a failure stops and marks the deal Failed with the error", async () => {
    const { admin, log } = fakeAdmin([]);
    const { stripe } = fakeStripe("paymentLinks.create");
    const r = await applyStripePlan({ admin, stripe, dealId: "D1", rentalId: ADAM, subscriptionId: "sub_test", plan: plan("sub_test"), actor: "owner", actorUser: null, chargeMeta: async (reason: string, forDate: string | null) => ({ rental_id: ADAM, rentalId: ADAM, lead_id: "L0", reason, for_date: forDate ?? "2026-12-16", renter: "Test Renter", plate: "TEST01" }) });
    expect(r.ok).toBe(false);
    expect(r.done).toBe(1);
    expect(log.filter((l) => l[0] === "rental_deals").map((l) => l[2].stripe_sync)).toEqual(["approved", "failed"]);
  });
  test("stray check lists live links and open sessions on a rental that are not registered", async () => {
    const { admin } = fakeAdmin([{ stripe_id: "plink_new" }]);
    const { stripe } = fakeStripe();
    expect((await listStrayLinks(admin, stripe)).map((s) => s.stripeId)).toEqual(["plink_stray", "cs_stray"]);
  });
  test("Approve is owner only and behind the switch, default off", () => {
    const src = readFileSync("src/lib/deals.functions.ts", "utf8");
    expect(src).toMatch(/approveDealStripe[\s\S]*requireOwner[\s\S]*dealStripeEnabled/);
    expect(readFileSync("src/lib/deal-stripe.server.ts", "utf8")).toContain('DEAL_STRIPE_SWITCH = "deal_stripe_apply"');
    const ui = readFileSync("src/components/admin/DealStripeChanges.tsx", "utf8");
    expect(ui).not.toContain("\u2014");
    expect(ui).toContain('help="These run in Stripe only after the owner approves them."');
  });
});
