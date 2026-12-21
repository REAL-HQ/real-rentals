// Expenses ledger union: manual rows, toll and ticket bills, Stripe fees.
// Synthetic data only. No database and no Stripe calls.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { spanWindow } from "../src/lib/owner-pnl";
import { stripeFeeCostCents, type OwnerFeeTxn } from "../src/lib/owner-pnl-fees";
import { cardTotalsThrough, periodRangeLine, ledgerCardMatchesList, ownerKpis, withLedgerTolls, type AccountingKpis } from "../src/lib/accounting-kpis";
import { scopedKpis } from "../src/lib/accounting-kpi-scope";
import { readExpensePage } from "../src/lib/accounting-expenses.functions";
import {
  AGENCY_PAYMENT_NOTE,
  LEDGER_SOURCE_LABEL,
  TOLL_SOURCE_HREF,
  assembleLedger,
  easternCalendarDate,
  ledgerFeeWindow,
  sortLedger,
  tollLedgerDate,
  type ManualExpenseInput,
  type TollChargeInput,
} from "../src/lib/accounting-expense-ledger";

const CAR = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FROM = "2026-12-01";
const THROUGH = "2026-12-31";

function manual(over: Partial<ManualExpenseInput> = {}): ManualExpenseInput {
  return {
    id: "exp-fuel",
    vehicle_id: CAR,
    category: "fuel",
    description: "Fuel",
    amount: 40,
    incurred_on: "2026-12-05",
    payment_method: "card",
    reference: null,
    ...over,
  };
}

function toll(over: Partial<TollChargeInput> = {}): TollChargeInput {
  return {
    id: "toll-1",
    vehicle_id: CAR,
    charge_type: "toll",
    amount: 6.5,
    admin_fee: 2.5,
    agency: "SunPass",
    agency_due_date: "2026-12-10",
    created_at: "2026-11-20T15:00:00Z",
    status: "paid",
    reference_number: "SP-100",
    ...over,
  };
}

function fee(over: Partial<OwnerFeeTxn> = {}): OwnerFeeTxn {
  return { id: "txn_1234567890abcdef", type: "charge", amount: 10_000, fee: 320, net: 9_680, currency: "usd", created: 0, ...over };
}

function december() {
  const window = spanWindow(FROM, THROUGH);
  if (!window) throw new Error("window");
  return window;
}

function union(over: Partial<Parameters<typeof assembleLedger>[0]> = {}) {
  const window = december();
  return assembleLedger({
    expenses: [manual()],
    tolls: [toll()],
    feeTxns: [fee({ created: window.gte + 3_600 })],
    feeWindow: { gte: window.gte, lt: window.lt },
    filters: { from: FROM, through: THROUGH },
    ...over,
  });
}

describe("toll and ticket dates", () => {
  test("a UTC instant just after Eastern midnight stays on the previous Eastern day", () => {
    expect(easternCalendarDate("2026-12-01T03:30:00Z")).toBe("2026-11-30");
    expect(easternCalendarDate("2026-12-01T05:00:00Z")).toBe("2026-12-01");
  });
  test("agency_due_date wins, otherwise the Eastern date of created_at", () => {
    expect(tollLedgerDate({ agency_due_date: "2026-12-15", created_at: "2026-12-01T03:30:00Z" })).toBe("2026-12-15");
    expect(tollLedgerDate({ agency_due_date: "2026-12-15T23:00:00Z", created_at: "2026-11-01T00:00:00Z" })).toBe("2026-12-15");
    expect(tollLedgerDate({ agency_due_date: null, created_at: "2026-12-01T03:30:00Z" })).toBe("2026-11-30");
    expect(tollLedgerDate({ agency_due_date: "not a date", created_at: "2026-12-01T05:30:00Z" })).toBe("2026-12-01");
  });
});

