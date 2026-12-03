// t873u: search, sort, period basis, manager double-count fix and large-fleet paging. Synthetic data only.
import { describe, expect, test } from "bun:test";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import { etYmd } from "../src/lib/owner-pnl";
import { pageRevenue, revenueTotals } from "../src/lib/accounting-revenue";
import { expenseSearchOr, vehicleSearchOr, pageBounds, EXPENSE_SORTS } from "../src/lib/accounting-expense-query";
import { REVENUE_SORTS } from "../src/lib/accounting-revenue";
import { actualsThrough, periodWithBasis, filterSummary } from "../src/lib/accounting-filters";
import { dedupeLinkedMaintenance, maintenanceDay, searchCars, searchRows, sortVehiclePl, vehicleTextMap, VEHICLE_PL_SORTS } from "../src/lib/accounting-overview";
import { managerKpis, kpisReconcile } from "../src/lib/accounting-kpis";
import { ledgerRequest, ledgerRows, LEDGER_PAGE_SIZE, type LedgerParams } from "../src/components/admin/accounting/ExpenseLedger";
import { vehiclePlRows } from "../src/components/admin/accounting/AccountingPanel";
import { FIXED_COSTS_COPY } from "../src/lib/fixed-costs";
import { CHARGES, EXPENSES, FEES, NOW, VEHICLES, directory, fixedBasis } from "./fixtures/accounting-synthetic";

function view(preset: PnlPreset) {
  const range = resolvePnlRange({ preset, now: NOW, from: null, through: null })!;
  return buildOwnerPnlView({
    directory: directory(), charges: CHARGES, feeTxns: FEES, range: { preset, ...range } as any,
    filter: { vehicleId: null, driverId: null, source: null, category: null },
    today: etYmd(NOW)!, revenueKnown: true, allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt }, fixed: fixedBasis() as any, collectLines: true,
  } as any);
}
const CARS = (VEHICLES as any[]).map((v) => ({ id: v.id, year: v.year, make: v.make, model: v.model, license_plate: v.plate, vin: v.vin, unit_number: v.unit }));
const text = vehicleTextMap(CARS);
const pl = (VEHICLES as any[]).map((v, i) => ({ vehicle_id: v.id, id: v.id, label: `${v.year} ${v.make} ${v.model}`, revenue: 1000 + i * 100, expenses: 200 + i * 10, maintenance: 50 * i, net: 1000 + i * 100 - (200 + i * 10) - 50 * i, days_on_rent: 10 + i }));

describe("Overview search", () => {
  const camry = CARS.find((v) => v.model === "Camry")!;
  test("cars match by make and model, plate, VIN suffix and car number", () => {
    expect(searchCars(pl, "toyota camry", text).map((r) => r.vehicle_id)).toEqual([camry.id]);
    expect(searchCars(pl, camry.license_plate.toLowerCase(), text).map((r) => r.vehicle_id)).toEqual([camry.id]);
    expect(searchCars(pl, camry.vin.slice(-6), text).map((r) => r.vehicle_id)).toEqual([camry.id]);
    if (camry.unit_number) expect(searchCars(pl, `#${camry.unit_number}`, text).map((r) => r.vehicle_id)).toContain(camry.id);
    expect(searchCars(pl, "", text).length).toBe(pl.length);
    expect(searchCars(pl, "no such car", text)).toEqual([]);
  });
  test("categories and renters narrow by name; totals are not narrowed", () => {
    const v = view("all_time");
    const cats = searchRows(v.current.expenses, "fuel", (r) => r.label);
    expect(cats.length).toBe(1);
    const renter = v.renters[0]!;
    expect(searchRows(v.renters, renter.name.split(" ")[0]!, (r) => r.name).map((r) => r.id ?? r.name)).toContain(renter.id ?? renter.name);
    expect(v.current.revenueCents).toBe(view("all_time").current.revenueCents);
  });
});

