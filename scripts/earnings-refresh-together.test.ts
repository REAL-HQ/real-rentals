/**
 * Earnings: Revenue, Expenses and Actual Net refresh with Upcoming and Overdue, and the cards
 * never mix an old half with a new one (Dolmar t1113u, Dec 14 2026: Jayson's $350 left Upcoming
 * at 12:31 PM while an open tab's Revenue still had this morning's read, so Projected Net looked
 * $350 low until a reload). Run: bun test scripts/earnings-refresh-together.test.ts
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FOCUS_REFRESH_MS, focusShouldRefresh, pairToShow, type ReadPair } from "../src/lib/money-refresh";

type Pnl = { revenueCents: number };
type Outlook = { upcomingCents: number };
const morning: ReadPair<Pnl, Outlook> = { key: "dec", pnl: { revenueCents: 371_923 }, outlook: { upcomingCents: 740_000 } };
const projected = (p: ReadPair<Pnl, Outlook>) => p.pnl.revenueCents + p.outlook.upcomingCents;

describe("pairToShow", () => {
  test("Jayson's $350: the outlook lands first, the page keeps the morning pair until Revenue lands too", () => {
    let shown = pairToShow(null, morning, false);
    expect(projected(shown)).toBe(1_111_923);
    // Tick: both re-read. The ledger is fast: Upcoming is already $7,000 while Stripe is still reading.
    const outlookOnly: ReadPair<Pnl, Outlook> = { key: "dec", pnl: morning.pnl, outlook: { upcomingCents: 700_000 } };
    shown = pairToShow(shown, outlookOnly, true);
    expect(shown).toBe(morning);
    expect(projected(shown)).toBe(1_111_923); // never the $350-low mix
    // Revenue lands: both halves switch at once.
    const both: ReadPair<Pnl, Outlook> = { key: "dec", pnl: { revenueCents: 406_923 }, outlook: { upcomingCents: 700_000 } };
    shown = pairToShow(shown, both, false);
    expect(shown).toBe(both);
    expect(projected(shown)).toBe(1_106_923);
  });

  test("the P&L landing first is held the same way", () => {
    const pnlOnly: ReadPair<Pnl, Outlook> = { key: "dec", pnl: { revenueCents: 406_923 }, outlook: morning.outlook };
    expect(pairToShow(morning, pnlOnly, true)).toBe(morning);
  });

  test("a new period or filter shows at once, as before", () => {
    const nov: ReadPair<Pnl, Outlook> = { key: "nov", pnl: { revenueCents: 1 }, outlook: { upcomingCents: 0 } };
    expect(pairToShow(morning, nov, true)).toBe(nov);
  });

  test("a half that has not loaded yet shows as it arrives (first load), as before", () => {
    const loading: ReadPair<Pnl | null, Outlook | null> = { key: "dec", pnl: null, outlook: { upcomingCents: 5 } };
    expect(pairToShow(null, loading, true)).toBe(loading);
    expect(pairToShow({ key: "dec", pnl: null, outlook: null }, loading, true)).toBe(loading);
  });

  test("no refresh running: always the newest pair", () => {
    const next: ReadPair<Pnl, Outlook> = { key: "dec", pnl: { revenueCents: 2 }, outlook: { upcomingCents: 3 } };
    expect(pairToShow(morning, next, false)).toBe(next);
  });
});

describe("focus refresh", () => {
  test("at most once a minute, the same 60 seconds the outlook used", () => {
    expect(FOCUS_REFRESH_MS).toBe(60_000);
    expect(focusShouldRefresh(0, 59_999)).toBe(false);
    expect(focusShouldRefresh(0, 60_000)).toBe(true);
  });

  test("no timer polls Stripe", () => {
    const src = readFileSync("src/lib/money-refresh.ts", "utf8");
    expect(src).not.toMatch(/setInterval\(/);
  });
});

describe("wiring", () => {
  const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
  const header = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
  const outlook = readFileSync("src/lib/use-earnings-outlook.ts", "utf8");
  const pnl = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");

  test("cards and chart: one tick for the P&L read and the outlook, shown as one pair", () => {
    for (const src of [panel, header]) {
      expect(src).toContain("useMoneyRefreshTick()");
      expect(src).toMatch(/refreshTick: moneyTick/);
      expect(src).toMatch(/useEarningsOutlook\([^)]*moneyTick\)/);
      expect(src).toContain("useShownPair(");
    }
  });

  test("the outlook no longer refetches on focus by itself; the tick re-reads it", () => {
    expect(outlook).toContain("refetchOnWindowFocus: false");
    expect(outlook).toContain("refetch({ cancelRefetch: false })");
  });

  test("a tick re-read keeps the last P&L on screen (no Loading flash)", () => {
    expect(pnl).toContain("const background = byTick && !!readFor(storedRef.current, key);");
    expect(pnl).toMatch(/\[read, enabled, key, expensesTick, refreshTick\]/);
  });
});
