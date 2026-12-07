import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { axisDollars, billedCollectedScale, buildWeeklyBilledCollected, seriesLabel } from "../src/lib/overview-weekly-revenue";

const label = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
// Thu Nov 19 2026, 12:30 PM ET
const now = new Date("2026-11-19T17:30:00Z");

describe("Billed vs Collected weekly series", () => {
  const rows = (tz: string) => buildWeeklyBilledCollected({
    now,
    collected: [
      { paid_date: "2026-11-15", net_collected: 100, type: "rent" }, // Sunday starts this week
      { paid_date: "2026-11-17", net_collected: 350, type: "rent" },
      { paid_date: "2026-11-14", net_collected: 70, type: "rent" }, // Saturday, last week
    ],
    billed: [
      { due_date: "2026-11-16", amount: 400, type: "rent" },
      { due_date: "2026-11-21", amount: 999, type: "rent" }, // not due yet
    ],
    label,
  });
  for (const tz of ["America/New_York", "UTC", "Asia/Tokyo"]) {
    test(`last bucket is this week (Nov 15, "This Week") — TZ ${tz}`, () => {
      const prev = process.env.TZ; process.env.TZ = tz;
      const s = rows(tz);
      process.env.TZ = prev;
      expect(s.length).toBe(12);
      expect(s[11]).toMatchObject({ iso: "2026-11-15", label: "This Week", current: true, collected: 450, billed: 400 });
      expect(s[10]).toMatchObject({ iso: "2026-11-08", label: "Nov 8", collected: 70 });
      expect(s[0].iso).toBe("2026-08-30");
      expect(s[0].label).toBe("Aug 30");
    });
  }
  test("every bucket is a Sunday seven days apart across the Nov 1 clock change", () => {
    const s = rows("x");
    for (let i = 1; i < s.length; i++) {
      expect((Date.parse(s[i].iso) - Date.parse(s[i - 1].iso)) / 864e5).toBe(7);
      expect(new Date(s[i].iso + "T00:00:00Z").getUTCDay()).toBe(0);
    }
  });
  test("void, waived, cancelled and expired rows are not Billed (Nov 15 2026 week, t860u)", () => {
    const at = new Date("2026-11-29T12:00:00Z");
    const billed = [
      { due_date: "2026-11-16", amount: 50, type: "rent", status: "paid" },
      { due_date: "2026-11-16", amount: 350, type: "rent", status: "void" }, // replaced by $50/day
      { due_date: "2026-11-16", amount: 350, type: "rent", status: "paid" },
      { due_date: "2026-11-17", amount: 350, type: "rent", status: "overdue" },
      { due_date: "2026-11-18", amount: 350, type: "fee", status: "void" }, // duplicate of a rent row
      { due_date: "2026-11-19", amount: 350, type: "rent", status: "void" }, // covered by a lump payment
      { due_date: "2026-11-19", amount: 150, type: "fee", status: "unpaid" },
      { due_date: "2026-11-19", amount: 375, type: "rent", status: "paid" },
      { due_date: "2026-11-20", amount: 100, type: "rent", status: "waived" },
      { due_date: "2026-11-20", amount: 100, type: "rent", status: "Cancelled" },
      { due_date: "2026-11-24", amount: 50, type: "reservation", status: "expired" },
      { due_date: "2026-11-24", amount: 50, type: "reservation", status: "paid" },
      { due_date: "2026-11-24", amount: 20, type: "rent" }, // no status still counts
    ];
    const s = buildWeeklyBilledCollected({ now: at, collected: [], billed, label });
    const wk = (iso: string) => s.find((w) => w.iso === iso)!;
    expect(wk("2026-11-15").billed).toBe(50 + 350 + 350 + 150 + 375);
    expect(wk("2026-11-22").billed).toBe(70);
  });
});

describe("Billed vs Collected bar heights match the axis (t861u)", () => {
  const live = [1050, 700, 700, 1750, 1400, 1575, 1900, 100].map((billed, i) => ({ billed, collected: [1050, 700, 700, 700, 1400, 1025, 2550, 550][i] }));
  test("one $0-based scale with round steps that covers bars and line", () => {
    expect(billedCollectedScale(live)).toEqual({ max: 3000, ticks: [0, 500, 1000, 1500, 2000, 2500, 3000] });
    expect(billedCollectedScale([{ billed: 2625, collected: 1025 }]).ticks).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000]);
    expect(billedCollectedScale([{ billed: 420, collected: 0 }])).toEqual({ max: 500, ticks: [0, 100, 200, 300, 400, 500] });
    expect(billedCollectedScale([]).ticks[0]).toBe(0);
    for (const w of live) {
      const s = billedCollectedScale(live);
      expect(w.billed).toBeLessThanOrEqual(s.max);
      expect(w.collected).toBeLessThanOrEqual(s.max);
    }
  });
  test("axis labels never round a step away ($1,500 is $1.5k, not $2k)", () => {
    expect([0, 500, 1000, 1500, 2000, 2500].map(axisDollars)).toEqual(["$0", "$500", "$1k", "$1.5k", "$2k", "$2.5k"]);
  });
  test("tooltip names the Billed row Billed (it said Collected)", () => {
    expect(seriesLabel("billed")).toBe("Billed");
    expect(seriesLabel("Billed")).toBe("Billed");
    expect(seriesLabel("collected")).toBe("Collected");
  });
  test("bars and line share one y-axis with that scale", () => {
    const src = readFileSync(new URL("../src/components/admin/BilledCollectedChart.tsx", import.meta.url), "utf8");
    expect(src.match(/<YAxis\b/g)?.length).toBe(1);
    expect(src).toMatch(/<YAxis\s+yAxisId="usd"\s+domain=\{\[0, scale\.max\]\}\s+ticks=\{scale\.ticks\}/);
    expect(src).toMatch(/<Bar\s+yAxisId="usd"\s+dataKey="billed"/);
    expect(src).toMatch(/<Line\s+yAxisId="usd"/);
    expect(src).not.toMatch(/stackId|ReferenceArea/);
    expect(src).toContain('export const BILLED_FILL = STATUS_COLORS.grayLight');
    expect(src).toContain('stroke={STATUS_COLORS.green}');
    expect(src).toContain('fill: STATUS_COLORS.green');
    expect(src).not.toContain("#C9C9CF");
    expect(src).toContain('background: "#fff"');
    expect(src).toContain("<Legend");
    expect(src).toContain('radius={[4, 4, 0, 0]}');
  });
});
