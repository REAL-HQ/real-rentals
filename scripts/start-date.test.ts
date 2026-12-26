// Start date: date-only formatting in America/New_York, FLEET honor/409,
// and application contract_start_date sync.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

const { fmtDate, fmtDateWeekday, dateOnly, isoFromDateLabel } = await import("@/lib/date-format");
const { fmtDay } = await import("@/lib/payment-received");
const fleet = await import("@/lib/fleet-agreement.server");
const startApi = await import("@/lib/rental-start-date.server");
const { recordFillsFromDetails } = await import("@/lib/agreement-fills");

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let n = 1;
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q, insert: (r: Row) => { op = "insert"; payload = r; return q; }, update: (r: Row) => { op = "update"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      order: () => q, limit: () => q,
      maybeSingle: () => { single = true; return q; }, single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table];
      if (op === "insert") { const r = { id: `${table}-${n++}`, ...payload }; rows.push(r); return { data: { id: r.id }, error: null }; }
      const hit = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") { hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null }; }
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    return q;
  }
  return { from, state };
}

const KEY = "k".repeat(40);
const NOW = new Date("2026-12-26T20:10:00Z");
const A = "11111111-1111-4111-8111-111111111111";
const V = "44444444-4444-4444-8444-444444444444";
const R = "22222222-2222-4222-8222-222222222222";

describe("date-only display in America/New_York", () => {
  test("2026-12-29 renders as Tue, Dec 29 and Dec 29, 2026", () => {
    expect(dateOnly("2026-12-29")).toBe("2026-12-29");
    expect(fmtDateWeekday("2026-12-29")).toBe("Tue, Dec 29");
    expect(fmtDate("2026-12-29")).toBe("Dec 29, 2026");
    expect(fmtDay("2026-12-29")).toBe("Tue, Dec 29");
    expect(fmtDate("2026-12-29T00:00:00.000Z")).toBe("Dec 29, 2026");
    expect(isoFromDateLabel("Dec 29, 2026")).toBe("2026-12-29");
    // The classic bug: UTC midnight shown in Eastern is the day before.
    const shifted = new Date("2026-12-29").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
    expect(shifted).toBe("Mon, Dec 28");
    expect(fmtDateWeekday("2026-12-29")).not.toBe(shifted);
  });
});

describe("agreement fills sync a stale start", () => {
  test("a reviewed start that differs from contract_start_date is written back", () => {
    const fills = recordFillsFromDetails(
      { id: A, contract_start_date: "2026-12-28", contract_end_date: null },
      null,
      { startDate: "2026-12-29", endDate: "2027-01-26" } as any,
      { datesFromRental: false, startIso: "2026-12-28", endIso: null },
    );
    expect(fills.find((f) => f.column === "contract_start_date")?.value).toBe("2026-12-29");
    expect(fills.find((f) => f.column === "contract_end_date")?.value).toBe("2027-01-26");
  });
});