describe("union", () => {
  test("manual, toll, ticket and one Stripe fee row each, with source labels", () => {
    const window = december();
    const ticket: TollChargeInput = {
      ...toll({ id: "ticket-1", charge_type: "citation", amount: 75, admin_fee: 9, agency: "Example County", agency_due_date: null, created_at: "2026-12-20T18:00:00Z", status: "new" }),
    };
    const result = union({ tolls: [toll(), ticket] });
    const bySource = Object.fromEntries(result.rows.map((row) => [row.source, row]));
    expect(result.rows.map((row) => row.source).sort()).toEqual(["manual", "stripe", "ticket", "toll"]);
    expect(bySource.manual?.sourceLabel).toBe("Manual");
    expect(bySource.manual?.editable).toBe(true);
    expect(bySource.manual?.href).toBeNull();
    expect(bySource.toll?.sourceLabel).toBe("Toll Charge");
    expect(bySource.toll?.category).toBe("tolls");
    expect(bySource.toll?.categoryLabel).toBe("Tolls");
    expect(bySource.toll?.description).toBe("SunPass");
    expect(bySource.toll?.amount).toBe(6.5);
    expect(bySource.toll?.statusNote).toBe(AGENCY_PAYMENT_NOTE);
    expect(bySource.toll?.editable).toBe(false);
    expect(bySource.toll?.href).toBe(TOLL_SOURCE_HREF);
    expect(bySource.ticket?.sourceLabel).toBe("Ticket");
    expect(bySource.ticket?.category).toBe("ticket");
    expect(bySource.ticket?.categoryLabel).toBe("Ticket");
    expect(bySource.ticket?.amount).toBe(75);
    expect(bySource.stripe?.sourceLabel).toBe("Stripe");
    expect(bySource.stripe?.categoryLabel).toBe("Fees");
    expect(bySource.stripe?.vehicle_id).toBeNull();
    expect(bySource.stripe?.editable).toBe(false);
    expect(bySource.stripe?.stripeId).toBe("txn_1234567890abcdef");
    expect(bySource.stripe?.reference).toBe("txn_123456…cdef");
    expect(bySource.stripe?.amount).toBe(3.2);
    expect(bySource.stripe?.incurred_on).toBe(FROM);
    expect(LEDGER_SOURCE_LABEL).toEqual({ manual: "Manual", toll: "Toll Charge", ticket: "Ticket", stripe: "Stripe", reimbursement: "Reimbursement" });
    expect(window.gte).toBeGreaterThan(0);
  });

  test("citation, red light, speeding, parking and impound are tickets; renter fee types are not expenses", () => {
    const kinds = ["citation", "citations", "ticket", "tickets", "red_light", "speeding", "parking", "impound"];
    const shown = assembleLedger({
      expenses: [],
      tolls: kinds.map((charge_type, i) => toll({ id: `k-${i}`, charge_type, amount: 1 + i, agency_due_date: "2026-12-02" })),
      feeTxns: [],
      feeWindow: { gte: december().gte, lt: december().lt },
      filters: { from: FROM, through: THROUGH },
    });
    expect(shown.rows.every((row) => row.source === "ticket" && row.categoryLabel === "Ticket")).toBe(true);
    const hidden = assembleLedger({
      expenses: [],
      tolls: ["admin_fee", "toll_processing_fee", "other", ""].map((charge_type, i) => toll({ id: `x-${i}`, charge_type, amount: 20, agency_due_date: "2026-12-02" })),
      feeTxns: [],
      feeWindow: null,
    });
    expect(hidden.rows).toEqual([]);
  });

  test("admin_fee is never added to the expense amount", () => {
    const result = union();
    const row = result.rows.find((item) => item.source === "toll");
    expect(row?.amount).toBe(6.5);
    expect(JSON.stringify(result.rows)).not.toContain("2.5");
  });

  test("voided and cancelled charges are left out; paid, disputed and written off stay", () => {
    const result = union({
      tolls: [
        toll({ id: "void", status: "void" }),
        toll({ id: "voided", status: "VOIDED" }),
        toll({ id: "cancelled", status: "cancelled", charge_type: "citation" }),
        toll({ id: "canceled", status: "canceled", charge_type: "speeding" }),
        toll({ id: "paid", status: "paid", amount: 1 }),
        toll({ id: "disputed", status: "disputed", amount: 2, agency_due_date: "2026-12-11" }),
        toll({ id: "written", status: "written_off", amount: 3, agency_due_date: "2026-12-12" }),
      ],
    });
    expect(result.rows.filter((row) => row.source === "toll" || row.source === "ticket").map((row) => row.id).sort()).toEqual(["disputed", "paid", "written"]);
    expect(result.skippedTollIds).toEqual([]);
  });
});

