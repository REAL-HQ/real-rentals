/**
 * Earnings reconciliation on real numbers. Pure: it reads only the file written by
 * scripts/earnings-reconciliation-capture.ts (a read-only snapshot of the live inputs), builds
 * every figure with the page's own functions and prints the reconciliation table. No database,
 * no Stripe, no network.
 *
 *   bun scripts/earnings-reconciliation-live.ts [/tmp/earnings-live/raw.json]
 */
import { readFileSync } from "node:fs";
import { fillChargeIdsFromDirectory, spanWindow } from "../src/lib/owner-pnl";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import { formatReconciliation, reconcileScope } from "./earnings-reconciliation-lib";

const file = process.argv[2] ?? "/tmp/earnings-live/raw.json";
const raw = JSON.parse(readFileSync(file, "utf8"), (_key, value) => (value && typeof value === "object" && Array.isArray(value.__map) ? new Map(value.__map) : value));
const now = new Date(raw.capturedAt);
const today: string = raw.today;
const charges = fillChargeIdsFromDirectory(raw.charges, raw.directory.payments, raw.directory.rentals);

function view(preset: PnlPreset, from: string | undefined, through: string | undefined, vehicleId: string | null) {
  const range = resolvePnlRange({ preset, now, from, through })!;
  const built = buildOwnerPnlView({
    fixed: raw.fixed, directory: raw.directory, charges, feeTxns: raw.feeTxns,
    range: { preset, ...range }, filter: { vehicleId }, today,
    revenueKnown: true, allTimeRevenueKnown: true, reserveRevenueKnown: !!spanWindow(raw.fixed.since, today), collectLines: true,
  });
  if (!built) throw new Error(`no view for ${preset} ${from} ${through}`);
  return built;
}

const outlook = buildEarningsOutlook({ today: raw.ledgerDay, rentalRows: raw.ledger.rentalRows, payments: raw.ledger.payments, dailyPlans: raw.ledger.plans });
const year = Number(today.slice(0, 4));
const month = Number(today.slice(5, 7));
const prevMonth = month === 1 ? 12 : month - 1;
const prevYear = month === 1 ? year - 1 : year;
const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const probe = view("all_time", undefined, undefined, null);
const activity = probe.activityYears?.length ? probe.activityYears : [year];
const firstYear = Math.min(year, ...activity);
const allYears: number[] = [];
for (let y = firstYear; y <= year; y++) allYears.push(y);
const toll = (from: string | null, through: string | null) => raw.tolls[`${from}|${through}|`] as { tollsCents: number | null; tollsByMonth: Record<string, number> | null } | undefined;

const scopes: { name: string; year: number | null; month: number | null; page: [PnlPreset, string | undefined, string | undefined]; tolls: [string | null, string | null] }[] = [
  { name: `${names[month - 1]} ${year}`, year, month, page: ["custom", `${year}-${pad(month)}-01`, today], tolls: [`${year}-${pad(month)}-01`, today] },
  { name: `${names[prevMonth - 1]} ${prevYear}`, year: prevYear, month: prevMonth, page: ["custom", `${prevYear}-${pad(prevMonth)}-01`, lastDay(prevYear, prevMonth)], tolls: [`${prevYear}-${pad(prevMonth)}-01`, lastDay(prevYear, prevMonth)] },
  { name: `${year}`, year, month: null, page: ["custom", `${year}-01-01`, today], tolls: [`${year}-01-01`, today] },
  { name: "All Years", year: null, month: null, page: ["all_time", undefined, undefined], tolls: [null, today] },
];

const results = [];
for (const s of scopes) {
  for (const car of [null, raw.carId as string | null]) {
    if (car === null || raw.carId) {
      const chartFrom = s.year === null ? `${firstYear}-01-01` : `${s.year}-01-01`;
      const chartThrough = s.year !== null && s.year < year ? `${s.year}-12-31` : today;
      const chartTolls = toll(chartFrom, chartThrough);
      const pageTolls = toll(s.tolls[0], s.tolls[1]);
      if (!pageTolls || !chartTolls) throw new Error(`no toll capture for ${s.name}`);
      results.push(reconcileScope({
        name: `${s.name}, ${car ? "ED40NC" : "All Vehicles"}`,
        year: s.year, month: s.month, vehicleId: car, today,
        pageView: view(s.page[0], s.page[1], s.page[2], car),
        chartView: view("custom", chartFrom, chartThrough, car),
        chartYears: s.year === null ? allYears : [s.year],
        pageTollsCents: pageTolls.tollsCents,
        chartTollsByMonth: chartTolls.tollsByMonth,
        outlook,
      }));
    }
  }
}
console.log(`Earnings reconciliation on live inputs captured ${raw.capturedAt} (Eastern Time today ${today})`);
console.log(`Years with activity: ${activity.join(", ")}`);
console.log(formatReconciliation(results));
console.log(`\n${results.every((r) => r.pass) ? "ALL SCOPES RECONCILE" : "SOME SCOPES DO NOT RECONCILE"}`);
process.exit(results.every((r) => r.pass) ? 0 : 1);
