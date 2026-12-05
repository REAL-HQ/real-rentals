import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { activeFixture } from "../src/lib/partner-portal-fixture";
import { buildDemoPartner } from "../src/lib/driver-view-as-demo";
import {
  attachPayoutDetails,
  expensesInPeriod,
  feeLabel,
  inPayoutPeriod,
  payoutDateLabel,
  payoutMethodLabel,
  payoutMoney,
  payoutMonthLabel,
  payoutRowAmounts,
  payoutStatusLabel,
  vehicleEarningsInPeriod,
} from "../src/lib/partner-payouts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const sample = {
  grossRent: 1500,
  partnerShare: 750,
  expenses: 40,
  net: 710,
};

describe("payoutRowAmounts", () => {
  test("shows Gross, total Expenses, Net, Fee and Payout when the 50/50 after-expenses rule holds", () => {
    const row = payoutRowAmounts(sample, 50);
    expect(row.model).toBe("after_expenses");
    expect(row.gross).toBe(1500);
    expect(row.expenses).toBe(80);
    expect(row.net).toBe(1420);
    expect(row.feePct).toBe(50);
    expect(row.payout).toBe(710);
    expect(row.ownerShare).toBe(750);
    expect(row.ownerExpenses).toBe(40);
    // Net times the fee share is the payout; Gross minus Expenses is Net.
    expect(row.net).toBe(row.gross - row.expenses);
    expect(row.payout).toBe(row.net * (row.feePct! / 100));
    expect(row.payout).toBe(row.ownerShare - row.ownerExpenses);
  });

  test("does not invent totals when staff overrode a stored amount", () => {
    const row = payoutRowAmounts({ grossRent: 1500, partnerShare: 700, expenses: 40, net: 710 }, 50);
    expect(row.model).toBe("recorded");
    expect(row.gross).toBe(1500);
    expect(row.expenses).toBe(40);
    expect(row.net).toBe(700);
    expect(row.payout).toBe(710);
    expect(row.feePct).toBe(50);
  });

  test("a month with no expenses still balances", () => {
    const row = payoutRowAmounts({ grossRent: 1125, partnerShare: 562.5, expenses: 0, net: 562.5 }, 50);
    expect(row.model).toBe("after_expenses");
    expect(row.expenses).toBe(0);
    expect(row.net).toBe(1125);
    expect(row.payout).toBe(562.5);
  });

  test("infers the fee percent from the stored share when splitPct is missing", () => {
    const row = payoutRowAmounts(sample, null);
    expect(row.feePct).toBe(50);
    expect(row.model).toBe("after_expenses");
    expect(row.expenses).toBe(80);
    expect(row.payout).toBe(710);
  });
});

describe("Fee is our percentage, not the owner share (special deals)", () => {
  // Owner keeps 60% (fee 40%): Gross 1500, total expenses 100.
  const deal = { grossRent: 1500, partnerShare: 900, expenses: 60, net: 840 };
  test("a 40% fee owner sees Fee 40%, with Gross - Expenses = Net and Net x 60% = Payout", () => {
    const row = payoutRowAmounts(deal, 60);
    expect(row.model).toBe("after_expenses");
    expect(row.feePct).toBe(40);
    expect(feeLabel(row.feePct)).toBe("40%");
    expect(row.ownerSharePct).toBe(60);
    expect(row.expenses).toBe(100);
    expect(row.net).toBe(1400);
    expect(row.payout).toBe(840);
    expect(row.payout).toBe(row.net * ((100 - row.feePct!) / 100));
  });
  test("inferred from the stored share when the split is missing", () => {
    const row = payoutRowAmounts(deal, null);
    expect(row.feePct).toBe(40);
    expect(row.ownerSharePct).toBe(60);
  });
  test("a recorded (overridden) row still shows the fee, not the share", () => {
    const row = payoutRowAmounts({ grossRent: 1500, partnerShare: 880, expenses: 60, net: 840 }, 60);
    expect(row.model).toBe("recorded");
    expect(row.feePct).toBe(40);
  });
});

describe("payment labels", () => {
  test("the row shows the month and year, not the date range", () => {
    expect(payoutMonthLabel("2026-11-01")).toBe("Nov 2026");
    expect(payoutMonthLabel("2026-11-30")).toBe("Nov 2026");
  });

  test("dates look like Dec 5, 2026", () => {
    expect(payoutDateLabel("2026-12-05")).toBe("Dec 5, 2026");
    expect(payoutDateLabel("2026-11-01")).toBe("Nov 1, 2026");
    expect(payoutDateLabel(null)).toBe("Not Set");
  });

  test("status, fee, method and money labels are Title Case and exact", () => {
    expect(payoutStatusLabel("paid")).toBe("Paid");
    expect(payoutStatusLabel("pending")).toBe("Pending");
    expect(feeLabel(50)).toBe("50%");
    expect(feeLabel(null)).toBe("Not Set");
    expect(payoutMethodLabel("ach")).toBe("ACH");
    expect(payoutMethodLabel("stripe_transfer")).toBe("Stripe Transfer");
    expect(payoutMethodLabel(null)).toBe(null);
    expect(payoutMoney(710)).toBe("$710.00");
    expect(payoutMoney(1500)).toBe("$1,500.00");
  });
});