describe("dedupe", () => {
  test("same vehicle, tolls or parking, same amount, within 14 days drops the toll and keeps the manual row", () => {
    const inside = union({
      expenses: [manual({ id: "sunpass", category: "tolls", amount: 6.5, incurred_on: "2026-12-10", description: "SunPass" })],
    });
    expect(inside.skippedTollIds).toEqual(["toll-1"]);
    expect(inside.rows.some((row) => row.source === "toll")).toBe(false);
    expect(inside.rows.some((row) => row.id === "sunpass")).toBe(true);

    // 14 days before the toll's ledger date, outside the selected month: the toll still stays off.
    const outsidePeriod = union({
      expenses: [manual({ id: "sunpass", category: "tolls", amount: 6.5, incurred_on: "2026-11-26", description: "SunPass" })],
    });
    expect(outsidePeriod.skippedTollIds).toEqual(["toll-1"]);
    expect(outsidePeriod.rows.some((row) => row.id === "sunpass")).toBe(false);

    const edge = union({
      expenses: [manual({ category: "parking", amount: "6.50", incurred_on: "2026-12-24" })],
    });
    expect(edge.skippedTollIds).toEqual(["toll-1"]);

    const tooFar = union({
      expenses: [manual({ category: "tolls", amount: 6.5, incurred_on: "2026-11-25" })],
    });
    expect(tooFar.skippedTollIds).toEqual([]);
    expect(tooFar.rows.some((row) => row.id === "toll-1")).toBe(true);
  });

  test("fuel, a different vehicle, or a different amount does not match", () => {
    const fuel = union({ expenses: [manual({ category: "fuel", amount: 6.5, incurred_on: "2026-12-10" })] });
    expect(fuel.skippedTollIds).toEqual([]);
    const otherCar = union({
      expenses: [manual({ vehicle_id: OTHER, category: "tolls", amount: 6.5, incurred_on: "2026-12-10" })],
    });
    expect(otherCar.skippedTollIds).toEqual([]);
    const pennies = union({
      expenses: [manual({ category: "tolls", amount: 6.51, incurred_on: "2026-12-10" })],
    });
    expect(pennies.skippedTollIds).toEqual([]);
  });

  test("a reference link matches on the same vehicle without the amount or the date", () => {
    const byNumber = union({
      expenses: [manual({ category: "fuel", amount: 1, incurred_on: "2026-01-01", reference: "sp-100" })],
      filters: {},
    });
    expect(byNumber.skippedTollIds).toEqual(["toll-1"]);
    const byId = union({
      expenses: [manual({ category: "maintenance", amount: 80, incurred_on: "2025-06-01", reference: "TOLL-1" })],
      filters: {},
    });
    expect(byId.skippedTollIds).toEqual(["toll-1"]);
    const otherVehicle = union({
      expenses: [manual({ vehicle_id: OTHER, category: "fuel", amount: 6.5, incurred_on: "2026-12-10", reference: "SP-100" })],
    });
    expect(otherVehicle.skippedTollIds).toEqual([]);
  });

  test("a source filter cannot bring a deduped toll back", () => {
    const result = union({
      expenses: [manual({ category: "tolls", amount: 6.5, incurred_on: "2026-12-10" })],
      filters: { from: FROM, through: THROUGH, source: "toll" },
    });
    expect(result.rows).toEqual([]);
    expect(result.totalCents).toBe(0);
  });
});

