import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STATUS_COLORS, STATUS_TEXT, STATUS_TINT } from "../src/lib/status-colors";
import { FLEET_SNAPSHOT_COLORS } from "../src/lib/fleet-summary";
import { EARNINGS_BUCKETS, OUTLOOK_SERIES } from "../src/lib/earnings-hub";
import { MonthTip } from "../src/components/admin/accounting/EarningsChart";

describe("shared status palette", () => {
  test("pins every solid, text and tint value", () => {
    expect(STATUS_COLORS).toEqual({
      green: "#4CD964", yellow: "#FFCC33", yellowSoft: "#FFE566", orange: "#FF9500",
      red: "#FF3B30", blue: "#007AFF", gray: "#8E8E93", grayLight: "#C7C7CC",
    });
    expect(STATUS_TEXT).toEqual({
      green: "#1F7F36", yellow: "#946800", orange: "#C93400", red: "#D70015", blue: "#0062CC", gray: "#636366",
    });
    expect(STATUS_TINT).toEqual({
      green: "rgba(76,217,100,0.14)", yellow: "rgba(255,204,51,0.20)", orange: "rgba(255,149,0,0.14)",
      red: "rgba(255,59,48,0.10)", blue: "rgba(0,122,255,0.12)", gray: "rgba(142,142,147,0.14)",
    });
  });

  test("Fleet Snapshot keeps its existing values through the shared palette", () => {
    expect(FLEET_SNAPSHOT_COLORS).toEqual({
      rented: STATUS_COLORS.green,
      reserved: STATUS_COLORS.yellow,
      pendingReservation: STATUS_COLORS.yellowSoft,
      available: STATUS_COLORS.grayLight,
      maintenance: STATUS_COLORS.red,
      setup: STATUS_COLORS.red,
      unavailable: STATUS_COLORS.red,
      forSale: STATUS_COLORS.blue,
      other: STATUS_COLORS.grayLight,
    });
  });

  test("Earnings buckets and outlook use the same palette", () => {
    const bucket = (id: string) => EARNINGS_BUCKETS.find((item) => item.id === id)!;
    const outlook = (id: string) => OUTLOOK_SERIES.find((item) => item.id === id)!;
    expect(bucket("rent").color).toBe(STATUS_COLORS.green);
    expect(bucket("reservation").color).toBe(STATUS_COLORS.gray);
    expect(bucket("reimbursements").color).toBe(STATUS_COLORS.blue);
    expect(bucket("other").color).toBe(STATUS_COLORS.grayLight);
    expect(outlook("upcoming").color).toBe(STATUS_COLORS.yellow);
    expect(outlook("overdue").color).toBe(STATUS_COLORS.orange);
  });

  test("MonthTip swatches match the four stacked bar colors only", () => {
    const html = renderToStaticMarkup(createElement(MonthTip, {
      active: true,
      year: 2026,
      payload: [{ payload: {
        label: "Dec", total: 70000, rent: 35000, reservation: 10000,
        reimbursements: 15000, other: 10000, upcoming: 20000, overdue: 5000,
      } }],
    }));
    for (const series of EARNINGS_BUCKETS) expect(html).toContain(series.label);
    expect(html).toContain("Upcoming");
    expect(html).toContain("Overdue");
    expect(html).toContain(`data-swatch="actualNetBar"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.green}"`);
    expect(html).toContain(`data-swatch="expenses"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.red}"`);
    expect(html).toContain(`data-swatch="upcoming"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.yellow}"`);
    expect(html).not.toContain(`data-swatch="rent"`);
    expect(html).not.toContain(`data-swatch="reservation"`);
    expect(html).not.toContain(`data-swatch="reimbursements"`);
    expect(html).not.toContain(`data-swatch="other"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.blue}"`);
    expect(html).not.toContain(`style="background:${STATUS_COLORS.gray}"`);
    expect(html).toContain(`data-swatch="overdue"`);
    expect(html).toContain(`style="background:${STATUS_COLORS.orange}" data-swatch="overdue"`);
    expect(html).toContain('data-testid="earnings-hub-tip"');
  });
});
