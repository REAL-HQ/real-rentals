import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { railEntries, visibleTabs } from "../src/components/admin/nav-config";
import { OWNER_PNL_ENABLED } from "../src/lib/owner-pnl-flag";
import {
  buildOwnerPnl,
  decideCharge,
  fillChargeIdsFromDirectory,
  monthWindow,
  ownerPnlCsv,
  type OwnerCharge,
  type OwnerPnlDirectory,
} from "../src/lib/owner-pnl";
import { renterOfCharge } from "../src/lib/renter-lookup";
import { loadOwnerPnlDirectory, runOwnerPnl, runOwnerPnlView } from "../src/lib/owner-pnl.server";
import { resolvePnlRange, stripeReadWindow } from "../src/lib/owner-pnl-range";
import { withOwnerPnlFlight } from "../src/lib/owner-pnl-flight";

const NOW = new Date("2026-10-21T15:00:00Z");

function directory(): OwnerPnlDirectory {
  return {
    payments: [
      { id: "pay1", vehicleId: "v1", type: "rent", paymentIntentId: "pi_v1", invoiceId: null, subscriptionId: null },
      { id: "pay2", vehicleId: "v2", type: "rent", paymentIntentId: "pi_v2", invoiceId: null, subscriptionId: null },
      { id: "pay3", vehicleId: "v1", type: "deposit", paymentIntentId: "pi_dep", invoiceId: null, subscriptionId: null },
      { id: "pay4", vehicleId: "v1", type: "rent", paymentIntentId: "pi_old", invoiceId: null, subscriptionId: null },
    ],
    rentals: [],
    expenses: [
      { id: "e1", vehicleId: "v1", category: "repair", amount: "100.50", incurredOn: "2026-10-15", maintenanceRecordId: "m1" },
      { id: "e2", vehicleId: "v1", category: "insurance", amount: "10.00", incurredOn: "2026-10-02", maintenanceRecordId: null },
      { id: "e3", vehicleId: "v2", category: "=cmd", amount: "1.00", incurredOn: "2026-09-15", maintenanceRecordId: null },
    ],
    maintenance: [
      { id: "m1", vehicleId: "v1", category: "repair", companyShare: "100.50", performedOn: "2026-10-15", completedAt: null, createdAt: null },
    ],
    refunds: [
      { id: "r1", amount: "25.00", status: "succeeded", createdAt: "2026-10-16T15:00:00.000Z", paymentIds: ["pay1"] },
      { id: "r2", amount: "5.00", status: "succeeded", createdAt: "2026-10-16T15:00:00.000Z", paymentIds: ["pay3"] },
      { id: "r3", amount: "9.00", status: "pending", createdAt: "2026-10-16T15:00:00.000Z", paymentIds: ["pay1"] },
    ],
  };
}

function charge(id: string, paymentIntentId: string, amountCents: number, created: number) {
  return {
    id, paymentIntentId, amountCents, created, currency: "usd", succeeded: true,
    customerId: null, invoiceId: null, subscriptionId: null,
  };
}

