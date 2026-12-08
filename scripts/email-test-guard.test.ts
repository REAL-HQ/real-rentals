// The test / reserved-address guard on sendEmail, and the rule that the
// payment tests never run the webhook without injected email senders.
// Safe by construction: fetch and the database are fakes; nothing is sent.
// Run: bun test scripts/email-test-guard.test.ts
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fetchIsStubbed, isReservedEmailDomain, isTestRun, shouldSkipTestEmail, setTestEmailSink, TEST_EMAIL_SKIPPED_ERROR } from "../src/lib/email-test-guard";

const dbCalls: string[] = [];
function table(name: string): any {
  const q: any = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === "then") return (res: any, rej: any) => Promise.resolve({ data: [], error: null, count: 0 }).then(res, rej);
      if (prop === "maybeSingle" || prop === "single") return async () => ({ data: null, error: null });
      if (prop === "insert" || prop === "upsert" || prop === "update" || prop === "delete") return (...a: any[]) => { dbCalls.push(`${name}.${prop}`); void a; return q; };
      return () => q;
    },
  });
  return q;
}
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (n: string) => { dbCalls.push(`${n}.from`); return table(n); },
    rpc: async (fn: string) => { dbCalls.push(`rpc.${fn}`); return { data: null, error: null }; },
  },
}));
const fetches: string[] = [];
const fakeFetch = async (url: any) => { fetches.push(String(url)); return new Response(JSON.stringify({ id: "re_fake" }), { status: 200 }); };
const tripwire = globalThis.fetch;
process.env["RESEND_API_KEY"] = "test-only";
const email = await import("../src/lib/email.server");

const PROD = {} as Record<string, string | undefined>;
const RESERVED = [
  "a@example.com", "a@example.net", "a@example.org", "a@sub.example.com", "A@MAIL.Example.ORG",
  "a@nowhere.invalid", "a@unit.test", "a@thing.example", "a@box.localhost", "a@localhost",
  "Regina <regina@example.com>",
];
const REAL = ["team@drivereal.com", "someone@gmail.com", "x@examples.com", "x@example.com.au", "x@contest.io", "x@myexample.com"];

describe("isReservedEmailDomain", () => {
  for (const addr of RESERVED) test(`${addr} is reserved`, () => expect(isReservedEmailDomain(addr)).toBe(true));
  for (const addr of REAL) test(`${addr} is a real address`, () => expect(isReservedEmailDomain(addr)).toBe(false));
  test("re-exported from email.server", () => {
    expect(email.isReservedEmailDomain).toBe(isReservedEmailDomain);
    expect(email.shouldSkipTestEmail).toBe(shouldSkipTestEmail);
  });
});

describe("shouldSkipTestEmail (explicit env)", () => {
  test("outside a test run: reserved To, reserved Cc and arrays are skipped", () => {
    for (const addr of RESERVED) expect(shouldSkipTestEmail(email.emailRecipients(addr), PROD)).toBe(true);
    expect(shouldSkipTestEmail(email.emailRecipients("team@drivereal.com", ["copy@example.com"]), PROD)).toBe(true);
    expect(shouldSkipTestEmail(email.emailRecipients(["someone@gmail.com", "x@unit.test"]), PROD)).toBe(true);
  });
  test("outside a test run: team@drivereal.com and a gmail address are NOT skipped", () => {
    expect(shouldSkipTestEmail(["team@drivereal.com"], PROD)).toBe(false);
    expect(shouldSkipTestEmail(["someone@gmail.com"], PROD)).toBe(false);
    expect(shouldSkipTestEmail(email.emailRecipients(["team@drivereal.com", "someone@gmail.com"], ["boss@drivereal.com"]), PROD)).toBe(false);
    expect(shouldSkipTestEmail(["team@drivereal.com"], { NODE_ENV: "production" })).toBe(false);
  });
  test("outside a test run the allow flag does not let a reserved address through", () => {
    expect(shouldSkipTestEmail(["a@example.com"], { ALLOW_TEST_EMAIL_SEND: "1" })).toBe(true);
  });
  test("with a test flag on, everything is skipped", () => {
    for (const env of [{ NODE_ENV: "test" }, { BUN_TEST: "1" }, { VITEST: "true" }, { NODE_TEST_CONTEXT: "child-v8" }]) {
      expect(isTestRun(env)).toBe(true);
      expect(shouldSkipTestEmail(["team@drivereal.com"], env)).toBe(true);
      expect(shouldSkipTestEmail(["someone@gmail.com"], env)).toBe(true);
      expect(shouldSkipTestEmail(["a@example.com"], env)).toBe(true);
    }
    expect(shouldSkipTestEmail(["team@drivereal.com"], PROD, { script: "/repo/scripts/anything.test.ts" })).toBe(true);
    expect(isTestRun(PROD, "/repo/src/server.ts")).toBe(false);
  });
  test("ALLOW_TEST_EMAIL_SEND=1 re-enables, and only the exact value 1, and never against the real network", () => {
    expect(shouldSkipTestEmail(["team@drivereal.com"], { NODE_ENV: "test", ALLOW_TEST_EMAIL_SEND: "1" })).toBe(false);
    expect(shouldSkipTestEmail(["team@drivereal.com"], { BUN_TEST: "1", ALLOW_TEST_EMAIL_SEND: "1" }, { fetchIsStub: true })).toBe(false);
    expect(shouldSkipTestEmail(["team@drivereal.com"], { NODE_ENV: "test", ALLOW_TEST_EMAIL_SEND: "true" })).toBe(true);
    expect(shouldSkipTestEmail(["team@drivereal.com"], { NODE_ENV: "test", ALLOW_TEST_EMAIL_SEND: "1" }, { fetchIsStub: false })).toBe(true);
  });
});