describe("sorting", () => {
  test("manager Overview sorts by Profit, Vehicle, Revenue and Days", () => {
    for (const key of VEHICLE_PL_SORTS) {
      for (const dir of ["asc", "desc"] as const) {
        const rows = sortVehiclePl(pl, key, dir);
        expect(rows.length).toBe(pl.length);
        const val = (r: any) => key === "vehicle" ? r.label : key === "profit" ? r.net : key === "days" ? r.days_on_rent : r[key];
        for (let i = 1; i < rows.length; i++) {
          const a = val(rows[i - 1]), b = val(rows[i]);
          const cmp = typeof a === "number" ? a - b : String(a).localeCompare(String(b));
          expect(dir === "asc" ? cmp <= 0 : cmp >= 0).toBe(true);
        }
      }
    }
  });
  test("revenue sorts by every column it offers", () => {
    const lines = view("all_time").revenueLines!;
    for (const sort of REVENUE_SORTS) {
      const asc = pageRevenue(lines, { sort, dir: "asc", pageSize: 100 });
      const desc = pageRevenue(lines, { sort, dir: "desc", pageSize: 100 });
      expect(asc.total).toBe(lines.length);
      expect(desc.totals.countedCents).toBe(asc.totals.countedCents);
    }
    expect(REVENUE_SORTS).toEqual(expect.arrayContaining(["date", "amount", "vehicle", "renter", "category", "source"]));
    expect(EXPENSE_SORTS).toEqual(expect.arrayContaining(["date", "amount", "vehicle", "category", "vendor"]));
  });
  test("revenue search covers renter, reference, source and vehicle text", () => {
    const lines = view("all_time").revenueLines!;
    const withRenter = lines.find((l) => l.renterName)!;
    expect(pageRevenue(lines, { q: withRenter.renterName!, pageSize: 100 }).rows.every((r) => r.renterName === withRenter.renterName || JSON.stringify(r).toLowerCase().includes(withRenter.renterName!.toLowerCase()))).toBe(true);
    const withRef = lines.find((l) => l.reference)!;
    expect(pageRevenue(lines, { q: withRef.reference!, pageSize: 100 }).rows.map((r) => r.id)).toContain(withRef.id);
    const camry = CARS.find((v) => v.model === "Camry")!;
    const hits = pageRevenue(lines, { q: camry.vin.slice(-6), vehicleText: text, pageSize: 100 }).rows;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((r) => r.vehicleId === camry.id)).toBe(true);
  });
  test("ledger server search spans description, reference (invoice), notes, file name, vehicles and vendors", () => {
    const or = expenseSearchOr("INV-4101", ["v1"], ["d1"])!;
    for (const part of ["description.ilike", "reference.ilike", "notes.ilike", "receipt_name.ilike", "vehicle_id.in.(v1)", "vendor_id.in.(d1)"]) expect(or).toContain(part);
    const veh = vehicleSearchOr("2021")!;
    for (const part of ["make.ilike", "model.ilike", "license_plate.ilike", "vin.ilike", "unit_number.ilike", "year.eq.2021"]) expect(veh).toContain(part);
    expect(expenseSearchOr("a,b(c)", [], [])).not.toMatch(/[,(][^d]*\)\)/);
  });
});

describe("period basis (actuals through today)", () => {
  test("This Week, This Month, This Quarter and YTD say Actuals Through today; closed periods do not", () => {
    const f = (period: PnlPreset) => ({ period, from: "", through: "" });
    // Nov 30 is the last day of the month, but the day is not over, so This Month is still open.
    for (const p of ["this_week", "this_month", "this_quarter", "ytd"] as PnlPreset[]) expect(actualsThrough(f(p), NOW)).toBe("Actuals Through Nov 30, 2026");
    const mid = new Date("2026-11-12T15:00:00Z");
    expect(actualsThrough(f("this_month"), mid)).toBe("Actuals Through Nov 12, 2026");
    expect(actualsThrough(f("ytd"), mid)).toBe("Actuals Through Nov 12, 2026");
    // The day after the month ends, November is closed.
    expect(actualsThrough(f("last_month"), new Date("2026-12-01T15:00:00Z"))).toBeNull();
    expect(periodWithBasis(f("this_month"), NOW)).toBe("This Month · Actuals Through Nov 30, 2026");
    for (const p of ["last_month", "last_week", "last_quarter", "today", "yesterday", "last_7", "last_30", "last_90", "last_year", "custom", "all_time"] as PnlPreset[]) expect(actualsThrough(f(p), NOW)).toBeNull();
    expect(periodWithBasis(f("this_quarter"), NOW)).toBe("This Quarter · Actuals Through Nov 30, 2026");
    expect(filterSummary(f("this_week") as any, ["period"], {}, NOW)).toBe("This Week · Actuals Through Nov 30, 2026");
  });
  test("the P&L for This Quarter holds nothing after today", () => {
    const v = view("this_quarter");
    expect(v.revenueLines!.every((l) => l.date <= "2026-11-30")).toBe(true);
    expect(v.trend.at(-1)!.month <= "2026-11").toBe(true);
  });
});

