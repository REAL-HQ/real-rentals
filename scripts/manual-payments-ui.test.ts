import { describe, it, expect } from "vitest";
import {
  validateRecord, validateVerify, validateReason, validateExtend, sweepExpired, reserved, addHours,
  validateRecordAndVerify, applyVerifiedToPayment, applyReversedToPayment,
  type Collection, type Charge,
} from "../src/lib/manual-payments";
import { validateReconcile } from "../src/lib/manual-payments";
import { readFileSync } from "node:fs";

const now = new Date("2026-10-08T20:00:00Z");
const charge: Charge = { id: "c1", amount: 350, balance: 350, status: "current" };
const base = { method: "zelle" as const, amount: 100, receivedOn: "2026-10-08", reference: "ZL-1", hasReceipt: false };
const coll = (o: Partial<Collection> = {}): Collection => ({ id: "p1", chargeId: "c1", method: "zelle", amount: 100, receivedOn: "2026-10-08", reference: "ZL-1", hasReceipt: true, status: "pending", recordedBy: "mgrA", recordedAt: now.toISOString(), expiresAt: addHours(now, 48), audit: [], ...o });

describe("record", () => {
  it("allows staff, refuses driver", () => {
    expect(validateRecord(base, charge, [], "coordinator", now)).toBeNull();
    expect(validateRecord(base, charge, [], "driver", now)).toMatch(/Not allowed/);
  });
  it("method evidence", () => {
    expect(validateRecord({ ...base, reference: "" }, charge, [], "manager", now)).toMatch(/receipt or a transaction/);
    expect(validateRecord({ ...base, method: "check", reference: "" }, charge, [], "manager", now)).toMatch(/check image/);
    expect(validateRecord({ ...base, method: "cash", reference: "" }, charge, [], "manager", now)).toMatch(/Cash needs/);
  });
  it("refuses overpayment incl. live reservations, future dates, duplicates, Stripe in progress", () => {
    expect(validateRecord({ ...base, amount: 400 }, charge, [], "manager", now)).toMatch(/more than/);
    expect(validateRecord({ ...base, amount: 300, reference: "x" }, charge, [coll()], "manager", now)).toMatch(/already pending/);
    expect(validateRecord({ ...base, receivedOn: "2026-10-09" }, charge, [], "manager", now)).toMatch(/future/);
    expect(validateRecord({ ...base, reference: "zl 1" }, charge, [coll()], "manager", now)).toMatch(/already recorded/);
    expect(validateRecord(base, { ...charge, stripeInProgress: true }, [], "manager", now)).toMatch(/card payment/);
  });
});

describe("verify", () => {
  it("separation of duties", () => {
    expect(validateVerify(coll(), charge, [], "manager", "mgrA", true, "bank app", "", now)).toMatch(/Another Manager/);
    expect(validateVerify(coll(), charge, [], "manager", "mgrB", true, "bank app", "", now)).toBeNull();
    expect(validateVerify(coll(), charge, [], "coordinator", "x", true, "n", "", now)).toMatch(/Only a Manager/);
    expect(validateVerify(coll({ recordedBy: "own" }), charge, [], "owner", "own", true, "n", "", now)).toBeNull();
  });
  it("cash needs Owner; proof required; expired blocked; atomic balance recheck", () => {
    expect(validateVerify(coll({ method: "cash" }), charge, [], "manager", "mgrB", true, "n", "", now)).toMatch(/Admin verification/);
    expect(validateVerify(coll(), charge, [], "manager", "mgrB", false, "n", "", now)).toMatch(/screenshot alone/);
    expect(validateVerify(coll({ expiresAt: addHours(now, -1) }), charge, [], "manager", "mgrB", true, "n", "", now)).toMatch(/expired/);
    expect(validateVerify(coll(), { ...charge, balance: 50 }, [], "manager", "mgrB", true, "n", "", now)).toMatch(/more than/);
  });
});

describe("Admin Record & Verify", () => {
  it("lets the Admin record and verify in one step without a self-exception reason", () => {
    expect(validateRecordAndVerify(base, charge, [], "owner", true, "Matched Zelle in the bank app", now)).toBeNull();
    expect(validateRecordAndVerify(base, charge, [], "manager", true, "bank app", now)).toMatch(/Only the Admin/);
    expect(validateRecordAndVerify(base, charge, [], "owner", false, "bank app", now)).toMatch(/screenshot alone/);
  });
});