describe("sendEmail: a skipped send touches nothing", () => {
  beforeEach(() => { dbCalls.length = 0; fetches.length = 0; delete process.env["ALLOW_TEST_EMAIL_SEND"]; (globalThis as any).fetch = fakeFetch; });
  afterEach(() => { delete process.env["ALLOW_TEST_EMAIL_SEND"]; (globalThis as any).fetch = tripwire; setTestEmailSink(null); });

  const send = (to: string | string[], cc?: string[]) => email.sendEmail({
    to, ...(cc ? { cc } : {}), subject: "Guard Test", html: "<p>{{company_phone}}</p>", track: { workflow: "payment_team_alert" },
  });

  test("in a test run: no fetch, no database, no email_deliveries row, reported blocked test", async () => {
    for (const result of [await send("team@drivereal.com"), await send("someone@gmail.com"), await send(["a@example.com"]), await send("team@drivereal.com", ["a@unit.test"])]) {
      expect(result).toEqual({ ok: false, blocked: "test", error: TEST_EMAIL_SKIPPED_ERROR });
    }
    expect(result_error()).toBe("Skipped: test or reserved address. Nothing was sent.");
    expect(fetches).toEqual([]);
    expect(dbCalls).toEqual([]);
  });
  function result_error() { return TEST_EMAIL_SKIPPED_ERROR; }

  test("the named senders are skipped the same way", async () => {
    const a = await email.sendTeamPaymentAlertEmail({ event: "failed", driverName: "Regina Littles", amount: 350, reason: "rent", applicationId: null, plate: null, rentalId: null });
    const b = await email.sendPaymentFailedEmail({ to: "regina@example.com", firstName: "Regina", amount: 350, reason: "rent" });
    expect(a.blocked).toBe("test"); expect(b.blocked).toBe("test");
    expect(fetches).toEqual([]);
    expect(dbCalls.filter((c) => c.startsWith("email_deliveries"))).toEqual([]);
  });

  test("the allow flag is refused while fetch is the real network or the tripwire", async () => {
    process.env["ALLOW_TEST_EMAIL_SEND"] = "1";
    (globalThis as any).fetch = tripwire;
    expect(fetchIsStubbed()).toBe(false);
    const r = await send("team@drivereal.com");
    expect(r.blocked).toBe("test");
    expect(dbCalls).toEqual([]);
  });

  test("ALLOW_TEST_EMAIL_SEND=1 with a fake provider re-enables the send (to the fake only)", async () => {
    process.env["ALLOW_TEST_EMAIL_SEND"] = "1";
    expect(fetchIsStubbed()).toBe(true);
    const r = await email.sendEmail({ to: "someone@gmail.com", subject: "Guard Test", html: "<p>Hello</p>" });
    expect(r.blocked).toBeUndefined();
    expect(fetches).toEqual(["https://api.resend.com/emails"]);
  });

  test("a test sink records a skipped send instead of sending it", async () => {
    const seen: any[] = [];
    setTestEmailSink(async (a) => { seen.push(a); return { ok: true, id: "spy" }; });
    const r = await send("team@drivereal.com");
    expect(r).toEqual({ ok: true, id: "spy" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ to: "team@drivereal.com", subject: "Guard Test" });
    expect(fetches).toEqual([]); expect(dbCalls).toEqual([]);
  });

  test("the tripwire refuses a direct call to the email provider", () => {
    expect(() => (tripwire as any)("https://api.resend.com/emails", { method: "POST" })).toThrow(/LIVE EMAIL BLOCKED/);
    process.exitCode = 0; // the tripwire marks the run failed; this call was deliberate
  });
});