describe("manager Overview: linked maintenance counted once", () => {
  const rows = [
    { vehicle_id: "a", label: "A", revenue: 1000, expenses: 300, maintenance: 250, net: 450, days_on_rent: 5 },
    { vehicle_id: "b", label: "B", revenue: 500, expenses: 0, maintenance: 80, net: 420, days_on_rent: 3 },
  ];
  const linked = [
    { id: "m1", vehicle_id: "a", company_share: 200, total_cost: 260, performed_on: "2026-11-10", completed_at: null, created_at: "2026-11-09T12:00:00Z" },
    { id: "m2", vehicle_id: "a", company_share: null, total_cost: 40, performed_on: null, completed_at: "2026-10-02T15:00:00Z", created_at: "2026-10-01T12:00:00Z" },
    { id: "m3", vehicle_id: null, company_share: 99, total_cost: 99, performed_on: "2026-11-10", completed_at: null, created_at: null },
  ];
  test("records in the window come out of Maintenance; net and totals follow", () => {
    const out = dedupeLinkedMaintenance(rows, linked, "2026-11-01", "2026-11-30");
    expect(out.removed).toBe(200);
    expect(out.rows[0]).toMatchObject({ maintenance: 50, net: 650 });
    expect(out.rows[1]).toEqual(rows[1]!);
    const all = dedupeLinkedMaintenance(rows, linked, null, null);
    expect(all.removed).toBe(240);
    expect(all.rows[0]!.maintenance).toBe(10);
    const totals = all.rows.reduce((a, r) => ({ revenue: a.revenue + r.revenue, expenses: a.expenses + r.expenses, maintenance: a.maintenance + r.maintenance, net: a.net + r.net }), { revenue: 0, expenses: 0, maintenance: 0, net: 0 });
    expect(kpisReconcile(managerKpis(totals))).toBe(true);
    expect(maintenanceDay(linked[1]!)).toBe("2026-10-02");
  });
  test("export total adds the listed cars", () => {
    const t = vehiclePlRows(rows).at(-1)!;
    expect(t).toEqual(["Total", "1500.00", "300.00", "330.00", "870.00", 8]);
  });
  test("display only: getVehiclePL keeps the vehicle_pl SQL and reads linked records read only", async () => {
    const src = await Bun.file(new URL("../src/lib/expenses.functions.ts", import.meta.url)).text();
    const fn = src.slice(src.indexOf("async function readLinkedMaintenance"), src.indexOf("export const getVehiclePL"));
    expect(fn).not.toMatch(/\.(insert|update|delete|upsert|rpc)\(/);
    expect(src).toContain('rpc("vehicle_pl"');
  });
});

describe("Fixed reserve wording", () => {
  test("reserve is a projected set-aside and With Reserve leads", async () => {
    expect(FIXED_COSTS_COPY.reserveBasis).toBe("Projected Set-Aside, Not Incurred");
    const src = await Bun.file(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url)).text();
    expect(src.indexOf("money(all.withReserve)")).toBeLessThan(src.indexOf("money(all.withoutReserve)"));
  });
});

describe("large fleet (synthetic)", () => {
  const base = view("all_time").revenueLines!;
  const big = Array.from({ length: 400 }, (_, k) => base.map((l) => ({ ...l, id: `${l.id}-${k}` }))).flat();
  test("revenue pages on the server: one page of 25 out of thousands, totals for the whole match", () => {
    expect(big.length).toBeGreaterThan(5000);
    const t0 = performance.now();
    const page = pageRevenue(big, { q: "zelle", sort: "amount", dir: "desc", page: 3 });
    const ms = performance.now() - t0;
    expect(page.rows.length).toBeLessThanOrEqual(25);
    expect(page.total).toBe(big.filter((l) => l.sourceLabel === "Zelle").length);
    expect(page.totals.countedCents).toBe(revenueTotals(big.filter((l) => l.sourceLabel === "Zelle")).countedCents);
    expect(ms).toBeLessThan(1500);
  });
  test("ledger asks for 25 rows at a time; export reads 100 at a time and never more", async () => {
    const p: LedgerParams = { from: null, through: null, vehicleId: "", category: "", vendorId: "", status: "", source: "", q: "", sort: "date", dir: "desc", page: 40 };
    expect(ledgerRequest(p).pageSize).toBe(LEDGER_PAGE_SIZE);
    expect(LEDGER_PAGE_SIZE).toBe(25);
    const many = Array.from({ length: 120 }, (_, k) => EXPENSES.map((e) => ({ ...e, id: `${e.id}-${k}` }))).flat();
    const sizes: number[] = [];
    const read = async ({ data }: any) => {
      sizes.push(data.pageSize);
      const b = pageBounds(many.length, data.page, data.pageSize);
      return { rows: many.slice(b.offset, b.offset + b.pageSize).map((e) => ({ ...e, vehicle_label: "Car" })), total: many.length, page: b.page, pageSize: b.pageSize, pages: b.pages, totalAmount: null, vendors: [] } as any;
    };
    const rows = await ledgerRows(read, p);
    expect(rows.length).toBe(many.length + 2);
    expect(Math.max(...sizes)).toBe(100);
    expect(sizes.length).toBe(Math.ceil(many.length / 100));
  });
  test("vehicle search over thousands of cars stays fast", () => {
    const cars = Array.from({ length: 3000 }, (_, i) => ({ id: `car-${i}`, year: 2015 + (i % 10), make: ["Toyota", "Ford", "Honda"][i % 3], model: ["Camry", "Fusion", "Civic"][i % 3], license_plate: `PL${String(i).padStart(5, "0")}`, vin: `VIN${String(i).padStart(14, "0")}`, unit_number: String(i) }));
    const map = vehicleTextMap(cars);
    const rows = cars.map((c) => ({ vehicle_id: c.id, id: c.id, label: `${c.year} ${c.make} ${c.model}`, revenue: 1, expenses: 0, maintenance: 0, net: 1, days_on_rent: 1 }));
    const t0 = performance.now();
    const hit = searchCars(rows, "PL02999", map);
    expect(sortVehiclePl(rows, "profit", "desc").length).toBe(3000);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(hit.map((r) => r.id)).toEqual(["car-2999"]);
  });
});
