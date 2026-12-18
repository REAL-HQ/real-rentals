// Regression tests for failed-payment SMS & email same-day vs. past-due wording (ET).
// Rule: Before midnight ET on the due date, rent is NOT past due yet.
// "Past due" wording and the per-day late fee wording only apply after midnight ET.
// Run: bun test scripts/failed-payment-sms-due-today.test.ts

import { describe, expect, test } from "bun:test";
import { failedPaymentSmsBody } from "@/lib/failed-payment-link";
import { DEFAULT_TEMPLATES, mergeTemplates, renderReminder, type RentalBillingState } from "@/lib/rent-reminders";

const INVOICE_URL = "https://invoice.stripe.com/i/acct_1TwBPNGsNNO50lXb/live_test_damon";
const BANNED_WORDS = [
  /\bautopay\b/i,
  /\bautomatic(ally)?\b/i,
  /\bcard on file\b/i,
  /\bcard\b/i,
  /\bretry\b/i,
  /didn't go through/i,
  /\bfailed\b/i,
  /\bdeclined\b/i,
];

function assertRenterCopyClean(text: string) {
  for (const re of BANNED_WORDS) {
    expect(text).not.toMatch(re);
  }
  expect(text).not.toContain("—"); // no em dashes
}

function damonState(overrides: Partial<RentalBillingState> = {}): RentalBillingState {
  return {
    rentalId: "rental_damon",
    applicationId: "app_damon",
    firstName: "Damon Sykes",
    phone: "8135550199",
    email: "damon@example.com",
    weeklyRate: 350,
    mode: "stripe",
    dueDate: "2026-12-17",
    owing: true,
    rentOwed: 350,
    invoiceUrl: INVOICE_URL,
    invoiceId: "in_damon_dec17",
    ...overrides,
  };
}

describe("renderReminder (overdue stage): same-day before midnight ET vs after midnight ET", () => {
  test("same-day failure at 6:42 PM ET (Damon Sykes scenario) says due today, never past due", () => {
    const at642pmET = new Date("2026-12-17T23:42:00Z"); // Thu, Dec 17, 2026 6:42 PM EST
    const r = renderReminder(DEFAULT_TEMPLATES, "overdue", damonState(), at642pmET)!;

    expect(r.sms).toBe(
      `Hi Damon, REAL RENTALS here. Your payment of $350 is due today (Thu, Dec 17). Pay here: ${INVOICE_URL} Per your rental agreement, a $50/day late fee applies starting tomorrow if unpaid. Please use only this link, not an older one. Reply STOP to opt out.`,
    );
    expect(r.sms).not.toMatch(/past due/i);
    expect(r.sms).not.toContain("for each day it stays unpaid");
    expect(r.subject).toBe("Your Weekly Payment Is Due Today");
    expect(r.email).toBe(
      "Hi Damon, your payment of $350 is due today (Thu, Dec 17). Pay here using the button below. Per your rental agreement, a $50/day late fee applies starting tomorrow if unpaid. Please use only this button, not an older link.",
    );
    expect(r.email).not.toMatch(/past due/i);
    assertRenterCopyClean(r.sms);
    assertRenterCopyClean(r.subject);
    assertRenterCopyClean(r.email);
  });

  test("same-day failure at 10:00 PM ET and 11:59 PM ET (UTC is already next day) stays due today", () => {
    for (const iso of ["2026-12-18T03:00:00Z", "2026-12-18T04:59:59Z"]) {
      const r = renderReminder(DEFAULT_TEMPLATES, "overdue", damonState(), new Date(iso))!;
      expect(r.sms).toContain("Your payment of $350 is due today (Thu, Dec 17).");
      expect(r.sms).toContain("a $50/day late fee applies starting tomorrow if unpaid.");
      expect(r.sms).not.toMatch(/past due/i);
      expect(r.subject).toBe("Your Weekly Payment Is Due Today");
      assertRenterCopyClean(r.sms);
      assertRenterCopyClean(r.email);
    }
  });

  test("after midnight ET (12:00 AM ET, 12:01 AM ET next day, and older due dates) uses past due wording", () => {
    for (const iso of ["2026-12-18T05:00:00Z", "2026-12-18T05:01:00Z", "2026-12-20T15:00:00Z"]) {
      const r = renderReminder(DEFAULT_TEMPLATES, "overdue", damonState(), new Date(iso))!;
      expect(r.sms).toBe(
        `Hi Damon, REAL RENTALS here. Your payment of $350 due Thu, Dec 17 is past due. Pay here: ${INVOICE_URL} Per your rental agreement, a $50/day late fee applies for each day it stays unpaid. Please use only this link, not an older one. Reply STOP to opt out.`,
      );
      expect(r.subject).toBe("Your Weekly Payment Is Past Due");
      expect(r.email).toContain("due Thu, Dec 17 is past due.");
      expect(r.email).toContain("a $50/day late fee applies for each day it stays unpaid.");
      assertRenterCopyClean(r.sms);
      assertRenterCopyClean(r.subject);
      assertRenterCopyClean(r.email);
    }
  });

  test("DST (EDT, UTC-4) boundary: 11:59 PM EDT stays due today, 12:01 AM EDT is past due", () => {
    const summer = damonState({ dueDate: "2026-07-16" });
    const beforeMidnightEDT = renderReminder(DEFAULT_TEMPLATES, "overdue", summer, new Date("2026-07-17T03:59:59Z"))!;
    expect(beforeMidnightEDT.sms).toContain("Your payment of $350 is due today (Thu, Jul 16).");
    expect(beforeMidnightEDT.sms).not.toMatch(/past due/i);
    assertRenterCopyClean(beforeMidnightEDT.sms);

    const afterMidnightEDT = renderReminder(DEFAULT_TEMPLATES, "overdue", summer, new Date("2026-07-17T04:01:00Z"))!;
    expect(afterMidnightEDT.sms).toContain("Your payment of $350 due Thu, Jul 16 is past due.");
    expect(afterMidnightEDT.sms).toContain("for each day it stays unpaid.");
    assertRenterCopyClean(afterMidnightEDT.sms);
  });

  test("even a custom saved overdue template in app_settings cannot say past due before midnight ET", () => {
    const custom = mergeTemplates({
      stripe: {
        overdue: {
          sms: "Hi {{first_name}}, your {{amount}} payment due {{due_date}} is past due. Pay: {{link}}{{late_fee_line}} Reply STOP to opt out.",
          subject: "Payment Is Past Due",
          email: "Hi {{first_name}}, your {{amount}} payment due {{due_date}} is past due.{{late_fee_line}}",
        },
      },
    });
    const r = renderReminder(custom, "overdue", damonState(), new Date("2026-12-17T23:42:00Z"))!;
    expect(r.sms).not.toMatch(/past due/i);
    expect(r.subject).not.toMatch(/past due/i);
    expect(r.email).not.toMatch(/past due/i);
    expect(r.sms).toContain("is due today (Thu, Dec 17)");
    assertRenterCopyClean(r.sms);
  });

  test("whole-week late-fee waiver still omits the late-fee line on same-day failure", () => {
    const waived = damonState({ waivers: [{ dueDate: "2026-12-17", waivedThrough: null }] });
    const r = renderReminder(DEFAULT_TEMPLATES, "overdue", waived, new Date("2026-12-17T23:42:00Z"))!;
    expect(r.sms).toContain("is due today (Thu, Dec 17)");
    expect(r.sms).not.toMatch(/late fee/i);
    expect(r.sms).not.toMatch(/past due/i);
    assertRenterCopyClean(r.sms);
  });

  test("future due date edge case never says past due or starting tomorrow", () => {
    const future = damonState({ dueDate: "2026-12-18" });
    const r = renderReminder(DEFAULT_TEMPLATES, "overdue", future, new Date("2026-12-17T23:42:00Z"))!;
    expect(r.sms).toContain("Your payment of $350 is due Fri, Dec 18.");
    expect(r.sms).toContain("applies after the due date if unpaid.");
    expect(r.sms).not.toMatch(/past due/i);
    assertRenterCopyClean(r.sms);
  });

  test("manual payer overdue notice on the due day (6 PM ET) says Due Today, not Past Due", () => {
    const manual = damonState({ mode: "manual", invoiceUrl: null });
    const r = renderReminder(DEFAULT_TEMPLATES, "overdue", manual, new Date("2026-12-17T23:00:00Z"))!;
    expect(r.subject).toBe("Your Weekly Rent Is Due Today");
    expect(r.sms).not.toMatch(/past due/i);
    expect(r.sms).toContain("a $50/day late fee applies starting tomorrow if unpaid.");
    assertRenterCopyClean(r.sms);
    assertRenterCopyClean(r.email);
  });
});

