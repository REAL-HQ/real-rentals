// Earnings Overview speedups: bounded invoice payment reads, toll-only totals, client P&L cache.
// Synthetic data only. No database and no Stripe calls.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { invoicePaymentWindow, readPartnerCharges, INVOICE_PAYMENT_LOOKBACK_DAYS, INVOICE_PAYMENT_LOOKAHEAD_DAYS } from "../src/lib/partner-statement-read.server";
import { readExpensePage, readExpenseTollTotals } from "../src/lib/accounting-expenses.functions";
import { cachedOwnerPnlView, clearOwnerPnlViewCache, rememberOwnerPnlView, OWNER_PNL_VIEW_STALE_MS } from "../src/lib/owner-pnl-view-cache";
import type { OwnerPnlViewResponse } from "../src/lib/owner-pnl.server";

const DAY = 86_400;
const DEC_1 = Math.floor(Date.UTC(2026, 11, 1, 5) / 1000);
const JAN_1 = Math.floor(Date.UTC(2027, 0, 1, 5) / 1000);

function charge(id: string, over: Record<string, unknown> = {}) {
  return {
    id, amount_captured: 35000, currency: "usd", status: "succeeded", paid: true, captured: true,
    created: DEC_1 + 5 * DAY, customer: "cus_1", payment_intent: "pi_" + id, invoice: null, livemode: true,
    ...over,
  };
}

