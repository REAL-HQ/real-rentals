// Bookings > Active Status chips (Paused Until, Waived, Capped, Deal $X) after the Dec 13 2026 live check:
// Schrita's row showed Late $150 but no Paused Until and no Deal $500 chip. The chips were built inside
// getRentalLateFees, which walks Stripe per rental; with the late fee context added (PR 757) that request
// failed live, the panel caught it, and every chip vanished. Chips now come from their own database-only read.
//
// Run: bun test scripts/late-fee-deal-chips.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error("network refused in test (no Stripe): " + url); }) as any;

const S = await import("@/lib/late-fee-forgiveness.server");
const read = (p: string) => readFileSync(p, "utf8");
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const TAG = "[late-fee-deal total=500.00 fees=150.00 date=2026-12-13] dolmar: Deal approved Dec 11";

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let calls = 0;
  function from(table: string) {
    calls++;
    const f: ((r: Row) => boolean)[] = [];
    let single = false; let lim: number | null = null;
    const q: any = {
      select: () => q, eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      lt: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") < String(v)); return q; },
      gte: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") >= String(v)); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      order: () => q, limit: (x: number) => { lim = x; return q; },
      maybeSingle: () => { single = true; return q; }, single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      let m = (state[table] ?? []).filter((r) => f.every((x) => x(r)));
      if (lim != null) m = m.slice(0, lim);
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  return { from, state, get calls() { return calls; } };
}

// Live rows as read with query_database on Dec 13 2026 (late_fees comes back as a string).
const live = (extraRentals = 0) => fakeDb({
  app_settings: [{ key: "late_fee_policy", value: { enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true } }],
  rentals: [{ id: SCHRITA, status: "active" }, { id: DAMON, status: "active" }, ...Array.from({ length: extraRentals }, (_, i) => ({ id: "r" + i, status: "active" }))],
  payments: [
    { rental_id: SCHRITA, type: "rent", status: "overdue", due_date: "2026-12-09", late_fees: "150.00", notes: TAG },
    { rental_id: SCHRITA, type: "rent", status: "paid", due_date: "2026-12-02", late_fees: "0.00", notes: null },
    { rental_id: DAMON, type: "rent", status: "overdue", due_date: "2026-12-10", late_fees: "150.00", notes: null },
  ],
  payment_text_pauses: [{ rental_id: SCHRITA, starts_at: "2026-12-11T19:38:26Z", created_at: "2026-12-11T19:38:26Z", pause_until: "2026-12-17T04:59:59Z", cancelled_at: null }],
  rent_late_fee_waivers: [], rent_late_fee_caps: [], late_fee_forgiveness: [], rent_reminder_log: [], daily_rent_plans: [],
});

describe("deal chips from the database only", () => {
  test("Schrita gets Paused Until Dec 16, 2026 and Deal $500; Damon gets none", async () => {
    const rows = await S.loadDealChips(live(), "2026-12-13");
    const by = new Map(rows.map((r) => [r.rentalId, r]));
    expect(by.get(SCHRITA)!.deals.map((d) => d.label)).toEqual(["Paused Until Dec 16, 2026", "Deal $500"]);
    expect(by.get(SCHRITA)!.openWeeks).toEqual(["2026-12-09"]);
    expect(by.get(DAMON)!.deals).toEqual([]);
  });
  test("never calls Stripe or the network (fetch throws here)", async () => {
    await expect(S.loadDealChips(live(), "2026-12-13")).resolves.toBeArray();
  });
  test("a fixed number of reads, whatever the number of rentals (no per-rental walk)", async () => {
    const small = live(0); await S.loadDealChips(small, "2026-12-13");
    const big = live(40); await S.loadDealChips(big, "2026-12-13");
    expect(big.calls).toBe(small.calls);
    expect(small.calls).toBeLessThanOrEqual(12);
  });
});

describe("wiring", () => {
  const fns = read("src/lib/rent-reminders.functions.ts");
  const panel = read("src/components/admin/ActiveRentalsPanel.tsx");
  const feesFn = fns.slice(fns.indexOf("export const getRentalLateFees"), fns.indexOf("export const getRentalLateFeeDeals"));
  test("getRentalLateFees (the Stripe walk) no longer loads the late fee context or builds chips", () => {
    expect(feesFn).not.toContain("loadLateFeeContext(");
    expect(feesFn).not.toContain("lateFeeDealChips(");
  });
  test("the panel reads chips from getRentalLateFeeDeals, apart from the Stripe read", () => {
    expect(fns).toContain("export const getRentalLateFeeDeals");
    expect(panel).toContain("useServerFn(getRentalLateFeeDeals)");
    expect(panel).toContain("deals={dealsBy.get(row.id) ?? fee?.deals ?? []}");
  });
});
