/**
 * Kameron Atkinson showed Waitlist #8 on Drivers while his rental was Active (Dolmar, Dec 17 2026).
 * 1. Active always wins on the Status pill and the Waitlist count.
 * 2. Activate Rental closes the hold inside the request, not in a bare void promise.
 * 3. Auto-waitlist skips applicants who already have a pending or reserved rental.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApplicationStatusCell } from "../src/components/admin/ApplicationStatusCell";
import { applicationFilterCount } from "../src/lib/application-status";
import {
  NO_WAITLIST_RENTAL_STATUSES,
  enrollApprovedApplicants,
  releaseActivatedRenterHold,
} from "../src/lib/fleet-capacity.server";

const KAMERON = "54d0b9ce-be34-4efa-96c6-35a57e44a1c8";

function cell(props: { held: boolean; isActiveRenter: boolean; status?: string; holdPosition?: number }) {
  return renderToStaticMarkup(
    createElement(ApplicationStatusCell, {
      applicationId: KAMERON,
      row: {},
      status: props.status ?? "active",
      display: { blacklisted: false, needsStaff: false, label: "", title: null } as any,
      held: props.held,
      holdPosition: props.holdPosition,
      hasOpenRental: props.isActiveRenter,
      isActiveRenter: props.isActiveRenter,
      tier: "owner",
      onChoose: () => {},
    }),
  );
}

describe("Status pill: Active wins over a leftover hold", () => {
  test("an active renter with an open hold shows Active, never Waitlist #8", () => {
    const html = cell({ held: true, isActiveRenter: true, holdPosition: 8 });
    expect(html).toContain("Active");
    expect(html).not.toContain("Waitlist");
  });
  test("a held applicant without an active rental still shows Waitlist #n", () => {
    const html = cell({ held: true, isActiveRenter: false, status: "approved", holdPosition: 3 });
    expect(html).toContain("Waitlist #3");
  });
  test("the Waitlist count skips active renters with a leftover hold", () => {
    const drivers = [
      { id: KAMERON, status: "active" },
      { id: "b", status: "approved" },
      { id: "c", status: "waitlist" },
    ];
    const held = new Set([KAMERON, "b"]);
    expect(applicationFilterCount("waitlist", drivers, held, new Set([KAMERON]), 0)).toBe(2);
    expect(applicationFilterCount("waitlist", drivers, held, new Set(), 0)).toBe(3);
    expect(applicationFilterCount("active", drivers, held, new Set([KAMERON]), 0)).toBe(1);
  });
});

/** A small fake of the supabase-js query builder over in-memory tables. */
function fakeAdmin(tables: Record<string, any[]>) {
  const log: { table: string; op: string; patch?: any }[] = [];
  function builder(table: string) {
    let op = "select";
    let patch: any = null;
    let insertRow: any = null;
    const filters: ((r: any) => boolean)[] = [];
    let rangeArgs: [number, number] | null = null;
    let limitN: number | null = null;
    const run = () => {
      const rows = (tables[table] ??= []);
      if (op === "insert") {
        rows.push({ id: crypto.randomUUID(), removed_at: null, ...insertRow });
        log.push({ table, op, patch: insertRow });
        return { data: null, error: null };
      }
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        for (const r of hit) Object.assign(r, patch);
        log.push({ table, op, patch });
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      const count = hit.length;
      if (rangeArgs) hit = hit.slice(rangeArgs[0], rangeArgs[1] + 1);
      if (limitN != null) hit = hit.slice(0, limitN);
      return { data: hit, error: null, count };
    };
    const b: any = {
      select: () => b,
      insert: (row: any) => { op = "insert"; insertRow = row; return b; },
      update: (p: any) => { op = "update"; patch = p; return b; },
      eq: (k: string, v: any) => { filters.push((r) => r[k] === v); return b; },
      neq: (k: string, v: any) => { filters.push((r) => r[k] !== v); return b; },
      in: (k: string, vs: any[]) => { filters.push((r) => vs.includes(r[k])); return b; },
      is: (k: string, v: any) => { filters.push((r) => (r[k] ?? null) === v); return b; },
      not: () => b,
      order: () => b,
      gte: () => b,
      lte: () => b,
      range: (a: number, z: number) => { rangeArgs = [a, z]; return b; },
      limit: (n: number) => { limitN = n; return b; },
      maybeSingle: () => Promise.resolve({ ...run(), data: (run().data as any[])?.[0] ?? null }),
      single: () => Promise.resolve({ ...run(), data: (run().data as any[])?.[0] ?? null }),
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  }
  return { from: builder, rpc: async () => ({ data: null, error: null }), log, tables };
}

describe("auto-waitlist skips applicants who already have a car", () => {
  test("covers active, pending_reservation, reserved and on_hold", () => {
    expect([...NO_WAITLIST_RENTAL_STATUSES]).toEqual(["active", "pending_reservation", "reserved", "on_hold"]);
  });
  test("a pending reservation is not enrolled; a plain approved applicant is", async () => {
    const app = (id: string) => ({ id, full_name: id, status: "approved", created_at: "2026-12-01T00:00:00Z", approved_at: "2026-12-01T00:00:00Z", sms_consent: false, email: null, phone: null, deleted_at: null });
    const admin = fakeAdmin({
      applications: [app(KAMERON), app("reserved-app"), app("on-hold-app"), app("plain")],
      rentals: [
        { id: "r1", application_id: KAMERON, status: "pending_reservation" },
        { id: "r2", application_id: "reserved-app", status: "reserved" },
        { id: "r3", application_id: "on-hold-app", status: "on_hold" },
      ],
      application_waitlist_holds: [],
    });
    const added = await enrollApprovedApplicants(admin, { now: new Date("2026-12-09T22:43:52Z") });
    expect(added).toBe(1);
    expect(admin.tables.application_waitlist_holds.map((h: any) => h.application_id)).toEqual(["plain"]);
  });
  test("the enroll read uses the full status list, not just active", () => {
    const src = readFileSync("src/lib/fleet-capacity.server.ts", "utf8");
    expect(src).toContain('.in("status", [...NO_WAITLIST_RENTAL_STATUSES])');
  });
});

describe("activation closes the hold inside the request", () => {
  test("the hold is closed before releaseActivatedRenterHold returns, and side effects are kept alive", async () => {
    const admin = fakeAdmin({
      application_waitlist_holds: [{ id: "273ce41c", application_id: KAMERON, source: "auto_capacity", removed_at: null }],
      vehicles: [],
      rentals: [],
      app_settings: [],
    });
    let kept = 0;
    const released = await releaseActivatedRenterHold(admin, {
      applicationId: KAMERON,
      vehicleId: "car-sivz89",
      removedBy: "staff-1",
      keepAlive: async (work) => { kept++; await work.catch(() => {}); return "done"; },
    });
    expect(released).toBe(1);
    const hold = admin.tables.application_waitlist_holds[0];
    expect(hold.removed_at).not.toBeNull();
    expect(hold.removed_by).toBe("staff-1");
    expect(kept).toBe(1);
  });
  test("never throws when the database errors", async () => {
    const broken = { from: () => { throw new Error("db down"); } };
    expect(await releaseActivatedRenterHold(broken, { applicationId: KAMERON, removedBy: null })).toBe(0);
  });
  test("activateRentalCore awaits the release and no longer fires a bare void promise for it", () => {
    const src = readFileSync("src/lib/rentals.functions.ts", "utf8");
    const start = src.indexOf("export async function activateRentalCore");
    const end = src.indexOf("export const endRental");
    const body = src.slice(start, end);
    expect(body).toContain("await releaseActivatedRenterHold(supabaseAdmin, {");
    expect(body).toContain("keepAlive(work, { maxWaitMs: 4000 })");
    expect(body).not.toContain("releaseApplicationId");
    expect(body).not.toContain("scheduleCapacitySideEffects");
  });
});
