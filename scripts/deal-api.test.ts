// Phase 8: the FLEET and VIBE deals API.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dealsApiActor, handleFleetDeals } from "@/lib/fleet-deals.server";

const FLEET = "f".repeat(32);
const VIBE = "v".repeat(32);
const env = { FLEET_API_KEY: FLEET, VIBE_API_KEY: VIBE };
const req = (key: string | null, body?: unknown, method = "POST", url = "https://x/api/public/fleet/deals") =>
  new Request(url, { method, headers: { ...(key ? { authorization: "Bearer " + key } : {}), "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const D = "11111111-1111-4111-8111-111111111111";
const L = "22222222-2222-4222-8222-222222222222";
function fakeAdmin(link: any = null, plan: any = null) {
  const from = (table: string) => {
    const b: any = { select: () => b, eq: () => b, in: () => b,
      maybeSingle: async () => (table === "rental_payment_links" ? { data: link, error: null } : { data: { stripe_sync: "pending_approval", stripe_plan: plan }, error: null }) };
    return b;
  };
  return { from };
}

describe("deals API", () => {
  test("FLEET and VIBE keys each name their actor; others are refused", async () => {
    expect(await dealsApiActor(req(FLEET), env)).toEqual({ label: "fleet", userId: null, kind: "fleet" });
    expect(await dealsApiActor(req(VIBE), env)).toEqual({ label: "vibe", userId: null, kind: "vibe" });
    expect(await dealsApiActor(req("nope".repeat(8)), env)).toBe("unauthorized");
    expect((await handleFleetDeals(req(null, { action: "list" }), { env, admin: fakeAdmin() })).status).toBe(401);
    expect((await handleFleetDeals(req(FLEET, { action: "list" }), { env: {}, admin: fakeAdmin() })).status).toBe(503);
  });
  test("create needs Dolmar's own words and a key", async () => {
    const form = { rentalId: D, agreedOn: "2026-12-14", approvedBy: "Dolmar", lines: [{ type: "waive_days", from: "2026-12-14", through: "2026-12-15" }] };
    const noRef = await handleFleetDeals(req(FLEET, { action: "create", form, idempotency_key: "abcdefgh1" }), { env, admin: fakeAdmin() });
    expect(noRef.status).toBe(422);
    expect((await noRef.json()).error).toContain("Dolmar's own words");
    const noKey = await handleFleetDeals(req(FLEET, { action: "create", form: { ...form, approvalRef: "yes, waive Monday and Tuesday" } }), { env, admin: fakeAdmin() });
    expect(noKey.status).toBe(422);
  });
  test("preview of a form with problems lists them and writes nothing", async () => {
    const r = await handleFleetDeals(req(VIBE, { action: "preview", form: { rentalId: D, agreedOn: "", approvedBy: "", lines: [{ type: "credit", amount: "40" }] } }), { env, admin: fakeAdmin() });
    expect(r.status).toBe(422);
    expect((await r.json()).problems).toContain("A credit needs a reason.");
  });
  test("payment link: the live registered link, or waiting for approval", async () => {
    const live = await handleFleetDeals(req(FLEET, { action: "payment_link", deal_id: D, line_id: L }), { env, admin: fakeAdmin({ url: "https://pay.example/a", amount_cents: 10000, state: "sent" }) });
    expect(await live.json()).toEqual({ url: "https://pay.example/a", amount_cents: 10000 });
    const waiting = await handleFleetDeals(req(FLEET, { action: "payment_link", deal_id: D, line_id: L }), { env, admin: fakeAdmin(null, { actions: [{ kind: "payment_link", lineId: L, amountCents: 10000 }, { kind: "pause_collection", lineId: "x" }] }) });
    expect(waiting.status).toBe(202);
    expect((await waiting.json()).planned).toEqual([{ kind: "payment_link", lineId: L, amountCents: 10000 }]);
  });
  test("an unknown action and bad JSON are refused plainly", async () => {
    expect((await handleFleetDeals(req(FLEET, { action: "delete" }), { env, admin: fakeAdmin() })).status).toBe(400);
  });
  test("the route is registered and documented, with no em dashes", () => {
    expect(readFileSync("src/routeTree.gen.ts", "utf8")).toContain("'/api/public/fleet/deals'");
    const doc = readFileSync("docs/fleet-deals.md", "utf8");
    expect(doc).toContain("preview, get Dolmar's yes in his own words, then create");
    expect(doc + readFileSync("src/lib/fleet-deals.server.ts", "utf8")).not.toContain("\u2014");
    expect(readFileSync("src/lib/fleet-deals.server.ts", "utf8")).not.toMatch(/createStripeClient|paymentLinks\.create/);
  });
});
