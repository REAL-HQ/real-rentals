// Autopay On and Next Charge: one rule for every page (Dec 1 2026). A renter on
// a $50/day plan who owes Nov 30 and Dec 1 and whose autopay subscription is in
// trial until Dec 2 shows Due Nov 30 (Overdue) and Next Charge Dec 2, never
// "Next Charge Nov 30". The Bookings row shows a short Autopay On indicator.
// Pure: no database, no Stripe, no network.
//
// Run: bun test scripts/autopay-next-charge.test.ts
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  autopayActiveFromSubscription,
  autopayDetailLabel,
  autopayNextCharge,
  autopayRowLabel,
  formatChargeDate,
  isAutopayOn,
  nextChargeOnFromSubscription,
} from "../src/lib/autopay-status";
import { rentalLedger, type LedgerPayment, type LedgerRental } from "../src/lib/rental-ledger";
import { autopayBadge } from "../src/lib/bookings-list";

// Dec 2 2026 8:00 AM ET (13:00 UTC).
const DEC2_8AM_ET = Date.UTC(2026, 11, 2, 13, 0, 0) / 1000;

describe("isAutopayOn", () => {
  test("needs both the flag and a linked subscription", () => {
    expect(isAutopayOn({ autopayActive: true, stripeSubscriptionId: "sub_1" })).toBe(true);
    expect(isAutopayOn({ autopayActive: true, stripeSubscriptionId: null })).toBe(false);
    expect(isAutopayOn({ autopayActive: false, stripeSubscriptionId: "sub_1" })).toBe(false);
    expect(isAutopayOn(null)).toBe(false);
  });
});

describe("autopayActiveFromSubscription", () => {
  test("On while Stripe is still collecting, including past_due", () => {
    expect(autopayActiveFromSubscription({ status: "active" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "trialing" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "past_due" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "past_due", collection_method: "charge_automatically" })).toBe(true);
  });
  test("unpaid is On only when Stripe is still auto-collecting and not paused", () => {
    expect(autopayActiveFromSubscription({ status: "unpaid", collection_method: "charge_automatically" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "unpaid", collection_method: "send_invoice" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "unpaid" })).toBe(false);
    expect(autopayActiveFromSubscription({
      status: "unpaid",
      collection_method: "charge_automatically",
      pause_collection: { behavior: "void" },
    })).toBe(false);
  });
  test("Off when canceled, expired, paused, or collection is paused", () => {
    expect(autopayActiveFromSubscription({ status: "canceled" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "incomplete_expired" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "paused" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "incomplete" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "active", pause_collection: { behavior: "keep_as_draft" } })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "past_due", pause_collection: { behavior: "void" } })).toBe(false);
    expect(autopayActiveFromSubscription(null)).toBe(false);
  });
});

describe("autopayNextCharge", () => {
  const base = { autopay: true, today: "2026-12-01", cadence: "daily" as const, nextRentDue: "2026-11-30", upcomingDate: "2026-12-02" };
  test("off: null", () => {
    expect(autopayNextCharge({ ...base, autopay: false, storedNextChargeOn: "2026-12-02" })).toBeNull();
  });
  test("the webhook-synced date wins while it is today or later", () => {
    expect(autopayNextCharge({ ...base, storedNextChargeOn: "2026-12-05" })).toBe("2026-12-05");
    expect(autopayNextCharge({ ...base, storedNextChargeOn: "2026-12-01" })).toBe("2026-12-01");
  });
  test("a stale stored date falls back to the plan", () => {
    expect(autopayNextCharge({ ...base, storedNextChargeOn: "2026-11-28" })).toBe("2026-12-02");
  });
  test("daily, owing past days: the next day not yet charged, not the Due date", () => {
    expect(autopayNextCharge(base)).toBe("2026-12-02");
    expect(autopayNextCharge({ ...base, upcomingDate: null })).toBe("2026-12-02");
  });
  test("daily, paid ahead: the first unpaid day", () => {
    expect(autopayNextCharge({ ...base, nextRentDue: "2026-12-04", upcomingDate: "2026-12-04" })).toBe("2026-12-04");
  });
  test("daily plan that ends before the next charge: null", () => {
    expect(autopayNextCharge({ ...base, dailyEndsOn: "2026-12-01" })).toBeNull();
  });
  test("weekly: next rent date when today or later, else the upcoming week", () => {
    const w = { autopay: true, today: "2026-12-01", cadence: "weekly" as const };
    expect(autopayNextCharge({ ...w, nextRentDue: "2026-12-07" })).toBe("2026-12-07");
    expect(autopayNextCharge({ ...w, nextRentDue: "2026-12-01" })).toBe("2026-12-01");
    expect(autopayNextCharge({ ...w, nextRentDue: "2026-11-23", upcomingDate: "2026-12-07" })).toBe("2026-12-07");
    expect(autopayNextCharge({ ...w, nextRentDue: "2026-11-23", upcomingDate: null })).toBeNull();
  });
});

