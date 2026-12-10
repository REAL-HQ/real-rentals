import { describe, expect, it } from "bun:test";
import { createWindowCache } from "../src/lib/stripe-window-cache";
import { ownerPnlReadInFlight, withOwnerPnlFlight } from "../src/lib/owner-pnl-flight";

type Row = { id: string; created: number };
type Read = { ok: true; rows: Row[] } | { ok: false; reason: string };

const rows: Row[] = [90, 80, 70, 60, 50, 40, 30, 20, 10].map((created) => ({ id: `r${created}`, created }));
const listed = (w: { gte: number; lt: number }): Read => ({ ok: true, rows: rows.filter((r) => r.created >= w.gte && r.created < w.lt) });

function cache(now = () => 0) {
  return createWindowCache<Row, Read>({
    rowsOf: (r) => (r.ok ? r.rows : null),
    narrow: (_r, kept) => ({ ok: true, rows: kept }),
    createdOf: (r) => r.created,
    ttlMs: 60_000,
    now,
  });
}

describe("stripe window cache", () => {
  it("a window inside a running wider read waits for it and gets exactly what Stripe would list", async () => {
    const c = cache();
    const loads: { gte: number; lt: number }[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const wide = c.read({ gte: 0, lt: 100 }, async (w) => { loads.push(w); await gate; return listed(w); });
    const narrow = c.read({ gte: 30, lt: 70 }, async (w) => { loads.push(w); return listed(w); });
    await Promise.resolve();
    release();
    const [a, b] = await Promise.all([wide, narrow]);
    expect(loads).toEqual([{ gte: 0, lt: 100 }]);
    expect(a).toEqual(listed({ gte: 0, lt: 100 }));
    expect(b).toEqual(listed({ gte: 30, lt: 70 }));
  });

  it("reads again for a window the earlier read does not cover, and after the freshness window", async () => {
    let t = 0;
    const c = cache(() => t);
    let loads = 0;
    const load = async (w: { gte: number; lt: number }) => { loads += 1; return listed(w); };
    await c.read({ gte: 30, lt: 70 }, load);
    await c.read({ gte: 0, lt: 100 }, load); // wider than the first: its own read
    expect(loads).toBe(2);
    await c.read({ gte: 40, lt: 60 }, load); // covered by the second
    expect(loads).toBe(2);
    t = 60_001;
    await c.read({ gte: 40, lt: 60 }, load);
    expect(loads).toBe(3);
  });

  it("never reuses a failed read: the waiter reads its own window, the starter keeps its own failure", async () => {
    const c = cache();
    const loads: string[] = [];
    const wide = c.read({ gte: 0, lt: 100 }, async () => { loads.push("wide"); return { ok: false, reason: "timed out" } as Read; });
    const narrow = c.read({ gte: 30, lt: 70 }, async (w) => { loads.push("narrow"); return listed(w); });
    expect(await wide).toEqual({ ok: false, reason: "timed out" });
    expect(await narrow).toEqual(listed({ gte: 30, lt: 70 }));
    expect(loads).toEqual(["wide", "narrow"]);
    await c.read({ gte: 10, lt: 20 }, async (w) => { loads.push("third"); return listed(w); });
    expect(loads).toEqual(["wide", "narrow", "third"]);
  });

  it("a thrown read reaches its own caller and does not poison a covered caller", async () => {
    const c = cache();
    const wide = c.read({ gte: 0, lt: 100 }, async () => { throw new Error("boom"); });
    const narrow = c.read({ gte: 30, lt: 70 }, async (w) => listed(w));
    await expect(wide).rejects.toThrow("boom");
    expect(await narrow).toEqual(listed({ gte: 30, lt: 70 }));
  });
});

describe("owner p&l flight lanes", () => {
  it("the chart lane does not queue the page lane behind it, and each lane still runs one read at a time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const order: string[] = [];
    const chart = withOwnerPnlFlight(async () => { order.push("chart start"); await gate; order.push("chart end"); }, "chart");
    const page = withOwnerPnlFlight(async () => { order.push("page start"); }, "page");
    const chart2 = withOwnerPnlFlight(async () => { order.push("chart2 start"); }, "chart");
    await page;
    expect(order).toEqual(["chart start", "page start"]);
    expect(ownerPnlReadInFlight("chart")).toBe(true);
    release();
    await Promise.all([chart, chart2]);
    expect(order).toEqual(["chart start", "page start", "chart end", "chart2 start"]);
    expect(ownerPnlReadInFlight()).toBe(false);
  });
});