describe("monthly owner p&l", () => {
  it("dates an Eastern Time month and the month before it", () => {
    expect(monthWindow("2026-10")).toMatchObject({ from: "2026-10-01", to: "2026-11-01", through: "2026-10-31" });
    expect(monthWindow("2026-09")).toMatchObject({ from: "2026-09-01", to: "2026-10-01", through: "2026-09-30" });
  });

  it("builds revenue, category expenses, excluded deposits, refunds, and the previous month", () => {
    const october = monthWindow("2026-10")!;
    const september = monthWindow("2026-09")!;
    const report = buildOwnerPnl({
      ...directory(),
      month: "2026-10",
      currentCharges: [
        charge("ch1", "pi_v1", 35000, october.gte + 10),
        charge("ch2", "pi_v2", 8000, october.gte + 10),
        charge("ch3", "pi_none", 5000, october.gte + 10),
        charge("ch4", "pi_dep", 20000, october.gte + 10),
      ],
      previousCharges: [charge("ch5", "pi_old", 10000, september.gte + 10)],
    });
    expect(report?.current).toMatchObject({
      revenueCents: 43000,
      unattributedRevenueCents: 5000,
      depositsExcludedCents: 20000,
      depositRefundsExcludedCents: 500,
      refundsCents: 2500,
      expenseCents: 11050,
      netCents: 29450,
      feesCents: 0,
      feesComplete: true,
      revenueComplete: true,
      expensesComplete: true,
      refundsComplete: true,
    });
    expect(report?.current.expenses).toEqual([
      { category: "insurance", label: "Insurance", cents: 1000 },
      { category: "repair", label: "Repair", cents: 10050 },
    ]);
    expect(report?.previous).toMatchObject({ revenueCents: 10000, expenseCents: 100, refundsCents: 0, netCents: 9900 });
    expect(report?.change).toMatchObject({ revenueCents: 33000, expenseCents: 10950, refundsCents: 2500, feesCents: 0, netCents: 19550 });
    const csv = ownerPnlCsv(report!);
    expect(csv).toContain("Revenue,430.00,100.00,330.00");
    expect(csv).toContain("Fees,0.00,0.00,0.00");
    expect(csv).toContain("Net,294.50,99.00,195.50");
    expect(csv).toContain("Deposits Excluded,200.00");
    expect(csv).toContain("'=cmd");
  });

  it("blanks refunds and net when a refund cannot be classified, and still keeps revenue", () => {
    const october = monthWindow("2026-10")!;
    const report = buildOwnerPnl({
      ...directory(),
      refunds: [{ id: "r", amount: "10.00", status: null, createdAt: "2026-10-02T12:00:00.000Z", paymentIds: ["pay1"] }],
      month: "2026-10",
      currentCharges: [charge("ch1", "pi_v1", 35000, october.gte + 1)],
      previousCharges: [],
    });
    expect(report?.current.refundsComplete).toBe(false);
    expect(report?.current.refundsCents).toBeNull();
    expect(report?.current.netCents).toBeNull();
    expect(report?.current.revenueCents).toBe(35000);
  });

  it("returns disabled before any load when the flag is off", async () => {
    let loaded = 0;
    let reads = 0;
    let feeReads = 0;
    const result = await runOwnerPnl({
      enabled: false,
      userId: "owner-1",
      tier: "owner",
      month: "2026-10",
      now: NOW,
      load: async () => { loaded += 1; return directory(); },
      readCharges: async () => { reads += 1; return { ok: true, charges: [] }; },
      readFees: async () => { feeReads += 1; return { ok: true, feesCents: 0 }; },
    });
    expect(result).toEqual({ status: "disabled", report: null });
    expect(loaded).toBe(0);
    expect(reads).toBe(0);
    expect(feeReads).toBe(0);
    expect(OWNER_PNL_ENABLED).toBe(true);
  });

  it("refuses a manager before reading, and asks the existing charge reader for both months", async () => {
    let loaded = 0;
    const windows: { gte: number; lt: number }[] = [];
    const feeWindows: { gte: number; lt: number }[] = [];
    const load = async () => { loaded += 1; return directory(); };
    const readCharges = async (window: { gte: number; lt: number }) => {
      windows.push(window);
      return { ok: true as const, charges: [] };
    };
    const readFees = async (window: { gte: number; lt: number }) => {
      feeWindows.push(window);
      return { ok: true as const, feesCents: 0 };
    };
    await expect(runOwnerPnl({
      enabled: true, userId: "manager-1", tier: "manager", month: "2026-10", now: NOW, load, readCharges, readFees,
    })).rejects.toThrow("Forbidden");
    expect(loaded).toBe(0);
    expect(windows).toEqual([]);
    expect(feeWindows).toEqual([]);
    const future = await runOwnerPnl({
      enabled: true, userId: "owner-1", tier: "owner", month: "2026-11", now: NOW, load, readCharges, readFees,
    });
    expect(future).toMatchObject({ status: "unavailable" });
    expect(loaded).toBe(0);
    expect(feeWindows).toEqual([]);
    const ready = await runOwnerPnl({
      enabled: true, userId: "owner-1", tier: "owner", month: "2026-10", now: NOW, load, readCharges, readFees,
    });
    expect(ready.status).toBe("ready");
    expect(loaded).toBe(1);
    expect(windows).toEqual([
      { gte: monthWindow("2026-10")!.gte, lt: monthWindow("2026-10")!.lt },
      { gte: monthWindow("2026-09")!.gte, lt: monthWindow("2026-09")!.lt },
    ]);
    expect(feeWindows).toEqual(windows);
  });

  it("keeps the screen, the owner check, and Stripe behind the constant", () => {
    // t870u: the P&L is Accounting > Overview for Owners; no separate rail entry.
    expect(railEntries("owner").some((tab) => tab.id === "accounting")).toBe(true);
    expect(railEntries("owner").some((tab) => tab.id === "owner_pnl")).toBe(false);
    expect(visibleTabs("manager").some((tab) => tab.id === "owner_pnl")).toBe(false);
    const accountingNav = readFileSync(new URL("../src/lib/accounting-nav.ts", import.meta.url), "utf8");
    expect(accountingNav).toContain('if (tierAllows(tier, "owner") && OWNER_PNL_ENABLED) return "owner_pnl"');
    const handler = readFileSync(new URL("../src/lib/owner-pnl.functions.ts", import.meta.url), "utf8");
    const flagAt = handler.indexOf("if (!OWNER_PNL_ENABLED) return DISABLED");
    const ownerAt = handler.indexOf("requireOwner");
    const stripeAt = handler.indexOf("readLivePartnerCharges(window)");
    const feesAt = handler.indexOf("readLiveOwnerPnlFees(window)");
    expect(flagAt).toBeGreaterThan(-1);
    expect(ownerAt).toBeGreaterThan(flagAt);
    expect(stripeAt).toBeGreaterThan(ownerAt);
    expect(feesAt).toBeGreaterThan(ownerAt);
    for (const name of ["owner-pnl.ts", "owner-pnl.server.ts", "owner-pnl.functions.ts", "owner-pnl-flag.ts"]) {
      const source = readFileSync(new URL(`../src/lib/${name}`, import.meta.url), "utf8");
      expect(source).not.toContain("charges.list");
      expect(source).not.toContain("refunds.list");
      expect(source).not.toContain("balanceTransactions");
    }
    const reader = readFileSync(new URL("../src/lib/owner-pnl-fees-read.server.ts", import.meta.url), "utf8");
    expect(reader).toContain('createReadOnlyStripe("live", { cache: true })');
    expect(reader).toContain("balanceTransactions.list");
    expect(reader).not.toContain("createStripeClient");
    const panel = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("Unavailable");
    expect(panel).toContain("Stripe fees are Unavailable, so the net is Partial.");
    expect(panel).not.toMatch(/text-transform/i);
    const nav = readFileSync(new URL("../src/components/admin/nav-config.ts", import.meta.url), "utf8");
    expect(nav).toContain('if (!enabled || !OWNER_PNL_ENABLED || !tierAllows(tier, "owner")) return tabs');
    const tabsBlock = nav.slice(nav.indexOf("export const TABS"), nav.indexOf("export const LEGACY_TABS"));
    expect(tabsBlock).not.toContain("owner_pnl");
    const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
    expect(admin).toContain('return "overview"');
    expect(admin).toMatch(/tab === "accounting" && tierAllows\(tier, "manager"\) && <AccountingPanel/);
  });
});

