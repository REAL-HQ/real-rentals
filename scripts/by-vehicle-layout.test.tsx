// Earnings > Overview > By Vehicle layout (Dolmar, Dec 8 2026): every column centered under its
// title (Vehicle stays left), a green band behind Actual Net and a yellow band behind Projected Net
// with dark amounts, ONE period control (Day | Week | Month | Year | All Time plus a single picker),
// each filter in one place, and Title Case labels. No money figure is asserted here.
// Run: bun test scripts/by-vehicle-layout.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import {
  VEHICLE_PERIOD_TOGGLE, defaultVehicleTableScope, vehicleTablePeriod, vehicleTableScope, vehicleTableSearch, vehicleToggleValue,
  withVehicleDate, withVehicleToggle, type VehicleTableScope,
} from "../src/lib/by-vehicle-period";
import { ActualNetCell, ProjectedNetCell, columnBand } from "../src/components/admin/OwnerPnlPanel";
import { NET_GOAL_TITLE, VehiclePeriodPicker, VehicleViewSwitch } from "../src/components/admin/accounting/ByVehicleControls";
import { STATUS_BAND, STATUS_COLORS, STATUS_TEXT } from "../src/lib/status-colors";
import { activeFilterCount, filtersFor, readAccountingFilters } from "../src/lib/accounting-filters";

const TODAY = "2026-12-08";
const BASE = defaultVehicleTableScope(TODAY);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const panel = read("../src/components/admin/OwnerPnlPanel.tsx");
const accounting = read("../src/components/admin/accounting/AccountingPanel.tsx");
const controls = read("../src/components/admin/accounting/ByVehicleControls.tsx");
const table = panel.slice(panel.indexOf('data-testid="pnl-by-vehicle"'), panel.indexOf("</AdminTableScroll>", panel.indexOf('data-testid="pnl-by-vehicle"')));

describe("centered cells", () => {
  test("every column but Vehicle is centered: headers, cells and the sublines", () => {
    expect(table).not.toContain("text-right");
    expect(table).not.toContain("justify-end");
    expect(table).not.toContain('align="right"');
    // Nine heads besides Vehicle (Payback under All Time), each centered; Vehicle keeps the default left.
    expect(table.match(/align="center"/g)!.length).toBe(8);
    expect(table).toMatch(/<SortHead label="Vehicle" help=\{VEHICLE_COLUMN_HELP\} active/);
    expect(table).toMatch(/text-center`\}><span className="inline-flex items-center justify-center gap-0\.5[^"]*">Fees/);
    // Every body cell after the Vehicle cell.
    expect(table.match(/py-3 text-center tabular-nums/g)!.length).toBe(9);
    for (const id of ["pnl-car-weekly-rate", "pnl-car-expenses", "pnl-car-fixed", "pnl-car-payback", "pnl-car-net", "pnl-car-projected", "pnl-car-reserve"]) {
      expect(table).toMatch(new RegExp(`text-center tabular-nums\`\\}[^>]*data-testid="${id}"`));
    }
    // The sort arrow and the (?) stay with the label, centered as one group.
    const head = panel.slice(panel.indexOf("function SortHead("), panel.indexOf("function sortCars("));
    expect(head).toContain('center ? "w-full justify-center" : ""');
    expect(head).toContain("[&>span]:text-center");
    expect(head).not.toContain("text-right");
  });

  test("so far, the gap and the amounts stack centered", () => {
    const period = vehicleTablePeriod(BASE, TODAY);
    const actual = renderToStaticMarkup(<ActualNetCell cents={37_007} period={period} />);
    expect(actual).toContain("inline-flex flex-col items-center");
    expect(actual).not.toContain("items-end");
    const projected = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 97_422, goalCents: 100_000, goalOverridden: false, status: "below" }} />);
    expect(projected).toContain("inline-flex flex-col items-center");
    expect(projected).not.toContain("items-end");
  });
});