describe("Verify / Reverse balance sync", () => {
  it("partial verify lowers balance_due and keeps the open status", () => {
    const next = applyVerifiedToPayment({ status: "current", balance_due: 350, amount: 350, paid_date: null, payment_method: null }, 150, "2026-10-08", "zelle");
    expect(next.balance_due).toBe(200);
    expect(next.status).toBe("current");
    expect(next.paid_date).toBe("2026-10-08");
    expect(next.payment_method).toBe("zelle");
  });
  it("full verify marks the charge paid so net_collected can count once", () => {
    const next = applyVerifiedToPayment({ status: "current", balance_due: 200, amount: 350, paid_date: "2026-10-08", payment_method: "zelle" }, 200, "2026-10-09", "check");
    expect(next.balance_due).toBe(0);
    expect(next.status).toBe("paid");
  });
  it("reverse restores balance_due and the open status", () => {
    const paid = applyVerifiedToPayment({ status: "current", balance_due: 350, amount: 350 }, 350, "2026-10-08", "zelle");
    const back = applyReversedToPayment(paid, 350, { status: "current", paid_date: null, payment_method: null });
    expect(back.balance_due).toBe(350);
    expect(back.status).toBe("current");
    expect(back.paid_date).toBeNull();
  });
});

describe("reject / reverse / extend / expiry", () => {
  it("reasons and states", () => {
    expect(validateReason("manager", coll(), "pending", "")).toMatch(/reason/);
    expect(validateReason("manager", coll({ status: "verified" }), "verified", "bounced")).toBeNull();
    expect(validateExtend("manager", coll(), "x", now)).toMatch(/Only the Admin/);
    expect(validateExtend("owner", coll({ status: "expired" }), "driver traveling", now)).toBeNull();
  });
  it("expiry releases reservation and keeps history", () => {
    const all = [coll({ expiresAt: addHours(now, -1) })];
    expect(reserved("c1", all, now)).toBe(0);
    const swept = sweepExpired(all, now);
    expect(swept[0].status).toBe("expired");
    expect(swept[0].audit.at(-1)?.actor).toBe("system");
  });
});

describe("expired reconciliation, partials, isolation", () => {
  it("expired blocks duplicate re-entry; reconcile rules", () => {
    const exp = coll({ status: "expired" });
    expect(validateRecord({ ...base }, charge, [exp], "manager", now)).toMatch(/already recorded/);
    const cash = coll({ status: "expired", method: "cash", reference: undefined });
    expect(validateRecord({ method: "cash", amount: 100, receivedOn: "2026-10-08", hasReceipt: false, cashRecipient: "A", notes: "n" }, charge, [cash], "manager", now)).toMatch(/reconcile/);
    expect(validateReconcile("coordinator", exp, charge, [exp], "r", now)).toMatch(/Only a Manager/);
    expect(validateReconcile("manager", exp, charge, [exp], "", now)).toMatch(/reason/);
    expect(validateReconcile("manager", exp, charge, [exp], "funds found", now)).toBeNull();
    expect(validateReconcile("manager", exp, { ...charge, balance: 50 }, [exp], "r", now)).toMatch(/more than/);
  });
  it("partial payments allowed up to balance", () => {
    expect(validateRecord({ ...base, amount: 50 }, charge, [], "manager", now)).toBeNull();
    expect(validateRecord({ ...base, amount: 250, reference: "b" }, charge, [coll()], "manager", now)).toBeNull();
  });
  it("live screen uses real auth, storage and the Open Charges layout", () => {
    const src = readFileSync("src/components/admin/ManualPaymentsWorkspace.tsx", "utf8");
    expect(src).not.toMatch(/Practice Mode|Practice As|Sample Charge \(Practice\)|Fast Expire/);
    expect(src).toMatch(/Vehicle & Renter/);
    expect(src).toMatch(/\{renterName\}\s*<\/button>/);
    expect(src).toMatch(/ · \{duration\}/);
    expect(src).not.toMatch(/\{renterName\}\{duration \? ` · \$\{duration\}` : ""\}/);
    expect(src).toMatch(/Record & Verify/);
    expect(src).toMatch(/uploadManualPaymentReceipt|getManualPaymentReceiptUrl/);
    expect(src).toMatch(/listManualPaymentCollections/);
    expect(src).toMatch(/tabular-nums/);
    expect(src).toMatch(/label="Type"/);
    expect(src).toMatch(/label="Due"/);
    expect(src).toMatch(/label="Pending"/);
    expect(src).toMatch(/label="Available"/);
    expect(src).toMatch(/size="wide"/);
    expect(readFileSync("src/components/admin/modal.tsx", "utf8")).toMatch(/sm:max-w-\[1380px\]/);
    expect(src).toMatch(/whitespace-nowrap/);
    expect(src).toMatch(/flex items-center justify-end gap-1.5 whitespace-nowrap/);
    expect(src).toMatch(/#FEF9C3/);
    expect(src).toMatch(/#DCFCE7/);
    expect(src).toMatch(/#FEE2E2/);
    const lib = readFileSync("src/lib/manual-payments.ts", "utf8");
    expect(lib).toMatch(/MANUAL_PAYMENTS_LIVE = true/);
  });
});