describe("P&L views and filters (Dolmar, Nov 28 2026)", () => {
  const src = readFileSync(new URL("../src/components/admin/OwnerPnlPanel.tsx", import.meta.url), "utf8");
  it("Summary, By Vehicle, By Category and By Month switch one report at a time", () => {
    for (const label of ["Summary", "By Vehicle", "By Category", "By Month"]) expect(src).toContain(`label: "${label}"`);
    for (const id of ["summary", "by_car", "by_category", "by_month"]) expect(src).toContain(`pnlView === "${id}"`);
  });
  it("date, car, renter and category filters stay, with white dropdowns and CSV export", () => {
    for (const label of ["This Month", "Last Month", "YTD", "Custom"]) expect(src).toMatch(new RegExp(`label: "${label}"`));
    // t874u: the filters live in the Accounting Filters popover; CSV in the three-dot menu.
    const filters = readFileSync(new URL("../src/components/admin/accounting/AccountingFiltersForm.tsx", import.meta.url), "utf8");
    const accounting = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(filters).toContain('<FilterField label="Vehicle">');
    expect(filters).toContain('<FilterField label="Renter">');
    expect(filters).toContain('<FilterField label="Category">');
    expect(filters).not.toMatch(/<select[\s>]/);
    expect(src).toContain("ownerPnlViewCsv");
    expect(accounting).toContain("downloadCsv(");
    expect(src).not.toMatch(/<select[\s>]/);
  });
  it("no em dashes in P&L copy", () => {
    expect(src.includes("\u2014")).toBe(false);
  });
});

