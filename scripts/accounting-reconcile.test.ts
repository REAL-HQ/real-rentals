// t873u: Export CSV and Print use the same rows and totals as the screen. Synthetic data only.
import { describe, expect, test } from "bun:test";
import { buildOwnerPnlView, resolvePnlRange, type PnlPreset } from "../src/lib/owner-pnl-range";
import { etYmd } from "../src/lib/owner-pnl";
import { ownerKpis } from "../src/lib/accounting-kpis";
import { pageRevenue } from "../src/lib/accounting-revenue";
import { pageBounds } from "../src/lib/accounting-expense-query";
import { ledgerRows, ledgerCsv, ledgerRequest, type LedgerParams } from "../src/components/admin/accounting/ExpenseLedger";
import { revenueRows, revenueCsv, type RevenueParams } from "../src/components/admin/accounting/RevenueLedger";
import { reimbursementRows } from "../src/components/admin/accounting/AccountingPanel";
import { csvSafe, printHtml, toCsv } from "../src/components/admin/accounting/TableBits";
import { CHARGES, EXPENSES, FEES, NOW, directory, fixedBasis } from "./fixtures/accounting-synthetic";

function view(preset: PnlPreset) {
  const range = resolvePnlRange({ preset, now: NOW, from: null, through: null })!;
  return buildOwnerPnlView({
    directory: directory(), charges: CHARGES, feeTxns: FEES, range: { preset, ...range } as any,
    filter: { vehicleId: null, driverId: null, source: null, category: null },
    today: etYmd(NOW)!, revenueKnown: true, allTimeRevenueKnown: true,
    chargesCover: { gte: range.allTime.gte, lt: range.allTime.lt }, fixed: fixedBasis() as any, collectLines: true,
  } as any);
}

/** In-memory stand-in for listExpensePage: same filters, sort and paging contract. */
function expenseReader(calls: number[] = [], source = EXPENSES) {
  return async ({ data }: { data: ReturnType<typeof ledgerRequest> }) => {
    const q = (data.q ?? "").toLowerCase();
    const rows = source.filter((e) =>
      (!data.from || e.incurred_on >= data.from) && (!data.through || e.incurred_on <= data.through)
      && (!data.vehicleId || e.vehicle_id === data.vehicleId) && (!data.category || e.category === data.category)
      && (data.status !== "receipt" || !!e.receipt_path) && (data.status !== "missing" || !e.receipt_path)
      && (!q || `${e.description} ${e.reference ?? ""}`.toLowerCase().includes(q)),
    ).sort((a, b) => (data.sort === "amount" ? a.amount - b.amount : a.incurred_on.localeCompare(b.incurred_on)) * (data.dir === "asc" ? 1 : -1) || a.id.localeCompare(b.id));
    const b = pageBounds(rows.length, data.page, data.pageSize);
    calls.push(b.page);
    return {
      rows: rows.slice(b.offset, b.offset + b.pageSize).map((e) => ({ ...e, vehicle_label: "Car", vehicle_plate: "PLT", vehicle_vin: "VIN", vendor_name: null })) as any,
      total: rows.length, page: b.page, pageSize: b.pageSize, pages: b.pages,
      totalAmount: rows.reduce((s, e) => s + Math.round(e.amount * 100), 0) / 100, vendors: [],
    };
  };
}
const LEDGER: LedgerParams = { from: null, through: null, vehicleId: "", category: "", vendorId: "", status: "", source: "", q: "", sort: "date", dir: "desc", page: 1 };

describe("expense export: Upcoming rows (t1160u)", () => {
  test("rows tagged upcoming are listed with (Upcoming), left out of Total, and add up on an Upcoming line", async () => {
    const read = async () => ({
      rows: [
        { id: "a", incurred_on: "2026-12-05", amount: 40, description: "Fuel", category: "fuel", payment_method: null, reference: null, receipt_path: null, vehicle_label: "Car", vehicle_plate: "PLT", vehicle_vin: "VIN", vendor_name: null },
        { id: "b", incurred_on: "2026-12-16", amount: 30.12, description: "Toll", category: "toll", payment_method: null, reference: null, receipt_path: null, vehicle_label: "Car", vehicle_plate: "PLT", vehicle_vin: "VIN", vendor_name: null, upcoming: true },
      ] as any,
      total: 2, page: 1, pageSize: 100, pages: 1, totalAmount: 40, upcomingAmount: 30.12, vendors: [],
    }) as any;
    const rows = await ledgerRows(read, LEDGER);
    expect(rows.find((r) => r[0] === "Total")?.[10]).toBe("40.00");
    expect(rows.find((r) => r[0] === "Upcoming")?.[10]).toBe("30.12");
    expect(rows.some((r) => r[7] === "Toll (Upcoming)")).toBe(true);
  });
});

