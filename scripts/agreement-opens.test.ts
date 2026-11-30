/**
 * Agreement opens (t854u): helpers, staff skip, debounce wiring and where the
 * count shows. Run: bun test scripts/agreement-opens.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  SIGN_SESSION_RE,
  SIGN_SESSION_STORAGE_KEY,
  formatOpenedAt,
  opensByAgreement,
  opensFor,
  opensLabel,
  opensTooltip,
  signSessionId,
} from "../src/lib/agreement-opens";
import { isStaffRequest, loadAgreementOpens, recordAgreementOpen } from "../src/lib/agreement-opens.server";

const AG = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const read = (p: string) => readFileSync(p, "utf8");

function fakeAdmin(opts: { user?: string | null; rpc?: (fn: string, args: any) => any } = {}) {
  const calls: Array<{ fn: string; args: any }> = [];
  return {
    calls,
    auth: { getUser: async (t: string) => (opts.user ? { data: { user: { id: opts.user } }, error: null } : { data: { user: null }, error: t ? { message: "bad" } : null }) },
    rpc: async (fn: string, args: any) => {
      calls.push({ fn, args });
      return opts.rpc ? opts.rpc(fn, args) : { data: true, error: null };
    },
  };
}
const req = (headers: Record<string, string> = {}) => new Request("https://drivereal.com/_serverFn/x", { headers });

describe("labels", () => {
  test("Opened Nx, Not Opened", () => {
    expect(opensLabel({ count: 3, firstAt: null, lastAt: null })).toBe("Opened 3x");
    expect(opensLabel({ count: 1, firstAt: null, lastAt: null })).toBe("Opened 1x");
    expect(opensLabel({ count: 0, firstAt: null, lastAt: null })).toBe("Not Opened");
  });
  test("date reads like Dec 24, 2026 7:40 PM, no em dash", () => {
    expect(formatOpenedAt("2026-12-25T00:40:00Z", "America/New_York")).toBe("Dec 24, 2026 7:40 PM");
    expect(formatOpenedAt("2026-12-24T14:05:00Z", "America/New_York")).toBe("Dec 24, 2026 9:05 AM");
    expect(formatOpenedAt(null)).toBe("");
    expect(formatOpenedAt("nope")).toBe("");
  });
  test("tooltip has last open, and first open when several", () => {
    const one = opensTooltip({ count: 1, firstAt: "2026-12-25T00:40:00Z", lastAt: "2026-12-25T00:40:00Z" }, "America/New_York");
    expect(one).toBe("Last Opened Dec 24, 2026 7:40 PM");
    const many = opensTooltip({ count: 3, firstAt: "2026-12-20T15:00:00Z", lastAt: "2026-12-25T00:40:00Z" }, "America/New_York");
    expect(many).toBe("Last Opened Dec 24, 2026 7:40 PM\nFirst Opened Dec 20, 2026 10:00 AM");
    expect(opensTooltip({ count: 0, firstAt: null, lastAt: null })).not.toContain("—");
  });
  test("stats rows map by agreement; missing id is zero; no map is null", () => {
    const m = opensByAgreement([{ agreement_id: AG, open_count: "4", first_opened_at: "2026-12-20T15:00:00Z", last_opened_at: "2026-12-25T00:40:00Z" }, { nope: 1 }]);
    expect(opensFor(m, AG)).toEqual({ count: 4, firstAt: "2026-12-20T15:00:00Z", lastAt: "2026-12-25T00:40:00Z" });
    expect(opensFor(m, "other")).toEqual({ count: 0, firstAt: null, lastAt: null });
    expect(opensFor(null, AG)).toBeNull();
    expect(opensByAgreement("bad").size).toBe(0);
  });
});

describe("session id", () => {
  test("reused within the tab, valid shape, survives blocked storage", () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const a = signSessionId(s);
    expect(SIGN_SESSION_RE.test(a)).toBe(true);
    expect(store.get(SIGN_SESSION_STORAGE_KEY)).toBe(a);
    expect(signSessionId(s)).toBe(a);
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => {} };
    expect(SIGN_SESSION_RE.test(signSessionId(blocked as any))).toBe(true);
    expect(SIGN_SESSION_RE.test(signSessionId(null))).toBe(true);
  });
});

describe("recording", () => {
  test("a renter open is sent to record_agreement_open with a hashed session and user agent, no IP", async () => {
    const admin = fakeAdmin();
    const out = await recordAgreementOpen(admin, {
      agreementId: AG,
      recipientId: null,
      sessionId: "abcdefabcdefabcdef12",
      request: req({ "user-agent": "Mozilla/5.0 Test", "cf-connecting-ip": "1.2.3.4" }),
    });
    expect(out).toBe("counted");
    expect(admin.calls).toHaveLength(1);
    const { fn, args } = admin.calls[0];
    expect(fn).toBe("record_agreement_open");
    expect(args._agreement_id).toBe(AG);
    expect(args._session_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(args._session_hash).not.toContain("abcdef");
    expect(args._user_agent).toBe("Mozilla/5.0 Test");
    expect(args._debounce_seconds).toBe(120);
    expect(JSON.stringify(args)).not.toContain("1.2.3.4");
  });
  test("same session gives the same hash (so the database can debounce); another tab differs", async () => {
    const admin = fakeAdmin({ rpc: () => ({ data: false, error: null }) });
    const a = await recordAgreementOpen(admin, { agreementId: AG, sessionId: "sessionAAAAAAAAAAAA1", request: req() });
    await recordAgreementOpen(admin, { agreementId: AG, sessionId: "sessionAAAAAAAAAAAA1", request: req() });
    await recordAgreementOpen(admin, { agreementId: AG, sessionId: "sessionBBBBBBBBBBBB2", request: req() });
    expect(a).toBe("debounced");
    expect(admin.calls[0].args._session_hash).toBe(admin.calls[1].args._session_hash);
    expect(admin.calls[2].args._session_hash).not.toBe(admin.calls[0].args._session_hash);
  });
  test("a bad or missing session falls back to the browser string", async () => {
    const admin = fakeAdmin();
    await recordAgreementOpen(admin, { agreementId: AG, sessionId: "x y", request: req({ "user-agent": "UA1" }) });
    await recordAgreementOpen(admin, { agreementId: AG, sessionId: null, request: req({ "user-agent": "UA1" }) });
    expect(admin.calls[0].args._session_hash).toBe(admin.calls[1].args._session_hash);
  });
  test("staff signed in: not counted, nothing written", async () => {
    const admin = fakeAdmin({ user: "staff-user" });
    const out = await recordAgreementOpen(admin, {
      agreementId: AG,
      sessionId: "abcdefabcdefabcdef12",
      request: req({ authorization: "Bearer staff-token" }),
      getActor: async (id) => (id === "staff-user" ? { tier: "owner" } : null),
    });
    expect(out).toBe("staff");
    expect(admin.calls).toHaveLength(0);
  });
  test("a signed-in renter (no staff role) still counts", async () => {
    const admin = fakeAdmin({ user: "renter-user" });
    const out = await recordAgreementOpen(admin, { agreementId: AG, sessionId: "abcdefabcdefabcdef12", request: req({ authorization: "Bearer r" }), getActor: async () => null });
    expect(out).toBe("counted");
  });
  test("an unreadable sign-in is not staff", async () => {
    const admin = fakeAdmin({ user: null });
    expect(await isStaffRequest(admin, req({ authorization: "Bearer junk" }), async () => ({}))).toBe(false);
    expect(await isStaffRequest(admin, req(), async () => ({}))).toBe(false);
  });
  test("never throws: missing migration or a crash is skipped", async () => {
    const missing = fakeAdmin({ rpc: () => ({ data: null, error: { code: "PGRST202", message: "not found" } }) });
    expect(await recordAgreementOpen(missing, { agreementId: AG, request: req() })).toBe("skipped");
    const boom = fakeAdmin({ rpc: () => { throw new Error("down"); } });
    expect(await recordAgreementOpen(boom, { agreementId: AG, request: req() })).toBe("skipped");
  });
  test("stats: null until set up, so nothing false is shown", async () => {
    expect(await loadAgreementOpens(fakeAdmin({ rpc: () => ({ data: null, error: { message: "missing" } }) }), [AG])).toBeNull();
    const ok = await loadAgreementOpens(fakeAdmin({ rpc: () => ({ data: [{ agreement_id: AG, open_count: 2, first_opened_at: null, last_opened_at: "2026-12-25T00:40:00Z" }], error: null }) }), [AG, AG]);
    expect(ok?.get(AG)?.count).toBe(2);
    expect((await loadAgreementOpens(fakeAdmin(), []))?.size).toBe(0);
  });
});

describe("wiring", () => {
  const fns = read("src/lib/agreements.functions.ts");
  const byToken = fns.slice(fns.indexOf("export const getAgreementByToken"), fns.indexOf("async function agreementPortalAccess"));
  test("only the public signing read records an open, after the expired and voided checks", () => {
    expect(byToken).toContain("recordAgreementOpen(");
    expect(byToken.indexOf("recordAgreementOpen(")).toBeGreaterThan(byToken.indexOf('ag.status === "voided"'));
    expect(byToken.indexOf("recordAgreementOpen(")).toBeGreaterThan(byToken.indexOf("expired: true };\n    }"));
    const others = fns.replace(byToken, "");
    expect(others).not.toContain("recordAgreementOpen(");
    expect(fns.match(/record_agreement_open/g) ?? []).toHaveLength(0);
  });
  test("the signing page sends a per-tab session id", () => {
    const page = read("src/routes/sign.$token.tsx");
    expect(page).toContain("signSessionId(");
    expect(page).toContain("window.sessionStorage");
    expect(page).toContain("data: { token, session }");
  });
  test("staff lists read counts; shown on the profile card, the rental card and Same Car", () => {
    expect(fns).toContain("loadAgreementOpens(supabaseAdmin, ids)");
    expect(read("src/lib/bookings.functions.ts")).toContain("loadAgreementOpens(sb,");
    for (const f of ["src/components/admin/AgreementsCard.tsx", "src/components/admin/BookingDetails.tsx", "src/components/admin/SameCarAgreements.tsx"]) {
      expect(read(f)).toContain("<AgreementOpensBadge");
    }
  });
  test("no renter-facing page imports the counts", () => {
    for (const f of ["src/routes/sign.$token.tsx", "src/routes/portal.tsx"]) {
      const s = read(f);
      expect(s).not.toContain("agreement_open_stats");
      expect(s).not.toContain("AgreementOpensBadge");
    }
  });
});