describe("period-scoped Stripe reads", () => {
  const filter = { vehicleId: null, driverId: null, source: null, category: null };

  it("lists charges and fees for this month plus the prior month, once, and starts the four reads together", async () => {
    const range = resolvePnlRange({ preset: "this_month", now: NOW });
    if (!range) throw new Error("range");
    const expected = stripeReadWindow(range);
    expect(expected.gte).toBeGreaterThan(range.allTime.gte);
    const windows: { gte: number; lt: number }[] = [];
    let entered = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const arm = async () => {
      entered += 1;
      if (entered === 4) release();
      await gate;
    };
    const result = await Promise.race([
      runOwnerPnlView({
        enabled: true, userId: "owner-1", tier: "owner", preset: "this_month", now: NOW, filter,
        load: async () => { await arm(); return directory(); },
        readCharges: async (window) => { windows.push(window); await arm(); return { ok: true, charges: [] }; },
        readFeeLines: async (window) => { windows.push(window); await arm(); return { ok: true, txns: [] }; },
        loadFixed: async () => { await arm(); return null; },
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("reads ran one after another")), 300)),
    ]);
    expect(result.status).toBe("ready");
    expect(windows).toEqual([expected, expected]);
    expect(entered).toBe(4);
  });

  it("lists all-time charges only for the All Time preset, and does not retry a failed list", async () => {
    const range = resolvePnlRange({ preset: "all_time", now: NOW });
    if (!range) throw new Error("range");
    const windows: { gte: number; lt: number }[] = [];
    const ready = await runOwnerPnlView({
      enabled: true, userId: "owner-1", tier: "owner", preset: "all_time", now: NOW, filter,
      load: async () => directory(),
      readCharges: async (window) => { windows.push(window); return { ok: true, charges: [] }; },
      readFeeLines: async (window) => { windows.push(window); return { ok: true, txns: [] }; },
    });
    expect(ready.status).toBe("ready");
    expect(windows).toEqual([
      { gte: range.allTime.gte, lt: range.allTime.lt },
      { gte: range.allTime.gte, lt: range.allTime.lt },
    ]);
    let calls = 0;
    const failed = await runOwnerPnlView({
      enabled: true, userId: "owner-1", tier: "owner", preset: "this_month", now: NOW, filter,
      load: async () => directory(),
      readCharges: async () => { calls += 1; return { ok: false, reason: "Stripe evidence was incomplete or timed out" }; },
      readFeeLines: async () => { calls += 1; return { ok: true, txns: [] }; },
    });
    expect(failed).toMatchObject({ status: "unavailable" });
    expect(calls).toBe(2);
  });
});

