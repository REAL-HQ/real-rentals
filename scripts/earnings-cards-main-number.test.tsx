// Earnings > Overview cards show the main number only (Dolmar, Dec 8 2026). Run: bun test scripts/earnings-cards-main-number.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { EarningsHubView, actualNetHelp, grossRevenueHelp, netProfitHelp, reservesCardHelp, type EarningsKpis, type ReserveCard } from "../src/components/admin/accounting/EarningsHubHeader";
import { reserveHelp } from "../src/lib/reserve-balance";
import { netAfterReserve } from "../src/lib/owner-pnl-fixed";
import { statementRows } from "../src/lib/earnings-overview";

const KPIS: EarningsKpis = { revenueCents: 1_160_446, expensesCents: 300_000, profitCents: 800_000, refundsCents: 60_446, reserveCents: 35_824 };
const RESERVE: ReserveCard = { since: "2026-11-01", row: { setAsideCents: 70_000, spentCents: 16_818, paidFromRevenueCents: 125_750, balanceCents: 53_182 } };
const render = (kpis: EarningsKpis | null, reserve: ReserveCard | null, outlookFailed = false) => renderToStaticMarkup(
  <EarningsHubView
    hub={null} loading={false} problem={null} incomplete={false} year={2026} month={null} day="2026-12-07"
    onBar={() => {}} outlook={null} outlookFailed={outlookFailed}
    kpis={kpis} kpisLoading={false} reserve={reserve} onHistory={() => {}}
  />,
);
/** The text inside one card, tags stripped. */
const cardText = (html: string, id: string) => {
  const start = html.indexOf(`data-testid="${id}"`);
  expect(start).toBeGreaterThan(-1);
  const rest = html.slice(start);
  const next = rest.slice(20).search(/data-testid="earnings-(kpi-|hub-period)/);
  return rest.slice(rest.indexOf(">") + 1, next === -1 ? undefined : next + 20).replace(/<[^>]+>/g, " ").replace(/<[^>]*$/, "").replace(/\s+/g, " ").trim();
};

describe("cards: label, (?) and the main number only", () => {
  const html = render(KPIS, RESERVE);
  test("no sublines anywhere in the card row", () => {
    for (const gone of ["Reserve Set-Aside", "Net After Reserve", "Paid From Revenue", "Spent $", "Refunds $"]) expect(html).not.toContain(gone);
  });
  test("each card is exactly its label, the ? and one value", () => {
    expect(cardText(html, "earnings-kpi-revenue")).toBe("Revenue ? $11,604.46");
    expect(cardText(html, "earnings-kpi-expenses")).toBe("Expenses ? $3,000.00");
    expect(cardText(html, "earnings-kpi-profit")).toBe("Actual Net (So Far) ? $8,000.00");
    expect(html).not.toContain("earnings-kpi-reserves");
    expect(cardText(html, "earnings-kpi-projected-net")).toBe("Projected Net ? -");
    expect(cardText(html, "earnings-kpi-projected")).toBe("Upcoming Revenue ? -");
    // Dec 9 2026: no Overdue card. Its figure is a line under Upcoming Revenue, hidden while unknown.
    expect(html).not.toContain("earnings-hub-overdue");
  });
  test("a failure state is the main value itself, with no caption under it", () => {
    const failed = render(null, RESERVE, true);
    expect(cardText(failed, "earnings-kpi-revenue")).toBe("Revenue ? Unavailable");
    expect(cardText(failed, "earnings-kpi-projected")).toBe("Upcoming Revenue ? Unavailable");
    expect(cardText(failed, "earnings-kpi-projected-net")).toBe("Projected Net ? Unavailable");
  });
  test("the one line under a number is Overdue, on Upcoming Revenue only (Dolmar, Dec 9 2026)", () => {
    const src = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    const row = src.slice(src.indexOf("function KpiRow("), src.indexOf("function KpiCard("));
    expect(row.match(/detail=\{/g)).toHaveLength(1);
    expect(row).toContain("detail={showOverdue ? (\n          <OverdueLine");
    const withOverdue = renderToStaticMarkup(
      <EarningsHubView
        hub={null} loading={false} problem={null} incomplete={false} year={2026} month={null} day="2026-12-07"
        onBar={() => {}} outlook={null} outlookFailed={false} period={{ upcomingCents: 775_000, overdueCents: 95_000, known: true }}
        kpis={KPIS} kpisLoading={false} reserve={RESERVE} onHistory={() => {}} onPayments={() => {}}
      />,
    );
    expect(cardText(withOverdue, "earnings-kpi-projected")).toBe("Upcoming Revenue ? $7,750.00 $950.00 overdue ?");
    expect(cardText(withOverdue, "earnings-kpi-projected-net")).toBe("Projected Net ? -");
  });
});

describe("the details moved into the (?) tooltips", () => {
  test("Net Profit: reserve set-aside and net after reserve for the period, from the same values", () => {
    const after = netAfterReserve(KPIS.profitCents, KPIS.reserveCents!);
    expect(after).toBe(764_176);
    const help = netProfitHelp("selected year", KPIS.reserveCents, after);
    expect(help).toContain("Reserve set-aside for the period: $358.24. Net after reserve: $7,641.76.");
    expect(help).toContain("Actual Net: Revenue minus Expenses for the selected year.");
    expect(help).not.toContain("shown below");
  });
  test("Net Profit: nothing about a reserve when there is none", () => {
    for (const none of [null, undefined, 0]) {
      const help = netProfitHelp("selected month", none, null);
      expect(help).not.toContain("Reserve set-aside for the period");
      expect(help).not.toContain("Net after reserve");
    }
  });
  test("Actual Net (So Far): the tooltip carries the Reserve balance the removed Reserves card showed, then its detail", () => {
    const after = netAfterReserve(KPIS.profitCents, KPIS.reserveCents!);
    const help = actualNetHelp("selected year", KPIS.reserveCents, after, RESERVE);
    expect(help.startsWith(netProfitHelp("selected year", KPIS.reserveCents, after))).toBe(true);
    expect(help).toContain("Net after reserve: $7,641.76.");
    expect(help).toContain(`Reserve balance: $531.82. ${reservesCardHelp("Nov 1, 2026", RESERVE.row)}`);
    // Still loading, or the all-time totals did not arrive: no figure is made up.
    expect(actualNetHelp("selected year", null, null, RESERVE, true)).not.toContain("Reserve balance:");
    expect(actualNetHelp("selected year", null, null, { since: "2026-11-01", row: null })).not.toContain("Reserve balance:");
    // Not the Owner P&L with Fixed Costs: the net text alone.
    expect(actualNetHelp("selected year", null, null, null)).toBe(netProfitHelp("selected year", null, null));
  });
  test("Reserves: the all-time text plus Spent and Paid From Revenue for the same scope", () => {
    const help = reservesCardHelp("Nov 1, 2026", RESERVE.row);
    expect(help.startsWith(reserveHelp("Nov 1, 2026"))).toBe(true);
    expect(help).toContain("Spent $168.18 · $1,257.50 Paid From Revenue.");
    // One selected car: its own row is what the card passes in.
    expect(reservesCardHelp("Nov 1, 2026", { setAsideCents: 12_258, spentCents: 10_000, paidFromRevenueCents: 0, balanceCents: 2_258 })).toContain("Spent $100.00 · $0.00 Paid From Revenue.");
    expect(reservesCardHelp("Nov 1, 2026", null)).toBe(reserveHelp("Nov 1, 2026"));
  });
  test("Revenue: refunds are taken off the figure, and the (?) says how much", () => {
    expect(grossRevenueHelp("selected year", 60_446)).toContain("Refunds taken off for the period: $604.46.");
    expect(grossRevenueHelp("selected year", 60_446)).toContain("with refunds taken off");
    expect(grossRevenueHelp("selected year", 0)).not.toContain("Refunds taken off for the period");
    expect(grossRevenueHelp("selected year", null)).not.toContain("Refunds taken off for the period");
  });
});

describe("unchanged elsewhere", () => {
  test("the P&L Statement keeps Reserve Set-Aside and Net After Reserve", () => {
    const src = readFileSync(new URL("../src/lib/earnings-overview.ts", import.meta.url), "utf8");
    expect(src).toContain('label: "Reserve Set-Aside"');
    expect(src).toContain('label: "Net After Reserve"');
    expect(typeof statementRows).toBe("function");
  });
  test("By Vehicle keeps the Reserve column and its hover", () => {
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain('<SortHead label="Reserve" help={RESERVE_COLUMN_HELP}');
    expect(panel).toContain("reserveRowTip(row.reserve, money)");
  });
});