describe("attachInvoiceIds date bounds and early skip", () => {
  test("the invoice window reaches 365 days before the charge window and 30 days after it", () => {
    // Stripe dates an invoice payment when its invoice is finalized, which can be long before it is paid.
    expect(INVOICE_PAYMENT_LOOKBACK_DAYS).toBe(365);
    expect(INVOICE_PAYMENT_LOOKAHEAD_DAYS).toBe(30);
    expect(invoicePaymentWindow({ gte: DEC_1, lt: JAN_1 })).toEqual({ gte: DEC_1 - 365 * DAY, lt: JAN_1 + 30 * DAY });
  });

  test("no invoice payment scan when every charge already names its invoice", async () => {
    let calls = 0;
    const result = await readPartnerCharges({
      charges: { list: async () => ({ data: [charge("ch_a", { invoice: "in_a" }), charge("ch_b", { invoice: "in_b" })], has_more: false }) },
      invoicePayments: { list: async () => { calls++; return { data: [], has_more: false }; } },
    }, { gte: DEC_1, lt: JAN_1 });
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
  });

  test("no invoice payment scan when there are no charges", async () => {
    let calls = 0;
    const result = await readPartnerCharges({
      charges: { list: async () => ({ data: [], has_more: false }) },
      invoicePayments: { list: async () => { calls++; return { data: [], has_more: false }; } },
    }, { gte: DEC_1, lt: JAN_1 });
    expect(result).toEqual({ ok: true, charges: [] });
    expect(calls).toBe(0);
  });

  test("unlinked charges ask Stripe only for invoice payments around the charge window, and still link", async () => {
    const seen: Record<string, unknown>[] = [];
    const result = await readPartnerCharges({
      charges: { list: async () => ({ data: [charge("ch_inv"), charge("ch_plain", { payment_intent: "pi_plain" })], has_more: false }) },
      invoicePayments: {
        list: async (params) => {
          seen.push(params as Record<string, unknown>);
          return {
            data: [
              // Finalized 10 days before the window, paid inside it: inside the 30 day buffer.
              { id: "inpay_1", created: DEC_1 - 10 * DAY, invoice: "in_linked", payment: { payment_intent: "pi_ch_inv" } },
            ],
            has_more: false,
          };
        },
      },
    }, { gte: DEC_1, lt: JAN_1 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ status: "paid", limit: 100, created: { gte: DEC_1 - 365 * DAY, lt: JAN_1 + 30 * DAY } });
    expect(result.ok && result.charges.map((c) => [c.id, c.invoiceId])).toEqual([["ch_inv", "in_linked"], ["ch_plain", null]]);
  });

  test("a month read reuses the year's invoice payment list when the month starts first", async () => {
    const yearStart = Math.floor(Date.UTC(2026, 0, 1, 5) / 1000);
    const calls: { gte: number; lt: number }[] = [];
    const gateway = (charges: unknown[]) => ({
      charges: { list: async () => ({ data: charges, has_more: false }) },
      invoicePayments: {
        list: async (params: { created?: { gte: number; lt: number } }) => {
          calls.push(params.created!);
          await new Promise((r) => setTimeout(r, 5));
          return { data: [{ id: "inpay_m", created: DEC_1 + DAY, invoice: "in_month", payment: { payment_intent: "pi_ch_m" } }], has_more: false };
        },
      },
    });
    // The live reads share one reader, so both reads here go through one gateway.
    const shared = {
      charges: {
        list: async (params: { created: { gte: number } }) => ({
          data: params.created.gte === DEC_1 ? [charge("ch_m")] : [charge("ch_m"), charge("ch_y", { created: yearStart + DAY, invoice: "in_y" })],
          has_more: false,
        }),
      },
      invoicePayments: gateway([]).invoicePayments,
    };
    const month = readPartnerCharges(shared as never, { gte: DEC_1, lt: JAN_1 });
    const year = readPartnerCharges(shared as never, { gte: yearStart, lt: JAN_1 });
    const [m, y] = await Promise.all([month, year]);
    expect(calls).toHaveLength(1);
    expect(m.ok && m.charges[0]!.invoiceId).toBe("in_month");
    expect(y.ok && y.charges.find((c) => c.id === "ch_m")!.invoiceId).toBe("in_month");
  });

  test("invoice payment lists are not shared between different Stripe readers", async () => {
    const reader = (invoice: string, calls: { n: number }) => ({
      charges: { list: async () => ({ data: [charge("ch_m")], has_more: false }) },
      invoicePayments: {
        list: async () => {
          calls.n++;
          return { data: [{ id: "inpay_" + invoice, created: DEC_1 + DAY, invoice, payment: { payment_intent: "pi_ch_m" } }], has_more: false };
        },
      },
    });
    const a = { n: 0 };
    const b = { n: 0 };
    const first = await readPartnerCharges(reader("in_a", a) as never, { gte: DEC_1, lt: JAN_1 });
    const second = await readPartnerCharges(reader("in_b", b) as never, { gte: DEC_1, lt: JAN_1 });
    expect(a.n).toBe(1);
    expect(b.n).toBe(1);
    expect(first.ok && first.charges[0]!.invoiceId).toBe("in_a");
    expect(second.ok && second.charges[0]!.invoiceId).toBe("in_b");
  });

  test("an invoice finalized months before it was paid still links its charge", async () => {
    const result = await readPartnerCharges({
      charges: { list: async () => ({ data: [charge("ch_late")], has_more: false }) },
      invoicePayments: {
        list: async (params: { created?: { gte: number; lt: number } }) => {
          const row = { id: "inpay_late", created: DEC_1 - 120 * DAY, invoice: "in_late", payment: { payment_intent: "pi_ch_late" } };
          const w = params.created;
          const inside = !w || (row.created >= w.gte && row.created < w.lt);
          return { data: inside ? [row] : [], has_more: false };
        },
      },
    } as never, { gte: DEC_1, lt: JAN_1 });
    expect(result.ok && result.charges[0]!.invoiceId).toBe("in_late");
  });
});