describe("source rules: payment tests never run the webhook with real senders", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const code = (p: string) => read(p).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");

  test("sendEmail checks the guard before any database, gate, preview or provider call", () => {
    const src = read("src/lib/email.server.ts");
    const body = src.slice(src.indexOf("export async function sendEmail("));
    const guard = body.indexOf("shouldSkipTestEmail(");
    expect(guard).toBeGreaterThan(0);
    for (const later of ["await import(", "emailGate(", "capturePreviewEmail(", "beginEmailDelivery(", "fetch(", "RESEND_API_KEY"]) {
      expect(body.indexOf(later)).toBeGreaterThan(guard);
    }
  });

  test("the webhook routes every email through a seam", () => {
    const src = read("src/routes/api/public/payments/webhook.ts");
    for (const seam of ["sendEmail?:", "sendPaymentFailedEmail?:", "sendPaymentReceiptEmail?:", "sendCardExpiringEmail?:", "sendRentReminderEmail?:", "sendTeamAlert?:"]) expect(src).toContain(seam);
    // The real senders are imported only under real* names and used only as the seam fallback.
    for (const name of ["SendPaymentReceiptEmail", "SendPaymentFailedEmail", "SendCardExpiringEmail", "SendTeamPaymentAlertEmail", "SendRentReminderEmail"]) {
      const uses = src.split(`real${name}`).length - 1;
      expect(uses).toBe(4); // import, WebhookDeps type, wrapper type, wrapper fallback
    }
    expect(src.split("await import('@/lib/email.server')").length - 1).toBe(src.split("webhookDeps.sendEmail ?? realSendEmail").length - 1);
    expect(src).toContain("deps.sendEmail ? setTestEmailSink(deps.sendEmail)");
  });

  test("correct-pay-links wraps every webhook call with the no-op senders and never opts in to sending", () => {
    const src = code("scripts/correct-pay-links.test.ts");
    expect(src).toContain('import "./test-email-safety.mjs"');
    expect(src).toContain("const postVerifiedPaymentWebhook = withNoEmail(realPostVerifiedPaymentWebhook);");
    expect(src.split("realPostVerifiedPaymentWebhook").length - 1).toBe(2); // the import and the wrap, never a direct call
    expect(src).not.toContain("ALLOW_TEST_EMAIL_SEND");
    expect(src).not.toMatch(/email\.server/);
    const helper = read("scripts/test-email-senders.ts");
    for (const seam of ["sendEmail:", "sendPaymentReceiptEmail:", "sendPaymentFailedEmail:", "sendCardExpiringEmail:", "sendRentReminderEmail:", "sendTeamAlert:", "alert:"]) expect(helper).toContain(seam);
    expect(helper).toContain("{ ...noEmailDeps(), ...deps }");
  });

  for (const file of ["scripts/held-payment-notices.test.ts", "scripts/automations-controls.test.ts"]) {
    test(`${file} runs the real senders only against a fake provider and an in-memory database`, () => {
      const src = code(file);
      const first = (needle: RegExp) => { const m = needle.exec(src); return m ? m.index : -1; };
      const safety = first(/import "\.\/test-email-safety\.mjs"/);
      const dbMock = first(/mock\.module\("@\/integrations\/supabase\/client\.server"/);
      const fetchFake = first(/\(globalThis as any\)\.fetch = async/);
      const emailCode = first(/await import\("(@\/lib\/email\.server|\.\.\/src\/routes\/api\/public\/payments\/webhook\.ts)"\)/);
      expect(safety).toBeGreaterThanOrEqual(0);
      expect(dbMock).toBeGreaterThan(safety);
      expect(fetchFake).toBeGreaterThan(safety);
      expect(emailCode).toBeGreaterThan(dbMock);
      expect(emailCode).toBeGreaterThan(fetchFake);
      // No static import can pull the email code or the webhook in ahead of the fakes.
      expect(src).not.toMatch(/^import .*(email\.server|payments\/webhook)/m);
      // The fake provider never forwards to the network.
      const fake = src.slice(fetchFake, src.indexOf("\n};", fetchFake) > 0 ? src.indexOf("\n};", fetchFake) : fetchFake + 400);
      expect(fake).not.toMatch(/realFetch|originalFetch|fetch\(/);
    });
  }

  test("only fully faked test files opt back in to sending", () => {
    const allowed = ["automations-controls", "bad-email-suppression", "daily-plan-autopay", "held-payment-notices", "invoice-out-of-band", "lead-alert-reliability", "postsign-reservation-link", "email-test-guard"];
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    const optedIn = readdirSync("scripts").filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && /ALLOW_TEST_EMAIL_SEND"?\]?\s*=\s*"1"/.test(read(`scripts/${f}`))).map((f) => f.split(".test.")[0]).sort();
    expect(optedIn).toEqual([...allowed].sort());
    for (const name of allowed.filter((n) => n !== "email-test-guard")) {
      const file = readdirSync("scripts").find((f) => f.startsWith(`${name}.test.`))!;
      const src = read(`scripts/${file}`);
      expect(src).toMatch(/mock\.module\(\s*"@\/integrations\/supabase\/client\.server"/);
      expect(src).toMatch(/(globalThis as any\)|globalThis)\.fetch = /);
    }
  });
});