describe("period details", () => {
  test("expense line items and vehicle earnings stay inside the payout period", () => {
    const expenses = [
      { id: "in", vehicleId: "v1", date: "2026-11-12", category: "maintenance", label: "Oil Change", amount: 80, vehicleLabel: "2022 Toyota Camry SE" },
      { id: "out", vehicleId: "v1", date: "2026-10-12", category: "maintenance", label: "Tires", amount: 200, vehicleLabel: "2022 Toyota Camry SE" },
    ];
    const inPeriod = expensesInPeriod(expenses, "2026-11-01", "2026-11-30");
    expect(inPeriod.map((e) => e.id)).toEqual(["in"]);
    expect(inPayoutPeriod("2026-11-01", "2026-11-01", "2026-11-30")).toBe(true);
    expect(inPayoutPeriod("2026-12-01", "2026-11-01", "2026-11-30")).toBe(false);

    const vehicles = [
      { id: "v1", label: "2022 Toyota Camry SE", plate: "DEMO01", vin: "1DEMO00000P000001" },
      { id: "v2", label: "2020 Honda Accord EX", plate: "DEMO02", vin: "1DEMO00000P000002" },
    ];
    const earnings = vehicleEarningsInPeriod(
      [
        { vehicle_id: "v1", type: "rent", status: "paid", paid_date: "2026-11-10", net_collected: 1500 },
        { vehicle_id: "v2", type: "rent", status: "paid", paid_date: "2026-10-10", net_collected: 350 },
        { vehicle_id: "v1", type: "late_fee", status: "paid", paid_date: "2026-11-10", net_collected: 25 },
      ],
      vehicles,
      "2026-11-01",
      "2026-11-30",
      50,
    );
    expect(earnings).toEqual([
      { vehicleId: "v1", label: "2022 Toyota Camry SE", plate: "DEMO01", vin: "1DEMO00000P000001", grossRent: 1500, ownerShare: 750 },
    ]);
  });

  test("attachPayoutDetails fills earnings and expenses from recorded rows, without inventing a payout", () => {
    const [row] = attachPayoutDetails(
      [{ id: "p1", periodStart: "2026-11-01", periodEnd: "2026-11-30", grossRent: 1500, partnerShare: 750, expenses: 40, net: 710 }],
      {
        payments: [{ vehicle_id: "v1", type: "rent", status: "paid", paid_date: "2026-11-10", net_collected: 1500 }],
        expenses: [{ id: "e1", vehicleId: "v1", date: "2026-11-12", category: "maintenance", label: "Oil Change", amount: 80, vehicleLabel: "Camry" }],
        vehicles: [{ id: "v1", label: "Camry", plate: "DEMO01", vin: "1DEMO00000P000001" }],
        splitPct: 50,
      },
    );
    expect(row.net).toBe(710);
    expect(row.vehicleEarnings).toHaveLength(1);
    expect(row.vehicleEarnings[0]?.grossRent).toBe(1500);
    expect(row.expenseItems).toHaveLength(1);
    expect(row.expenseItems[0]?.amount).toBe(80);
  });
});

