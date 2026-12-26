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
    expect(cardText(html, "earnings-kpi-projected")).toBe("Upcoming ? -");
    // Dec 9 2026: no Overdue card. Its figure is a line under Upcoming, hidden while unknown.
    expect(html).not.toContain("earnings-hub-overdue");
  });
  test("a failure state is the main value itself, with no caption under it", () => {
    const failed = render(null, RESERVE, true);
    expect(cardText(failed, "earnings-kpi-revenue")).toBe("Revenue ? Unavailable");
    expect(cardText(failed, "earnings-kpi-projected")).toBe("Upcoming ? Unavailable");
    expect(cardText(failed, "earnings-kpi-projected-net")).toBe("Projected Net ? Unavailable");
  });
  test("the one line under a number is Overdue, on Upcoming only (Dolmar, Dec 9 2026)", () => {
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
    expect(cardText(withOverdue, "earnings-kpi-projected")).toBe("Upcoming ? $7,750.00 $950.00 Overdue ?");
    expect(cardText(withOverdue, "earnings-kpi-projected-net")).toBe("Projected Net ? -");
    expect(withOverdue).not.toContain("earnings-hub-overdue-owed");
    expect(withOverdue).not.toContain(" Owed");
    expect(src).not.toContain("earnings-hub-overdue-owed");
    expect(src).not.toContain("renterCents");
    expect(src).not.toContain("renterOverdueCents");
  });
});

describe("the details moved into the (?) tooltips", () => {
  // Dec 9 2026 (Dolmar t1032u): every card (?) is one short sentence, with no figures and no reserve detail.
  test("Net Profit: one short sentence", () => {
    for (const reserve of [KPIS.reserveCents, null, undefined, 0]) expect(netProfitHelp("selected year", reserve, null)).toBe("Revenue minus expenses.");
  });
  test("Actual Net (So Far): one short line, saying only that the reserve is left out", () => {
    const after = netAfterReserve(KPIS.profitCents, KPIS.reserveCents!);
    expect(after).toBe(764_176);
    const help = actualNetHelp("selected year", KPIS.reserveCents, after, RESERVE);
    expect(help).toBe("Revenue minus expenses so far. Reserve not included.");
    expect(help).not.toMatch(/\$|Reserve balance|Net after reserve|Paid From Revenue|Spent/);
    expect(actualNetHelp("selected year", null, null, null)).toBe("Revenue minus expenses so far.");
  });
  test("Reserves text: short, with the start date only", () => {
    expect(reserveHelp("Nov 1, 2026")).toBe("All-time reserve balance since Nov 1, 2026.");
    expect(reservesCardHelp("Nov 1, 2026", null)).toBe(reserveHelp("Nov 1, 2026"));
  });
  test("Revenue: one short sentence, no refund figure", () => {
    for (const refunds of [60_446, 0, null]) expect(grossRevenueHelp("selected year", refunds)).toBe("Money collected, after refunds.");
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