// WCAG relative luminance and contrast, for text on a band laid over white or the header fill.
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function over(band: string, base: string): [number, number, number] {
  const m = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(band)!;
  const a = Number(m[4]);
  const b = rgb(base);
  return [0, 1, 2].map((i) => Number(m[i + 1]) * a + b[i]! * (1 - a)) as [number, number, number];
}
function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(text: string, background: [number, number, number]): number {
  const a = luminance(rgb(text));
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("column bands", () => {
  test("the palette hues at 10 to 15 percent", () => {
    const parts = (band: string) => /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(band)!.slice(1).map(Number);
    const hex = (c: string) => rgb(c);
    expect(parts(STATUS_BAND.green).slice(0, 3)).toEqual(hex(STATUS_COLORS.green));
    expect(parts(STATUS_BAND.yellow).slice(0, 3)).toEqual(hex(STATUS_COLORS.yellow));
    for (const band of [STATUS_BAND.green, STATUS_BAND.yellow]) {
      expect(parts(band)[3]!).toBeGreaterThanOrEqual(0.1);
      expect(parts(band)[3]!).toBeLessThanOrEqual(0.15);
    }
  });

  test("Actual Net is green and Projected Net yellow: the header cell and every body cell", () => {
    expect(table).toMatch(/<SortHead wrap band="green" label="Actual Net"/);
    expect(table).toMatch(/<SortHead wrap band="yellow" label="Projected Net"/);
    expect(table).toMatch(/style=\{columnBand\("green"\)\} data-band="green" data-testid="pnl-car-net"/);
    expect(table).toMatch(/style=\{columnBand\("yellow"\)\} data-band="yellow" data-testid="pnl-car-projected"/);
    expect(table.match(/columnBand\(/g)!.length).toBe(2);
    // Painted as an image so it lies over the pinned header's solid fill and any row background: no seam, nothing shows through.
    expect(columnBand("green")).toEqual({ backgroundImage: `linear-gradient(${STATUS_BAND.green}, ${STATUS_BAND.green})` });
    expect(columnBand("yellow")).toEqual({ backgroundImage: `linear-gradient(${STATUS_BAND.yellow}, ${STATUS_BAND.yellow})` });
    const head = panel.slice(panel.indexOf("function SortHead("), panel.indexOf("function sortCars("));
    expect(head).toContain("style: columnBand(band)");
  });

  test("amounts are dark; a loss stays red; the gap keeps red short and green plus; so far stays gray", () => {
    const period = vehicleTablePeriod(BASE, TODAY);
    const gain = renderToStaticMarkup(<ActualNetCell cents={37_007} period={period} />);
    expect(gain).toMatch(/color:#111114[^>]*data-testid="pnl-car-net-amount"/);
    expect(gain).not.toContain(STATUS_TEXT.green);
    expect(gain).toMatch(new RegExp(`color:${STATUS_TEXT.gray}[^>]*>so far<`));
    expect(renderToStaticMarkup(<ActualNetCell cents={-26_344} period={period} />)).toMatch(new RegExp(`color:${STATUS_TEXT.red}[^>]*data-testid="pnl-car-net-amount"`));
    const met = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 121_941, goalCents: 100_000, goalOverridden: false, status: "met" }} />);
    expect(met).toMatch(/color:#111114[^>]*data-testid="pnl-car-projected-amount"/);
    expect(met).not.toContain(STATUS_TEXT.yellow);
    expect(met).toMatch(new RegExp(`color:${STATUS_TEXT.green}[^>]*data-testid="pnl-car-goal"`));
    const below = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: 97_422, goalCents: 100_000, goalOverridden: false, status: "below" }} />);
    expect(below).toMatch(new RegExp(`color:${STATUS_TEXT.red}[^>]*data-testid="pnl-car-goal"`));
    const loss = renderToStaticMarkup(<ProjectedNetCell projected={{ netCents: -5_000, goalCents: 100_000, goalOverridden: false, status: "below" }} />);
    expect(loss).toMatch(new RegExp(`color:${STATUS_TEXT.red}[^>]*data-testid="pnl-car-projected-amount"`));
  });

  test("text on a band keeps WCAG AA (4.5:1), over the white rows and the header fill", () => {
    for (const band of [STATUS_BAND.green, STATUS_BAND.yellow]) {
      for (const base of ["#FFFFFF", "#FAFAFB"]) {
        const background = over(band, base);
        for (const text of ["#111114", STATUS_TEXT.red, STATUS_TEXT.green, STATUS_TEXT.gray, "#55555E"]) {
          expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe("one period control", () => {
  const roundTrip = (scope: VehicleTableScope) => vehicleTableScope(vehicleTableSearch(scope, TODAY), TODAY);

  test("the toggle is Day | Week | Month | Year | All Time", () => {
    expect(VEHICLE_PERIOD_TOGGLE.map((item) => item.label)).toEqual(["Day", "Week", "Month", "Year", "All Time"]);
    const html = renderToStaticMarkup(<VehicleViewSwitch value="all" onChange={() => {}} />);
    for (const label of ["Day", "Week", "Month", "Year", "All Time"]) expect(html).toContain(`>${label}<`);
    expect(html).toMatch(/aria-selected="true"[^>]*data-testid="pnl-car-view-all"/);
  });

  test("URL round trip for every view, All Time included: a refresh restores the exact view", () => {
    for (const id of ["day", "week", "month", "year", "all"] as const) {
      const scope = withVehicleToggle(BASE, id, TODAY);
      expect(vehicleToggleValue(scope)).toBe(id);
      const back = roundTrip(scope);
      expect(back).toEqual(scope);
      expect(vehicleToggleValue(back)).toBe(id);
    }
    // A chosen day, week, month and year survive too.
    const cases: VehicleTableScope[] = [
      withVehicleDate(withVehicleToggle(BASE, "day", TODAY), "2026-12-04", TODAY),
      withVehicleDate(withVehicleToggle(BASE, "week", TODAY), "2026-11-25", TODAY),
      { ...BASE, month: 11 },
      { ...BASE, view: "year", year: 2025 },
    ];
    for (const scope of cases) expect(roundTrip(scope)).toEqual(scope);
    // The default (Month, this month) keeps the address clean.
    expect(vehicleTableSearch(BASE, TODAY)).toEqual({ vview: undefined, vdate: undefined, vmonth: undefined, vyear: undefined, vcar: undefined });
  });

  test("old links still load", () => {
    // All Time used to be the Year dropdown's last choice.
    expect(vehicleToggleValue(vehicleTableScope({ vyear: "all" }, TODAY))).toBe("all");
    expect(vehicleToggleValue(vehicleTableScope({ vview: "all" }, TODAY))).toBe("all");
    // "All Months" used to be a Month dropdown choice: it is the Year view.
    expect(vehicleTableScope({ vmonth: "all" }, TODAY)).toMatchObject({ view: "year", allTime: false, year: 2026 });
    expect(vehicleTableScope({ vmonth: "all", vyear: "2025" }, TODAY)).toMatchObject({ view: "year", year: 2025 });
    expect(vehicleTableScope({ vmonth: "11", vyear: "2026" }, TODAY)).toMatchObject({ view: "month", month: 11, year: 2026 });
    expect(vehicleTableScope({ vview: "week", vdate: "2026-11-20" }, TODAY)).toMatchObject({ view: "week", date: "2026-11-20" });
    // The retired vspan / vday keys are ignored.
    expect(vehicleTableScope({ vspan: "week", vday: "2026-12-01" } as never, TODAY)).toEqual(BASE);
    expect(read("../src/routes/admin.tsx")).toContain('out.vview !== "year" && out.vview !== "all"');
  });

  test("a picked day never lands after today, and a week pick keeps the Week view", () => {
    expect(withVehicleDate(withVehicleToggle(BASE, "day", TODAY), "2027-01-01", TODAY).date).toBe(TODAY);
    expect(withVehicleDate(withVehicleToggle(BASE, "week", TODAY), "2026-11-25", TODAY)).toMatchObject({ view: "week", date: "2026-11-25", month: 11 });
    expect(withVehicleDate(BASE, "2026-12-01", TODAY)).toMatchObject({ view: "day", date: "2026-12-01" });
  });

  test("a single picker that changes with the view, and nothing for All Time", () => {
    const pick = (scope: VehicleTableScope) => renderToStaticMarkup(<VehiclePeriodPicker scope={scope} period={vehicleTablePeriod(scope, TODAY)} today={TODAY} years={[2026, 2025]} onScope={() => {}} />);
    const day = pick(withVehicleToggle(BASE, "day", TODAY));
    expect(day).toContain("Previous Day");
    expect(day).toContain("Next Day");
    expect(day).toContain("Dec 8, 2026");
    const week = pick(withVehicleToggle(BASE, "week", TODAY));
    expect(week).toContain("Previous Week");
    expect(week).toContain("Next Week");
    expect(week).toContain("Dec 6–12, 2026");
    const month = pick(BASE);
    expect(month).toContain('data-testid="pnl-car-month"');
    expect(month).toContain('data-testid="pnl-car-year"');
    expect(month).not.toContain("All Months");
    const year = pick(withVehicleToggle(BASE, "year", TODAY));
    expect(year).not.toContain('data-testid="pnl-car-month"');
    expect(year).toContain('data-testid="pnl-car-year"');
    expect(year).not.toContain("All Time");
    expect(pick(withVehicleToggle(BASE, "all", TODAY))).toBe("");
  });

  test("the toolbar has exactly one period toggle, one picker and one vehicle picker", () => {
    expect(accounting.match(/<VehicleViewSwitch/g)!.length).toBe(1);
    expect(accounting.match(/<VehiclePeriodPicker/g)!.length).toBe(1);
    expect(accounting.match(/<VehicleCombobox/g)!.length).toBe(1);
    expect(accounting).not.toContain("EarningsScopeFilters");
    expect(controls).not.toMatch(/<select\b/);
  });
});

describe("each filter lives in one place", () => {
  test("on the Owner Overview the Filters popover and its badge leave out the period and the vehicle", () => {
    expect(accounting).toContain('const popoverKeys = ownerOverview ? keys.filter((key) => key !== "period" && key !== "vehicle") : keys;');
    expect(accounting).toContain("count={activeFilterCount(filters, popoverKeys)}");
    expect(accounting).toContain("<AccountingFiltersForm keys={popoverKeys}");
    // What the badge used to count: the custom period the chart's Month and Year always write.
    const keys = filtersFor({ view: "overview", sub: null } as never, "owner_pnl");
    const hubWritten = readAccountingFilters({ period: "custom", from: "2026-01-01", through: "2026-12-08" });
    expect(activeFilterCount(hubWritten, keys)).toBe(1);
    expect(activeFilterCount(hubWritten, keys.filter((key) => key !== "period" && key !== "vehicle"))).toBe(0);
    // A real extra filter still counts.
    const withRenter = readAccountingFilters({ period: "custom", from: "2026-01-01", through: "2026-12-08", renter: "11111111-1111-4111-8111-111111111111" });
    expect(activeFilterCount(withRenter, keys.filter((key) => key !== "period" && key !== "vehicle"))).toBe(1);
  });
});

describe("Title Case labels", () => {
  test("the Goal popover title, the button name and its tooltip read Monthly Net Goal Per Car", () => {
    expect(NET_GOAL_TITLE).toBe("Monthly Net Goal Per Car");
    expect(controls).not.toContain("Monthly net goal per car");
    expect(controls).toContain('data-testid="pnl-car-goal-title">{NET_GOAL_TITLE}</label>');
    expect(controls).toContain("aria-label={NET_GOAL_TITLE}");
    expect(controls).toContain('data-testid="pnl-car-goal-tip">{NET_GOAL_TITLE}</TooltipContent>');
  });

  test("toggle, picker and column titles are Title Case", () => {
    const titleCase = (label: string) => label.split(" ").every((word) => /^[A-Z0-9&(]/.test(word));
    for (const item of VEHICLE_PERIOD_TOGGLE) expect(titleCase(item.label)).toBe(true);
    const labels = [...table.matchAll(/label="([^"]+)"/g)].map((m) => m[1]!);
    expect(labels.length).toBeGreaterThanOrEqual(9);
    for (const label of labels) expect(titleCase(label)).toBe(true);
    for (const label of [...controls.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]!)) expect(titleCase(label)).toBe(true);
    expect(controls).toContain("aria-label={`Previous ${unit}`}");
    expect(controls).toContain("aria-label={`Next ${unit}`}");
  });
});