describe("stripe fee rows", () => {
  test("one row per fee that changes the cost, and the rows sum to the Fees figure", () => {
    const window = december();
    const txns: OwnerFeeTxn[] = [
      fee({ id: "txn_charge_in_window", created: window.gte, fee: 320, amount: 10_000, net: 9_680 }),
      fee({ id: "txn_before", created: window.gte - 1, fee: 999, amount: 5_000, net: 4_001 }),
      fee({ id: "txn_payout", type: "payout", created: window.gte + 10, amount: -5_000, fee: 0, net: -5_000 }),
      fee({ id: "txn_zero", created: window.gte + 20, amount: 5_000, fee: 0, net: 5_000 }),
      fee({ id: "txn_refund", type: "refund", created: window.lt - 1, amount: -2_000, fee: -100, net: -1_900 }),
      fee({ id: "txn_after", created: window.lt, fee: 50, amount: 1_000, net: 950 }),
    ];
    const result = assembleLedger({
      expenses: [],
      tolls: [],
      feeTxns: txns,
      feeWindow: { gte: window.gte, lt: window.lt },
      filters: { from: FROM, through: THROUGH },
    });
    const cost = stripeFeeCostCents(txns, window);
    expect(cost.ok).toBe(true);
    expect(result.feesKnown).toBe(true);
    expect(result.rows.map((row) => row.stripeId)).toEqual(["txn_charge_in_window", "txn_refund"]);
    expect(result.rows[1]?.description).toBe("Stripe Fee Returned");
    expect(result.feesCents).toBe(cost.ok ? cost.feesCents : null);
    expect(result.feesCents).toBe(220);
    expect(result.rows[0]?.incurred_on).toBe(FROM);
    expect(result.rows[1]?.incurred_on).toBe(THROUGH);
  });

  test("a bad transaction drops every fee row instead of showing a partial fee", () => {
    const window = december();
    const result = assembleLedger({
      expenses: [manual()],
      tolls: [],
      feeTxns: [fee({ created: window.gte + 10, currency: "eur", fee: 0, net: 10_000 })],
      feeWindow: { gte: window.gte, lt: window.lt },
      filters: { from: FROM, through: THROUGH },
    });
    expect(result.feesKnown).toBe(false);
    expect(result.feesCents).toBeNull();
    expect(result.totalCents).toBeNull();
    expect(result.rows.map((row) => row.source)).toEqual(["manual"]);
  });

  test("the fee window is the selected period, including All Time", () => {
    const bounded = ledgerFeeWindow(FROM, THROUGH, new Date("2026-12-03T15:00:00Z"));
    const window = december();
    expect(bounded).toEqual({ gte: window.gte, lt: window.lt });
    const now = new Date("2026-12-03T15:00:00Z");
    const all = ledgerFeeWindow(null, null, now);
    expect(all).not.toBeNull();
    expect(all!.lt).toBeGreaterThan(all!.gte);
    expect(ledgerFeeWindow(FROM, null, now)).toBeNull();
  });
});

