// Focused coverage for the second bug-audit pass. Synthetic fixtures only.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { addCalendarMonths, calendarDaysBetween, etDayStartIso, etToday } from "../src/lib/money-rules";
import { daysBetween, followUpStage } from "../src/lib/payment-reminders";
import { vehicleReadinessChecks } from "../src/lib/vehicle-readiness";
import { DEFAULT_TEMPLATES, templateProblem } from "../src/lib/rent-reminders";
import { formatStatusLabel } from "../src/lib/ui-display-labels";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Eastern calendar helpers", () => {
  test("month subtraction clamps to the last day of the target month", () => {
    expect(addCalendarMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addCalendarMonths("2024-03-31", -1)).toBe("2024-02-29");
    expect(addCalendarMonths("2026-12-21", -6)).toBe("2026-06-21");
  });
  test("ET day start is midnight Eastern, not UTC midnight", () => {
    expect(etDayStartIso("2026-12-20")).toBe("2026-12-20T05:00:00.000Z");
    expect(etDayStartIso("2026-07-20")).toBe("2026-07-20T04:00:00.000Z");
  });
  test("calendar day distance stays on date-only values", () => {
    expect(calendarDaysBetween("2026-12-06", "2026-12-07")).toBe(1);
  });
});

describe("ops past-due cadence uses the Eastern day", () => {
  test("after 8 PM ET the UTC date is tomorrow, but lateness stays on today ET", () => {
    const lateEt = new Date("2026-12-07T01:30:00Z"); // Dec 6, 8:30 PM EST
    expect(etToday(lateEt)).toBe("2026-12-06");
    expect(daysBetween("2026-12-04", lateEt)).toBe(2);
    expect(followUpStage(daysBetween("2026-12-04", lateEt))).toBe("d1");
    expect(followUpStage(3)).toBe("d3");
  });
});

describe("vehicle readiness expiry uses Eastern days", () => {
  test("a plate that expires tomorrow ET is not expired after 8 PM ET", () => {
    const lateEt = new Date("2026-12-07T01:30:00Z");
    const checks = vehicleReadinessChecks(
      { year: 2020, make: "Toyota", model: "Camry", vin: "4T1B11HK5LU000001", weekly_rate: 350, license_plate: "ABC", plate_expires_on: "2026-12-07", registration_expires_on: "2027-01-01", insurance_expires_on: "2027-01-01" },
      { lastPreDeliveryPassedAt: "2026-12-01T00:00:00Z", schedules: [], openIssues: [], openIncidents: [], hasActiveRental: false },
      ["registration", "insurance_card"],
      lateEt,
    );
    const plate = checks.find((c) => c.key === "plate" || /plate/i.test(c.label));
    if (plate) expect(plate.value).not.toBe("Expired");
  });
});

describe("renter payment emails", () => {
  test("receipt and card-expiring copy never say card on file or use an em dash", () => {
    const src = read("src/lib/email.server.ts");
    const receipt = src.slice(src.indexOf("export async function sendPaymentReceiptEmail"), src.indexOf("type FailedArgs"));
    const card = src.slice(src.indexOf("export async function sendCardExpiringEmail"), src.indexOf("Applicant-facing: admin-triggered document request"));
    expect(receipt).not.toMatch(/card on file/i);
    expect(receipt).not.toContain("—");
    expect(card).not.toMatch(/card on file|on file expires/i);
    expect(card).not.toContain("—");
  });
});

describe("source guards for the pass-2 fixes", () => {
  test("webhook paid_date uses Stripe's paid day", () => {
    const src = read("src/routes/api/public/payments/webhook.ts");
    expect(src).toContain("paidDateOf(invoice, receipts) ?? today()");
    expect(src).toContain("easternDateOf(Number(pi.created))");
  });
  test("expiring vehicle docs use etToday, not server-local midnight", () => {
    const src = read("src/lib/vehicle-docs.functions.ts");
    expect(src).toContain("etToday()");
    expect(src).not.toContain("today.setHours(0, 0, 0, 0)");
  });
  test("partner financials subtract months without Date overflow", () => {
    const src = read("src/lib/partner-portal.server.ts");
    expect(src).toContain("addCalendarMonths(etToday(now), -months)");
    expect(src).not.toContain("setUTCMonth");
  });
  test("photo studio spend windows start at Eastern midnight", () => {
    expect(read("src/lib/photo-studio.functions.ts")).toContain("etDayStartIso");
    expect(read("src/lib/photo-studio-fleet.functions.ts")).toContain("etDayStartIso");
  });
  test("payment link dialog resets amount when reopened", () => {
    const src = read("src/components/admin/CustomPaymentLinkDialog.tsx");
    expect(src).toContain('setAmount("")');
  });
  test("driver return, swap and repo refresh shared rental/ledger state", () => {
    expect(read("src/components/admin/DriversPanel.tsx")).toContain("refreshRentalUi()");
    expect(read("src/components/admin/DriverSwapDialog.tsx")).toContain("onChanged?.()");
    expect(read("src/components/admin/OneClickRepoDialog.tsx")).toContain("invalidateLedger()");
  });
  test("manual payments Vehicle & Renter sort includes the vehicle", () => {
    expect(read("src/components/admin/ManualPaymentsWorkspace.tsx")).toContain("info(c.id).vehicle");
  });
  test("raw enum labels render in Title Case", () => {
    expect(formatStatusLabel("not_started")).toBe("Not Started");
    expect(formatStatusLabel("driver_side")).toBe("Driver Side");
    expect(read("src/components/admin/ReturnFlowDialog.tsx")).toContain("formatStatusLabel(a)");
    expect(read("src/components/admin/AddDriverRequests.tsx")).toContain("formatStatusLabel(row.paymentStatus)");
  });
  test("default rent reminder templates still save", () => {
    for (const mode of ["stripe", "manual"] as const) {
      for (const stage of ["due_tomorrow", "due_today", "overdue", "daily"] as const) {
        expect(templateProblem(mode, stage, DEFAULT_TEMPLATES[mode][stage])).toBeNull();
      }
    }
  });
});