describe("invoice subscription ids from the directory", () => {
  const rentals = [
    { id: "rent1", vehicleId: "v1", customerId: "cus", subscriptionId: "sub_1", driverId: "d1" },
    { id: "rent2", vehicleId: "v2", customerId: "cus", subscriptionId: "sub_2", driverId: "d2" },
  ];
  const base: OwnerCharge = {
    id: "ch", paymentIntentId: null, invoiceId: "in_1", subscriptionId: "sub_1", paymentIds: [],
    customerId: "cus", amountCents: 1000, currency: "usd", succeeded: true, created: 1_700_000_000,
    renterHint: { renterId: "d1" },
  };
  const plain: OwnerCharge = { ...base, subscriptionId: null, renterHint: undefined };
  const directoryFor = (payments: OwnerPnlDirectory["payments"]) => ({ payments, rentals, people: [{ driverId: "d1", name: "Avery" }], applications: [] });

  it("copies the one subscription id the payment or its rental already has", () => {
    const payments = [
      { id: "pay", vehicleId: null, rentalId: null, type: "rent", paymentIntentId: null, invoiceId: "in_1", subscriptionId: "sub_1", driverId: null },
    ];
    const filled = fillChargeIdsFromDirectory([plain], payments, rentals)[0]!;
    expect(filled.subscriptionId).toBe("sub_1");
    expect(decideCharge(plain, payments, rentals)).toEqual({ kind: "unattributed", conflict: true });
    expect(decideCharge(filled, payments, rentals)).toEqual({ kind: "vehicle", vehicleId: "v1" });
    expect(decideCharge(filled, payments, rentals)).toEqual(decideCharge(base, payments, rentals));
    const dir = directoryFor(payments);
    expect(renterOfCharge(plain, dir)).toBeNull();
    expect(renterOfCharge(filled, dir)).toBe("d1");
    expect(renterOfCharge(filled, dir)).toBe(renterOfCharge(base, dir));
    const viaRental = [
      { id: "pay", vehicleId: null, rentalId: "rent1", type: "rent", paymentIntentId: null, invoiceId: "in_1", subscriptionId: null, driverId: null },
    ];
    expect(fillChargeIdsFromDirectory([plain], viaRental, rentals)[0]?.subscriptionId).toBe("sub_1");
    expect(decideCharge(fillChargeIdsFromDirectory([plain], viaRental, rentals)[0]!, viaRental, rentals)).toEqual(decideCharge(base, viaRental, rentals));
  });

  it("does not guess when two subscriptions share the invoice", () => {
    const payments = [
      { id: "a", vehicleId: "v1", rentalId: "rent1", type: "rent", paymentIntentId: null, invoiceId: "in_1", subscriptionId: "sub_1", driverId: "d1" },
      { id: "b", vehicleId: "v2", rentalId: "rent2", type: "rent", paymentIntentId: null, invoiceId: "in_1", subscriptionId: "sub_2", driverId: "d2" },
    ];
    const filled = fillChargeIdsFromDirectory([plain], payments, rentals)[0]!;
    expect(filled.subscriptionId).toBeNull();
  });
});

describe("owner directory reads", () => {
  it("starts every table read before any of them resolves, and walks each table once", async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const query = (table: string) => {
      calls.push(table);
      if (calls.length === 12) release();
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        gt: () => builder,
        eq: () => builder,
        not: () => builder,
        abortSignal: () => builder,
        then: (resolve: (value: { data: []; error: null }) => void, reject?: (error: unknown) => void) => gate.then(() => resolve({ data: [], error: null }), reject),
      };
      return builder;
    };
    const client = { from: (table: string) => query(table) };
    const directory = await Promise.race([
      loadOwnerPnlDirectory(client as never),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("tables were read one after another")), 300)),
    ]);
    expect(directory).not.toBeNull();
    expect(calls.slice().sort()).toEqual([
      // agreements: the Damage Waiver choices for Weekly Rate's "Incl. $35 Waiver" line.
      "agreements",
      "app_settings",
      "applications", "maintenance_records", "payment_refunds", "payments", "rental_deals", "rental_vehicle_swaps", "rentals", "renter_reimbursements", "toll_charges", "vehicle_expenses", "vehicle_finance", "vehicles",
    ]);
    expect(calls.filter((table) => table === "payments")).toEqual(["payments"]);
  });
});

describe("owner p&l flight", () => {
  it("does not start a second read while the first is in flight, and a failure does not wedge the lock", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started = 0;
    const first = withOwnerPnlFlight(async () => {
      started += 1;
      await gate;
      return "a";
    });
    let secondStarted = false;
    const second = withOwnerPnlFlight(async () => {
      secondStarted = true;
      return "b";
    });
    await Promise.resolve();
    expect(started).toBe(1);
    expect(secondStarted).toBe(false);
    release();
    await expect(first).resolves.toBe("a");
    await expect(second).resolves.toBe("b");
    await expect(withOwnerPnlFlight(async () => { throw new Error("nope"); })).rejects.toThrow("nope");
    await expect(withOwnerPnlFlight(async () => "ok")).resolves.toBe("ok");
  });
});