const CAR = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function fakeDb(tables: Record<string, any[]>, calls: string[]) {
  return {
    from(table: string) {
      calls.push("from(" + table + ")");
      let rows = [...(tables[table] ?? [])];
      const api: any = {
        select(cols: string) { calls.push("select(" + table + ":" + cols + ")"); return api; },
        eq(col: string, val: unknown) { rows = rows.filter((row) => row[col] === val); return api; },
        in(col: string, vals: unknown[]) { rows = rows.filter((row) => vals.includes(row[col])); return api; },
        gte(col: string, val: string) { rows = rows.filter((row) => row[col] >= val); return api; },
        lte(col: string, val: string) { rows = rows.filter((row) => row[col] <= val); return api; },
        ilike() { return api; },
        or() { return api; },
        not() { return api; },
        is(col: string, val: unknown) { if (val === null) rows = rows.filter((row) => row[col] == null); return api; },
        order() { return api; },
        range(start: number, end: number) { rows = rows.slice(start, end + 1); return api; },
        limit(n: number) { rows = rows.slice(0, n); return api; },
        then(ok: (value: { data: any[]; error: null }) => unknown, fail?: (reason: unknown) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(ok, fail);
        },
      };
      return api;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://example.test/receipt" } }) }) },
  };
}

const tables = {
  vehicle_expenses: [
    { id: "e1", vehicle_id: CAR, category: "fuel", amount: 40, incurred_on: "2026-12-03", reference: null },
    // Manual tolls expense that duplicates t2 (same car, amount, within 14 days).
    { id: "e2", vehicle_id: CAR, category: "tolls", amount: 6.5, incurred_on: "2026-11-20", reference: null },
    // Reference link from an expense of another category, dated before the period.
    { id: "e3", vehicle_id: OTHER, category: "other", amount: 25, incurred_on: "2026-10-02", reference: "REF-T4" },
    { id: "e4", vehicle_id: CAR, category: "parking", amount: 12, incurred_on: "2026-12-09", reference: null },
  ],
  toll_charges: [
    { id: "t1", vehicle_id: CAR, charge_type: "toll", amount: 4.95, admin_fee: 2.5, payment_id: null, agency: "FDOT", agency_due_date: "2026-12-05", created_at: "2026-12-02T15:00:00Z", status: "unpaid", reference_number: null },
    { id: "t2", vehicle_id: CAR, charge_type: "toll", amount: 6.5, admin_fee: 0, payment_id: null, agency: "FDOT", agency_due_date: "2026-11-22", created_at: "2026-11-21T15:00:00Z", status: "unpaid", reference_number: null },
    { id: "t3", vehicle_id: OTHER, charge_type: "ticket", amount: 125, admin_fee: 25, payment_id: "p3", agency: "City", agency_due_date: "2026-12-12", created_at: "2026-12-10T15:00:00Z", status: "billed", reference_number: null },
    { id: "t4", vehicle_id: OTHER, charge_type: "citation", amount: 25, admin_fee: 0, payment_id: null, agency: "City", agency_due_date: "2026-12-14", created_at: "2026-12-10T15:00:00Z", status: "unpaid", reference_number: "REF-T4" },
    { id: "t5", vehicle_id: CAR, charge_type: "toll", amount: 9.99, admin_fee: 0, payment_id: null, agency: "FDOT", agency_due_date: "2026-12-15", created_at: "2026-12-10T15:00:00Z", status: "voided", reference_number: null },
    { id: "t6", vehicle_id: CAR, charge_type: "toll", amount: 30.12, admin_fee: 0, payment_id: "p6", agency: "FDOT", agency_due_date: "2026-12-20", created_at: "2026-12-10T15:00:00Z", status: "paid", reference_number: null },
    { id: "t7", vehicle_id: OTHER, charge_type: "parking", amount: 12, admin_fee: 0, payment_id: null, agency: "City", agency_due_date: "2026-12-10", created_at: "2026-12-10T15:00:00Z", status: "unpaid", reference_number: null },
    { id: "t8", vehicle_id: CAR, charge_type: "toll", amount: 3.33, admin_fee: 0, payment_id: null, agency: "FDOT", agency_due_date: null, created_at: "2026-12-01T03:30:00Z", status: "unpaid", reference_number: null },
    { id: "t9", vehicle_id: CAR, charge_type: "toll_processing_fee", amount: 2.5, admin_fee: 0, payment_id: null, agency: "FDOT", agency_due_date: "2026-12-05", created_at: "2026-12-02T15:00:00Z", status: "unpaid", reference_number: null },
  ],
  payments: [
    { id: "p3", status: "paid", amount: 150, net_collected: 150, refunded_amount: 0, notes: null },
    { id: "p6", status: "pending", amount: 30.12, net_collected: 0, refunded_amount: 0, notes: null },
  ],
  vendors: [],
  vehicles: [],
  renter_reimbursements: [],
};

describe("lightweight toll totals match listExpensePage", () => {
  const now = new Date("2026-12-28T15:00:00Z");
  const scopes = [
    { from: "2026-12-01", through: "2026-12-28", vehicleId: null },
    { from: "2026-01-01", through: "2026-12-28", vehicleId: null },
    { from: "2026-11-01", through: "2026-11-30", vehicleId: null },
    { from: "2026-12-01", through: "2026-12-31", vehicleId: CAR },
    { from: null, through: null, vehicleId: null },
  ];
  for (const scope of scopes) {
    test("same totals for " + JSON.stringify(scope), async () => {
      const full = await readExpensePage(fakeDb(tables, []) as never, { ...scope, page: 1, pageSize: 1 } as never, {
        now,
        readFeeLines: async () => ({ ok: true, txns: [] }),
      });
      const calls: string[] = [];
      let feeCalls = 0;
      const light = await readExpenseTollTotals(fakeDb(tables, calls) as never, scope, { now });
      void feeCalls;
      expect(light.tollsCents).toBe(full.tollsCents);
      expect(light.tollsByMonth).toEqual(full.tollsByMonth);
      expect(light.tollsByDay).toEqual(full.tollsByDay);
      expect(calls.some((c) => c.includes("vendors") || c.includes("renter_reimbursements"))).toBe(false);
    });
  }

  test("the fixture actually exercises dedupe, repayments and the ET date", async () => {
    const light = await readExpenseTollTotals(fakeDb(tables, []) as never, { from: null, through: null, vehicleId: null }, { now });
    // t2 deduped by e2, t4 deduped by reference e3, t5 voided, t3 and t6 repaid by the renter, t9 is a fee row.
    // Counted: t1 $4.95, t7 $12.00 (other car), t8 $3.33 (Nov 30 ET).
    expect(light.tollsCents).toBe(495 + 1200 + 333);
    expect(light.tollsByMonth).toEqual({ "2026-11": 333, "2026-12": 1695 });
  });

  test("the Earnings cards and chart call the toll-only read", () => {
    const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    const hub = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
    expect(panel).toContain("readTolls({ data: { from: days?.from ?? null, through: tollThrough, vehicleId: tollVehicle || null } })");
    expect(hub).toContain("readTolls({ data: { from: span.from, through: span.through, vehicleId: null } })");
    expect(hub).not.toContain("listExpensePage");
  });
});

describe("EarningsMismatch deferral and useOwnerPnlView cache", () => {
  test("the mismatch check waits for the cards and the chart", () => {
    const hub = readFileSync("src/components/admin/accounting/EarningsHubHeader.tsx", "utf8");
    expect(hub).toContain("<EarningsMismatch ready={!loading && !kpisLoading}");
    expect(hub).toContain("if (!ready) return;");
  });

  test("a read is reused for 60 seconds only on the same money refresh tick", () => {
    clearOwnerPnlViewCache();
    const value = { status: "ready", view: { current: { revenueCents: 1 } } } as unknown as OwnerPnlViewResponse;
    rememberOwnerPnlView("dec", 3, value, 1_000);
    expect(OWNER_PNL_VIEW_STALE_MS).toBe(60_000);
    expect(cachedOwnerPnlView("dec", 3, 1_000 + 59_999)).toEqual({ value, fresh: true });
    expect(cachedOwnerPnlView("dec", 3, 1_000 + 60_000)).toEqual({ value, fresh: false });
    // A money refresh (new tick) never shows the older read.
    expect(cachedOwnerPnlView("dec", 4, 2_000)).toBeNull();
    expect(cachedOwnerPnlView("nov", 3, 2_000)).toBeNull();
    clearOwnerPnlViewCache();
    expect(cachedOwnerPnlView("dec", 3, 2_000)).toBeNull();
  });

  test("failed or unavailable reads are not kept", () => {
    clearOwnerPnlViewCache();
    rememberOwnerPnlView("dec", 0, { status: "unavailable", reason: "x", view: null } as OwnerPnlViewResponse, 0);
    expect(cachedOwnerPnlView("dec", 0, 1)).toBeNull();
  });

  test("the hook shows the cached read first and clears it when expenses change", () => {
    const hook = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
    expect(hook).toContain("cachedOwnerPnlView(key, refreshTick)");
    expect(hook).toContain("rememberOwnerPnlView(key, refreshTick, result)");
    expect(hook).toContain("clearOwnerPnlViewCache(); setExpensesTick");
  });
});
