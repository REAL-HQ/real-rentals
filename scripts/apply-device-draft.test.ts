// Applicants were knocked out mid-application on mobile (Dolmar, Dec 5): the
// resume token lived only in this tab's sessionStorage, so an app switch or a
// discarded tab lost it, and coming back through /apply matched their own
// draft and sent a secure link. Same device must resume; a different device
// still gets only the emailed link. Runs the real savePartialApplication
// handler against an in-memory database. No network, nothing sent.
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let sent: string[] = [];
let tokens: string[] = [];
let seq = 0;
let liveSessions: Record<string, string> = {};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let lim = Infinity;
  let op: "select" | "update" | "insert" = "select";
  let payload: any = null;
  const rows = () => (db[table] ??= []);
  const run = () => {
    if (op === "insert") {
      const list = Array.isArray(payload) ? payload : [payload];
      const out = list.map((p: Row) => ({ id: `${table}-${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), ...p }));
      rows().push(...out);
      return out;
    }
    let hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, payload));
    if (q._sort) hit = [...hit].sort((a, b) => (q._sort.asc ? 1 : -1) * String(a[q._sort.k]).localeCompare(String(b[q._sort.k])));
    return hit.slice(0, lim);
  };
  const q: any = {
    select: () => q,
    eq: (k: string, v: any) => (filters.push((r) => r[k] === v), q),
    in: (k: string, vs: any[]) => (filters.push((r) => vs.includes(r[k])), q),
    is: (k: string, v: any) => (filters.push((r) => (r[k] ?? null) === v), q),
    ilike: (k: string, v: string) => (filters.push((r) => String(r[k] ?? "").toLowerCase() === v.replace(/\\(.)/g, "$1").toLowerCase()), q),
    order: (k: string, o?: { ascending?: boolean }) => Object.assign(q, { _sort: { k, asc: o?.ascending !== false } }),
    limit: (n: number) => ((lim = n), q),
    insert: (p: any) => ((op = "insert"), (payload = p), q),
    update: (p: any) => ((op = "update"), (payload = p), q),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0], error: null }),
    then: (res: any, rej: any) => {
      return Promise.resolve({ data: run(), error: null }).then(res, rej);
    },
  };
  return q;
}
const supabaseAdmin = { from: (t: string) => query(t) };

let handler: (a: { data: any }) => Promise<any>;
mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain: any = {
      middleware: () => chain,
      inputValidator: (v: any) => ((chain._v = v), chain),
      handler: (h: any) => {
        const fn = (a: { data: any }) => h({ data: chain._v ? chain._v(a.data) : a.data });
        if (!handler) handler = fn;
        return fn;
      },
    };
    return chain;
  },
  useServerFn: (f: any) => f,
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin }));
const realTok = await import("@/lib/resume-tokens.server");
const realEmail = await import("@/lib/email.server");
mock.module("@/lib/resume-tokens.server", () => ({
  ...realTok,
  issueResumeToken: async (_: any, id: string) => (tokens.push(id), `tok-${id}`),
  // Live session tokens this test knows about: raw token -> application id.
  resolveResumeToken: async (_: any, raw: string) => {
    const id = liveSessions[raw];
    if (!id) throw new Error("This link is no longer valid.");
    return id;
  },
}));
mock.module("@/lib/email.server", () => ({
  ...realEmail,
  sendApplicationResumeEmail: async ({ applicationId }: any) => (sent.push(applicationId), { ok: true }),
  sendPortalHandoffEmail: async () => (sent.push("portal"), { ok: true }),
  sendLeadAlertEmail: async () => ({ ok: true }),
}));
mock.module("@/lib/portal-handoff", () => ({
  shouldHandoffToPortal: async (_: any, app: any) => ["approved", "active"].includes(app?.status),
}));
mock.module("@/lib/step-one-email.server", () => ({ sendStepOneThankYouEmail: async () => (sent.push("step1"), { ok: true }) }));
mock.module("@/lib/fleet-webhook.server", () => ({ dispatchFleetWebhooks: async () => ({}) }));
mock.module("@/lib/phone-match-alert.server", () => ({
  sendPhoneMatchEmailDiffersAlert: async () => ({ status: "sent" }),
}));

const mod = await import("@/lib/applications.functions");
const save = mod.savePartialApplication as unknown as (a: { data: any }) => Promise<any>;
const dd = await import("@/lib/device-draft");
const { slidResumeExpiry, RESUME_TOKEN_DAYS } = realTok;

const EMAIL = "draft.owner@example.com";
const TOKEN = "session-token-for-draft-0001";
const form = (over: Row = {}) => ({
  full_name: "Pat Example", phone: "8135550199", email: EMAIL, sms_consent: false,
  market_id: null, city: null, state: null, source: "homepage", ...over,
});
const draft = (status = "partial", extra: Row = {}) => {
  const row = { id: "draft-app", email: EMAIL, full_name: "Pat Example", phone: "8135550199", status, current_step: "driving", created_at: "2026-12-04T19:29:11Z", deleted_at: null, primary_application_id: null, resubmission_count: 0, resubmission_history: [], ...extra };
  db.applications.push(row);
  return row;
};

beforeEach(() => {
  db = { applications: [], applicant_autoclose: [], application_identity_reviews: [] };
  sent = []; tokens = []; seq = 0; liveSessions = {};
});

describe("savePartialApplication: same device resumes its own draft", () => {
  test("own live session token for the matched draft: token back, no email, nothing written", async () => {
    draft();
    liveSessions[TOKEN] = "draft-app";
    const r = await save({ data: form({ device_token: TOKEN }) });
    expect(r.token).toBe(TOKEN);
    expect(r.resumed).toBe(true);
    expect(r.id).toBeNull();
    expect(sent).toEqual([]);
    expect(tokens).toEqual([]);
    const row = db.applications[0];
    expect(row.resubmission_count).toBe(0);
    expect(row.device_token).toBeUndefined();
    expect(db.applications).toHaveLength(1);
  });

  test("no device token (a different device): still only the emailed secure link", async () => {
    draft();
    liveSessions[TOKEN] = "draft-app";
    const r = await save({ data: form() });
    expect(r.token).toBeNull();
    expect(r.resumed).toBeUndefined();
    expect(sent).toEqual(["draft-app"]);
  });

  test("a token for somebody else's application does not open this one", async () => {
    draft();
    liveSessions[TOKEN] = "other-app";
    const r = await save({ data: form({ device_token: TOKEN }) });
    expect(r.token).toBeNull();
    expect(sent).toEqual(["draft-app"]);
  });

  test("a dead, revoked or recovery token falls back to the secure link", async () => {
    draft();
    const r = await save({ data: form({ device_token: "not-a-live-session-token" }) });
    expect(r.token).toBeNull();
    expect(sent).toEqual(["draft-app"]);
  });

  test("phone match with a different email never resumes, even with a token", async () => {
    draft();
    liveSessions[TOKEN] = "draft-app";
    const r = await save({ data: form({ email: "someone.else@example.com", device_token: TOKEN }) });
    expect(r.token).toBeNull();
    expect(r.linkStatus).toBe("review");
  });

  test("closed draft starts fresh as before; the device token is not reused", async () => {
    draft("closed");
    liveSessions[TOKEN] = "draft-app";
    const r = await save({ data: form({ device_token: TOKEN }) });
    expect(r.token).toBeNull();
    expect(r.fresh).toBe(true);
  });

  test("brand-new applicant with a stale device token still gets a new application", async () => {
    const r = await save({ data: form({ device_token: TOKEN }) });
    expect(r.token).toMatch(/^tok-/);
    expect(r.resumed).toBeUndefined();
    expect(db.applications[0].device_token).toBeUndefined();
  });
});

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("device draft storage", () => {
  const now = Date.parse("2026-12-05T15:48:00Z");
  test("remember then read within the active window", () => {
    const s = memStore();
    dd.rememberDeviceDraft(TOKEN, now, s);
    expect(dd.readDeviceDraft(s)).toEqual({ token: TOKEN, savedAt: now });
    expect(dd.activeDeviceDraftToken(now + 60_000, s)).toBe(TOKEN);
    expect(dd.activeDeviceDraftToken(now + dd.ACTIVE_WINDOW_MS, s)).toBe(TOKEN);
  });
  test("idle past the window: not opened silently, but kept as proof for Step 1", () => {
    const s = memStore();
    dd.rememberDeviceDraft(TOKEN, now, s);
    expect(dd.activeDeviceDraftToken(now + dd.ACTIVE_WINDOW_MS + 1, s)).toBeNull();
    expect(dd.readDeviceDraft(s)?.token).toBe(TOKEN);
  });
  test("every save refreshes the window", () => {
    const s = memStore();
    dd.rememberDeviceDraft(TOKEN, now, s);
    dd.rememberDeviceDraft(TOKEN, now + dd.ACTIVE_WINDOW_MS, s);
    expect(dd.activeDeviceDraftToken(now + dd.ACTIVE_WINDOW_MS + 60_000, s)).toBe(TOKEN);
  });
  test("card links and junk are never stored or read", () => {
    const s = memStore();
    dd.rememberDeviceDraft("card.abcdefghijklmnopqrstuvwxyz", now, s);
    expect(dd.readDeviceDraft(s)).toBeNull();
    dd.rememberDeviceDraft("short", now, s);
    expect(dd.readDeviceDraft(s)).toBeNull();
    s.setItem("rr.device-draft", "{not json");
    expect(dd.readDeviceDraft(s)).toBeNull();
  });
  test("forget clears only the matching token when one is given", () => {
    const s = memStore();
    dd.rememberDeviceDraft(TOKEN, now, s);
    dd.forgetDeviceDraft("another-token-xxxxxxxxxxxx", s);
    expect(dd.readDeviceDraft(s)?.token).toBe(TOKEN);
    dd.forgetDeviceDraft(TOKEN, s);
    expect(dd.readDeviceDraft(s)).toBeNull();
  });
  test("a savedAt far in the future is not trusted", () => {
    const s = memStore();
    dd.rememberDeviceDraft(TOKEN, now + 60 * 60_000, s);
    expect(dd.activeDeviceDraftToken(now, s)).toBeNull();
  });
});

describe("session token does not lapse while in use", () => {
  const day = 86400_000;
  const created = Date.parse("2026-12-04T19:29:11Z");
  const row = { created_at: new Date(created).toISOString(), expires_at: new Date(created + RESUME_TOKEN_DAYS * day).toISOString() };
  test("early in the window: no write", () => {
    expect(slidResumeExpiry(row, created + day)).toBeNull();
  });
  test("past halfway: slides to 14 days from now and stays a session row", () => {
    const now = created + 10 * day;
    const next = slidResumeExpiry(row, now)!;
    expect(Date.parse(next)).toBe(now + RESUME_TOKEN_DAYS * day);
    expect(realTok.tokenKindOf({ created_at: row.created_at, expires_at: next })).toBe("session");
  });
  test("expired, recovery and card rows never slide", () => {
    expect(slidResumeExpiry(row, created + 15 * day)).toBeNull();
    const rec = { created_at: row.created_at, expires_at: new Date(created + 30 * 60_000).toISOString() };
    expect(slidResumeExpiry(rec, created + 60_000)).toBeNull();
    const card = { created_at: row.created_at, expires_at: new Date(created + realTok.CARD_LINK_MS).toISOString() };
    expect(slidResumeExpiry(card, created + 70 * 3600_000)).toBeNull();
  });
});

describe("wiring", () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  test("/thank-you falls back to this device's draft when the tab lost its token", () => {
    const s = src("src/routes/thank-you.tsx");
    expect(s).toContain("activeDeviceDraftToken(Date.now())");
    expect(s).toContain("forgetDeviceDraft(token)");
  });
  test("/apply still never opens a tab stash silently, and sends the device token with Step 1", () => {
    const s = src("src/routes/apply.tsx");
    expect(s).toContain("useResumeToken(t, { allowStashed: false })");
    expect(s).toContain("device_token: readDeviceDraft()?.token ?? null");
    expect(s).toContain("Continue Your Application");
  });
  test("the wizard refreshes the device draft on every save and forgets it when done", () => {
    const s = src("src/components/site/ApplicationWizard.tsx");
    expect((s.match(/rememberDeviceDraft\(token\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(s).toContain("forgetDeviceDraft();");
  });
});