describe("totals and the expenses card", () => {
  test("the total is every visible row, and a source filter narrows it", () => {
    const all = union();
    expect(all.totalCents).toBe(4_000 + 650 + 320);
    expect(all.manualCents).toBe(4_000);
    expect(all.tollsCents).toBe(650);
    expect(all.feesCents).toBe(320);
    const stripeOnly = union({ filters: { from: FROM, through: THROUGH, source: "stripe" } });
    expect(stripeOnly.rows.map((row) => row.source)).toEqual(["stripe"]);
    expect(stripeOnly.totalCents).toBe(320);
    const unknown = union({ filters: { from: FROM, through: THROUGH, source: "zelle" } });
    expect(unknown.rows).toEqual([]);
    expect(unknown.totalCents).toBe(0);
  });

  test("an incomplete scan hides the total and does not invent a toll figure for the card", () => {
    const result = union({ tollsCapped: true });
    expect(result.totalCents).toBeNull();
    expect(result.tollsCents).toBeNull();
    expect(withLedgerTolls(cardBase(), result.tollsCents).expensesCents).toBe(cardBase().expensesCents);
  });

  test("the card adds tolls and tickets once, keeps Fees as they are, and keeps Fixed off the list", () => {
    const list = union();
    const card = withLedgerTolls(cardBase(), list.tollsCents);
    expect(card.feesCents).toBe(320);
    expect(card.tollsCents).toBe(650);
    expect(card.expensesCents).toBe(cardBase().expensesCents! + 650);
    expect(card.profitCents).toBe(cardBase().profitCents! - 650);
    expect(card.fixedCents).toBe(500);
    expect(ledgerCardMatchesList(card, { totalCents: list.totalCents!, feesCents: list.feesCents!, tollsCents: list.tollsCents! })).toBe(true);
    const doubled = { ...card, feesCents: card.feesCents! + list.feesCents!, expensesCents: card.expensesCents! + list.feesCents! };
    expect(ledgerCardMatchesList(doubled, { totalCents: list.totalCents!, feesCents: list.feesCents!, tollsCents: list.tollsCents! })).toBe(false);
  });

  test("a filtered list already contains fees and tolls, so the card does not add them again", () => {
    const list = union();
    const filtered = scopedKpis(cardBase(), { kind: "expenses", cents: list.totalCents!, count: list.rows.length }, true);
    expect(filtered?.feesCents).toBe(0);
    expect(filtered?.tollsCents).toBe(0);
    expect(filtered?.fixedCents).toBe(0);
    expect(filtered?.expensesCents).toBe(list.totalCents);
    expect(filtered?.profitCents).toBe(cardBase().revenueCents! - list.totalCents!);
  });

  test("ownerKpis stays the Owner P&L net and does not pick up toll bills", () => {
    const k = ownerKpis({
      current: { revenueCents: 10_000, refundsCents: 0, expenseCents: 4_000, feesCents: 300, netCents: 5_200 },
      fixed: { current: { totalCents: 500, reserveCents: 100 } },
    } as never);
    expect(k.tollsCents).toBe(0);
    expect(k.profitCents).toBe(5_200);
    expect(k.reserveCents).toBe(100);
    expect(k.fixedCents).toBe(400);
    expect(k.expensesCents).toBe(4_700);
  });

  test("fixed costs and the reserve are not ledger rows", () => {
    const src = readFileSync(new URL("../src/lib/accounting-expenses.functions.ts", import.meta.url), "utf8");
    const rules = readFileSync(new URL("../src/lib/accounting-expense-ledger.ts", import.meta.url), "utf8");
    expect(src).not.toContain("fixed_cost");
    expect(rules).not.toContain("fixed_cost");
    expect(union().rows.every((row) => row.source === "manual" || row.source === "toll" || row.source === "ticket" || row.source === "stripe")).toBe(true);
  });
});

describe("sort", () => {
  test("date is newest first, and source sorts by the label", () => {
    const rows = union().rows;
    const newest = sortLedger(rows, "date", "desc").map((row) => row.incurred_on);
    expect(newest).toEqual([...newest].sort((a, b) => b.localeCompare(a)));
    expect(sortLedger(rows, "source", "asc").map((row) => row.sourceLabel)).toEqual(["Manual", "Stripe", "Toll Charge"]);
  });
});