describe("demo and fixture data stay internally consistent", () => {
  test("the local fixture payout matches Gross minus Expenses times 50%", () => {
    const { financials, portal } = activeFixture();
    const p = financials.payouts[0]!;
    const row = payoutRowAmounts(p, financials.splitPct);
    expect(row.model).toBe("after_expenses");
    expect(payoutMonthLabel(p.periodStart)).toBe("Oct 2026");
    expect(row.gross).toBe(1500);
    expect(row.expenses).toBe(80);
    expect(row.net).toBe(1420);
    expect(row.payout).toBe(710);
    expect(p.vehicleEarnings?.[0]?.plate).toBe("SAMPLE1");
    expect(p.vehicleEarnings?.[0]?.vin?.slice(-6)).toBe("000001");
    expect(p.expenseItems?.reduce((a, e) => a + e.amount, 0)).toBe(row.expenses);
    expect(portal.vehicles.some((v) => v.id === p.vehicleEarnings?.[0]?.vehicleId)).toBe(true);
  });

  test("View As demo payout for last month is consistent and has vehicle plus expense details", () => {
    const now = new Date("2026-12-01T17:00:00Z");
    const { partnerFinancials, partnerPortal } = buildDemoPartner(now);
    const p = partnerFinancials.payouts[0]!;
    const row = payoutRowAmounts(p, partnerFinancials.splitPct);
    expect(payoutMonthLabel(p.periodStart)).toBe("Nov 2026");
    expect(payoutDateLabel(p.periodStart)).toBe("Nov 1, 2026");
    expect(payoutDateLabel(p.periodEnd)).toBe("Nov 30, 2026");
    expect(payoutDateLabel(p.paidAt)).toBe("Dec 5, 2026");
    expect(row.model).toBe("after_expenses");
    expect(row).toMatchObject({ gross: 1500, expenses: 80, net: 1420, feePct: 50, payout: 710 });
    expect(p.vehicleEarnings?.[0]?.label).toBe("2022 Toyota Camry SE");
    expect(p.vehicleEarnings?.[0]?.plate).toBe("DEMO01");
    expect(p.vehicleEarnings?.[0]?.vin?.slice(-6)).toBe("000001");
    expect(p.expenseItems?.[0]?.amount).toBe(80);
    expect(p.expenseItems?.[0]?.date.startsWith("2026-11")).toBe(true);
    expect(partnerPortal.vehicles[0]?.id).toBe(p.vehicleEarnings?.[0]?.vehicleId);
  });
});

describe("Payments tab UI", () => {
  const ui = read("src/components/partner/PartnerPayouts.tsx");
  const route = read("src/routes/owner.tsx");

  test("the table columns are Month, Gross, Expenses, Net, Fee, Payout, Status, Receipt", () => {
    const table = ui.slice(ui.indexOf('data-testid="partner-payouts-table"'), ui.indexOf("</thead>"));
    for (const label of ["Month", "Gross", "Expenses", "Net", "Fee", "Payout", "Status"]) {
      expect(table).toContain(`label="${label}"`);
    }
    expect(table).toContain(">Receipt</th>");
    expect(table.indexOf('label="Month"')).toBeLessThan(table.indexOf('label="Gross"'));
    expect(table.indexOf('label="Gross"')).toBeLessThan(table.indexOf('label="Payout"'));
    expect(table.indexOf('label="Payout"')).toBeLessThan(table.indexOf(">Receipt</th>"));
    expect(ui).not.toContain("Your Share");
    expect(ui).not.toContain(">Period</th>");
    expect(ui).toContain("payoutMonthLabel");
    expect(ui).toContain('feeLabel(amounts.feePct)');
    expect(ui).toContain("<StatusBadge");
    expect(ui).toContain('variant={variant}');
    expect(ui).toContain('status === "Paid"');
  });

  test("clicking the row opens a right-side drawer, and the Receipt link does not", () => {
    expect(ui).toContain('side="right"');
    expect(ui).toContain('data-testid="partner-payout-drawer"');
    expect(ui).toContain("setOpenId(p.id)");
    expect(ui).toContain("e.stopPropagation()");
    expect(ui).toContain("e.preventDefault()");
    expect(ui).toContain("onOpenReceipt(id)");
    expect(ui).toContain('data-testid="partner-payout-receipt"');
    expect(ui).toContain("Download Receipt");
  });

  test("the row is keyboard accessible and the drawer lists the important details", () => {
    expect(ui).toContain('role="button"');
    expect(ui).toContain("tabIndex={0}");
    expect(ui).toContain('e.key === "Enter" || e.key === " "');
    expect(ui).toContain("if (e.target !== e.currentTarget) return");
    expect(ui).toContain("Date Range");
    expect(ui).toContain("Paid Date");
    expect(ui).toContain("Payout Method");
    expect(ui).toContain("Earnings Per Vehicle");
    expect(ui).toContain("Expense Line Items");
    expect(ui).toContain("formatVehicleIdentityLine");
    expect(ui).toContain("vinLast6");
    expect(ui).toContain("resolvePhotoUrl");
    expect(ui).not.toMatch(/—/);
  });

  test("mobile collapses to cards, and the live portal plus View As preview share this component", () => {
    expect(ui).toContain('data-testid="partner-payouts-cards"');
    expect(ui).toContain("md:hidden");
    expect(ui).toContain("hidden md:block");
    expect(route).toContain("import { PartnerPayouts } from");
    expect(route).toContain("<PayoutsTab preview={previewFinancials} vehicles={data.vehicles} />");
    expect(route).toContain("<PartnerPayouts financials={loaded} vehicles={vehicles} onOpenReceipt={open} />");
  });
});