describe("FLEET send-agreement start_date", () => {
  const seed = (start: string) => ({
    applications: [{ id: A, status: "approved", full_name: "Test Renter", email: "t@example.com", phone: null, deleted_at: null, contract_start_date: start, contract_end_date: "2027-01-26" }],
    rentals: [] as Row[],
    audit_log: [{ id: "aud-1", action: "application.approved", entity_id: A, actor_user_id: "99999999-9999-4999-8999-999999999999", actor_email: "rosa@drivereal.com", actor_role: "team", metadata: {}, created_at: "2026-12-20T16:00:00Z" }],
    agreement_terms_confirmations: [],
  });

  async function send(db: any, body: Row, checkStart: string) {
    const issued: any[] = [];
    const res = await fleet.handleFleetSendAgreement(new Request("https://drivereal.com/api/public/fleet/send-agreement", {
      method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }), {
      admin: db, env: { FLEET_API_KEY: KEY }, now: () => NOW, audit: async () => {},
      check: async () => ({ blockers: [], weeklyRate: 325, deposit: 0, startDate: db.state.applications[0].contract_start_date ?? checkStart, vehicleId: V, vehicleLabel: "2021 Toyota Camry" }),
      hasOpenOrSigned: async () => false,
      dncSuppressed: async () => false,
      reservationFee: { enabled: false, amount: 0 },
      issue: async () => { issued.push(1); return { id: "agr-1", url: "https://drivereal.com/sign/SECRET", delivery: { email: "sent", sms: "sent", delivered: true } }; },
    });
    return { status: res.status, body: await res.json(), issued };
  }

  test("approved_by_staff honors start_date 2026-12-29 and syncs contract_start_date", async () => {
    const db = fakeDb(seed("2026-12-28"));
    const r = await send(db, { lead_id: A, approved_by_staff: "Dolmar approved the Dec 29 start", start_date: "2026-12-29" }, "2026-12-28");
    expect(r.status).toBe(201);
    expect(db.state.applications[0].contract_start_date).toBe("2026-12-29");
    expect(r.body.terms.start_date).toBe("2026-12-29");
    expect(r.issued).toHaveLength(1);
  });

  test("no start_date keeps existing behavior", async () => {
    const db = fakeDb(seed("2026-12-28"));
    const r = await send(db, { lead_id: A, approved_by_staff: "Dolmar approved on Dec 9" }, "2026-12-28");
    expect(r.status).toBe(201);
    expect(db.state.applications[0].contract_start_date).toBe("2026-12-28");
    expect(r.body.terms.start_date).toBe("2026-12-28");
  });

  test("a booked pickup on a different day returns 409 with expected vs existing", async () => {
    const db = fakeDb({
      ...seed("2026-12-28"),
      rentals: [{ id: R, application_id: A, status: "reserved", start_date: "2026-12-28", reservation_note: JSON.stringify({ reservation_details: 1, pickup_time: "11:30", pickup_location: "Tampa" }) }],
    });
    const r = await send(db, { lead_id: A, approved_by_staff: "Dolmar approved the Dec 29 start", start_date: "2026-12-29" }, "2026-12-28");
    expect(r.status).toBe(409);
    expect(r.body.expected).toBe("2026-12-29");
    expect(r.body.existing).toBe("2026-12-28");
    expect(r.body.mismatch).toMatchObject({ field: "start_date", expected: "2026-12-29", existing: "2026-12-28" });
    expect(r.issued).toHaveLength(0);
    expect(db.state.applications[0].contract_start_date).toBe("2026-12-28");
  });
});

describe("FLEET set-start-date", () => {
  test("sets start without sending and syncs the application", async () => {
    const db = fakeDb({
      applications: [{ id: A, status: "approved", deleted_at: null, contract_start_date: "2026-12-28", contract_end_date: null }],
      rentals: [{ id: R, application_id: A, status: "pending_reservation", start_date: "2026-12-28", reservation_note: null }],
    });
    const audits: any[] = [];
    const res = await startApi.handleFleetSetStartDate(new Request("https://drivereal.com/api/public/fleet/set-start-date", {
      method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ lead_id: A, start_date: "2026-12-29" }),
    }), { admin: db, env: { FLEET_API_KEY: KEY }, audit: async (e) => { audits.push(e); } });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, start_date: "2026-12-29", sent: false, changed: true });
    expect(db.state.applications[0].contract_start_date).toBe("2026-12-29");
    expect(db.state.rentals[0].start_date).toBe("2026-12-29");
    expect(audits[0].action).toBe("rental.start_date_updated");
  });
});

describe("wiring", () => {
  test("set-start-date route exists; send-agreement reads start_date", () => {
    expect(readFileSync("src/routes/api/public/fleet/set-start-date.ts", "utf8")).toContain("/api/public/fleet/set-start-date");
    expect(readFileSync("src/lib/fleet-agreement.server.ts", "utf8")).toContain("requestedStart");
    expect(readFileSync("src/lib/agreement-fills.ts", "utf8")).toContain("stale");
  });
});