describe("failedPaymentSmsBody fallback: same-day vs past-due vs missing due date", () => {
  test("same-day before midnight ET (6:42 PM ET and 11:59 PM ET) says due today", () => {
    for (const iso of ["2026-12-17T23:42:00Z", "2026-12-18T04:59:59Z"]) {
      const body = failedPaymentSmsBody({
        firstName: "Damon Sykes",
        amount: 350,
        invoiceUrl: INVOICE_URL,
        dueDate: "2026-12-17",
        now: new Date(iso),
      });
      expect(body).toBe(
        `Hi Damon, REAL RENTALS here. Your payment of $350 is due today (Thu, Dec 17). Pay here: ${INVOICE_URL} Please use only this link, not an older one. Reply STOP to opt out.`,
      );
      expect(body).not.toMatch(/past due/i);
      assertRenterCopyClean(body);
    }
  });

  test("after midnight ET (12:01 AM ET next day) says past due", () => {
    const body = failedPaymentSmsBody({
      firstName: "Damon Sykes",
      amount: 350,
      invoiceUrl: INVOICE_URL,
      dueDate: "2026-12-17",
      now: new Date("2026-12-18T05:01:00Z"),
    });
    expect(body).toBe(
      `Hi Damon, REAL RENTALS here. Your payment of $350 due Thu, Dec 17 is past due. Pay here: ${INVOICE_URL} Please use only this link, not an older one. Reply STOP to opt out.`,
    );
    assertRenterCopyClean(body);
  });

  test("missing due date falls back cleanly without past due or banned words", () => {
    const body = failedPaymentSmsBody({
      firstName: "Damon Sykes",
      amount: 350,
      invoiceUrl: INVOICE_URL,
      dueDate: null,
      now: new Date("2026-12-17T23:42:00Z"),
    });
    expect(body).toBe(
      `Hi Damon, REAL RENTALS here. Your payment of $350 is ready. Pay here: ${INVOICE_URL} Please use only this link, not an older one. Reply STOP to opt out.`,
    );
    expect(body).not.toMatch(/past due/i);
    assertRenterCopyClean(body);
  });
});