describe("readExpensePage", () => {
  test("unions the period, applies the date and dedupe rules, and never writes or selects admin_fee", async () => {
    const window = december();
    const calls: string[] = [];
    const tables = {
      vehicle_expenses: [
        { id: "exp-fuel", vehicle_id: CAR, category: "fuel", description: "Fuel", amount: 40, incurred_on: "2026-12-05", reference: "ticket-linked", payment_method: "card" },
        { id: "exp-sunpass", vehicle_id: CAR, category: "tolls", description: "SunPass", amount: 6.5, incurred_on: "2026-11-20", reference: null },
        { id: "exp-old", vehicle_id: CAR, category: "tolls", description: "Too Old", amount: 8, incurred_on: "2026-11-01", reference: null },
      ],
      toll_charges: [
        { id: "toll-show", vehicle_id: CAR, charge_type: "toll", amount: 4.25, admin_fee: 9, agency: "SunPass", agency_due_date: "2026-12-01", created_at: "2026-11-02T15:00:00Z", status: "assigned", reference_number: null },
        { id: "toll-dup", vehicle_id: CAR, charge_type: "toll", amount: 6.5, admin_fee: 1, agency: "SunPass", agency_due_date: null, created_at: "2026-12-01T15:00:00Z", status: "paid", reference_number: "SP-9" },
        { id: "toll-eastern", vehicle_id: CAR, charge_type: "toll", amount: 3, agency: "SunPass", agency_due_date: null, created_at: "2026-12-01T03:30:00Z", status: "new", reference_number: null },
        { id: "ticket-linked", vehicle_id: CAR, charge_type: "citation", amount: 50, admin_fee: 4, agency: "Example County", agency_due_date: "2026-12-18", created_at: "2026-12-18T15:00:00Z", status: "new", reference_number: "C-1" },
        { id: "ticket-show", vehicle_id: CAR, charge_type: "red_light", amount: 75, admin_fee: 0, agency: "Example County", agency_due_date: null, created_at: "2026-12-20T18:00:00Z", status: "disputed", reference_number: null },
        { id: "ticket-void", vehicle_id: CAR, charge_type: "speeding", amount: 200, agency: "Example County", agency_due_date: "2026-12-08", created_at: "2026-12-08T15:00:00Z", status: "voided", reference_number: null },
        { id: "fee-type", vehicle_id: CAR, charge_type: "toll_processing_fee", amount: 2.5, agency_due_date: "2026-12-08", created_at: "2026-12-08T15:00:00Z", status: "paid" },
        { id: "admin-type", vehicle_id: CAR, charge_type: "admin_fee", amount: 2.5, agency_due_date: "2026-12-08", created_at: "2026-12-08T15:00:00Z", status: "paid" },
      ],
      vehicles: [{ id: CAR, year: 2022, make: "Honda", model: "Civic", license_plate: "TEST456", vin: "FAKEVIN0000000001" }],
      vendors: [],
    };
    const txns = [fee({ created: window.gte + 3_600 })];
    const seen: { gte: number; lt: number }[] = [];
    const page = await readExpensePage(fakeDb(tables, calls), {
      from: FROM, through: THROUGH, vehicleId: null, category: null, vendorId: null, status: null, source: null, q: null, sort: "date", dir: "desc", page: 1,
    }, {
      readFeeLines: async (span) => { seen.push(span); return { ok: true, txns }; },
      now: new Date("2026-12-03T15:00:00Z"),
    });
    expect(seen).toEqual([{ gte: window.gte, lt: window.lt }]);
    expect(page.rows.map((row) => row.id).sort()).toEqual(["exp-fuel", "ticket-show", "toll-show", "txn_1234567890abcdef"]);
    const shownToll = page.rows.find((row) => row.id === "toll-show");
    expect(shownToll?.amount).toBe(4.25);
    expect(shownToll?.incurred_on).toBe("2026-12-01");
    expect(shownToll?.source_label).toBe("Toll Charge");
    expect(shownToll?.status_note).toBe(AGENCY_PAYMENT_NOTE);
    expect(shownToll?.editable).toBe(false);
    expect(shownToll?.href).toBe("/admin?tab=accounting&view=payments&sub=charges");
    expect(shownToll?.vehicle_plate).toBe("TEST456");
    const stripe = page.rows.find((row) => row.source === "stripe");
    expect(stripe?.editable).toBe(false);
    expect(stripe?.vehicle_label).toBe("Company");
    expect(page.rows.find((row) => row.id === "exp-fuel")?.editable).toBe(true);
    // Today is Dec 3 (deps.now): the Dec 5 fuel and the Dec 20 ticket are listed, tagged Upcoming, and left out of the totals (t1160u).
    expect(page.rows.filter((row) => row.upcoming).map((row) => row.id).sort()).toEqual(["exp-fuel", "ticket-show"]);
    expect(page.totalAmount).toBeCloseTo(4.25 + 3.2, 2);
    expect(page.upcomingAmount).toBeCloseTo(40 + 75, 2);
    expect(page.tollsCents).toBe(425);
    expect(page.feesCents).toBe(320);
    expect(page.manualCents).toBe(0);
    expect(calls.join("\n")).not.toMatch(/insert|update|delete|upsert/);
    // admin_fee is read only to size how much of a bill the renter repaid (pass-through.ts); it is never an expense amount.
    expect(calls.some((call) => call.startsWith("select(toll_charges:") && call.includes("admin_fee") && call.includes("payment_id"))).toBe(true);
    expect(calls.some((call) => call.startsWith("select(toll_charges:") && call.includes("amount") && call.includes("agency_due_date"))).toBe(true);

    const failed = await readExpensePage(fakeDb(tables, []), {
      from: FROM, through: THROUGH,
    }, { readFeeLines: async () => { throw new Error("stripe down"); } });
    expect(failed.feesKnown).toBe(false);
    expect(failed.totalAmount).toBeNull();
    expect(failed.rows.some((row) => row.id === "toll-show")).toBe(true);
    expect(failed.rows.some((row) => row.source === "stripe")).toBe(false);
  });
});