describe("nextChargeOnFromSubscription", () => {
  test("trialing: trial_end in ET", () => {
    expect(nextChargeOnFromSubscription({ status: "trialing", trial_end: DEC2_8AM_ET })).toBe("2026-12-02");
  });
  test("active: the item's current period end, else the subscription's", () => {
    expect(nextChargeOnFromSubscription({ status: "active", items: { data: [{ current_period_end: DEC2_8AM_ET + 86400 }] } })).toBe("2026-12-03");
    expect(nextChargeOnFromSubscription({ status: "past_due", current_period_end: DEC2_8AM_ET })).toBe("2026-12-02");
  });
  test("will not charge again: null", () => {
    expect(nextChargeOnFromSubscription({ status: "canceled", current_period_end: DEC2_8AM_ET })).toBeNull();
    expect(nextChargeOnFromSubscription({ status: "active", cancel_at_period_end: true, current_period_end: DEC2_8AM_ET })).toBeNull();
    expect(nextChargeOnFromSubscription({ status: "active", pause_collection: { behavior: "void" }, current_period_end: DEC2_8AM_ET })).toBeNull();
    expect(nextChargeOnFromSubscription({ status: "incomplete", current_period_end: DEC2_8AM_ET })).toBeNull();
    expect(nextChargeOnFromSubscription(null)).toBeNull();
  });
});

describe("labels", () => {
  test("row indicator is short Title Case", () => {
    expect(autopayRowLabel(true, "2026-12-02")).toBe("Autopay On · Dec 2");
    expect(autopayRowLabel(true, null)).toBe("Autopay On");
    expect(autopayRowLabel(false, "2026-12-02")).toBeNull();
  });
  test("detail label", () => {
    expect(autopayDetailLabel({ autopay: true, nextCharge: "2026-12-02", dailyRate: 50 })).toBe("Autopay On · Next Charge Dec 2, 2026 · $50.00/Day");
    expect(autopayDetailLabel({ autopay: true, nextCharge: "2026-12-07", weeklyRate: 350 })).toBe("Autopay On · Next Charge Dec 7, 2026 · $350.00");
    expect(autopayDetailLabel({ autopay: false, nextCharge: "2026-12-02" })).toBe("Autopay Off");
    expect(formatChargeDate(null)).toBe("Not Set");
  });
  test("booking panel badge prefers nextCharge over next_payment_due", () => {
    expect(autopayBadge({ autopayActive: true, nextCharge: "2026-12-02", nextPaymentDue: "2026-11-30", dailyRate: 50 })).toBe(
      "Autopay On · Next Charge Dec 2, 2026 · $50.00/Day",
    );
  });
});

describe("ledger: daily plan, owes Nov 30 and Dec 1, autopay in trial until Dec 2", () => {
  const rental: LedgerRental = {
    id: "r1",
    status: "active",
    startDate: "2026-10-20",
    weeklyRate: 350,
    nextPaymentDue: "2026-11-30",
    autopayActive: true,
    stripeSubscriptionId: "sub_daily",
    autopayNextChargeOn: null,
  };
  const payments: LedgerPayment[] = [
    { id: "p1", rentalId: "r1", type: "rent", reason: "Daily rent $50", status: "paid", amount: 100, dueDate: "2026-11-28", paidDate: "2026-11-29" },
  ];
  const plan = { dailyRate: 50, startsOn: "2026-11-30", endsOn: null };

  test("before the webhook fills the column: computed Dec 2, Due stays Nov 30", () => {
    const l = rentalLedger({ today: "2026-12-01", rental, payments, dailyPlan: plan });
    expect(l.cadence).toBe("daily");
    expect(l.autopay).toBe(true);
    expect(l.nextRentDue).toBe("2026-11-30");
    expect(l.owedNow).toBe(100);
    expect(l.nextCharge).toBe("2026-12-02");
  });
  test("after the webhook syncs the column it is used", () => {
    const l = rentalLedger({ today: "2026-12-01", rental: { ...rental, autopayNextChargeOn: "2026-12-02" }, payments, dailyPlan: plan });
    expect(l.nextCharge).toBe("2026-12-02");
  });
  test("autopay flag without a linked subscription is Off", () => {
    const l = rentalLedger({ today: "2026-12-01", rental: { ...rental, stripeSubscriptionId: null }, payments, dailyPlan: plan });
    expect(l.autopay).toBe(false);
    expect(l.nextCharge).toBeNull();
  });
});

describe("every page reads the shared helper", () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  test("Bookings row renders the indicator", () => {
    const s = src("src/components/admin/ActiveRentalsPanel.tsx");
    expect(s).toContain('data-testid="autopay-indicator"');
    expect(s).toContain("autopayRowLabel(");
  });
  test("booking detail, portal, profile and Overview use it", () => {
    expect(src("src/lib/bookings.functions.ts")).toContain("rentalAutopayStatus(");
    expect(src("src/lib/rental-payments.functions.ts")).toContain("rentalAutopayStatus(");
    expect(src("src/components/admin/DriversPanel.tsx")).toContain("getRentalAutopayStatus");
    expect(src("src/lib/overview-active-renters.functions.ts")).toContain("isAutopayOn(");
  });
  test("webhook keeps autopay_next_charge_on in sync", () => {
    const s = src("src/routes/api/public/payments/webhook.ts");
    expect(s).toContain("syncAutopayNextCharge(");
    expect(s).toContain("autopay_next_charge_on: nextChargeOnFromSubscription(");
    expect(s).toContain("refreshNextChargeAfterInvoice(");
  });
  test("webhook treats past_due as autopay On while Stripe is still collecting", () => {
    const s = src("src/routes/api/public/payments/webhook.ts");
    expect(s).toContain("autopayActiveFromSubscription(");
    expect(s).not.toContain("autopay_active: sub.status === 'active' || sub.status === 'trialing'");
  });
});