describe("expense export and print", () => {
  test("every filtered row across server pages, Total equals the on-screen Total", async () => {
    for (const params of [LEDGER, { ...LEDGER, from: "2026-11-01", through: "2026-11-30" }, { ...LEDGER, status: "missing" }, { ...LEDGER, q: "tire" }]) {
      const read = expenseReader();
      const screen = await read({ data: ledgerRequest(params, { page: 1, pageSize: 25 }) });
      const rows = await ledgerRows(read, params);
      expect(rows.length).toBe(screen.total + 2);
      const total = rows.at(-1)!;
      expect(total[0]).toBe("Total");
      expect(Number(total[10])).toBeCloseTo(screen.totalAmount!, 2);
      expect(rows.slice(1, -1).reduce((s, r) => s + Math.round(Number(r[10]) * 100), 0)).toBe(Math.round(screen.totalAmount! * 100));
    }
  });
  test("pages past the first are read (export is not just the visible page)", async () => {
    const calls: number[] = [];
    const many = Array.from({ length: 5 }, (_, k) => EXPENSES.map((e) => ({ ...e, id: `${e.id}-${k}` }))).flat();
    const rows = await ledgerRows(expenseReader(calls, many), LEDGER);
    expect(calls).toEqual([1, 2, 3]);
    expect(rows.length).toBe(many.length + 2);
    expect(Math.round(Number(rows.at(-1)![10]) * 100)).toBe(many.reduce((s, e) => s + Math.round(e.amount * 100), 0));
    const small = await ledgerRows(expenseReader(), { ...LEDGER, from: "2026-11-01" });
    expect(small.length).toBe(EXPENSES.filter((e) => e.incurred_on >= "2026-11-01").length + 2);
  });
  test("export keeps the on-screen sort", async () => {
    const rows = await ledgerRows(expenseReader(), { ...LEDGER, sort: "amount", dir: "asc" });
    const amounts = rows.slice(1, -1).map((r) => Number(r[10]));
    for (let i = 1; i < amounts.length; i++) expect(amounts[i]!).toBeGreaterThanOrEqual(amounts[i - 1]!);
    expect(await ledgerCsv(expenseReader(), LEDGER)).toBe(toCsv(await ledgerRows(expenseReader(), LEDGER)));
  });
});

describe("revenue export and print", () => {
  const params = (preset: PnlPreset, extra: Partial<RevenueParams> = {}): RevenueParams => ({ preset, from: "", through: "", vehicleId: "", driverId: "", source: "", status: "", q: "", sort: "date", dir: "desc", page: 1, ...extra });
  for (const preset of ["this_month", "last_month", "all_time"] as PnlPreset[]) {
    test(`${preset}: Counted Total equals the Revenue card`, async () => {
      const v = view(preset);
      const read = async ({ data }: any) => ({ status: "ready" as const, page: pageRevenue(v.revenueLines!, { q: data.q, status: data.status, sort: data.sort, dir: data.dir, page: data.page, pageSize: data.pageSize }), revenueCents: v.current.revenueCents, refundsCents: v.current.refundsCents });
      const rows = (await revenueRows(read, params(preset)))!;
      expect(rows.length).toBe(v.revenueLines!.length + 2);
      const total = rows.at(-1)!;
      expect(total[0]).toBe("Counted Total");
      expect(Math.round(Number(total[6]) * 100)).toBe(ownerKpis(v).revenueCents!);
      const counted = rows.slice(1, -1).filter((r) => r[9] === "Counted").reduce((s, r) => s + Math.round(Number(r[6]) * 100), 0);
      expect(counted).toBe(v.current.revenueCents);
      expect(await revenueCsv(read, params(preset))).toBe(toCsv(rows));
    });
  }
  test("not ready means no file rather than a partial one", async () => {
    expect(await revenueRows(async () => ({ status: "unavailable", reason: "x" }) as any, params("this_month"))).toBeNull();
  });
});

describe("reimbursement export", () => {
  test("Total row adds the listed rows in cents", () => {
    const rows = reimbursementRows([0.1, 0.2, 42.6].map((amount, i) => ({ id: `r${i}`, paid_on: "2026-11-0" + (i + 1), amount, renter_name: "Test Renter", vehicle_label: null, reason_label: "Goodwill", method_label: "Cash", reference: null, receipt_url: null }) as any));
    expect(rows.length).toBe(5);
    expect(rows.at(-1)).toEqual(["Total", "", "", "", "", "", "42.90", ""]);
  });
});

describe("csv and print safety", () => {
  test("formula cells are neutralized, numbers are not", () => {
    expect(csvSafe("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvSafe("+1 call")).toBe("'+1 call");
    expect(csvSafe("@x")).toBe("'@x");
    expect(csvSafe("-x")).toBe("'-x");
    expect(csvSafe("-12.50")).toBe("-12.50");
    expect(toCsv([["a,b", 'say "hi"', null, 3]])).toBe('"a,b","say ""hi""",,3');
  });
  test("print escapes HTML and prints every row", () => {
    const html = printHtml("Ledger <x>", "This Month", [["Vendor", "Amount"], ["<script>alert(1)</script>", "1.00"], ["B & C", "2.00"], ["Total", "3.00"]]);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("B &amp; C");
    expect((html.match(/<tr>/g) ?? []).length).toBe(4);
  });
});