describe("screen wiring", () => {
  test("the ledger grows a Source column and the card change stays on the owner Expenses ledger", () => {
    const ledger = readFileSync(new URL("../src/components/admin/accounting/ExpenseLedger.tsx", import.meta.url), "utf8");
    const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    const columns = readFileSync(new URL("../src/components/admin/accounting/columns.ts", import.meta.url), "utf8");
    expect(columns).toContain('{ id: "source", label: "Source" }');
    expect(ledger).toContain("data-testid=\"expense-source\"");
    const pills = ledger.slice(ledger.indexOf("const SOURCE_PILL"), ledger.indexOf("export function listFilterKey"));
    expect(pills).not.toContain("gradient");
    expect(pills).not.toContain("border");
    expect(pills).not.toContain("uppercase");
    expect(ledger).not.toContain("text-transform");
    expect(ledger).toContain("if (r.editable !== false) onOpen(offset + (serverIndex < 0 ? i : serverIndex), r)");
    expect(ledger).toContain("Tolls And Tickets");
    expect(panel).toContain("withLedgerTolls");
    expect(panel).toContain('scoped.basis === "owner_pnl"');
    expect(panel).toContain("!scoped.listScope");
    expect(panel).toContain("LEDGER_SOURCE_OPTIONS");
    expect(readFileSync(new URL("../src/lib/accounting-expense-ledger.ts", import.meta.url), "utf8")).not.toContain("owner-pnl.server");
    // The P&L reads toll_charges only for the payment links that size Revenue's fee-only rule, never for expenses.
    const pnlServer = readFileSync(new URL("../src/lib/owner-pnl.server.ts", import.meta.url), "utf8");
    expect(pnlServer).toContain("TOLL_LINK_COLUMNS");
    expect(pnlServer).not.toContain("assembleLedger");
  });
});

function cardBase(): AccountingKpis {
  return {
    basis: "owner_pnl",
    revenueCents: 20_000,
    refundsCents: 0,
    operatingCents: 4_000,
    fixedCents: 500,
    reserveCents: 100,
    feesCents: 320,
    expensesCents: 4_820,
    profitCents: 15_180,
    tollsCents: 0,
  };
}

