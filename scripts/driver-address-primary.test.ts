import { describe, expect, it } from "bun:test";
import { pickPrimaryTarget, setPrimaryAddressCore } from "../src/lib/driver-address-primary.server";
import { pickAgreementRental } from "../src/lib/agreement-dates";

// In-memory driver_addresses + applications with the one-primary rule and the apply-primary sync.
function fakeDb(rows: any[], app: any) {
  const db = { rows: rows.map((r) => ({ ...r })), app: { ...app }, log: [] as string[] };
  const conflict = () => db.rows.filter((r) => r.is_primary).length > 1 ? { code: "23505", message: "one primary" } : null;
  const sync = (r: any) => { if (r.is_primary) Object.assign(db.app, { address: r.line1, city: r.city, state: r.state, zip: r.zip }); };
  function table(name: string) {
    const filters: [string, any][] = [];
    let op = "select";
    let payload: any = null;
    const match = (r: any) => filters.every(([k, v]) => r[k] === v);
    const run = () => {
      if (name === "applications") return { data: { ...db.app }, error: null };
      if (op === "select") return { data: db.rows.filter(match).map((r) => ({ ...r })), error: null };
      if (op === "insert") {
        const r = { id: "new-row", ...payload };
        db.rows.push(r);
        const e = conflict();
        if (e) { db.rows.pop(); return { data: null, error: e }; }
        sync(r);
        return { data: { id: r.id }, error: null };
      }
      const before = db.rows.map((r) => ({ ...r }));
      const hit = db.rows.filter(match);
      for (const r of hit) Object.assign(r, payload);
      const e = conflict();
      if (e) { db.rows = before; return { data: null, error: e }; }
      hit.forEach(sync);
      db.log.push(String(payload.is_primary));
      return { data: hit.map((r) => ({ id: r.id })), error: null };
    };
    const q: any = {
      select: () => q,
      update: (p: any) => { op = "update"; payload = p; return q; },
      insert: (p: any) => { op = "insert"; payload = p; return q; },
      eq: (k: string, v: any) => { filters.push([k, v]); return q; },
      single: async () => run(),
      maybeSingle: async () => run(),
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  }
  return { db, admin: { from: table } };
}

const APP = "app-1";
const OLD = { id: "old", application_id: APP, line1: "4829 WALLABA DR", city: "New Port Richey", state: "FL", zip: "34653-2201", is_primary: true };
const LIC = { id: "lic", application_id: APP, line1: "7825 Wallaba Ln", city: "New Port Richey", state: "FL", zip: "34653", is_primary: false };

describe("Make Primary (one primary per driver)", () => {
  it("clears the old primary first, then sets the new one; the application follows", async () => {
    const { db, admin } = fakeDb([OLD, LIC], { address: OLD.line1 });
    const res = await setPrimaryAddressCore(admin, { applicationId: APP, addressId: LIC.id });
    expect(res.changed).toBe(true);
    expect(db.rows.filter((r) => r.is_primary).map((r) => r.id)).toEqual(["lic"]);
    expect(res.application.address).toBe("7825 Wallaba Ln");
    expect(db.log[0]).toBe("false");
  });
  it("editing the primary to match another saved address switches without a conflict", async () => {
    const { db, admin } = fakeDb([OLD, LIC], { address: OLD.line1 });
    await setPrimaryAddressCore(admin, { applicationId: APP, parts: { line1: "7825  wallaba ln", city: "New Port Richey", state: "FL", zip: "34653" } });
    expect(db.rows.filter((r) => r.is_primary).map((r) => r.id)).toEqual(["lic"]);
  });
  it("new text for the primary address edits it in place", async () => {
    const { db, admin } = fakeDb([OLD, LIC], { address: OLD.line1 });
    const res = await setPrimaryAddressCore(admin, { applicationId: APP, parts: { line1: "1 Main St", city: "Tampa", state: "FL", zip: "33610" } });
    expect(db.rows.find((r) => r.id === "old")!.line1).toBe("1 Main St");
    expect(res.application.city).toBe("Tampa");
  });
  it("a missing address is a real error, not a silent success", async () => {
    const { admin } = fakeDb([OLD], {});
    await expect(setPrimaryAddressCore(admin, { applicationId: APP, addressId: "lic" })).rejects.toThrow(/no longer on this profile/);
  });
  it("matches the target by id or by normalized address", () => {
    expect(pickPrimaryTarget([OLD, LIC] as any, { applicationId: APP, addressId: "lic" })?.id).toBe("lic");
    expect(pickPrimaryTarget([OLD, LIC] as any, { applicationId: APP, parts: { line1: "4829 wallaba dr", city: "new port richey", state: "fl", zip: "34653-2201" } })?.id).toBe("old");
  });
});

describe("Agreement Start Date source", () => {
  it("uses a Reserved rental's start when there is no Active rental", () => {
    expect(pickAgreementRental([{ start_date: "2026-11-30", status: "reserved" }])?.start_date).toBe("2026-11-30");
  });
  it("prefers the Active rental over a Reserved one", () => {
    expect(pickAgreementRental([{ start_date: "2026-12-05", status: "reserved" }, { start_date: "2026-11-01", status: "active" }])?.start_date).toBe("2026-11-01");
  });
  it("no live rental means none", () => {
    expect(pickAgreementRental([])).toBeNull();
  });
});
