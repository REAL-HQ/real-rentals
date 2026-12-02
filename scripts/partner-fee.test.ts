import { describe, expect, test } from "bun:test";
import {
  accountFeePct,
  effectiveFeePct,
  earningsFeeLabel,
  isExpenseReceiptPathFor,
  ownerSharePctFromFee,
  parseFeePct,
  singleFeePct,
} from "../src/lib/partner-fee";
import { partnerMonths, partnerMonthsByVehicle } from "../src/lib/partner-portal";

const CAR = "00000000-0000-4000-8000-000000000011";
const OTHER = "00000000-0000-4000-8000-000000000012";

describe("parseFeePct", () => {
  test("keeps a percent strictly between 0 and 100", () => {
    expect(parseFeePct(50)).toBe(50);
    expect(parseFeePct("40.5")).toBe(40.5);
    expect(parseFeePct(40.555)).toBe(40.56);
    expect(parseFeePct(0)).toBeNull();
    expect(parseFeePct(100)).toBeNull();
    expect(parseFeePct(-5)).toBeNull();
    expect(parseFeePct("")).toBeNull();
    expect(parseFeePct(null)).toBeNull();
    expect(parseFeePct("nope")).toBeNull();
  });
});

describe("account and vehicle fee", () => {
  test("an explicit management fee wins over the stored owner share", () => {
    expect(accountFeePct({ management_fee_pct: 40, revenue_split_pct: 50 })).toBe(40);
  });
  test("without an explicit fee, the company fee is the complement of the owner share", () => {
    expect(accountFeePct({ revenue_split_pct: 60 })).toBe(40);
    expect(accountFeePct({ splitPct: 50 })).toBe(50);
  });
  test("nothing set is 50", () => {
    expect(accountFeePct(null)).toBe(50);
    expect(accountFeePct({})).toBe(50);
  });
  test("a vehicle override wins, and a blank override uses the account fee", () => {
    expect(effectiveFeePct(50, 35)).toBe(35);
    expect(effectiveFeePct(40, null)).toBe(40);
    expect(effectiveFeePct(40, "")).toBe(40);
    expect(effectiveFeePct(Number.NaN, null)).toBe(50);
  });
  test("owner share is what remains after the fee", () => {
    expect(ownerSharePctFromFee(40)).toBe(60);
    expect(ownerSharePctFromFee(50)).toBe(50);
  });
  test("the earnings label shows one percent, or Fee when the cars differ", () => {
    expect(earningsFeeLabel(50)).toBe("Fee (50%)");
    expect(earningsFeeLabel(40.5)).toBe("Fee (40.5%)");
    expect(earningsFeeLabel(null)).toBe("Fee");
    expect(singleFeePct([50, 50])).toBe(50);
    expect(singleFeePct([50, 40])).toBeNull();
    expect(singleFeePct([])).toBeNull();
  });
});

describe("receipt paths stay on the partner's own car", () => {
  test("accepts the receipts-bucket shape and refuses anything else", () => {
    expect(isExpenseReceiptPathFor(CAR, `${CAR}/1710000000000-ab12cd.jpg`)).toBe(true);
    expect(isExpenseReceiptPathFor(CAR, `${OTHER}/1710000000000-ab12cd.jpg`)).toBe(false);
    expect(isExpenseReceiptPathFor(CAR, `${CAR}/../${OTHER}/1710000000000-ab12cd.jpg`)).toBe(false);
    expect(isExpenseReceiptPathFor(CAR, "collections/invoice.pdf")).toBe(false);
    expect(isExpenseReceiptPathFor("not-a-vehicle", `${CAR}/1-a.jpg`)).toBe(false);
    expect(isExpenseReceiptPathFor(CAR, null)).toBe(false);
  });
});

describe("earnings use the effective fee per vehicle", () => {
  const now = new Date("2026-11-17T15:00:00Z");
  const payments = [
    { vehicle_id: CAR, type: "rent", status: "paid", paid_date: "2026-11-10", net_collected: 1000 },
    { vehicle_id: OTHER, type: "rent", status: "paid", paid_date: "2026-11-10", net_collected: 500 },
  ];
  const expenses = [
    { id: "e1", vehicleId: CAR, date: "2026-11-12", category: "maintenance", label: "Oil Change", amount: 80 },
    { id: "e2", vehicleId: OTHER, date: "2026-11-12", category: "maintenance", label: "Tires", amount: 40 },
  ];

  test("a 50% fee matches the single-split helper, and the fee dollars equal the owner share", () => {
    const single = partnerMonths(payments, expenses, 50, 1, now);
    const byCar = partnerMonthsByVehicle(payments, expenses, () => 50, 1, now);
    expect(byCar[0]).toMatchObject({
      grossRent: single[0]!.grossRent,
      partnerShare: single[0]!.partnerShare,
      partnerExpenseShare: single[0]!.partnerExpenseShare,
      net: single[0]!.net,
      feeAmount: single[0]!.partnerShare,
    });
  });

  test("owner share 60 (fee 40) keeps the owner's amounts and charges 40% of gross as the fee", () => {
    const single = partnerMonths(payments, expenses, 60, 1, now);
    const byCar = partnerMonthsByVehicle(payments, expenses, () => 40, 1, now);
    expect(byCar[0]!.partnerShare).toBe(single[0]!.partnerShare);
    expect(byCar[0]!.partnerExpenseShare).toBe(single[0]!.partnerExpenseShare);
    expect(byCar[0]!.net).toBe(single[0]!.net);
    expect(byCar[0]!.feeAmount).toBe(600);
  });

  test("mixed fees add each car's own percent", () => {
    const byCar = partnerMonthsByVehicle(payments, expenses, (id) => (id === CAR ? 50 : 40), 1, now);
    expect(byCar[0]).toMatchObject({
      grossRent: 1500,
      feeAmount: 700,
      partnerShare: 800,
      expenses: 120,
      partnerExpenseShare: 64,
      net: 736,
    });
  });
});