function fakeDb(tables: Record<string, any[]>, calls: string[]) {
  return {
    from(table: string) {
      calls.push(`from(${table})`);
      let rows = [...(tables[table] ?? [])];
      const api: any = {
        select(cols: string) { calls.push(`select(${table}:${cols})`); return api; },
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
        insert() { calls.push("insert"); return api; },
        update() { calls.push("update"); return api; },
        delete() { calls.push("delete"); return api; },
        upsert() { calls.push("upsert"); return api; },
        then(ok: (value: { data: any[]; error: null }) => unknown, fail?: (reason: unknown) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(ok, fail);
        },
      };
      return api;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://example.test/receipt" } }) }) },
  };
}

describe("cards stop at today (t1160u)", () => {
  test("cardTotalsThrough caps an open period at today and keeps a closed one", () => {
    expect(cardTotalsThrough("2026-12-31", "2026-12-15")).toBe("2026-12-15");
    expect(cardTotalsThrough("2026-11-30", "2026-12-15")).toBe("2026-11-30");
    expect(cardTotalsThrough("2026-12-15", "2026-12-15")).toBe("2026-12-15");
    expect(cardTotalsThrough(null, "2026-12-15")).toBe("2026-12-15");
    expect(cardTotalsThrough(undefined, "2026-12-15")).toBe("2026-12-15");
  });
  test("a toll dated tomorrow stays off the card: Expenses $2,389.39, Profit $2,238.11 (Dec 15, 2026)", () => {
    // Dec 15 live figures: Overview read (no tolls through today) plus Schrita's $30.12 toll dated Dec 16.
    const base = { ...ownerKpis({ current: { revenueCents: 462750, refundsCents: 0, expenseCents: 66743, feesCents: 16817 }, fixed: null } as never) };
    const withoutFuture = withLedgerTolls({ ...base, expensesCents: 238939, profitCents: 462750 - 238939 }, 0);
    expect(withoutFuture.expensesCents).toBe(238939);
    expect(withoutFuture.profitCents).toBe(223811);
    const old = withLedgerTolls({ ...base, expensesCents: 238939, profitCents: 462750 - 238939 }, 3012);
    expect(old.expensesCents).toBe(241951);
    expect(old.profitCents).toBe(220799);
  });
  test("the panel reads tolls and the filtered card total through cardTotalsThrough", () => {
    const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    expect(panel).toContain("const tollThrough = cardTotalsThrough(days?.through, day);");
    // The list total itself stops at today now, so the filtered card needs no second read.
    expect(panel).not.toContain("ledgerCardCapped");
    // Off Overview, an open period's P&L read (manual expenses, fees, revenue) also stops at today.
    expect(panel).toContain("days.through > day");
    expect(panel).toContain('preset: ownerCap ? "custom" : filters.period');
  });
});

describe("rows dated after today are Upcoming (t1160u)", () => {
  test("a toll dated tomorrow stays listed, tagged upcoming, and out of every total", () => {
    const future = toll({ id: "toll-future", amount: 30.12, agency_due_date: "2026-12-16", status: "unpaid" });
    const result = union({ tolls: [toll(), future], expenses: [manual(), manual({ id: "exp-later", amount: 99, incurred_on: "2026-12-20" })], today: "2026-12-15" });
    const ids = result.rows.map((row) => row.id);
    expect(ids).toContain("toll-future");
    expect(ids).toContain("exp-later");
    expect(result.rows.find((row) => row.id === "toll-future")?.upcoming).toBe(true);
    expect(result.rows.find((row) => row.id === "exp-fuel")?.upcoming).toBeUndefined();
    expect(result.tollsCents).toBe(650);
    expect(result.manualCents).toBe(4_000);
    expect(result.totalCents).toBe(4_000 + 650 + 320);
    expect(result.upcomingCents).toBe(3_012 + 9_900);
  });
  test("no today: nothing is upcoming, totals as before", () => {
    const result = union({ tolls: [toll(), toll({ id: "t2", agency_due_date: "2026-12-16" })] });
    expect(result.rows.some((row) => row.upcoming)).toBe(false);
    expect(result.upcomingCents).toBe(0);
  });
  test("the table shows an Upcoming tag and an Upcoming line under Total; CSV and Print do the same", () => {
    const ledger = readFileSync("src/components/admin/accounting/ExpenseLedger.tsx", "utf8");
    expect(ledger).toContain('data-testid="expense-upcoming-tag">Upcoming</span>');
    expect(ledger).toContain('data-testid="ledger-upcoming-row"');
    expect(ledger).toContain('rows.push(["Upcoming"');
    expect(ledger).toContain("if (r.upcoming) upcoming += cents;");
  });
  test("period line under the toolbar names the days the cards count", () => {
    expect(periodRangeLine("This Month", { from: "2026-12-01", through: "2026-12-31" }, "2026-12-15")).toBe("This Month · Dec 1 – Dec 15, 2026");
    expect(periodRangeLine("Last Month", { from: "2026-11-01", through: "2026-11-30" }, "2026-12-15")).toBe("Last Month · Nov 1 – Nov 30, 2026");
    expect(periodRangeLine("All Time", { from: null, through: null }, "2026-12-15")).toBe("All Time · Through Dec 15, 2026");
    expect(periodRangeLine("Today", { from: "2026-12-15", through: "2026-12-15" }, "2026-12-15")).toBe("Today · Dec 15, 2026");
    expect(periodRangeLine("", { from: "2025-12-20", through: "2026-01-05" }, "2026-12-15")).toBe("Dec 20, 2025 – Jan 5, 2026");
    expect(periodRangeLine("This Month", { from: "2026-12-01", through: "2026-12-31" }, "2026-12-15")).not.toContain("—");
  });
});
